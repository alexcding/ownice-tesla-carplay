// SPDX-License-Identifier: GPL-3.0-only
#include "session.h"
#include "configuration.h"
#include <time.h>
#include <sys/socket.h>
#include <arpa/inet.h>
#include <unistd.h>
#include <stdlib.h>
#include <errno.h>
#include <string.h>
#include <math.h>
#include <sodium.h>
extern "C" {
#include <libavcodec/avcodec.h>
}

namespace cp103 {
namespace {
constexpr unsigned MaxBytes=4*1024*1024, MaxPackets=120*SampleRate/Frames;
// Up to three additional authenticated units can establish a new origin.
// They are never advertised as capacity to the sender.
constexpr unsigned SeekLookahead=3, Slots=MaxPackets+SeekLookahead;
constexpr unsigned MaxRecord=16384, SeqMask=0xffffff;
constexpr uint64_t Second=1000000000ULL;
struct Unit {
    uint32_t seq, time, len;
    uint16_t index, cookie;
    uint8_t *data;
};
struct Audio {
    int server, fd;
    uint64_t id;
    uint8_t key[32], rx[MaxRecord], plain[MaxRecord];
    uint32_t used, index, seq;
    Configuration cookies[16], current;
    unsigned registered;
    uint64_t cookieDeadline;
    bool forwarding;
    bool apap, seen, playing, anchored, drained;
    bool afterFlush, seeking;
    bool hasRtpFloor, localStart;
    uint32_t rtpFloor;
    unsigned markerStart, inspected;
    uint32_t anchor, position;
    uint64_t start, media;
    Unit q[Slots];
    unsigned head, count, bytes;
    Buffered51 *decoder;
    uint8_t active[1024];
    unsigned activeSize;
    AVCodecContext *aac;
    AVFrame *frame;
};
static plist_t item(plist_t d,const char *k) {return plist_dict_get_item(d,k);}
static bool is(plist_t p,plist_type t){return p && plist_get_node_type(p)==t;}
static bool num(plist_t d,const char *k,uint64_t &v){
    auto p=item(d,k);
    if(!is(p,PLIST_INT))return false;
    plist_get_uint_val(p,&v);
    return true;
}
static bool equals(plist_t d,const char *k,uint64_t v){
    uint64_t x;
    return num(d,k,x) && x==v;
}
static bool flag(plist_t d,const char *k) {
    return is(item(d,k),PLIST_BOOLEAN) && plist_dict_get_bool(d,k);
}
static bool str(plist_t p,const char *v){
    uint64_t n=0;
    const char *s=is(p,PLIST_STRING)?plist_get_string_ptr(p,&n):nullptr;
    return s && n==strlen(v) && !memcmp(v,s,n);
}
static void put(plist_t d,const char *k,uint64_t v){plist_dict_set_item(d,k,plist_new_uint(v));}
static bool contains(plist_t a,const char *key){
    if(!is(a,PLIST_ARRAY))return false;
    for(unsigned i=0;i<plist_array_get_size(a);i++)
        if(str(plist_array_get_item(a,i),key))return true;
    return false;
}
static plist_t array(plist_t dict,const char *key) {
    auto list=item(dict,key);
    if(!list){list=plist_new_array();plist_dict_set_item(dict,key,list);}
    return is(list,PLIST_ARRAY)?list:nullptr;
}
static void pop(Audio *a) {
    if(a->markerStart>1)--a->markerStart;
    Unit &u=a->q[a->head];
    a->bytes-=u.len+u.cookie;
    free(u.data);
    a->head=(a->head+1)%Slots;
    --a->count;
}
static void resetCodec(Audio *a) {
    a->forwarding=false;
    close51(a->decoder);a->decoder=nullptr;a->activeSize=0;
    av_frame_free(&a->frame);
    avcodec_free_context(&a->aac);
}
static void release(Audio *a) {
    if(!a)return;
    if(a->fd>=0)close(a->fd);
    if(a->server>=0)close(a->server);
    while(a->count)pop(a);
    resetCodec(a);
    sodium_memzero(a,sizeof *a);
    free(a);
}
static bool timestamp(uint64_t value,uint64_t scale,uint64_t &samples) {
    if(!scale || scale>INT32_MAX || value>INT64_MAX/SampleRate)return false;
    samples=value*SampleRate/scale;
    return true;
}
static bool clockTime(plist_t req,const char *s,const char *f,uint64_t &ns) {
    uint64_t sec,frac;
    if(!num(req,s,sec) || !num(req,f,frac) || sec>=UINT64_MAX/Second)return false;
    ns=sec*Second+((frac>>32)*Second>>32);
    return true;
}
static void timeFields(plist_t reply,const char *sec,const char *frac,uint64_t ns) {
    put(reply,sec,ns/Second);
    put(reply,frac,(((ns%Second)<<32)/Second)<<32);
}
static void anchorReply(Audio *a,plist_t reply,uint64_t timeline) {
    put(reply,"rtpTime",a->anchor);
    put(reply,"mediaTimeValue",a->media);
    put(reply,"mediaTimeScale",SampleRate);
    timeFields(reply,"networkTimeSecs","networkTimeFrac",a->start);
    put(reply,"networkTimeTimelineID",timeline);
    put(reply,"networkTimeFlags",0);
    put(reply,"status",0);
    plist_dict_set_item(reply,"rate",plist_new_real(a->playing?1:0));
}
static const Configuration *lookup(Audio *a,uint64_t id){
    for(unsigned i=0;i<a->registered;i++)
        if(a->cookies[i].id==id)return &a->cookies[i];
    return nullptr;
}
}
struct Receiver {
    Route route;
    Audio *audio;
    uint32_t generation, retired, markers, skipSamples, rejectedSize;
    bool enabled, offered;
};
Receiver *create(Route route) {
    if(!route103(&route.local,&route.peer) || route.channels<2 || sodium_init()<0)
        return nullptr;
    auto *r=static_cast<Receiver *>(calloc(1,sizeof(Receiver)));
    if(r){r->route=route;r->generation=randombytes_random();}
    return r;
}
void destroy(Receiver *r) {
    if(r){release(r->audio);free(r);}
}
unsigned takeMarkers(Receiver *r){
    unsigned n=r->markers;
    r->markers=0;
    return n;
}
unsigned takeSkip(Receiver *r){
    unsigned count=r->skipSamples;
    r->skipSamples=0;
    return count;
}
unsigned waitState(const Receiver *r){
    auto *a=r->audio;
    if(!a || !a->playing || !a->anchored)return 0;
    if(a->count)return 1;
    return a->drained?2:3;
}
unsigned retirement(const Receiver *r){return r?r->retired:0;}
unsigned rejectedSize(const Receiver *r){return r?r->rejectedSize:0;}
bool active(const Receiver *r){return r && r->audio;}
uint32_t generation(const Receiver *r){return r->generation;}
unsigned queued(const Receiver *r) {return r && r->audio?r->audio->count:0;}

unsigned intakeBudget(const Receiver *r){
    auto *a=r->audio;
    // The stereo renderer polls at most 10 ms apart. One record per poll
    // still fills faster than playback. Keep full speed for track changes
    // and low water, including a stale prefix blocking the new anchor.
    if(a && !a->apap && a->playing && !a->afterFlush && !a->localStart &&
       a->count>=15*SampleRate/Frames &&
       a->q[a->head].time==uint32_t(a->media)+uint32_t(a->position-a->anchor))return 1;
    return 16;
}

Status info(Receiver *r,plist_t response) {
    // A pre-negotiation /info is also used by legacy clients. Never
    // publish the companion dictionary without the negotiated feature.
    if(!r || !r->enabled || !is(response,PLIST_DICT) || item(response,"mainBufferedInfo"))return Pass;
    auto formats=array(response,"audioFormats");
    if(!formats)return Rejected;
    for(unsigned i=0;i<plist_array_get_size(formats);i++)
        if(equals(plist_array_get_item(formats,i),"type",103))return Pass;
    auto format=plist_new_dict();
    put(format,"type",103);
    plist_dict_set_item(format,"audioType",plist_new_string("media"));
    // Legacy family selector. The extended list chooses the actual
    // codec, including index 23 (0x800000 in the media SETUP).
    put(format,"audioOutputFormats",0x400000);
    auto extra=array(format,"audioOutputFormatsExtended");
    if(r->route.channels>=6)plist_array_append_item(extra,plist_new_uint(65));
    plist_array_append_item(extra,plist_new_uint(23));
    plist_array_append_item(formats,format);
    plist_dict_set_item(response,"mainBufferedInfo",plist_new_dict());
    r->offered=true;
    return Handled;
}
Status enable(Receiver *r,plist_t request,plist_t response) {
    if(!r || !is(request,PLIST_DICT) || !is(response,PLIST_DICT) ||
       !contains(item(request,"features"),"mainBuffered"))return Pass;
    auto list=array(response,"enabledFeatures");
    if(!list)return Rejected;
    if(!contains(list,"mainBuffered"))plist_array_append_item(list,plist_new_string("mainBuffered"));
    r->enabled=true;
    return Handled;
}

static Status setup(Receiver *r,plist_t stream,plist_t reply) {
    if(!r->offered || !r->enabled || !equals(stream,"spf",Frames) ||
       (item(stream,"packetFormatAPAP") && !is(item(stream,"packetFormatAPAP"),PLIST_BOOLEAN)) ||
       !str(item(stream,"audioType"),"media") ||
       (item(stream,"isMedia") && !flag(stream,"isMedia")))return Rejected;
    uint64_t index=23,id=0,len=0;
    if(item(stream,"audioFormatIndex") && !num(stream,"audioFormatIndex",index))return Rejected;
    bool apap=flag(stream,"packetFormatAPAP");
    if(index==65) {
        if(!apap || r->route.channels<6 || !equals(stream,"audioFormat",0) ||
           (item(stream,"ct") && !equals(stream,"ct",0)))return Rejected;
    } else if(index!=23 || !equals(stream,"audioFormat",0x800000) ||
              (item(stream,"ct") && !equals(stream,"ct",4)))return Rejected;
    if(item(stream,"streamConnectionID")){
        if(!num(stream,"streamConnectionID",id) || !id)return Rejected;
    }else{
        // A dynamic media SETUP need not include a sender connection ID.
        // Give the stream its own nonzero ID and reject stale controls.
        do { id=(uint64_t(103)<<32)|randombytes_random(); }
        while(r->audio && id==r->audio->id);
    }
    auto key=item(stream,"shk");
    if(!is(key,PLIST_DATA))return Rejected;
    const char *data=plist_get_data_ptr(key,&len);
    if(!data || len!=32)return Rejected;
    auto streams=array(reply,"streams");
    if(!streams)return Rejected;
    Audio *a=static_cast<Audio *>(calloc(1,sizeof(Audio)));
    if(!a)return Rejected;
    a->fd=-1;
    int family=r->route.local.family;
    a->server=socket(family,SOCK_STREAM|SOCK_NONBLOCK|SOCK_CLOEXEC,0);
    Socket103 addr{};
    socklen_t size=socket103(&addr,&r->route.local);
    int on=1;
    if(a->server<0 || !size ||
       (family==AF_INET6 && setsockopt(a->server,IPPROTO_IPV6,IPV6_V6ONLY,&on,sizeof on)) ||
       bind(a->server,&addr.sa,size) || listen(a->server,2) ||
       getsockname(a->server,&addr.sa,&size)){release(a);return Rejected;}
    a->id=id;a->index=index;a->apap=apap;
    memcpy(a->key,data,len);
    auto answer=plist_new_dict();
    put(answer,"type",103);
    put(answer,"streamID",id);
    put(answer,"dataPort",ntohs(family==AF_INET6?addr.v6.sin6_port:addr.v4.sin_port));
    put(answer,"audioBufferSize",MaxBytes);
    put(answer,"arrivalToRenderLatencyMs",0);
    plist_array_append_item(streams,answer);
    release(r->audio);
    r->audio=a;r->retired=0;
    r->markers=r->skipSamples=r->rejectedSize=0;
    ++r->generation;
    return Handled;
}

static Status flush(Receiver *r,plist_t req,uint64_t now) {
    Audio *a=r->audio;
    // DiPlay's stereo transport uses an exclusive 32-bit RTP cutoff.
    // Ignore the optional sequence hint for a timestamp prefix. Control
    // can beat the corresponding TCP upload, including during a pause.
    if(!a->apap && item(req,"flushUntilTS") && !item(req,"flushFromTS") &&
       !item(req,"flushFromSeq") && !item(req,"flushFromRTPTime") &&
       !item(req,"flushFromMediaTimeValue") && !item(req,"flushFromMediaTimeScale")){
        uint64_t ts;
        if(!num(req,"flushUntilTS",ts) || ts>UINT32_MAX)return Rejected;
        a->rtpFloor=uint32_t(ts);
        a->hasRtpFloor=true;
        while(a->count && int32_t(a->q[a->head].time-a->rtpFloor)<0)pop(a);
        // If there is no retained tail the new track may restart numbering.
        if(!a->count)a->seen=false;
        // A new track may already be preloaded when the flush arrives.
        // Don't schedule its retained first block using the previous
        // track's clock. Preserve a matching SETRATE that arrived first.
        // A cutoff inside an AAC unit drops that unit. The first complete
        // one is up to 1023 samples later, including across timestamp wrap.
        // Anchor at the cutoff so output() preserves that fractional delay.
        const bool retained=a->count && uint32_t(a->q[a->head].time-a->rtpFloor)<Frames;
        const bool scheduled=a->anchor==a->rtpFloor && a->start>now;
        if(a->anchored && !scheduled && (!a->count ||
           (retained && int32_t(a->rtpFloor-a->position)>0))){
            a->position=a->anchor=a->rtpFloor;
            a->media=a->rtpFloor;
            if(now)a->start=now;
            a->localStart=true;
        }
        resetCodec(a);
        ++r->generation;
        a->afterFlush=true;
        // Old playback can still be active. Never infer a new media
        // origin from the old track's anchor while SETRATE is in flight.
        a->seeking=false;
        a->markerStart=a->inspected=0;
        r->skipSamples|=0x8000;
        return Handled;
    }
    uint64_t from=0,until=0;
    bool lower=item(req,"flushFromSeq"),upper=item(req,"flushUntilSeq");
    if((lower && (!num(req,"flushFromSeq",from)||from>SeqMask)) ||
       (upper && (!num(req,"flushUntilSeq",until)||until>SeqMask)))return Rejected;
    auto bound=[&](const char *value,const char *scale,const char *rtp,uint64_t &t){
        uint64_t v,s;
        if(item(req,value) || item(req,scale)){
            if(!num(req,value,v) || !num(req,scale,s) || !timestamp(v,s,t))return -1;
            t=uint32_t(t);return 1;
        }
        if(!item(req,rtp))return 0;
        if(!num(req,rtp,t) || t>UINT32_MAX)return -1;
        if(a->anchored)t=uint32_t(a->media+uint32_t(t-a->anchor));
        return 1;
    };
    uint64_t t0=0,t1=0;
    int begin=bound("flushFromMediaTimeValue","flushFromMediaTimeScale",
                    item(req,"flushFromTS")?"flushFromTS":"flushFromRTPTime",t0);
    int end=bound("flushUntilMediaTimeValue","flushUntilMediaTimeScale",
                  item(req,"flushUntilTS")?"flushUntilTS":"flushUntilRTPTime",t1);
    if(begin<0 || end<0)return Rejected;
    if(!lower && !upper && !begin && !end &&
       plist_dict_get_size(req)>(item(req,"streamID")?1u:0u))return Rejected;
    if(!upper && !lower && begin && end && int32_t(t1-t0)<0)return Rejected;
    unsigned mask=a->apap?SeqMask:0xffff;
    if(from>mask || until>mask || (lower && upper && ((until-from)&mask)>mask/2))return Rejected;
    unsigned keep=0,removed=0;
    for(unsigned i=0;i<a->count;i++) {
        Unit u=a->q[(a->head+i)%Slots];
        // Sender sequence bounds are inclusive. Media end times are exclusive.
        bool after=lower ? ((u.seq-from)&mask)<=mask/2 :
                   (!begin || int32_t(u.time-t0)>=0);
        bool before=upper ? ((until-u.seq)&mask)<=mask/2 :
                    (!end || int32_t(u.time-t1)<0);
        if(after && before){
            free(u.data);a->bytes-=u.len+u.cookie;removed++;
        }else{
            a->q[(a->head+keep++)%Slots]=u;
        }
    }
    a->count=keep;
    if(!lower && !upper && !begin && !end){
        a->hasRtpFloor=false;
        if(!a->apap)a->seen=false;
    }
    a->afterFlush=true;a->seeking=false;
    a->markerStart=a->inspected=0;
    if(removed || (!lower && !upper && !begin && !end)) {
        resetCodec(a);a->anchored=a->playing=false;++r->generation;
    }
    // Keep transport sequence state across a flush on the same TCP stream.
    return Handled;
}

static bool matchesStream(plist_t d,uint64_t id){
    return (!item(d,"streamID") || equals(d,"streamID",id)) &&
           (!item(d,"streamConnectionID") || equals(d,"streamConnectionID",id));
}

Status control(Receiver *r,const char *method,plist_t req,plist_t reply,uint64_t now){
    if(!r || !method || !is(req,PLIST_DICT) || !is(reply,PLIST_DICT))return Rejected;
    Audio *a=r->audio;
    if(!strcmp(method,"SETUP") || !strcmp(method,"TEARDOWN")){
        auto streams=item(req,"streams");
        if(!streams && !strcmp(method,"TEARDOWN")){
            release(a);r->audio=nullptr;r->enabled=r->offered=false;return Pass;
        }
        if(!is(streams,PLIST_ARRAY))return Pass;
        // The host retains ownership of concurrent real-time audio and screen streams.
        plist_t target=nullptr;
        for(unsigned i=0;i<plist_array_get_size(streams);i++) {
            auto s=plist_array_get_item(streams,i);
            if(is(s,PLIST_DICT) && equals(s,"type",103)){
                if(target)return Rejected;
                target=s;
            }
        }
        if(!target)return Pass;
        if(!strcmp(method,"SETUP"))return setup(r,target,reply);
        if(a && (!matchesStream(target,a->id) || !matchesStream(req,a->id)))
            return Rejected;
        release(a);r->audio=nullptr;return Handled;
    }
    if(!a)return Pass;
    if(!matchesStream(req,a->id))return Rejected;
    if(!strcmp(method,"FLUSHBUFFERED"))return flush(r,req,now);
    if(!strcmp(method,"SETMAGICCOOKIE")){
        auto data=item(req,"magicCookie");
        uint64_t n=0,id;
        if(!is(data,PLIST_DATA)||!num(req,"magicCookieID",id))return Rejected;
        auto p=(const uint8_t *)plist_get_data_ptr(data,&n);
        if(lookup(a,id))return Handled;
        if(a->registered>=16 || n>sizeof a->current.atom)return Rejected;
        auto &slot=a->cookies[a->registered];
        if(!config::parse(p,unsigned(n),r->route.channels,slot))return Rejected;
        slot.id=id;++a->registered;
        return Handled;
    }
    if(!strcmp(method,"GETANCHOR")){
        if(!a->anchored)plist_dict_set_item(reply,"status",plist_new_int(-6718));
        else anchorReply(a,reply,r->route.timeline);
        return Handled;
    }
    if(!strcmp(method,"/feedback")){
        auto list=array(reply,"streams");
        if(!list)return Rejected;
        auto status=plist_new_dict();
        put(status,"type",103);put(status,"streamID",a->id);put(status,"rtpTime",a->position);
        if(!a->apap && a->anchored){
            put(status,"streamConnectionID",a->id);
            put(status,"sampleRate",SampleRate);
            put(status,"sampleTime",a->position);
        }
        plist_array_append_item(list,status);
        return Handled;
    }
    if(strcmp(method,"SETRATE") && strcmp(method,"SETRATEANCHORTIME") &&
       strcmp(method,"/rateandanchortime"))return Pass;
    double rate=-1;
    auto v=item(req,"rate");
    if(is(v,PLIST_REAL))plist_get_real_val(v,&rate);
    if(is(v,PLIST_INT))rate=plist_dict_get_uint(req,"rate");
    if(rate==0){
        a->playing=false;
        if(!a->apap && a->anchored){
            a->media+=uint32_t(a->position-a->anchor);
            a->anchor=a->position;
            a->start=now;
            anchorReply(a,reply,r->route.timeline);
        }
        ++r->generation;
        return Handled;
    }
    if(rate!=1)return Rejected;
    uint64_t samples,scale,media,start=now,rtp;
    bool hasMedia=num(req,"mediaTimeValue",media) && num(req,"mediaTimeScale",scale);
    if(!hasMedia && (item(req,"mediaTimeValue")||item(req,"mediaTimeScale")))return Rejected;
    bool hasRtp=num(req,"rtpTime",rtp);
    if(!hasRtp && item(req,"rtpTime"))return Rejected;
    // The T3 AirTunes NTP clock has no timeline ID. Bind the first
    // sender-supplied one to this connection after validating the anchor.
    uint64_t timeline=r->route.timeline;
    if(item(req,"networkTimeTimelineID") &&
       (!num(req,"networkTimeTimelineID",timeline) ||
        (r->route.timeline && timeline!=r->route.timeline)))return Rejected;
    if(hasRtp && rtp>UINT32_MAX)return Rejected;
    if(hasMedia){
        if(!timestamp(media,scale,samples))return Rejected;
    }else if(hasRtp)samples=rtp;
    else if(!a->apap && a->hasRtpFloor)samples=a->rtpFloor;
    else if(!a->apap && a->anchored)samples=a->media+uint32_t(a->position-a->anchor);
    else if(!a->apap && a->count)samples=a->q[a->head].time;
    else return Rejected;
    if(item(req,"networkTimeSecs") || item(req,"networkTimeFrac")){
        if(!clockTime(req,"networkTimeSecs","networkTimeFrac",start))return Rejected;
    }
    if(a->anchored && a->position!=(hasRtp?uint32_t(rtp):uint32_t(samples))){
        resetCodec(a);++r->generation;
    }
    r->route.timeline=timeline;
    // An explicit rate-one anchor supersedes the previous flush, including
    // a backwards seek. Retain the cutoff while the sender is paused.
    if(!a->apap && a->hasRtpFloor)a->rtpFloor=uint32_t(samples);
    a->seeking=a->afterFlush;
    a->inspected=0;
    // The whole media queue holds at most two minutes. A post-flush
    // network clock beyond that window cannot schedule this restart.
    if(a->seeking && now && start>now && start-now>(a->hasRtpFloor?Second:120*Second)){
        // A stereo restart with a stale future clock uses the receiver's
        // clock and DiPlay's 400 ms lead. Preserve normal short deadlines.
        start=a->hasRtpFloor?now+400000000ULL:now;
        r->skipSamples|=0x1000;
    }
    uint32_t resumeRtp=a->position;
    if(hasRtp)resumeRtp=uint32_t(rtp);
    else if(hasMedia || !a->anchored || a->afterFlush)resumeRtp=uint32_t(samples);
    a->playing=a->anchored=true;
    a->localStart=!a->apap && !item(req,"networkTimeSecs");
    a->anchor=a->position=resumeRtp;
    a->media=samples;a->start=start;
    anchorReply(a,reply,r->route.timeline);
    put(reply,"firstAvailableRTPTime",a->anchor);
    put(reply,"firstAvailableMediaTimeValue",samples);
    put(reply,"firstAvailableMediaTimeScale",SampleRate);
    timeFields(reply,"renderStartNetworkTimeSecs","renderStartNetworkTimeFrac",start);
    return Handled;
}

namespace {
static uint64_t be(const uint8_t *p,unsigned n) {
    uint64_t x=0;
    for(unsigned i=0;i<n;i++)x=(x<<8)|p[i];
    return x;
}
static bool varint(const uint8_t *&p,const uint8_t *end,unsigned &v) {
    v=0;
    for(unsigned shift=0;shift<28 && p<end;shift+=7) {
        unsigned b=*p++;
        v|=(b&127)<<shift;
        if(!(b&128))return true;
    }
    return false;
}
// The generated 5.1 vector starts with one empty access unit. It carries
// sequence and configuration state, but has no audio for the decoder.
static bool priming51(const uint8_t *p,unsigned size,bool seen) {
    return !seen && size==3 && p[0]==0x80 && !p[1] && !p[2];
}
// On a failed poll only, report the stage and bounded queue depth. No
// sample bytes, configuration contents or session identifiers leave the worker.
enum End103 : unsigned {
    BadSize=1, ShortRead, PeerReset, SocketError, InvalidRecord, Header,
    Cookie, MissingCookie, CookieTimeout, Payload, Time, Sequence, Unsupported51, Oversized
};
static Result record(Receiver *r,unsigned n,End103 &reason) {
    reason=InvalidRecord;
    Audio *a=r->audio;
    const uint8_t *hdr=a->rx+(a->apap?4:2);
    const uint8_t *body=hdr+(a->apap?15:12);
    const uint8_t *nonce=a->rx+n-8;
    uint8_t iv[12]={};
    memcpy(iv+4,nonce,8);
    unsigned long long len=0;
    bool extended=a->apap;
    // Standard AEAD API only. An extension header authenticates the full
    // media time. Ordinary RTP authenticates the timestamp and SSRC.
    auto openBody=[&](unsigned off){
        return crypto_aead_chacha20poly1305_ietf_decrypt(a->plain,&len,nullptr,
              body,nonce-body,hdr+off,12-off,iv,a->key)==0;
    };
    if(!extended || !openBody(0)){
        if(!openBody(4))return Invalid;
        extended=false;
    }
    const uint8_t *p=a->plain,*end=p+len,*cookie=nullptr;
    unsigned cookieBytes=0,index=a->index;
    uint64_t cookieID=0;
    bool hasID=false;
    reason=Header;
    // A track boundary can contain only the authenticated transport
    // header. It has no samples and must not consume a sequence number.
    // Authentication above is mandatory, including for empty records.
    if(!len){
        if(!a->apap && hdr[0]!=0x80)return Invalid;
        if(a->afterFlush)a->markerStart=a->count+1;
        r->skipSamples|=0x0800;
        return Ready;
    }
    if(extended){
        for(;;){
            unsigned id,size;
            if(!varint(p,end,id))return Invalid;
            if(!id)break;
            if(!varint(p,end,size) || size>unsigned(end-p))return Invalid;
            if(id==2 || id==8 || id==17){
                if(size>8)return Invalid;
                auto value=be(p,size);
                if(id==2){
                    if(value!=23 && value!=65)return Invalid;
                    index=value;
                }else if(id==8 && value!=Frames)return Invalid;
                else if(id==17){cookieID=value;hasID=true;}
            }else if(id==18){
                if(!size || size>1024 || cookie)return Invalid;
                cookie=p;cookieBytes=size;
            }
            p+=size;
        }
    }
    // A complete, authenticated APAP header may end at its terminator.
    // There is no access unit to decode or schedule. Do not advance the
    // packet sequence, select a new codec, move the clock or drain the queue.
    if(extended && p==end){
        if(a->afterFlush)a->markerStart=a->count+1;
        if(r->markers<65535)++r->markers;
        return Ready;
    }
    Configuration parsed{};
    const Configuration *selected=nullptr;
    if(cookie){
        reason=Cookie;
        if(!config::parse(cookie,cookieBytes,r->route.channels,parsed))return Invalid;
        selected=&parsed;
    }else if(hasID){
        selected=lookup(a,cookieID);
        if(!selected){
            // Control and media arrive on different sockets. Retain the
            // complete record while the serialized owner services the control.
            timespec ts{};
            if(clock_gettime(CLOCK_MONOTONIC,&ts))return Invalid;
            uint64_t now=uint64_t(ts.tv_sec)*Second+ts.tv_nsec;
            reason=CookieTimeout;
            if(!a->cookieDeadline)a->cookieDeadline=now+Second/2;
            return now<a->cookieDeadline?Wait:Invalid;
        }
    }else if(a->current.index)selected=&a->current;
    reason=MissingCookie;
    if(selected){
        index=selected->index;
        cookie=selected->atom;cookieBytes=selected->size;
    }else if(index!=23 || a->index!=23)return Invalid;
    a->cookieDeadline=0;
    reason=Payload;
    if(p==end)return Invalid;
    reason=Oversized;
    if(end-p>8192)return Invalid;
    reason=Time;
    uint64_t samples;
    unsigned seq,mask=a->apap?SeqMask:0xffff;
    if(a->apap){
        if(!timestamp(be(hdr,8),be(hdr+8,4),samples))return Invalid;
        seq=be(hdr+12,3);
    }else{
        if(hdr[0]!=0x80)return Invalid;
        samples=be(hdr+4,4);seq=be(hdr+2,2);
        if(a->hasRtpFloor && int32_t(uint32_t(samples)-a->rtpFloor)<0)return Ready;
    }
    reason=Sequence;
    unsigned delta=(seq-a->seq)&mask;
    if(a->seen && (!delta || delta>mask/2))return Invalid;
    if(index==65 && (*p>>6)!=1){
        reason=Unsupported51;
        if(!priming51(p,unsigned(end-p),a->seen))return Invalid;
    }else{
        unsigned bytes=unsigned(end-p)+cookieBytes;
        if(a->count>=MaxPackets || a->bytes+bytes>MaxBytes){
            // A full future prefix can block the very unit alignSeek needs.
            // Admit only an anchor match or the first three units following
            // a flush marker. alignSeek still verifies continuity before pop.
            if(!a->seeking || !a->playing || !a->anchored || !a->count ||
               a->count>=Slots || a->bytes+bytes>MaxBytes+SeekLookahead*(8192+1024) ||
               int32_t(a->q[a->head].time-uint32_t(a->media))<=int32_t(Frames))return Wait;
            int32_t offset=int32_t(uint32_t(samples)-uint32_t(a->media));
            bool match=offset>-int32_t(Frames) && offset<=int32_t(Frames);
            bool marker=a->markerStart && a->count-(a->markerStart-1)<SeekLookahead;
            if(!match && !marker)return Wait;
        }
        auto *payload=static_cast<uint8_t *>(malloc(bytes));
        if(!payload)return Wait;
        if(cookieBytes)memcpy(payload,cookie,cookieBytes);
        memcpy(payload+cookieBytes,p,end-p);
        a->q[(a->head+a->count)%Slots]={seq,uint32_t(samples),uint32_t(end-p),
              uint16_t(index),uint16_t(cookieBytes),payload};
        a->count++;a->bytes+=bytes;
    }
    a->seq=seq;a->seen=true;a->index=index;
    if(selected && selected!=&a->current)a->current=*selected;
    return Ready;
}
static Result stereo(Audio *a,const Unit &u,Output *out){
    if(!a->aac) {
        auto *codec=avcodec_find_decoder(AV_CODEC_ID_AAC);
        if(!codec)return Invalid;
        a->aac=avcodec_alloc_context3(codec);
        a->frame=av_frame_alloc();
        if(!a->aac || !a->frame)return Invalid;
        a->aac->extradata=(uint8_t*)av_mallocz(2+AV_INPUT_BUFFER_PADDING_SIZE);
        if(!a->aac->extradata)return Invalid;
        a->aac->extradata_size=2;
        a->aac->extradata[0]=0x11;a->aac->extradata[1]=0x90;
        if(avcodec_open2(a->aac,codec,nullptr)<0)return Invalid;
    }
    AVPacket packet{};
    if(av_new_packet(&packet,u.len)<0)return Invalid;
    memcpy(packet.data,u.data,u.len);
    auto rc=avcodec_send_packet(a->aac,&packet);
    av_packet_unref(&packet);
    AVFrame *f=a->frame;
    if(rc<0 || avcodec_receive_frame(a->aac,f)<0 ||
       f->nb_samples!=Frames || f->ch_layout.nb_channels!=2 ||
       f->sample_rate!=SampleRate || f->format!=AV_SAMPLE_FMT_FLTP)return Invalid;
    for(unsigned i=0;i<Frames;i++)for(unsigned c=0;c<2;c++){
        float value=((float *)f->data[c])[i];
        if(!isfinite(value))return Invalid;
        pack103(out->wire+Header103+3*(2*i+c),value);
    }
    av_frame_unref(f);
    out->size=Stereo103;out->channels=2;
    return Ready;
}
}

Result receive(Receiver *r) {
    Audio *a=r?r->audio:nullptr;
    if(!a)return Invalid;
    if(a->drained)return Wait;
    if(a->fd<0){
        Socket103 from{};
        Endpoint103 caller{};
        socklen_t len=sizeof from;
        int fd=accept4(a->server,&from.sa,&len,SOCK_NONBLOCK|SOCK_CLOEXEC);
        if(fd<0)return errno==EAGAIN || errno==EINTR?Wait:Invalid;
        if(!endpoint103(&caller,&from,len) || !matches103(&caller,&r->route.peer)){close(fd);return Wait;}
        a->fd=fd;
    }
    unsigned prefix=a->apap?4:2;
    auto abortStream=[&](End103 reason){
        r->retired=unsigned(reason) | (unsigned(a->seen)<<8) |
                   (unsigned(a->playing)<<9) | (a->count<<10);
        release(a);r->audio=nullptr;++r->generation;return Invalid;
    };
    for(;;){
        unsigned need=a->used<prefix?prefix:be(a->rx,prefix);
        if(a->used>=prefix && (need>(unsigned)sizeof a->rx || need<(a->apap?43u:38u))){
            // Record only a bounded length category and the prefix width.
            r->rejectedSize=(prefix<<16)|(need>MaxRecord?MaxRecord+1:need);
            return abortStream(BadSize);
        }
        if(a->used==need){
            End103 reason=InvalidRecord;
            auto status=record(r,need,reason);
            if(status==Invalid)return abortStream(reason);
            if(status==Ready)a->used=0;
            return status;
        }
        ssize_t n=recv(a->fd,a->rx+a->used,need-a->used,0);
        if(n<0 && (errno==EAGAIN || errno==EINTR))return Wait;
        if(!n && !a->used){
            // A sender may finish the TCP upload well before playout.
            close(a->fd);a->fd=-1;a->drained=true;
            return Wait;
        }
        if(n<=0)return abortStream(!n?ShortRead:errno==ECONNRESET?PeerReset:SocketError);
        a->used+=unsigned(n);
    }
}

// The control and media sockets can cross during repeated skips. A late
// prefix of the old upload must not block a newer run at the requested time.
// Reconcile only before the first output following a flush and new anchor.
static void alignSeek(Receiver *r,uint64_t now){
    Audio *a=r->audio;
    if(!a->seeking || !a->count)return;
    auto timeAt=[&](unsigned i){return a->q[(a->head+i)%Slots].time;};
    auto offset=[&](unsigned i){return int32_t(timeAt(i)-uint32_t(a->media));};
    if(offset(0)<=int32_t(Frames) || a->inspected==a->count)return;
    unsigned start=0;
    // Prefer the newest matching run, including a block straddling the
    // anchor. Modular differences also handle 32-bit timestamp wrap.
    for(unsigned i=a->count;i>1;){
        --i;
        if(offset(i)>-int32_t(Frames) && offset(i)<=int32_t(Frames)){
            start=i;
            if(start && offset(start)>0 && timeAt(start)-timeAt(start-1)==Frames)--start;
            break;
        }
    }
    if(start){
        r->skipSamples|=0x2000;
    }else{
        a->inspected=a->count;
        // Stereo track changes have an explicit cutoff and a fresh rate
        // command. Only rebase after the authenticated marker and three
        // continuous frames. Keep the full horizon for other transports.
        if(!a->markerStart)return;
        start=a->markerStart-1;
        int32_t horizon=(a->hasRtpFloor?1:120)*int32_t(SampleRate);
        if(start+SeekLookahead>a->count || offset(start)<=horizon ||
           timeAt(start+1)-timeAt(start)!=Frames || timeAt(start+2)-timeAt(start+1)!=Frames)return;
        a->media=timeAt(start);
        r->skipSamples|=0x4000;
    }
    while(start){pop(a);--start;}
    if((a->apap || a->localStart) && now>a->start && now-a->start>Second/4)a->start=now;
    resetCodec(a);++r->generation;
}

Result output(Receiver *r,uint64_t now,Output *out,bool direct) {
    if(!r || !out || !r->audio)return Invalid;
    auto *a=r->audio;
    if(!a->playing || !a->anchored)return Wait;
    alignSeek(r,now);
    while(a->count){
        auto &u=a->q[a->head];
        int32_t offset=int32_t(u.time-uint32_t(a->media));
        if(offset<0){
            // A seek can land inside a compressed unit. Its tail cannot
            // be forwarded on its own. Start on the next complete unit at
            // its original due time, at most one block after the new anchor.
            if(offset > -int32_t(Frames))r->skipSamples|=Frames+offset;
            a->inspected=0;
            pop(a);continue;
        }
        auto delta=uint64_t(offset)*Second/SampleRate;
        if(delta>UINT64_MAX-a->start)return Invalid;
        uint64_t due=a->start+delta;
        if(now<due){out->due=due;return Wait;}
        // SETRATE can beat the first TCP upload. Start a locally timed
        // run at its first playable unit instead of dumping the elapsed
        // interval into the browser. Never advance a future deadline or
        // retime an explicit network anchor or steady-state packets.
        if(a->localStart && now-due>Second*Frames/SampleRate){
            a->start+=now-due;
            due=now;
        }
        uint32_t rtp=a->anchor+uint32_t(offset);
        bool forward=direct && u.index==23 && !u.cookie && u.len && u.len<=MaxAAC103;
        if(a->position!=rtp || a->forwarding!=forward || (a->decoder && (a->activeSize!=u.cookie ||
           memcmp(a->active,u.data,u.cookie))) || (a->aac && u.index!=23)) {
            resetCodec(a);++r->generation;
        }
        Result status=Invalid;
        if(forward){
            // Only the validated media body, after record processing, cookie
            // selection, flush and clock checks. Never send a transport record.
            memcpy(out->wire+Header103,u.data,u.len);
            out->size=Header103+u.len;out->channels=2;
            a->forwarding=true;
            status=Ready;
        }else if(u.index==23){
            status=stereo(a,u,out);
        }else{
            if(!a->decoder){
                a->decoder=open51(u.data,u.cookie,r->route.channels);
                if(a->decoder){
                    a->activeSize=u.cookie;memcpy(a->active,u.data,u.cookie);
                }
            }
            if(a->decoder){
                Block51 block;
                anchor51(a->decoder,rtp,due);
                status=enqueue51(a->decoder,rtp,u.data+u.cookie,u.len);
                if(status==Ready)status=render51(a->decoder,now,&block);
                if(status==Ready){
                    packet51(out->wire,r->generation,block);
                    out->size=WireBytes;out->channels=Channels;
                }
            }
        }
        if(status==Wait)return Wait;
        pop(a);
        if(status==Invalid){
            resetCodec(a);++r->generation;
            return Invalid;
        }
        a->seeking=a->afterFlush=false;
        a->localStart=false;
        a->markerStart=a->inspected=0;
        a->position=rtp+Frames;
        if(a->hasRtpFloor)a->rtpFloor=uint32_t(a->media)+uint32_t(offset)+Frames;
        if(out->channels==2){
            header103(out->wire,2,r->generation,rtp);
            if(forward){out->wire[4]=3;out->wire[6]=0;}
        }
        out->due=due;out->generation=r->generation;out->timestamp=rtp;
        return Ready;
    }
    return Wait;
}
}
