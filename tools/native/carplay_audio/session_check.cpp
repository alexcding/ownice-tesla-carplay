// SPDX-License-Identifier: GPL-3.0-only
// On-device regression test. All traffic stays on loopback. No media from
// the phone and no installed credentials are read, logged or persisted.
#include "session.h"
#include <arpa/inet.h>
#include <netinet/tcp.h>
#include <sodium.h>
#include <sys/socket.h>
#include <grp.h>
#include <unistd.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
using namespace cp103;
#define CHECK(x) do {if(!(x)){printf("failed line %d\n",__LINE__);return 1;}}while(0)
static void number(plist_t d,const char *k,uint64_t n){plist_dict_set_item(d,k,plist_new_uint(n));}
static void boolean(plist_t d,const char *k,bool b){plist_dict_set_item(d,k,plist_new_bool(b));}
static void bytes(plist_t d,const char *k,const uint8_t *p,size_t n){
    plist_dict_set_item(d,k,plist_new_data((const char *)p,n));
}
static void big(uint8_t *p,uint64_t v,int n){
    while(n){p[--n]=v;v>>=8;}
}
static unsigned seal(uint8_t *dst,bool apap,uint32_t t,unsigned seq,
                     const uint8_t *src,unsigned n,const uint8_t *key,uint8_t payloadType=96){
    uint8_t *h=dst+(apap?4:2),iv[12]={};
    randombytes_buf(iv+4,8);
    if(apap){
        big(h,t,8);big(h+8,48000,4);big(h+12,seq,3);
    }else{
        h[0]=128;h[1]=payloadType;big(h+2,seq,2);big(h+4,t,4);big(h+8,385875968,4);
    }
    uint8_t *body=h+(apap?15:12);
    unsigned long long size=0;
    unsigned off=apap?0:4;
    if(crypto_aead_chacha20poly1305_ietf_encrypt(body,&size,src,n,h+off,12-off,
                                                 nullptr,iv,key))return 0;
    memcpy(body+size,iv+4,8);
    unsigned total=body-dst+size+8;
    big(dst,total,apap?4:2);
    return total;
}
static int connectPeer(plist_t reply,bool v6=false){
    auto answer=plist_array_get_item(plist_dict_get_item(reply,"streams"),0);
    if(!answer || plist_dict_get_uint(answer,"type")!=103 ||
       !plist_dict_get_uint(answer,"audioBufferSize"))return -1;
    if(v6){
        sockaddr_in6 addr{};
        addr.sin6_family=AF_INET6;addr.sin6_addr=in6addr_loopback;
        addr.sin6_port=htons(plist_dict_get_uint(answer,"dataPort"));
        int fd=socket(AF_INET6,SOCK_STREAM|SOCK_CLOEXEC,0);
        if(fd<0 || connect(fd,(sockaddr*)&addr,sizeof addr))return -1;
        return fd;
    }
    int fd=socket(AF_INET,SOCK_STREAM|SOCK_CLOEXEC,0);
    sockaddr_in addr{};
    addr.sin_family=AF_INET;addr.sin_addr.s_addr=htonl(INADDR_LOOPBACK);
    addr.sin_port=htons(plist_dict_get_uint(answer,"dataPort"));
    if(fd<0 || connect(fd,(sockaddr*)&addr,sizeof addr))return -1;
    return fd;
}
static Result next(Receiver *r){
    for(unsigned i=0;i<150;i++){
        auto x=receive(r);
        if(x!=Wait)return x;
        usleep(1000);
    }
    return Wait;
}
#include "bridge_test.inc"
int run_worker();
int main(int argc,char **argv){
    if(argc==1 && !strcmp(argv[0],"./cp103-worker"))return run_worker();
    setvbuf(stdout,nullptr,_IOLBF,0);
    FILE *f=fopen("check.bin","rb"),*aac=fopen("aac.bin","rb");
    CHECK(f && aac && !setgroups(0,nullptr) && !setgid(65534) && !setuid(65534));
    alarm(45);
    uint32_t cn,total;
    uint16_t length[80];
    uint8_t cookie[1024],raw[10000],wire[11000],key[32];
    CHECK(fread(&cn,4,1,f)==1 && cn<=127 && fread(&total,4,1,f)==1 && total<=80);
    CHECK(fread(cookie,1,cn,f)==cn && fread(length,2,total,f)==total);
    Endpoint103 ip{AF_INET,0,{127,0,0,1}};
    Socket103 scoped{};
    scoped.v6.sin6_family=AF_INET6;
    scoped.v6.sin6_addr.s6_addr[0]=0xfe;
    scoped.v6.sin6_addr.s6_addr[1]=0x80;
    scoped.v6.sin6_addr.s6_addr[15]=1;
    Endpoint103 a{},b{};
    CHECK(!endpoint103(&a,&scoped,sizeof scoped.v6));
    scoped.v6.sin6_scope_id=2;
    CHECK(endpoint103(&a,&scoped,sizeof scoped.v6));
    CHECK(socket103(&scoped,&a)==sizeof scoped.v6 && scoped.v6.sin6_scope_id==2);
    scoped.v6.sin6_scope_id=3;
    CHECK(endpoint103(&b,&scoped,sizeof scoped.v6) && !matches103(&a,&b) && !route103(&a,&b));
    CHECK(!route103(&ip,&a));
    uint8_t bytes24[3];
    const int levels[]={0,1,-1,257,-257,8388607,-8388608};
    for(int v:levels){
        pack103(bytes24,v/8388608.0f);CHECK(unpack103(bytes24)==v);
    }
    puts("IPv6 scope and signed 24-bit extrema passed");
    auto *r=create({ip,ip,6,77});
    CHECK(r);
    randombytes_buf(key,sizeof key);
    auto reply=plist_new_dict(),req=plist_new_dict();
    auto features=plist_new_array(),enabled=plist_new_array();
    plist_dict_set_item(req,"features",features);
    plist_dict_set_item(reply,"enabledFeatures",enabled);
    plist_array_append_item(enabled,plist_new_string("hevc"));
    CHECK(info(r,reply)==Pass && !plist_dict_get_item(reply,"mainBufferedInfo") && enable(r,req,reply)==Pass);
    plist_array_append_item(features,plist_new_string("mainBuffered"));
    CHECK(enable(r,req,reply)==Handled && enable(r,req,reply)==Handled && plist_array_get_size(enabled)==2);
    CHECK(info(r,reply)==Handled && info(r,reply)==Pass && plist_dict_get_item(reply,"mainBufferedInfo"));
    auto format=plist_array_get_item(plist_dict_get_item(reply,"audioFormats"),0);
    CHECK(plist_dict_get_uint(format,"audioOutputFormats")==0x400000);
    auto streams=plist_new_array(),s=plist_new_dict();
    plist_dict_set_item(req,"streams",streams);
    plist_array_append_item(streams,s);
    auto call=[&](const char *method,plist_t in,uint64_t at=0){
        plist_free(reply);reply=plist_new_dict();
        char *encoded=nullptr;uint32_t n=0;plist_t parsed=nullptr;
        if(plist_to_bin(in,&encoded,&n) || plist_from_bin(encoded,n,&parsed))return Rejected;
        auto rc=control(r,method,parsed,reply,at);
        plist_free(parsed);sodium_memzero(encoded,n);plist_mem_free(encoded);
        return rc;
    };
    number(s,"type",100);
    CHECK(call("SETUP",req)==Pass);
    number(s,"type",110);CHECK(call("SETUP",req)==Pass);
    number(s,"type",103);number(s,"streamConnectionID",44);number(s,"audioFormatIndex",65);
    number(s,"audioFormat",0);number(s,"spf",1024);boolean(s,"packetFormatAPAP",true);
    bytes(s,"shk",key,32);
    CHECK(call("SETUP",req)==Rejected);
    plist_dict_set_item(s,"audioType",plist_new_string("media"));
    CHECK(call("SETUP",req)==Handled);
    int fd=connectPeer(reply);
    CHECK(fd>=0);
    bytes(s,"shk",key,31);
    CHECK(call("SETUP",req)==Rejected);
    bytes(s,"shk",key,32);
    puts("103 offer, existing HEVC, unrelated streams, SETUP, failed replacement passed");
    auto state=plist_new_dict();
    bytes(state,"magicCookie",cookie,cn);number(state,"magicCookieID",7);
    CHECK(call("SETMAGICCOOKIE",state)==Handled);
    plist_free(state);state=plist_new_dict();
    const uint8_t markerOnly[]={17,1,7,0};
    auto sendMarker=[&](unsigned seq){
        unsigned n=seal(wire,true,0,seq,markerOnly,sizeof markerOnly,key);
        return n && send(fd,wire,n,0)==ssize_t(n) && next(r)==Ready;
    };
    CHECK(sendMarker(0) && active(r) && !queued(r) && takeMarkers(r)==1);
    unsigned packets=0;
    uint32_t base=0xffffc000;
    for(unsigned i=0;i<total;i++){
        const uint8_t prefix[]={2,1,65,8,2,4,0,17,1,7};
        memcpy(raw,prefix,sizeof prefix);
        unsigned k=sizeof prefix;
        if(i%2){raw[k++]=18;raw[k++]=cn;memcpy(raw+k,cookie,cn);k+=cn;}
        raw[k++]=0;
        CHECK(length[i]<=8192 && fread(raw+k,1,length[i],f)==length[i]);
        if(!i){
            CHECK(length[i]==3 && !memcmp(raw+k,"\x80\x00\x00",3));
            unsigned marker=seal(wire,true,base-Frames,0xffffdf,raw,k+3,key);
            CHECK(marker && send(fd,wire,marker,0)==ssize_t(marker));
            CHECK(next(r)==Ready && active(r) && !queued(r));
            continue;
        }
        unsigned n=seal(wire,true,base+packets*Frames,0xffffe0+packets,raw,k+length[i],key);
        CHECK(n>43);
        if(!packets){
            CHECK(send(fd,wire,2,0)==2 && receive(r)==Wait);
            CHECK(send(fd,wire+2,n-2,0)==ssize_t(n-2));
        }else CHECK(send(fd,wire,n,0)==ssize_t(n));
        CHECK(next(r)==Ready);
        packets++;
    }
    fclose(f);
    CHECK(packets>=72 && queued(r)==packets);
    CHECK(sendMarker(0) && queued(r)==packets && takeMarkers(r)==1);
    CHECK(!shutdown(fd,SHUT_WR));
    usleep(5000);
    CHECK(receive(r)==Wait && queued(r)==packets);
    Output o;
    constexpr uint64_t start=1700000000000000000ULL;
    CHECK(output(r,start,&o)==Wait);
    number(state,"mediaTimeScale",48000);
    number(state,"mediaTimeValue",base);
    number(state,"rate",1);
    CHECK(call("SETRATE",state,start)==Handled);
    CHECK(plist_dict_get_uint(reply,"rtpTime")==base && plist_dict_get_uint(reply,"networkTimeSecs")==1700000000);
    CHECK(call("GETANCHOR",state)==Handled && plist_dict_get_uint(reply,"networkTimeTimelineID")==77);
    unsigned peaks=0;uint64_t at=start;
    for(unsigned i=0;i<packets;i++){
        if(i==21){
            number(state,"rate",0);
            CHECK(call("SETRATEANCHORTIME",state)==Handled && output(r,UINT64_MAX,&o)==Wait);
            number(state,"rate",1);number(state,"mediaTimeValue",uint32_t(base+i*Frames));
            at=start+2000000000;
            CHECK(call("SETRATEANCHORTIME",state,at)==Handled);
        }
        auto due=at+uint64_t(i>=21?i-21:i)*Frames*1000000000/SampleRate;
        CHECK(output(r,due-1,&o)==Wait && output(r,due,&o)==Ready);
        CHECK(o.size==WireBytes && !memcmp(o.wire,"CP51",4) && o.timestamp==base+i*Frames);
        for(unsigned j=0;j<Frames*Channels;j++){
            int32_t sample=unpack103(o.wire+16+3*j);
            if(abs(sample)>128)peaks|=1u<<(j%Channels);
        }
    }
    CHECK(peaks==63 && !queued(r));
    CHECK(call("/feedback",state)==Handled);
    printf("TCP APAP %u packets, anchors pause resume timestamp wrap six PCM channels passed\n",packets);
    close(fd);
    // Reject a different type-2 payload and a second marker on the same stream.
    for(unsigned repeat=0;repeat<2;repeat++){
        CHECK(call("SETUP",req)==Handled);
        fd=connectPeer(reply);CHECK(fd>=0);
        const uint8_t prefix[]={2,1,65,18,uint8_t(cn)};
        memcpy(raw,prefix,sizeof prefix);
        memcpy(raw+sizeof prefix,cookie,cn);
        unsigned k=sizeof prefix+cn;
        memcpy(raw+k,"\x00\x80\x00\x00",4);
        for(unsigned i=0;i<=repeat;i++){
            raw[k+3]=repeat?0:1;
            unsigned size=seal(wire,true,i*Frames,i,raw,k+4,key);
            CHECK(size && send(fd,wire,size,0)==ssize_t(size));
            CHECK(next(r)==(i==repeat?Invalid:Ready) && !queued(r));
        }
        CHECK(!active(r) && (retirement(r)&255)==13 && ((retirement(r)>>8)&1)==repeat);
        close(fd);
    }
    puts("APAC leading marker consumed once, repeat and nonempty type 2 rejected");
    number(s,"audioFormatIndex",23);number(s,"audioFormat",0x800000);number(s,"ct",4);
    CHECK(call("SETUP",req)==Handled);
    fd=connectPeer(reply);CHECK(fd>=0);
    auto clear=plist_new_dict();
    for(unsigned i=0;i<10;i++){
        CHECK(call("FLUSHBUFFERED",clear)==Handled);
        CHECK(sendMarker(i) && active(r) && !queued(r));
        unsigned n=seal(wire,true,i*Frames,i,markerOnly+3,1,key);
        CHECK(n && send(fd,wire,n,0)==ssize_t(n) && next(r)==Ready);
        CHECK(takeMarkers(r)==2 && !queued(r));
    }
    plist_free(clear);
    memset(raw,0,8194);
    unsigned large=seal(wire,true,0,0,raw,8194,key);
    CHECK(large && send(fd,wire,large,0)==ssize_t(large) && next(r)==Invalid);
    CHECK(!active(r) && (retirement(r)&255)==14);
    close(fd);
    CHECK(call("SETUP",req)==Handled);
    fd=connectPeer(reply);CHECK(fd>=0);
    unsigned broken=seal(wire,true,0,0,markerOnly,sizeof markerOnly,key);
    wire[broken-9]^=1;
    CHECK(send(fd,wire,broken,0)==ssize_t(broken) && next(r)==Invalid && !active(r));
    CHECK(!takeMarkers(r) && (retirement(r)&255)==5);
    close(fd);
    puts("Empty APAP before audio, queued and 10 flush cycles passed, oversized and invalid markers rejected");
    // Two quick skips on a live control owner. Simulate late pre-flush
    // records crossing the control message, then the new timeline.
    CHECK(call("SETUP",req)==Handled);
    fd=connectPeer(reply);CHECK(fd>=0);
    // This loop alternates one write and one receive, unlike live uploads.
    int immediate=1;
    CHECK(!setsockopt(fd,IPPROTO_TCP,TCP_NODELAY,&immediate,sizeof immediate));
    rewind(aac);
    uint16_t markLen;
    raw[0]=0;
    CHECK(fread(&markLen,2,1,aac)==1 && markLen<=1536 && fread(raw+1,1,markLen,aac)==markLen);
    unsigned seq=0;
    auto enqueue=[&](uint32_t at,unsigned payload=0){
        unsigned size=seal(wire,true,at,seq++,raw,(payload?payload:markLen)+1,key);
        return size && send(fd,wire,size,0)==ssize_t(size) && next(r)==Ready;
    };
    auto blank=plist_new_dict();
    constexpr uint32_t far=700*SampleRate;
    // Fill both limits exactly, including a near-anchor run and a new
    // media origin that must not advance until the third sequential unit.
    memset(raw+1+markLen,0,sizeof raw-1-markLen);
    for(unsigned skip=0;skip<4;skip++){
        CHECK(call("FLUSHBUFFERED",blank)==Handled);
        number(state,"rate",1);
        number(state,"mediaTimeValue",0);
        CHECK(call("SETRATE",state,start)==Handled);
        unsigned old=skip==0?3:skip==1?2347:skip==2?5625:512;
        unsigned bytes=skip<2?markLen:skip==2?256:8192;
        for(unsigned i=0;i<old;i++){
            CHECK(enqueue(far+i*Frames,bytes));
            if(i+1==old/2)printf("Halfway through %u packets\n",old);
        }
        CHECK(queued(r)==old);
        CHECK(output(r,start,&o,true)==Wait && o.due>=start+600000000000ULL);
        CHECK(!takeSkip(r));
        CHECK(sendMarker(seq));
        bool rebase=skip==3;
        uint32_t origin=rebase?far*2:0;
        CHECK(enqueue(origin) && enqueue(origin+Frames));
        if(rebase)CHECK(output(r,start,&o,true)==Wait && !takeSkip(r));
        CHECK(enqueue(origin+2*Frames));
        CHECK(output(r,start,&o,true)==Ready && o.timestamp==0 && o.due==start);
        CHECK(takeSkip(r)==(rebase?0x4000:0x2000) && queued(r)==2 && o.size==Header103+markLen);
        CHECK(!memcmp(o.wire+Header103,raw+1,markLen));
        printf("Recovered past %u stale packets of %u bytes\n",old,bytes);
    }
    CHECK(call("FLUSHBUFFERED",blank)==Handled && sendMarker(seq));
    CHECK(call("SETRATE",state,start)==Handled);
    CHECK(enqueue(far) && enqueue(far+Frames));
    CHECK(output(r,start,&o,true)==Wait && !takeSkip(r));
    CHECK(enqueue(far+2*Frames));
    CHECK(output(r,start,&o,true)==Ready && o.timestamp==0 && takeSkip(r)==0x4000);
    CHECK(output(r,start,&o,true)==Wait);
    CHECK(output(r,start+uint64_t(Frames)*1000000000/SampleRate,&o,true)==Ready && o.timestamp==Frames);
    CHECK(call("FLUSHBUFFERED",blank)==Handled && sendMarker(seq));
    number(state,"networkTimeSecs",start/1000000000+700);
    number(state,"networkTimeFrac",0);
    CHECK(call("SETRATE",state,start)==Handled && enqueue(0));
    CHECK(output(r,start,&o,true)==Ready && takeSkip(r)==0x1000);
    plist_dict_remove_item(state,"networkTimeSecs");
    plist_dict_remove_item(state,"networkTimeFrac");
    CHECK(call("FLUSHBUFFERED",blank)==Handled && sendMarker(seq));
    CHECK(call("SETRATE",state,start)==Handled);
    for(unsigned i=0;i<3;i++)CHECK(enqueue(SampleRate+i*Frames));
    CHECK(output(r,start,&o,true)==Wait && !takeSkip(r));
    CHECK(output(r,start+1000000000,&o,true)==Ready && o.timestamp==SampleRate);
    plist_free(blank);close(fd);
    puts("Double skip, 2350 units, full 5625 units and 4 MiB, future clock and media recovery, valid delay preserved passed");
    // Replay repeated track changes on one owner, including a header-only
    // record before any audio and a second one crossing the pause.
    for(unsigned cycle=0;cycle<12;cycle++){
        bool apap=cycle%2;
        boolean(s,"packetFormatAPAP",apap);
        CHECK(call("SETUP",req)==Handled);
        fd=connectPeer(reply);CHECK(fd>=0);
        unsigned header=apap?43:38;
        unsigned n=seal(wire,apap,0,0,raw,0,key);
        CHECK(n==header && send(fd,wire,n,0)==ssize_t(n) && next(r)==Ready);
        CHECK(!queued(r) && takeSkip(r)==0x0800);
        rewind(aac);
        for(unsigned i=0;i<5;i++){
            uint16_t len;
            raw[0]=0;
            CHECK(fread(&len,2,1,aac)==1 && len<8192 && fread(raw+1,1,len,aac)==len);
            n=seal(wire,apap,i*Frames,apap?0x10000+i:i,raw+(apap?0:1),len+apap,key,
                   cycle%3==0?96:cycle%3==1?97:224);
            CHECK(n && send(fd,wire,n,0)==ssize_t(n) && next(r)==Ready);
        }
        number(state,"rate",1);number(state,"mediaTimeValue",0);
        CHECK(call("SETRATE",state,start)==Handled);
        CHECK(output(r,start,&o)==Ready && o.size==Stereo103 && !o.timestamp);
        number(state,"rate",0);
        CHECK(call("SETRATEANCHORTIME",state)==Handled);
        auto drop=plist_new_dict();
        number(drop,"flushUntilSeq",0x1000000);
        CHECK(call("FLUSHBUFFERED",drop)==Rejected && queued(r)==4);
        if(!apap){
            number(drop,"flushUntilSeq",0x600001);
            CHECK(call("FLUSHBUFFERED",drop)==Rejected && queued(r)==4);
        }
        number(drop,"flushUntilSeq",apap?0x10001:1);
        CHECK(call("FLUSHBUFFERED",drop)==Handled && queued(r)==3);
        CHECK(!takeSkip(r));
        plist_free(drop);
        n=seal(wire,apap,0,0,raw,0,key);
        CHECK(send(fd,wire,n,0)==ssize_t(n) && next(r)==Ready && queued(r)==3);
        CHECK(takeSkip(r)==0x0800);
        number(state,"rate",1);number(state,"mediaTimeValue",2*Frames);
        CHECK(call("SETRATE",state,start)==Handled);
        unsigned signal=0;
        for(unsigned i=2;i<5;i++){
            // Walk the playback clock. A single infinitely late tick
            // cannot drain a newly paced stereo run.
            uint64_t due=start+uint64_t(i-2)*Frames*1000000000/SampleRate;
            CHECK(output(r,due-1,&o)==Wait);
            CHECK(output(r,due,&o)==Ready && o.due==due && o.timestamp==i*Frames);
            CHECK(o.size==Stereo103 && o.channels==2 && o.wire[6]==24);
            for(unsigned j=Header103;j<o.size;j++)signal|=o.wire[j];
        }
        CHECK(signal && !queued(r));
        wire[n-9]^=1;
        CHECK(send(fd,wire,n,0)==ssize_t(n) && next(r)==Invalid && !active(r));
        CHECK((retirement(r)&255)==5);
        close(fd);
    }
    puts("12 replacements, RTP 16-bit sequence independent of PT/marker, APAP 24-bit, PCM resume and invalid tag rejection passed");
    boolean(s,"packetFormatAPAP",false);
    // Play, two skips while the next upload is pending, then a long
    // empty period. Preserve the authenticated owner and pace new data.
    {
        CHECK(call("SETUP",req)==Handled);
        fd=connectPeer(reply);CHECK(fd>=0);
        auto skip=plist_new_dict(),rate=plist_new_dict();
        number(rate,"rate",1);number(rate,"rtpTime",222222);
        CHECK(call("SETRATE",rate,start)==Handled);
        for(unsigned k=0;k<2;k++){
            number(skip,"flushUntilTS",k?0xfffffc00u:333333u);
            CHECK(call("FLUSHBUFFERED",skip,start+k)==Handled);
            unsigned n=seal(wire,false,0,0,raw,0,key);
            CHECK(n && send(fd,wire,n,0)==ssize_t(n) && next(r)==Ready);
        }
        CHECK(call("GETANCHOR",rate)==Handled && plist_dict_get_uint(reply,"rtpTime")==0xfffffc00u);
        CHECK(call("/feedback",rate)==Handled);
        auto note=plist_array_get_item(plist_dict_get_item(reply,"streams"),0);
        CHECK(plist_dict_get_uint(note,"sampleTime")==0xfffffc00u);
        CHECK(waitState(r)==3 && output(r,start+29000000000ULL,&o)==Wait);
        rewind(aac);
        for(unsigned i=0;i<3;i++){
            uint16_t len;
            CHECK(fread(&len,2,1,aac)==1 && len<8192 && fread(raw,1,len,aac)==len);
            unsigned n=seal(wire,false,0xfffffc00u+i*Frames,i,raw,len,key);
            CHECK(n && send(fd,wire,n,0)==ssize_t(n) && next(r)==Ready);
        }
        uint64_t resumed=start+30000000000ULL;
        CHECK(output(r,resumed,&o)==Ready && o.due==resumed && o.timestamp==0xfffffc00u);
        CHECK(output(r,resumed,&o)==Wait && o.due>resumed);
        plist_dict_remove_item(rate,"rtpTime");
        number(rate,"rate",0);
        CHECK(call("SETRATEANCHORTIME",rate,resumed)==Handled);
        CHECK(plist_dict_get_item(reply,"rtpTime") && !plist_dict_get_uint(reply,"rtpTime"));
        CHECK(output(r,UINT64_MAX,&o)==Wait);
        number(rate,"rate",1);
        CHECK(call("SETRATE",rate,resumed)==Handled && output(r,resumed,&o)==Ready && !o.timestamp);
        number(skip,"streamConnectionID",45);
        CHECK(call("FLUSHBUFFERED",skip)==Rejected && queued(r)==1);
        number(req,"streamID",45);
        CHECK(call("TEARDOWN",req)==Rejected && active(r));
        plist_dict_remove_item(req,"streamID");
        CHECK(call("TEARDOWN",req)==Handled && !active(r));
        close(fd);plist_free(skip);plist_free(rate);
        puts("Two skips, 30s input gap, no-rate restart, paused resume, stale controls and wrap passed");
    }
    // Control can arrive before TCP or after the next song was preloaded.
    // Preserve explicit future starts across a matching prefix flush.
    {
        CHECK(call("SETUP",req)==Handled);
        fd=connectPeer(reply);CHECK(fd>=0);
        CHECK(!setsockopt(fd,IPPROTO_TCP,TCP_NODELAY,&immediate,sizeof immediate));
        rewind(aac);
        uint16_t len;
        CHECK(fread(&len,2,1,aac)==1 && len<=8192 && fread(raw,1,len,aac)==len);
        unsigned sequence=0;
        auto sendUnit=[&](uint32_t at){
            unsigned size=seal(wire,false,at,sequence++,raw,len,key);
            return size && send(fd,wire,size,0)==ssize_t(size) && next(r)==Ready;
        };
        auto rate=plist_new_dict(),cut=plist_new_dict();
        number(rate,"rate",1);number(rate,"rtpTime",0);
        CHECK(call("SETRATE",rate,start)==Handled);
        CHECK(sendUnit(0) && sendUnit(Frames));
        uint64_t late=start+350000000;
        CHECK(output(r,late,&o)==Ready && o.due==late);
        CHECK(output(r,late,&o)==Wait && o.due==late+uint64_t(Frames)*1000000000/SampleRate);
        constexpr uint32_t track=8*SampleRate;
        for(unsigned i=0;i<706;i++)CHECK(sendUnit(track+i*Frames));
        number(cut,"flushUntilTS",track);
        CHECK(call("FLUSHBUFFERED",cut,late)==Handled && queued(r)==706);
        CHECK(call("GETANCHOR",rate)==Handled && plist_dict_get_uint(reply,"rtpTime")==track);
        CHECK(intakeBudget(r)==16 && output(r,late,&o)==Ready && o.timestamp==track);
        CHECK(intakeBudget(r)==1);
        number(rate,"rate",0);
        CHECK(call("SETRATEANCHORTIME",rate,late)==Handled);
        number(cut,"flushUntilTS",track+4*Frames);
        CHECK(call("FLUSHBUFFERED",cut,late)==Handled && output(r,late,&o)==Wait);
        CHECK(call("/feedback",rate)==Handled);
        auto note=plist_array_get_item(plist_dict_get_item(reply,"streams"),0);
        CHECK(plist_dict_get_uint(note,"sampleTime")==track+4*Frames);
        number(rate,"rate",1);number(rate,"rtpTime",track+4*Frames);
        number(rate,"networkTimeSecs",start/1000000000+1);number(rate,"networkTimeFrac",0);
        CHECK(call("SETRATE",rate,late)==Handled && call("FLUSHBUFFERED",cut,late)==Handled);
        CHECK(output(r,late,&o)==Wait && o.due==start+1000000000);
        CHECK(output(r,o.due,&o)==Ready && o.timestamp==track+4*Frames);
        CHECK(intakeBudget(r)==16);
        close(fd);plist_free(rate);plist_free(cut);
        puts("Late first packet, preloaded skip, paused cutoff, paced fill and explicit deadline passed");
    }
    // Preloaded skips can fall inside a compressed unit. Exercise the
    // actual RTP prefix path, including wrap and a rate that arrived first.
    const unsigned offsets[]={1u,313u,1023u};
    for(unsigned offset : offsets){
        for(int scheduled=0;scheduled<2;scheduled++){
            CHECK(call("SETUP",req)==Handled);
            fd=connectPeer(reply);CHECK(fd>=0);
            auto rate=plist_new_dict(),cut=plist_new_dict();
            uint32_t first=offset==313?0xfffffe00u:8*SampleRate;
            number(rate,"rate",1);number(rate,"rtpTime",first-8*SampleRate);
            CHECK(call("SETRATE",rate,start)==Handled);
            rewind(aac);
            for(unsigned i=0;i<2;i++){
                uint16_t len;
                CHECK(fread(&len,2,1,aac)==1 && len<=8192 && fread(raw,1,len,aac)==len);
                unsigned n=seal(wire,false,first+i*Frames,i,raw,len,key);
                CHECK(n && send(fd,wire,n,0)==ssize_t(n) && next(r)==Ready);
            }
            uint64_t now=start+100000000;
            if(scheduled){
                number(rate,"rtpTime",first+offset);
                number(rate,"networkTimeSecs",start/1000000000+1);
                number(rate,"networkTimeFrac",0);
                CHECK(call("SETRATE",rate,now)==Handled);
            }
            number(cut,"flushUntilTS",first+offset);
            CHECK(call("FLUSHBUFFERED",cut,now)==Handled && queued(r)==1);
            uint64_t due=(scheduled?start+1000000000:now)+uint64_t(Frames-offset)*1000000000/SampleRate;
            CHECK(output(r,due-1,&o)==Wait && o.due==due);
            CHECK(output(r,due,&o)==Ready && o.timestamp==first+Frames && o.due==due);
            close(fd);plist_free(rate);plist_free(cut);
        }
    }
    puts("Preloaded RTP cuts 1, 313, 1023, wrap and scheduled starts passed");
    // Live first skip: a new timestamp prefix and marker raced SETRATE.
    // Test both orderings, both clocks, and a legitimate shorter delay.
    for(unsigned scenario=0;scenario<4;scenario++){
        CHECK(call("SETUP",req)==Handled);
        fd=connectPeer(reply);CHECK(fd>=0);
        auto cut=plist_new_dict(),play=plist_new_dict();
        number(play,"rate",1);number(play,"rtpTime",0);
        CHECK(call("SETRATE",play,start)==Handled);
        number(cut,"flushUntilTS",0);
        CHECK(call("FLUSHBUFFERED",cut)==Handled && takeSkip(r)==0x8000);
        uint32_t gap=scenario==2?0:scenario==3?SampleRate:9*SampleRate;
        if(scenario==2){
            number(play,"networkTimeSecs",start/1000000000+9);
            number(play,"networkTimeFrac",0);
        }
        if(scenario!=1)CHECK(call("SETRATE",play,start)==Handled);
        unsigned n=seal(wire,false,0,0,raw,0,key);
        CHECK(send(fd,wire,n,0)==ssize_t(n) && next(r)==Ready);
        CHECK(takeSkip(r)==(scenario==2?0x1800u:0x0800u));
        rewind(aac);
        for(unsigned i=0;i<3;i++){
            uint16_t len;
            CHECK(fread(&len,2,1,aac)==1 && len<=8192 && fread(raw,1,len,aac)==len);
            n=seal(wire,false,gap+i*Frames,i,raw,len,key);
            CHECK(send(fd,wire,n,0)==ssize_t(n) && next(r)==Ready);
            if(i<2 || scenario==1)CHECK(output(r,start,&o)==Wait && !takeSkip(r));
        }
        if(scenario==1)CHECK(call("SETRATE",play,start)==Handled);
        uint64_t due=start+(scenario==2?400000000ULL:scenario==3?1000000000ULL:0);
        if(due>start)CHECK(output(r,due-1,&o)==Wait);
        CHECK(output(r,due,&o)==Ready && o.size==Stereo103 && o.due==due);
        CHECK(takeSkip(r)==(scenario<2?0x4000u:0u));
        close(fd);plist_free(play);plist_free(cut);
    }
    puts("Stereo 9s gap before/after rate, future clock and valid 1s delay passed");
    CHECK(call("SETUP",req)==Handled);
    fd=connectPeer(reply);CHECK(fd>=0);
    // Real AAC access units, a separate RTP clock and non-aligned seeks.
    // Verify timing around wrap, no early output and byte-exact forwarding.
    const unsigned cuts[]={1u,313u,1023u};
    for(unsigned cut:cuts){
        auto clearQueue=plist_new_dict();
        CHECK(call("FLUSHBUFFERED",clearQueue)==Handled);
        plist_free(clearQueue);
        rewind(aac);
        uint16_t len=0;
        for(unsigned i=0;i<2;i++){
            CHECK(fread(&len,2,1,aac)==1 && len<=8192 && fread(raw,1,len,aac)==len);
            unsigned packet=seal(wire,false,0xfffffe00u+i*Frames,cut*2+i,raw,len,key);
            CHECK(packet && send(fd,wire,packet,0)==ssize_t(packet) && next(r)==Ready);
        }
        number(state,"mediaTimeValue",0xfffffe00ULL+cut);
        number(state,"rtpTime",37);
        CHECK(call("SETRATE",state,start)==Handled);
        uint64_t due=start+uint64_t(Frames-cut)*1000000000/SampleRate;
        CHECK(output(r,due-1,&o,true)==Wait && active(r) && queued(r)==1);
        CHECK(waitState(r)==1 && takeSkip(r)==Frames-cut && !takeSkip(r));
        CHECK(output(r,due,&o,true)==Ready && o.due==due && o.timestamp==37+Frames-cut);
        CHECK(o.size==Header103+len && !memcmp(o.wire+Header103,raw,len) && waitState(r)==3);
    }
    puts("AAC skip at samples 1, 313 and 1023 with timestamp wrap, timing and byte identity passed");
    plist_dict_remove_item(state,"rtpTime");
    close(fd);
    CHECK(call("SETUP",req)==Handled);
    fd=connectPeer(reply);CHECK(fd>=0);
    rewind(aac);
    unsigned n=0;
    for(unsigned i=0;i<5;i++){
        uint16_t len;
        CHECK(fread(&len,2,1,aac)==1 && len<=8192 && fread(raw,1,len,aac)==len);
        n=seal(wire,false,i*Frames,i,raw,len,key);
        CHECK(n && send(fd,wire,n,0)==ssize_t(n) && next(r)==Ready);
    }
    fclose(aac);
    auto flush=plist_new_dict();
    number(flush,"flushUntilSeq",0);
    CHECK(call("FLUSHBUFFERED",flush)==Handled && queued(r)==4);
    number(state,"mediaTimeValue",Frames);
    CHECK(call("SETRATE",state,start)==Handled);
    unsigned peak=0;
    for(unsigned i=0;i<4;i++){
        uint64_t due=start+uint64_t(i)*Frames*1000000000/SampleRate;
        CHECK(output(r,due-1,&o)==Wait && output(r,due,&o)==Ready && o.due==due);
        CHECK(o.channels==2 && o.size==Stereo103 && o.wire[5]==2 && o.wire[6]==24);
        for(unsigned j=16;j<o.size;j+=3)peak|=o.wire[j];
    }
    CHECK(peak);
    puts("AAC-LC 48 kHz TCP stereo PCM and bounded flush passed");
    n=seal(wire,false,5*Frames,5,raw,n-38,key);
    wire[n-10]^=1;
    CHECK(send(fd,wire,n,0)==ssize_t(n) && next(r)==Invalid && !queued(r));
    CHECK((retirement(r)&255)==5);
    close(fd);
    CHECK(call("SETUP",req)==Handled);
    fd=connectPeer(reply);CHECK(fd>=0);
    CHECK(call("TEARDOWN",req)==Handled && receive(r)==Invalid);
    close(fd);
    CHECK(bridgeTest(req,s,state,key,true)==0);
    CHECK(bridgeTest(req,s,state,key,false)==0);
    plist_free(req);plist_free(reply);plist_free(state);plist_free(flush);
    destroy(r);sodium_memzero(key,sizeof key);
    puts("bad authentication tag rejected, new session and teardown passed");
}
