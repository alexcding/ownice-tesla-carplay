// SPDX-License-Identifier: GPL-3.0-only
// BOX_1189B 2.9.11 CarPlay audio extension. Only the matching receiver
// build calls these handlers. One active display, one music owner.
#define _GNU_SOURCE
#include "zlink.h"
#include "guidance.h"
#include <dlfcn.h>
#include <pthread.h>
#include <stdio.h>
#include <string.h>
#include <sys/socket.h>
#include <unistd.h>
#include <fcntl.h>
#include <sys/stat.h>
#include <stdlib.h>
#include <errno.h>
#include <stdatomic.h>

extern void *CFCreateWithPlistBytes(const void *,unsigned,int,unsigned,int *);
extern unsigned CFDictionaryGetTypeID(void), CFArrayGetTypeID(void), CFGetTypeID(const void *);
extern void *CFDictionaryGetValue(const void *,const void *);
extern void *CFStringCreateWithCString(void *,const char *,unsigned);
extern long CFArrayGetCount(const void *);
extern long CFDictionaryGetCount(const void *);
extern void *CFArrayGetValueAtIndex(const void *,long);
extern int CFEqual(const void *,const void *);
extern int64_t CFDictionaryGetInt64(const void *,const void *,int *);
extern void CFRelease(const void *);

enum { Setup=1, Info, Feedback, Control, ClockEnd };
struct Args103 { void *response,*message,*original; int *error; void *setup; };
typedef int (*Serializer)(void *,void *,void *,int *);
static pthread_mutex_t lock=PTHREAD_MUTEX_INITIALIZER;
static struct Server103 *owner;
static void *session,*clock_ref,*connection;
static struct Zlink103 route;
static MainAudio103 send_main;
static _Atomic unsigned blocks, last_width;
static unsigned waiting, decoded, decoded_width;
static const char path[]="/usr/z-loader/zjinnova/web/zq-audio103.txt";

