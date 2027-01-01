// SPDX-License-Identifier: GPL-3.0-only
#include "bridge.h"
#include <sys/wait.h>
#include <time.h>

static int bridgeTest(plist_t req,plist_t stream,plist_t state,const uint8_t *key,bool pcm){
    int pair[2];
    CHECK(socketpair(AF_UNIX,SOCK_SEQPACKET|SOCK_CLOEXEC,0,pair)==0);
    pid_t pid=fork();
    CHECK(pid>=0);
    if(!pid){
        if(dup2(pair[1],0)<0)_exit(110);
        close(pair[0]);close(pair[1]);
        setenv("LD_LIBRARY_PATH",".:/usr/z-loader/lib",1);
        execl("./bridge-check","bridge-check",pcm?"stereo":"passthrough",(char*)nullptr);
        _exit(111);
    }
    close(pair[1]);
    static struct {Request103 h;char body[ControlLimit];} tx;
    static struct {Reply103 h;uint8_t body[ControlLimit];} rx;
    auto call=[&](const char *method,plist_t q,plist_t base=nullptr){
        if(strlen(method)>=sizeof tx.h.method)return -1;
        tx.h={};strcpy(tx.h.method,method);
        char *p=nullptr;
        if(q){
            if(plist_to_bin(q,&p,&tx.h.requestBytes) || tx.h.requestBytes>ControlLimit)return -1;
            memcpy(tx.body,p,tx.h.requestBytes);
            sodium_memzero(p,tx.h.requestBytes);plist_mem_free(p);
        }
        if(base){
            if(plist_to_bin(base,&p,&tx.h.responseBytes) ||
               tx.h.responseBytes>ControlLimit-tx.h.requestBytes)return -1;
            memcpy(tx.body+tx.h.requestBytes,p,tx.h.responseBytes);
            plist_mem_free(p);
        }
        size_t size=sizeof tx.h+tx.h.requestBytes+tx.h.responseBytes;
        ssize_t sent=send(pair[0],&tx,size,MSG_NOSIGNAL);
        sodium_memzero(&tx,size);
        if(sent!=ssize_t(size))return -1;
        ssize_t n=recv(pair[0],&rx,sizeof rx,MSG_TRUNC);
        if(n<ssize_t(sizeof rx.h)||n>ssize_t(sizeof rx)||n!=ssize_t(sizeof rx.h+rx.h.count))return -1;
        return rx.h.status;
    };
    auto empty=plist_new_dict();
    CHECK(call("GET /info",empty)==0);
    CHECK(call("POST /command",empty)==0 && call("OPTIONS",empty)==0);
    CHECK(call("POST /info-other",empty)==0);
    auto setup=plist_new_dict();
    plist_dict_set_item(setup,"features",plist_copy(plist_dict_get_item(req,"features")));
    auto base=plist_new_dict(),flags=plist_new_array();
    plist_dict_set_item(base,"enabledFeatures",flags);
    plist_array_append_item(flags,plist_new_string("hevc"));
    plist_array_append_item(flags,plist_new_string("viewAreas"));
    CHECK(call("SETUP",setup,base)==1);
    plist_t reply=nullptr;
    CHECK(!plist_from_bin((char*)rx.body,rx.h.count,&reply));
    flags=plist_dict_get_item(reply,"enabledFeatures");
    CHECK(plist_array_get_size(flags)==3);
    const char *expectedFlags[]={"hevc","viewAreas","mainBuffered"};
    for(unsigned i=0;i<3;i++){
        uint64_t len;
        const char *v=plist_get_string_ptr(plist_array_get_item(flags,i),&len);
        CHECK(v && len==strlen(expectedFlags[i]) && !memcmp(v,expectedFlags[i],len));
    }
    plist_free(reply);reply=nullptr;plist_free(base);
    base=plist_new_dict();
    plist_dict_set_item(base,"hevcInfo",plist_new_dict());
    CHECK(call("GET /info?x=1",empty,base)==1);
    CHECK(!plist_from_bin((char*)rx.body,rx.h.count,&reply));
    CHECK(plist_dict_get_item(reply,"hevcInfo") && plist_dict_get_item(reply,"mainBufferedInfo"));
    plist_free(reply);reply=nullptr;plist_free(base);
    puts("RTSP pass-through, HEVC and viewAreas merge passed");
    plist_dict_remove_item(stream,"streamConnectionID");
    boolean(stream,"supportsDynamicStreamID",true);
    if(pcm){
        // One TCP stream, no re-SETUP between tracks. Alternate ordering
        // of rate/flush and include timestamp and sequence wrap.
        CHECK(call("SETUP",req)==1 && !plist_from_bin((char*)rx.body,rx.h.count,&reply));
        auto sid=plist_dict_get_uint(plist_array_get_item(plist_dict_get_item(reply,"streams"),0),"streamID");
        int audio=connectPeer(reply,true);
        CHECK(audio>=0 && sid);
        plist_free(reply);
        auto rate=plist_new_dict(),cut=plist_new_dict();
        number(rate,"streamID",sid);
        number(cut,"streamID",sid);
        if(getenv("OWNICE_CHECK_DISCARD")){
            CHECK(rx.h.generation==1);
            number(rate,"rate",1);number(rate,"rtpTime",48000);
            CHECK(call("SETRATE",rate)==1);
            CHECK(call("SETRATE",rate)==1 && !rx.h.generation);
            CHECK(call("POST /rateandanchortime",rate)==1 && !rx.h.generation);
            CHECK(call("SETUP",setup)==1 && !rx.h.generation);
            auto range=plist_new_dict();
            number(range,"flushFromTS",96000);number(range,"flushUntilTS",97024);
            CHECK(call("FLUSHBUFFERED",range)==1 && !rx.h.generation);
            plist_free(range);
            number(rate,"rtpTime",96000);
            CHECK(call("SETRATE",rate)==1 && rx.h.generation==1);
            number(rate,"rate",0);
            CHECK(call("SETRATE",rate)==1 && rx.h.generation==1);
            puts("Display queue preserved on repeated rate, proposal and unrelated flush, cleared on seek and pause");
        }
        FILE *data=fopen("aac.bin","rb");CHECK(data);
        uint8_t raw[8192],packet[8300];
        uint32_t generation=0;
        for(unsigned k=0;k<51;k++){
            if(k==6){
                // Keep control connected across a partial media teardown.
                // The next setup gets a fresh identity. Delayed controls
                // from the old stream must not stop the replacement.
                CHECK(call("TEARDOWN",req)==1);
                close(audio);
                CHECK(call("SETUP",setup)==1);
                CHECK(call("GET /info?x=1",empty)==1);
                CHECK(call("SETUP",req)==1 && !plist_from_bin((char*)rx.body,rx.h.count,&reply));
                auto fresh=plist_dict_get_uint(plist_array_get_item(plist_dict_get_item(reply,"streams"),0),"streamID");
                CHECK(fresh && fresh!=sid);
                audio=connectPeer(reply,true);
                CHECK(audio>=0);
                plist_free(reply);
                number(req,"streamID",sid);
                CHECK(call("TEARDOWN",req)==-1);
                plist_dict_remove_item(req,"streamID");
                CHECK(call("FLUSHBUFFERED",cut)==-1);
                number(rate,"streamID",fresh);
                number(cut,"streamID",fresh);
                puts("Media teardown, re-offer, IPv6 reconnect and stale skip rejection passed");
            }
            uint32_t first=k==0?0xfffff800u:(k%2?400000u:10000u)+k*8192;
            number(rate,"rate",0);
            CHECK(call("SETRATEANCHORTIME",rate)==1);
            number(cut,"flushUntilTS",first);
            if(k%2)number(cut,"flushUntilSeq",0x600001);
            else plist_dict_remove_item(cut,"flushUntilSeq");
            CHECK(call("FLUSHBUFFERED",cut)==1);
            if(k%3==0)CHECK(call("FLUSHBUFFERED",cut)==1);
            rewind(data);
            for(unsigned i=0;i<5;i++){
                uint16_t len;
                CHECK(fread(&len,2,1,data)==1 && len<=sizeof raw && fread(raw,1,len,data)==len);
                // A late old unit must not update the sequence, even after
                // the first new unit has arrived. Keep the cutoff itself.
                if(i<2){
                    unsigned n=seal(packet,false,first-Frames,99,raw,len,key);
                    CHECK(n && send(audio,packet,n,0)==ssize_t(n));
                }
                unsigned n=seal(packet,false,first+i*Frames,(65534+i)&65535,raw,len,key,
                                i==0?224:96+k%2);
                CHECK(n && send(audio,packet,n,0)==ssize_t(n));
            }
            usleep(25000);
            CHECK(call("read-output",nullptr)==0);
            number(rate,"rate",1);
            number(rate,"rtpTime",first);
            CHECK(call("SETRATE",rate)==1);
            unsigned peak=0,low=0;
            for(unsigned i=0;i<5;i++){
                int rc=0;
                for(unsigned tries=0;tries<300 && !rc;tries++){
                    rc=call("read-output",nullptr);
                    if(!rc)usleep(1000);
                }
                CHECK(rc==1 && rx.h.timestamp==first+i*Frames && rx.h.count==Stereo103);
                CHECK(rx.h.channels==2 && rx.body[6]==24 && rx.body[7]==48);
                if(!i){CHECK(!k || generation!=rx.h.generation);generation=rx.h.generation;}
                CHECK(generation==rx.h.generation);
                for(unsigned j=Header103;j<rx.h.count;j+=3){
                    peak|=rx.body[j+2];low|=rx.body[j];
                }
            }
            CHECK(peak && low);
        }
        CHECK(call("TEARDOWN",req)==1);
        fclose(data);close(audio);close(pair[0]);
        int status;
        CHECK(waitpid(pid,&status,0)==pid && WIFEXITED(status) && WEXITSTATUS(status)==0);
        plist_free(rate);plist_free(cut);plist_free(setup);plist_free(empty);
        puts("50 switches across 51 tracks, 255 stereo 24-bit 48 kHz PCM blocks with low bytes, late arrivals and wrap passed");
        return 0;
    }
    // Reproduce the stereo pause sequence on one control owner. Include
    // repeated flushes and a short read at every media boundary. Verify
    // that later setups deliver exact AAC bytes without a trial marker.
    auto pause=plist_new_dict(),clearStereo=plist_new_dict();
    number(pause,"mediaTimeScale",48000);
    number(pause,"mediaTimeValue",0);
    for(unsigned cycle=0;cycle<10;cycle++){
        CHECK(call("SETUP",req)==1);
        reply=nullptr;
        CHECK(!plist_from_bin((char*)rx.body,rx.h.count,&reply));
        auto sid=plist_dict_get_uint(plist_array_get_item(plist_dict_get_item(reply,"streams"),0),"streamID");
        CHECK(sid);
        int audio=connectPeer(reply,true);
        plist_free(reply);reply=nullptr;
        CHECK(audio>=0);
        number(clearStereo,"streamID",sid);
        number(pause,"streamID",sid);
        number(pause,"rate",1);
        FILE *data=fopen("aac.bin","rb");CHECK(data);
        uint8_t raw[8192],record[8300];
        for(unsigned i=0;i<5;i++){
            uint16_t len;
            CHECK(fread(&len,2,1,data)==1 && len<=sizeof raw && fread(raw,1,len,data)==len);
            unsigned bytes=seal(record,false,i*Frames,i,raw,len,key);
            CHECK(bytes && send(audio,record,bytes,0)==ssize_t(bytes));
        }
        rewind(data);
        CHECK(call("SETRATE",pause)==1);
        int nonzero=0;
        for(unsigned i=0;i<5;i++){
            int rc=0;
            for(unsigned attempt=0;attempt<250 && !rc;attempt++){
                rc=call("read-output",nullptr);
                if(!rc)usleep(1000);
            }
            CHECK(rc==1 && rx.h.channels==2 && rx.h.timestamp==i*Frames);
            uint16_t len;
            CHECK(fread(&len,2,1,data)==1 && len<=sizeof raw && fread(raw,1,len,data)==len);
            if(!i)printf("stereo cycle %u version %u bytes %u expected %u\n",cycle,rx.body[4],rx.h.count,Header103+len);
            CHECK(aac103(rx.body,rx.h.count) && rx.h.count==Header103+len &&
                  !memcmp(rx.body+Header103,raw,len));
            for(unsigned j=Header103;j<rx.h.count;j++)nonzero|=rx.body[j];
        }
        fclose(data);
        CHECK(nonzero);
        number(pause,"rate",0);
        CHECK(call("SETRATEANCHORTIME",pause)==1);
        CHECK(call("FLUSHBUFFERED",clearStereo)==1);
        if(cycle%2)CHECK(call("FLUSHBUFFERED",clearStereo)==1);
        CHECK(send(audio,record,1,0)==1);
        close(audio);
        usleep(80000);
        CHECK(call("read-output",nullptr)==0);
    }
    plist_free(pause);plist_free(clearStereo);
    puts("50 byte-matched AAC units with passthrough enabled by default passed");
    puts("10 AAC play/pause cycles with flush, short close and same control owner passed");
    number(stream,"audioFormatIndex",65);number(stream,"audioFormat",0);
    plist_dict_remove_item(stream,"ct");
    boolean(stream,"packetFormatAPAP",true);
    CHECK(call("SETUP",req)==1);
    CHECK(plist_from_bin((char *)rx.body,rx.h.count,&reply)==0);
    uint64_t id=plist_dict_get_uint(plist_array_get_item(plist_dict_get_item(reply,"streams"),0),"streamID");
    CHECK(id);
    int fd=connectPeer(reply,true);
    CHECK(fd>=0);plist_free(reply);
    // A phone may close mid-record after flushing. Reject the fragment
    // and require a new media SETUP on the original control connection.
    auto clear=plist_new_dict();
    number(clear,"streamID",id);
    CHECK(call("FLUSHBUFFERED",clear)==1);
    plist_free(clear);
    CHECK(send(fd,"xx",2,0)==2);
    close(fd);
    usleep(100000);
    CHECK(call("read-output",nullptr)==0);
    CHECK(call("SETUP",req)==1);
    reply=nullptr;
    CHECK(plist_from_bin((char *)rx.body,rx.h.count,&reply)==0);
    id=plist_dict_get_uint(plist_array_get_item(plist_dict_get_item(reply,"streams"),0),"streamID");
    CHECK(id);
    fd=connectPeer(reply,true);
    CHECK(fd>=0);plist_free(reply);
    puts("Flush, incomplete media disconnect and fresh SETUP on same owner passed");
    number(stream,"streamID",id+1);
    CHECK(call("TEARDOWN",req)==-1);
    number(stream,"streamID",id);
    number(state,"streamID",id);
    FILE *f=fopen("check.bin","rb");
    uint32_t cn,count;
    uint16_t lengths[80];
    uint8_t payload[10000]={2,1,65,18},wire[11000];
    CHECK(f && fread(&cn,4,1,f)==1 && fread(&count,4,1,f)==1 && cn<128 && count<=80);
    payload[4]=cn;
    CHECK(fread(payload+5,1,cn,f)==cn && fread(lengths,2,count,f)==count);
    unsigned sent=0;
    const uint8_t markerOnly[]={0};
    unsigned markerBytes=seal(wire,true,0,0,markerOnly,1,key);
    CHECK(markerBytes && send(fd,wire,markerBytes,0)==ssize_t(markerBytes));
    for(unsigned i=0;i<count;i++){
        CHECK(lengths[i]<=8192 && fread(payload+6+cn,1,lengths[i],f)==lengths[i]);
        if(!i)CHECK(lengths[i]==3 && !memcmp(payload+6+cn,"\x80\x00\x00",3));
        unsigned n=seal(wire,true,(i-1)*Frames,(i-1)&0xffffff,payload,6+cn+lengths[i],key);
        CHECK(n && send(fd,wire,n,0)==ssize_t(n));
        if(i)sent++;
    }
    fclose(f);
    number(state,"mediaTimeValue",0);
    auto monotonic=[](){
        timespec ts{};
        clock_gettime(CLOCK_MONOTONIC,&ts);
        return uint64_t(ts.tv_sec)*1000000000+ts.tv_nsec;
    };
    const auto before=monotonic();
    CHECK(call("SETRATE",state)==1);
    uint64_t firstDue=0;
    unsigned peaks=0,low=0;
    for(unsigned i=0;i<sent;i++){
        int rc=0;
        for(unsigned attempt=0;attempt<200 && !rc;attempt++){
            rc=call("read-output",nullptr);
            if(!rc)usleep(1000);
        }
        if(!i)firstDue=rx.h.due;
        auto due=firstDue+uint64_t(i)*Frames*1000000000/SampleRate;
        CHECK(rc==1 && rx.h.count==WireBytes && rx.h.due==due &&
              rx.h.timestamp==i*Frames && !memcmp(rx.body,"CP51",4));
        for(unsigned j=0;j<Frames*Channels;j++){
            int32_t sample=unpack103(rx.body+16+j*3);
            if(sample&255)low|=1u<<(j%Channels);
            if(abs(sample)>128)peaks|=1u<<(j%Channels);
        }
    }
    CHECK(peaks==63 && low==63);
    puts("IPv6 TCP and S24LE low bytes in 6 channels passed");
    auto elapsed=(monotonic()-before)/1000000;
    auto expected=uint64_t(sent-1)*Frames*1000/SampleRate;
    CHECK(elapsed+10>=expected && elapsed<=expected+250);
    printf("AirTunes clock: %u intervals, %u ms (target %u) passed\n",sent-1,unsigned(elapsed),unsigned(expected));
    number(state,"rate",0);
    CHECK(call("SETRATE",state)==1);
    // Keep the same TCP stream, with deliberately stale format hints.
    // An Apple Music track can change codecs before a new SETUP.
    uint8_t nested[160]={0,0,0,12,'f','r','m','a','a','p','a','c',
                         0,0,0,0,'a','p','a','c',0,0,0,0};
    nested[15]=12+cn;
    memcpy(nested+24,payload+5,cn);
    auto config=plist_new_dict();
    auto registerCookie=[&](unsigned cookieID,const uint8_t *data,unsigned len){
        number(config,"magicCookieID",cookieID);
        bytes(config,"magicCookie",data,len);
        return call("SETMAGICCOOKIE",config);
    };
    CHECK(registerCookie(7,nested,cn+23)==-1);
    CHECK(registerCookie(7,nested,cn+24)==1);
    // MPEG-4 audio ES descriptor with AAC-LC 48 kHz stereo ASC.
    uint8_t es[]={3,22,0,1,0,4,17,0x40,0x15,0,0,0,0,0,0,0,0,0,0,0,5,2,0x11,0x90};
    CHECK(registerCookie(7,es,sizeof es)==1); // first configuration wins
    auto sendUnit=[&](unsigned seq,unsigned cookieID,const uint8_t *p,unsigned len){
        uint8_t buf[8200]={2,1,uint8_t(cookieID==7?23:65),17,1,uint8_t(cookieID),0};
        if(len>8192)return false;
        memcpy(buf+7,p,len);
        unsigned n=seal(wire,true,(sent+seq)*Frames,sent+seq,buf,len+7,key);
        return n && send(fd,wire,n,0)==ssize_t(n);
    };
    FILE *stereo=fopen("aac.bin","rb");
    CHECK(stereo);
    uint8_t samples[8192];
    for(unsigned i=0;i<5;i++){
        uint16_t len;
        CHECK(fread(&len,2,1,stereo)==1 && len<=8192 && fread(samples,1,len,stereo)==len);
        CHECK(sendUnit(i,9,samples,len));
        if(!i){
            usleep(15000);
            CHECK(call("read-output",nullptr)==0);
            CHECK(registerCookie(9,es,sizeof es)==1);
        }
    }
    rewind(stereo);
    uint16_t flushed;
    CHECK(fread(&flushed,2,1,stereo)==1 && fseek(stereo,flushed,SEEK_CUR)==0);
    CHECK(sendUnit(5,7,payload+6+cn,lengths[count-1]));
    CHECK(!shutdown(fd,SHUT_WR));
    // Ingest continues independently while playback is paused.
    usleep(80000);
    CHECK(call("read-output",nullptr)==0);
    number(state,"rate",1);
    auto range=plist_new_dict();
    number(range,"flushUntilMediaTimeValue",sent*Frames);
    number(range,"flushUntilMediaTimeScale",0);
    CHECK(call("FLUSHBUFFERED",range)==-1);
    number(range,"flushUntilMediaTimeScale",48000);
    CHECK(call("FLUSHBUFFERED",range)==1);
    // Start partway into the first queued AAC unit. This must not kill
    // the server or retime the remaining AAC and 5.1 packets.
    constexpr unsigned inside=313;
    number(state,"mediaTimeValue",sent*Frames+inside);
    number(state,"rtpTime",77);
    CHECK(call("POST /rateandanchortime",state)==1);
    reply=nullptr;
    CHECK(plist_from_bin((char*)rx.body,rx.h.count,&reply)==0);
    CHECK(plist_dict_get_uint(reply,"firstAvailableRTPTime")==77);
    plist_free(reply);
    uint32_t stereoGeneration=0;
    for(unsigned i=0;i<5;i++){
        int rc=0;
        for(unsigned retry=0;retry<200 && !rc;retry++){
            rc=call("read-output",nullptr);
            if(!rc)usleep(1000);
        }
        CHECK(rc==1);
        CHECK(rx.h.timestamp==77+(Frames-inside)+i*Frames);
        if(i<4){
            // The first AAC unit straddled the seek. Compare the rest byte for byte.
            uint16_t len;
            CHECK(fread(&len,2,1,stereo)==1 && len<=sizeof samples && fread(samples,1,len,stereo)==len);
            CHECK(rx.h.channels==2 && aac103(rx.body,rx.h.count) &&
                  rx.h.count==Header103+len && !memcmp(rx.body+Header103,samples,len));
            stereoGeneration=rx.h.generation;
        }else{
            CHECK(rx.h.channels==6 && rx.h.count==WireBytes && rx.h.generation!=stereoGeneration);
        }
    }
    CHECK(call("read-output",nullptr)==0);
    CHECK(call("TEARDOWN",req)==1);
    usleep(30000);
    CHECK(call("read-output",nullptr)==0);
    puts("Native binding, TCP, z-link 0x2002 byte match, pause and stop passed");
    plist_free(config);plist_free(range);
    fclose(stereo);
    puts("Same stream decoded 5.1 to direct AAC to decoded 5.1, delayed cookie, partial seek and re-anchor passed");
    close(fd);close(pair[0]);
    int status;
    CHECK(waitpid(pid,&status,0)==pid && WIFEXITED(status) && WEXITSTATUS(status)==0);
    plist_free(empty);plist_free(setup);
    printf("CoreUtils plist, dynamic ID, stale teardown, standalone worker, %u CP51 blocks, six peaks passed\n",sent);
    return 0;
}
