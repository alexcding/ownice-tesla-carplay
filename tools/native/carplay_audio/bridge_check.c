// SPDX-License-Identifier: GPL-3.0-only
// Exercise the adapter's own CF serializer, the glibc bridge and the musl
// worker in isolated processes. Only this test uses a loopback sender.
#define _DEFAULT_SOURCE
#include "zlink.h"
#include "guidance.h"
#include <errno.h>
#include <dlfcn.h>
#include <stdio.h>
#include <stdatomic.h>
#include <unistd.h>
#include <string.h>
#include <arpa/inet.h>
#include <sys/socket.h>
int checkDelivery(void);
static _Atomic unsigned discards;
static void onDiscard(void){discards++;}

#define CHECK(x) do{if(!(x)){fprintf(stderr,"CF check failed line %d\n",__LINE__);return 1;}}while(0)
// Test the actual vendor wire routines without opening the production port
// or claiming the owner's current display. Use only our private socket pair.
static int wire[2];
static int (*sendBody)(int,unsigned,const void *,int);
static int (*readHead)(int,unsigned *);
static int (*readBody)(int,void *,int);
static uint8_t received[Surround103];
static int sendMain(const void *data,unsigned bytes,unsigned type,unsigned rate,
                    unsigned channels,unsigned bits){
    unsigned code=0;
    if(type!=1 || rate!=48000 || bits!=24 || ((channels==2?Stereo103:Surround103)!=bytes && !(channels==2 && aac103(data,bytes))) ||
       bytes>sizeof received || sendBody(wire[0],0x2002,data,bytes) ||
       readHead(wire[1],&code)!=(int)bytes || code!=0x2002 ||
       readBody(wire[1],received,bytes)<0 || memcmp(received,data,bytes))return -1;
    return 0;
}
// Test the vendor alternate callback in this process only and loop the
// resulting packet through the real wire routines on our private socket.
static unsigned guidePackets;
static int guideWire(const void *data,unsigned n,unsigned type,unsigned rate,unsigned ch,unsigned bits){
    unsigned code=0;
    if(type!=1 || rate!=48000 || ch!=2 || bits!=24 || n>sizeof received ||
       sendBody(wire[0],0x2002,data,n) || readHead(wire[1],&code)!=(int)n ||
       code!=0x2002 || readBody(wire[1],received,n)<0 || memcmp(data,received,n))return -1;
    ++guidePackets;
    return 0;
}
static int guideInput(const void *data,unsigned bytes,unsigned rate,unsigned ch,unsigned bits){
    return sendGuide(guideWire,data,bytes,rate,ch,bits);
}
static struct Output103 native;
static int deliver(void *ctx,const struct Reply103 *b,const uint8_t *pcm){
    if(native.write(native.context,b,pcm))return -1;
    struct iovec parts[]={{(void *)b,sizeof *b},{received,b->count}};
    struct msghdr msg={.msg_iov=parts,.msg_iovlen=2};
    return sendmsg(*(int *)ctx,&msg,MSG_NOSIGNAL|MSG_DONTWAIT)==(ssize_t)(sizeof *b+b->count)?0:-1;
}
int main(int argc,char **argv) {
    CHECK(geteuid()==65534);
    void *lib=dlopen("/usr/z-loader/lib/libCoreUtils.so",RTLD_LAZY|RTLD_LOCAL);
    if(!lib){fprintf(stderr,"CoreUtils load failed %.160s\n",dlerror());return 1;}
#define LOAD(ret,name,...) ret (*name)(__VA_ARGS__)=dlsym(lib,#name);CHECK(name)
    LOAD(void*,CFDataCreate,void*,const void*,int);
    LOAD(void*,CFPropertyListCreateWithData,void*,void*,int,void*,void*);
    LOAD(void*,CFPropertyListCreateData,void*,void*,int,int,void*);
    LOAD(const void*,CFDataGetBytePtr,void*);
    LOAD(int,CFDataGetLength,void*);
    LOAD(void,CFRelease,void*);
    // Create a private clock only in this isolated probe. A live host must
    // supply the clock already synchronized with its connected phone.
    int trial=!access("./libAirPlay.so",R_OK);
    void *air=dlopen(trial?"./libAirPlay.so":"/usr/z-loader/lib/libAirPlay.so",RTLD_LAZY|RTLD_LOCAL);
    if(!air){fprintf(stderr,"Clock load failed %.140s\n",dlerror());return 1;}
    if(trial){
        int (*entry)(unsigned,void *,void *,void *)=dlsym(air,"ownice_carplay_audio103");
        CHECK(entry && !entry(4,NULL,NULL,NULL) && !entry(5,NULL,NULL,NULL));
        fprintf(stderr,"Patched AirPlay loader and audio dispatch passed\n");
    }
    int (*createClock)(void **)=dlsym(air,"AirTunesClock_Create");
    int (*endClock)(void *)=dlsym(air,"AirTunesClock_Finalize");
    ReadClock103 readClock=dlsym(air,"AirTunesClock_GetSynchronizedNTPTime");
    void *clock=NULL;
    CHECK(createClock && readClock && endClock && !createClock(&clock) && clock);
    uint64_t t0=bridge_now(readClock,clock);
    usleep(50000);
    uint64_t t1=bridge_now(readClock,clock);
    CHECK(t1>t0 && t1-t0<1000000000ULL);
    void *north=dlopen(trial?"./libzlink-main.so":"/usr/z-loader/lib/libzlink-main.so",RTLD_LAZY|RTLD_LOCAL);
    if(!north){fprintf(stderr,"sender load failed %.140s\n",dlerror());return 1;}
    void *south=dlopen(trial?"./libzlink.so":"/usr/z-loader/lib/libzlink.so",RTLD_LAZY|RTLD_LOCAL);
    if(!south){fprintf(stderr,"receiver load failed %.140s\n",dlerror());return 1;}
    sendBody=dlsym(north,"north_message_send");
    readHead=dlsym(south,"south_head_recv");
    readBody=dlsym(south,"south_body_recv");
    CHECK(sendBody && readHead && readBody && dlsym(north,"north_main_audio_data_send"));
    CHECK(!socketpair(AF_UNIX,SOCK_STREAM|SOCK_CLOEXEC,0,wire));
    struct timeval limit={0,150000};
    CHECK(!setsockopt(wire[0],SOL_SOCKET,SO_SNDTIMEO,&limit,sizeof limit));
    CHECK(!setsockopt(wire[1],SOL_SOCKET,SO_RCVTIMEO,&limit,sizeof limit));
    SetAlt set=dlsym(north,"cp_AltAudioData_cb_init");
    void (*alt)(const void *,unsigned,unsigned,unsigned,unsigned)=dlsym(north,"cp_AltAudioData_cb");
    CHECK(set && alt && dlsym(north,"north_alt_audio_data_send"));
    set(guideInput);
    const uint8_t marker[]={1,2,3,4};
    alt(marker,sizeof marker,24000,1,16);
    const uint8_t expected[]={'C','P','N','A',1,1,16,0,0xc0,0x5d,0,0,1,2,3,4};
    CHECK(guidePackets==1 && !memcmp(received,expected,sizeof expected));
    alt(marker,3,24000,1,16);
    CHECK(guidePackets==1);
    set(NULL);
    fprintf(stderr,"Alternate audio callback and 24 kHz mono prompt wire passed\n");
    struct Zlink103 route={sendMain,1,6,Stereo103-1};
    CHECK(!zlink103_output(&route).write);
    route.max_packet=Stereo103;
    CHECK(zlink103_output(&route).channels==2);
    route.max_packet=sizeof received;
    native=zlink103_output(&route);
    CHECK(native.write && native.channels==6 && native.forward_aac);
    int sink[2];
    CHECK(!socketpair(AF_UNIX,SOCK_SEQPACKET|SOCK_CLOEXEC,0,sink));
    struct Output103 output={6,deliver,&sink[1],NULL,native.forward_aac,onDiscard};
    if(argc==2 && !strcmp(argv[1],"stereo")){
        CHECK(checkDelivery()==0);
        output.channels=2;
        output.forward_aac=0;
    }
    CHECK(!server103_open("./cp103-worker",0,readClock,clock,77,output));
    int listener=socket(AF_INET6,SOCK_STREAM,0),client=socket(AF_INET6,SOCK_STREAM,0);
    struct sockaddr_in6 addr={.sin6_family=AF_INET6,.sin6_addr=IN6ADDR_LOOPBACK_INIT};
    socklen_t len=sizeof addr;
    CHECK(listener>=0 && client>=0 && !bind(listener,(struct sockaddr *)&addr,len) &&
          !listen(listener,1) && !getsockname(listener,(struct sockaddr *)&addr,&len) &&
          !connect(client,(struct sockaddr *)&addr,len));
    int host=accept(listener,NULL,NULL);
    close(listener);
    CHECK(host>=0 && !server103_open("./cp103-worker",host,readClock,clock,77,(struct Output103){0}));
    // Check binding to both installed libraries. There is no live display
    // in this process. Never send a test block to an unowned route.
    struct Zlink103 binding={NULL,1,6,sizeof received};
    CHECK(!zlink103_open(&binding,NULL,air,"./cp103-worker",host,clock,77));
    struct Server103 *bound=zlink103_open(&binding,north,air,"./cp103-worker",host,clock,77);
    CHECK(bound && binding.send);
    void *pass=NULL;
    CHECK(!server103_request(bound,"OPTIONS",7,NULL,0,NULL,NULL,&pass) && !pass);
    server103_close(bound);
    struct Server103 *s=server103_open("./cp103-worker",host,readClock,clock,77,output);
    CHECK(s && !server103_failed(s));
    static struct {struct Request103 h; unsigned char buf[ControlLimit];} in;
    static struct {struct Reply103 h; unsigned char buf[ControlLimit];} out;
    for(;;){
        ssize_t n=recv(0,&in,sizeof in,MSG_TRUNC);
        if(n==0)break;
        CHECK(n>=(ssize_t)sizeof in.h && n<=(ssize_t)sizeof in &&
              in.h.requestBytes<=ControlLimit && in.h.responseBytes<=ControlLimit-in.h.requestBytes &&
              in.h.requestBytes+in.h.responseBytes==n-sizeof in.h && !in.h.method[31]);
        memset(&out.h,0,sizeof out.h);
        if(!strcmp(in.h.method,"read-output")){
            ssize_t got=recv(sink[0],&out,sizeof out,MSG_DONTWAIT|MSG_TRUNC);
            CHECK((got<0 && errno==EAGAIN) ||
                  (got==(ssize_t)(sizeof out.h+out.h.count) && got<=(ssize_t)sizeof out));
        }else{
            void *data=CFDataCreate(NULL,in.buf,in.h.requestBytes);
            CHECK(data);
            void *q=CFPropertyListCreateWithData(NULL,data,0,NULL,NULL);
            CFRelease(data);CHECK(q);
            void *resp=NULL,*base=NULL;
            if(in.h.responseBytes){
                data=CFDataCreate(NULL,in.buf+in.h.requestBytes,in.h.responseBytes);
                CHECK(data);
                base=CFPropertyListCreateWithData(NULL,data,0,NULL,NULL);
                CFRelease(data);CHECK(base);
            }
            const char *path=strchr(in.h.method,' ');
            unsigned len=path?(unsigned)(path-in.h.method):strlen(in.h.method);
            if(path)path++;
            unsigned before=discards;
            out.h.status=server103_request(s,in.h.method,len,path,path?strlen(path):0,q,base,&resp);
            out.h.generation=discards-before;
            if(base)CFRelease(base);
            CFRelease(q);
            if(resp){
                void *encoded=CFPropertyListCreateData(NULL,resp,200,0,NULL);
                CFRelease(resp);CHECK(encoded);
                int size=CFDataGetLength(encoded);
                CHECK(size>0 && size<=ControlLimit);
                memcpy(out.buf,CFDataGetBytePtr(encoded),size);out.h.count=size;
                CFRelease(encoded);
            }
        }
        size_t size=sizeof out.h+out.h.count;
        CHECK(send(0,&out,size,MSG_NOSIGNAL)==(ssize_t)size);
    }
    CHECK(!server103_failed(s));
    server103_close(s);
    close(host);close(client);close(sink[0]);close(sink[1]);
    close(wire[0]);close(wire[1]);
    dlclose(south);dlclose(north);
    CHECK(!endClock(clock));
    dlclose(air);
    dlclose(lib);
    return 0;
}