#ifdef OWNICE_DISPLAY_PORTS
#include <time.h>
// Keep the most recent generation as well as the active log. Only rotate
// within the audio logger, never in response to a browser request.
static pthread_mutex_t log_lock=PTHREAD_MUTEX_INITIALIZER;
static void event(const char *what,int result){
    struct timespec ts={0};
    clock_gettime(CLOCK_MONOTONIC,&ts);
    pthread_mutex_lock(&log_lock);
    int flags=O_WRONLY|O_APPEND|O_CLOEXEC|O_NOFOLLOW;
    int fd=open(path,flags);
    struct stat st;
    if(fd>=0 && !fstat(fd,&st) && S_ISREG(st.st_mode)){
        if(st.st_size>=16384){
            const char *previous="/usr/z-loader/zjinnova/web/zq-audio103-prev.txt";
            close(fd);
            fd=-1;
            if(!rename(path,previous)){
                fd=open(path,flags|O_CREAT|O_EXCL,0644);
                if(fd<0)rename(previous,path);
            }
        }
        if(fd>=0)dprintf(fd,"%s %d blocks=%u ch=%u up=%lu\n",what,result,
            atomic_load(&blocks),atomic_load(&last_width),(unsigned long)ts.tv_sec);
    }
    if(fd>=0)close(fd);
    pthread_mutex_unlock(&log_lock);
}
#else
static void event(const char *what,int result){
    // Only fixed labels and counts. Never log plists, addresses or samples.
    int fd=open(path,O_WRONLY|O_APPEND|O_CLOEXEC|O_NOFOLLOW);
    if(fd<0)return;
    struct stat st;
    if(!fstat(fd,&st) && S_ISREG(st.st_mode) && st.st_size<16384)
        dprintf(fd,"%s %d blocks=%u ch=%u\n",what,result,atomic_load(&blocks),atomic_load(&last_width));
    close(fd);
}
#endif
static unsigned word(const void *p,unsigned off){
    unsigned v;
    memcpy(&v,(const unsigned char *)p+off,sizeof v);
    return v;
}
static void *ptr(const void *p,unsigned off){return (void *)(uintptr_t)word(p,off);}
static void *key(const char *name){return CFStringCreateWithCString(NULL,name,0x08000100);}
static void *field(void *d,const char *name){
    void *k=key(name);
    if(!k)return NULL;
    void *v=CFDictionaryGetValue(d,k);
    CFRelease(k);
    return v;
}
static int proposed(void *d){
    void *a=field(d,"features");
    if(!a || CFGetTypeID(a)!=CFArrayGetTypeID())return 0;
    void *name=key("mainBuffered");
    if(!name)return 0;
    int found=0;
    for(long i=0,n=CFArrayGetCount(a);i<n;i++){
        if(CFEqual(CFArrayGetValueAtIndex(a,i),name)){found=1;break;}
    }
    CFRelease(name);
    return found;
}
static int target(void *d){
    void *a=field(d,"streams");
    if(!a || CFGetTypeID(a)!=CFArrayGetTypeID())return 0;
    void *k=key("type");
    if(!k)return 0;
    int found=0;
    for(long i=0,n=CFArrayGetCount(a);i<n;i++){
        void *v=CFArrayGetValueAtIndex(a,i);
        int err=0;
        if(v && CFGetTypeID(v)==CFDictionaryGetTypeID() &&
           CFDictionaryGetInt64(v,k,&err)==103 && !err){found=n==1?1:2;break;}
    }
    CFRelease(k);
    return found;
}
static int connected(const char *file){
    FILE *f=fopen(file,"r");
    if(!f)return 0;
    char line[512],local[64],state[4];
    int ok=0;
    while(fgets(line,sizeof line,f)){
        if(sscanf(line," %*s %63s %*s %3s",local,state)!=2 || strcmp(state,"01"))continue;
        const char *port=strrchr(local,':');
#ifdef OWNICE_DISPLAY_PORTS
        // Match both existing player transports. Never change the socket
        // selected by the browser or count an idle listener as a display.
        if(port && (!strcmp(port,":1B5A") || !strcmp(port,":1BC8"))){ok=1;break;}
#else
        if(port && !strcmp(port,":1B5A")){ok=1;break;}
#endif
    }
    fclose(f);
    return ok;
}
static int display(void){return connected("/proc/net/tcp") || connected("/proc/net/tcp6");}
#ifdef OWNICE_ASYNC_MEDIA
#include "display_delivery.h"
// A late vendor return must never run through unloaded code. Hold one
// reference to each library for this process, independent of session life.
static int bindDelivery(void){
    static void *plugin,*sender;
    Dl_info info;
    if(!plugin && dladdr((void *)displayPump,&info))
        plugin=dlopen(info.dli_fname,RTLD_LAZY|RTLD_NOLOAD);
    if(!sender && dladdr((void *)send_main,&info))
        sender=dlopen(info.dli_fname,RTLD_LAZY|RTLD_NOLOAD);
    return plugin && sender && startDelivery(send_main);
}
#endif
static int output(const void *buf,unsigned n,unsigned kind,unsigned rate,unsigned ch,unsigned bits){
#ifndef OWNICE_ASYNC_MEDIA
    unsigned count=atomic_load(&blocks);
#endif
    // Keep pace with the phone even when the display is still opening or
    // reconnecting. Drop detached blocks here, never queue stale music.
    // The authenticated control connection owns the lifetime of this stream.
    int direct=ch==2 && aac103(buf,n);
    if(direct){
        decoded_width=0;
    }else if(ch!=decoded_width || !(decoded%2048)){
        decoded_width=ch;
        event("decoded-channels",ch);
        event("decoded-bits",bits);
        unsigned low=0;
        for(unsigned i=Header103;i<n;i+=3)low+=!!((const uint8_t *)buf)[i];
        event("decoded-nonzero-low-bytes",low);
    }
    decoded++;
#ifdef OWNICE_ASYNC_MEDIA
    return queueDisplay(buf,n,kind,rate,ch,bits);
#else
#ifdef OWNICE_DIRECT_MEDIA
    // This callback serves every app using the buffered media stream.
    // A procfs snapshot can miss a live player. Let the native sender
    // handle attachment just as it does for guidance. Never replay an
    // expired block or turn transient backpressure into a session failure.
    int rc=send_main(buf,n,kind,rate,ch,bits);
    if(rc){
        if(!waiting)event("media-send-error",rc);
        if(waiting<0x7fffffffU)++waiting;
        return 0;
    }
    if(waiting){event("media-send-resumed",(int)waiting);waiting=0;}
    // Acceptance by the callback is not proof of audible browser output.
    if(!count)event("media-accepted",1);
#else
    if(waiting || !(count%24)){
        if((waiting%12) || !display()){
            if(!waiting)event("waiting-display",0);
            ++waiting;
            return 0;
        }
        if(waiting)event("display-ready",waiting);
        waiting=0;
    }
    int rc=send_main(buf,n,kind,rate,ch,bits);
    if(rc){
        if(!display()){event("waiting-display",0);waiting=1;return 0;}
        event("send-error",rc);return -1;
    }
#endif
    atomic_store(&blocks,count+1);
    static int prior_direct;
    int changed=prior_direct!=direct;
    prior_direct=direct;
    if(atomic_exchange(&last_width,ch)!=ch || changed || !(count%512)){
        if(direct){event("sent-aac-bytes",n-Header103);return 0;}
        event("sent-bits",bits);
        unsigned nonzero=0;
        for(unsigned i=Header103;i<n;i+=3)if(((const uint8_t *)buf)[i])nonzero++;
        event("nonzero-low-bytes",nonzero);
    }
    return 0;
#endif
}
// Keep the original alternate route and mirror its samples to the browser
// only while this CarPlay owner is active. Never take the control mutex on
// the vendor audio thread. The callback can run concurrently with teardown.
static _Atomic(AltSend) original_alt;
static _Atomic(MainAudio103) guide_main;
static _Atomic unsigned guide_count;
static SetAlt set_alt;
static int guidance(const void *data,unsigned n,unsigned rate,unsigned ch,unsigned bits){
    AltSend original=atomic_load(&original_alt);
    int rc=original(data,n,rate,ch,bits);
    MainAudio103 send=atomic_load(&guide_main);
    if(send){
        int status=sendGuide(send,data,n,rate,ch,bits);
        if(!atomic_fetch_add(&guide_count,1)){
            event("guide-rate",rate);
            event("guide-layout",ch*100+bits);
            event("guide-send",status);
        }
    }
    return rc;
}

static void finish(void){
    atomic_store(&guide_main,NULL);
#ifdef OWNICE_ASYNC_MEDIA
    deliverySession(0);
#endif
    if(set_alt){set_alt(atomic_load(&original_alt));set_alt=NULL;}
    if(owner){
        server103_close(owner);
        event("closed",0);
    }
    owner=NULL;session=NULL;connection=NULL;clock_ref=NULL;send_main=NULL;
}
static int start(void *ctx,void *current){
    void *conn=ptr(ctx,4),*clock=ptr(current,0x1408);
    if(!conn){event("connection-missing",0);return 0;}
    if(!clock){event("clock-missing",0);return 0;}
    event("display-at-setup",display());
    void *north=dlopen("libzlink-main.so",RTLD_LAZY|RTLD_NOLOAD);
    void *air=dlopen("libAirPlay.so",RTLD_LAZY|RTLD_NOLOAD);
    if(!north)north=dlopen("/usr/z-loader/lib/libzlink-main.so",RTLD_LAZY|RTLD_NOLOAD);
    if(!air)air=dlopen("/usr/z-loader/lib/libAirPlay.so",RTLD_LAZY|RTLD_NOLOAD);
    if(!north || !air)event("library-missing",(!north)+2*(!air));
    if(north && air){
        send_main=dlsym(north,"north_main_audio_data_send");
        ReadClock103 read_clock=dlsym(air,"AirTunesClock_GetSynchronizedNTPTime");
#ifdef OWNICE_TWO_CHANNEL
        // Route width also controls the worker's Type 103 offer. Never
        // advertise format 65 to the phone on a stereo-only display.
        route=(struct Zlink103){output,1,2,Stereo103};
#else
        route=(struct Zlink103){output,1,6,Surround103};
#endif
        int fd=(int)word(conn,0x44);
        union Socket103 addr;
        socklen_t len=sizeof addr;
        if(!send_main || !read_clock)event("callback-missing",(!send_main)+2*(!read_clock));
#ifdef OWNICE_ASYNC_MEDIA
        else if(!bindDelivery())event("display-worker-error",1);
#endif
        else if(getpeername(fd,&addr.sa,&len))event("control-socket",errno);
        else{
            struct Endpoint103 peer;
            event("control-family",endpoint103(&peer,&addr,len)?(int)peer.family:0);
            errno=0;
            struct Output103 stream=zlink103_output(&route);
#ifdef OWNICE_STEREO_PCM
            // Use the worker's existing 48 kHz PCM output on displays
            // without a working WebCodecs AAC decoder. APAC is unchanged.
            stream.forward_aac=0;
#endif
            stream.event=event;
#ifdef OWNICE_ASYNC_MEDIA
            stream.discard_music=discardMusic;
#endif
            owner=server103_open("/usr/z-loader/lib/ownice-cp103-s24",fd,read_clock,clock,0,stream);
            if(!owner)event("worker-open-error",errno);
            else{
#ifdef OWNICE_ASYNC_MEDIA
                deliverySession(1);
                event("display-worker",1);
#endif
                // The pinned north library registers north_alt_audio_data_send
                // at 0x3800a. Restore that exact callback on session end.
                SetAlt set=dlsym(north,"cp_AltAudioData_cb_init");
                AltSend alt=dlsym(north,"north_alt_audio_data_send");
                if(set && alt){
                    atomic_store(&original_alt,alt);
                    atomic_store(&guide_count,0);
#ifdef OWNICE_ASYNC_MEDIA
                    atomic_store(&guide_main,queueDisplay);
#else
                    atomic_store(&guide_main,send_main);
#endif
                    set_alt=set;
                    set_alt(guidance);
                    event("guide-bound",1);
                }else event("guide-bound",0);
            }
        }
    }
    if(air)dlclose(air);
    if(north)dlclose(north);
    if(!owner)return 0;
    session=current;connection=ctx;clock_ref=clock;
    decoded=decoded_width=waiting=0;atomic_store(&blocks,0);atomic_store(&last_width,0);
    return 1;
}

static int same(const char *s,unsigned len,const char *expected){
    return s && len==strlen(expected) && !memcmp(s,expected,len);
}
// Called only after the standard request checks. On pass the original
// dispatcher/serializer continues with all original arguments.
static int handle(unsigned op,void *ctx,struct Args103 *a,Serializer serialize){
    if(op==ClockEnd){if(ctx==clock_ref)finish();return 0;}
    if(!ctx || !a || !a->message || !serialize)return 0;
    void *current=ptr(ctx,8);
    if(!current || !((const unsigned char *)ctx)[0xdc])return 0;
    void *msg=a->message,*q=NULL;
    const char *method=ptr(msg,0x201c),*path_arg=ptr(msg,0x2050);
    unsigned len=word(msg,0x2020),plen=word(msg,0x2054);
    const char *label=NULL;
    int teardown=0,mixed=0,renew=0;
    if(op==Setup){
        q=a->setup;
        if(!q || CFGetTypeID(q)!=CFDictionaryGetTypeID() || !a->original)return 0;
        if(!field(q,"streams")){
            if(!proposed(q)){if(!owner)event("no-offer",0);return 0;}
            if(owner){
                // After media-only TEARDOWN the CarPlay screen still owns
                // the session. A second proposal needs the same feature in
                // its reply. Never hand an existing worker to a new caller.
                if(session!=current || ctx!=connection || clock_ref!=ptr(current,0x1408))return 0;
                if(server103_failed(owner))finish();
                else renew=1;
            }
            if(!owner && !start(ctx,current))return 0;
            label=renew?"renew-offer":"proposal";
        }else{
            if(!target(q))return 0;
            label="media";
        }
    }
    if(!owner || session!=current || ctx!=connection)return 0;
    unsigned reason=0,markers=0,retired=server103_retired(owner,&reason,&markers);
    if(markers)event("empty-apap",markers);
    if(retired){
        static const char *const stages[]={"unknown","size","short-read","peer-reset",
            "socket-error","invalid-record","header","configuration","no-configuration",
            "configuration-timeout","payload","time","sequence","unsupported-51","oversized"};
        unsigned stage=reason&255;
        event("media-retired",retired);
        event(stage<sizeof stages/sizeof stages[0]?stages[stage]:stages[0],reason>>10);
        event("prior-packet",(reason>>8)&1);
        event("was-playing",(reason>>9)&1);
    }
    if(server103_failed(owner)){event("stream-error",0);finish();return 0;}
    if(op==Control){
        static const char *const methods[]={"SETMAGICCOOKIE","GETANCHOR","SETRATE",
                          "SETRATEANCHORTIME","FLUSHBUFFERED","TEARDOWN"};
        for(unsigned i=0;i<sizeof methods/sizeof methods[0];i++)
            if(same(method,len,methods[i])){label=methods[i];teardown=i==5;break;}
        if(same(method,len,"POST") && same(path_arg,plen,"/rateandanchortime"))label="rate";
        if(!label)return 0;
        unsigned bytes=word(msg,0x20b0);
        if(!bytes && teardown){finish();return 0;}
        if(bytes){
            void *body=ptr(msg,0x20a4);
            if(!body || bytes>ControlLimit)return teardown?0:400;
            q=CFCreateWithPlistBytes(body,bytes,0,CFDictionaryGetTypeID(),NULL);
            if(!q)return teardown?0:400;
        }
        if(teardown){
            int kind=target(q);
            if(!kind){
                // A session teardown can also arrive as an empty plist.
                // Leave stream-specific teardown of video/guidance alone.
                if(!CFDictionaryGetCount(q))finish();
                CFRelease(q);return 0;
            }
            mixed=kind==2;
        }
    }else if(op==Info){
        method="GET";len=3;path_arg="/info";plen=5;label="info";
    }else if(op==Feedback){
        method="POST";len=4;path_arg="/feedback";plen=9;label="feedback";
    }else if(op!=Setup)return 0;
    void *result=NULL;
    int rc=server103_request(owner,method,len,path_arg,plen,q,a->original,&result);
    if(op==Setup && label && !strcmp(label,"media")){
        void *a=field(q,"streams");
        void *key_index=key("audioFormatIndex");
        if(a && key_index){
            for(long i=0,n=CFArrayGetCount(a);i<n;i++){
                void *stream=CFArrayGetValueAtIndex(a,i);
                if(stream && CFGetTypeID(stream)==CFDictionaryGetTypeID()){
                    int err=0;
                    int64_t format=CFDictionaryGetInt64(stream,key_index,&err);
                    if(!err && (format==23 || format==65))event("format",(int)format);
                }
            }
        }
        if(key_index)CFRelease(key_index);
    }
#ifdef OWNICE_RATE_EVENTS
    // rc describes dispatch, not playback. The worker accepts only 0 or 1.
    if(op==Control && q && rc==1 && label &&
       (!strcmp(label,"SETRATE") || !strcmp(label,"SETRATEANCHORTIME") || !strcmp(label,"rate"))){
        void *k=key("rate");
        if(k){
            int err=0;
            int64_t rate=CFDictionaryGetInt64(q,k,&err);
            CFRelease(k);
            if(!err && (rate==0 || rate==1))label=rate?"music-play":"music-pause";
        }
    }
#endif
    if(op==Control && q)CFRelease(q);
    if(op!=Feedback && label)event(label,rc);
    if(rc!=1){
        if(label && !strcmp(label,"proposal")){finish();return 0;}
        return rc<0 && op!=Feedback?400:0;
    }
    int error=0;
    int status=mixed?0:serialize(a->response,msg,result,a->error?a->error:&error);
    CFRelease(result);
    if(!mixed && (status!=200 || error)){event("serialize-error",error?error:status);finish();return 500;}
    return status;
}
__attribute__((visibility("default")))
int ownice_carplay_audio103(unsigned op,void *ctx,struct Args103 *a,Serializer serialize){
    if(pthread_mutex_lock(&lock))return 0;
    int status=handle(op,ctx,a,serialize);
    pthread_mutex_unlock(&lock);
    return status;
}
