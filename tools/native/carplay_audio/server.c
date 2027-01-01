// SPDX-License-Identifier: GPL-3.0-only
#define _GNU_SOURCE
#include "server.h"
#ifdef OWNICE_TWO_CHANNEL
#include "stereo_pacing.h"
#endif
#include <pthread.h>
#include <signal.h>
#include <stdlib.h>
#include <string.h>
#include <sys/socket.h>
#include <time.h>

struct Server103 {
    pthread_mutex_t lock;
    pthread_cond_t wake;
    pthread_t thread;
    int closing, failed;
    unsigned retired, reason, markers;
    struct Bridge103 *bridge;
    ReadClock103 read_clock;
    void *clock;
    struct Output103 output;
    uint8_t packet[Surround103];
};

static int valid(struct Server103 *s,const struct Reply103 *b){
    const unsigned char header[]={'C','P','5','1',2,(uint8_t)b->channels,24,48};
    return b->channels<=s->output.channels &&
        ((b->channels==2 && aac103(s->packet,b->count)) ||
         (((b->channels==2 && b->count==Stereo103) || (b->channels==6 && b->count==Surround103)) &&
          !memcmp(s->packet,header,8))) && !memcmp(s->packet+8,&b->generation,4) &&
        !memcmp(s->packet+12,&b->timestamp,4);
}

static void *render(void *ctx){
    struct Server103 *s=ctx;
    // A disconnected output must not terminate the host process. Do not
    // change signal disposition on any other CarPlay thread.
    sigset_t blocked;
    sigemptyset(&blocked);
    sigaddset(&blocked,SIGPIPE);
    pthread_sigmask(SIG_BLOCK,&blocked,NULL);
    pthread_mutex_lock(&s->lock);
    uint64_t waiting=0;
    int reported=0;
    while(!s->closing){
        if(!bridge_active(s->bridge)){
            pthread_cond_wait(&s->wake,&s->lock);
            continue;
        }
        struct Reply103 b={0};
        uint64_t now=bridge_now(s->read_clock,s->clock);
        int rc=bridge_poll(s->bridge,s->output.forward_aac,now,&b,s->packet,sizeof s->packet);
        if(!rc && !b.count){
            if(s->markers<65535)s->markers+=b.generation&65535;
            if((b.generation>>16) && s->output.event){
                unsigned seek=b.generation>>16;
                if(seek&1023)s->output.event("seek-tail-samples",seek&1023);
                if(seek&0x1000)s->output.event("seek-clock-reset",1);
                if(seek&0x2000)s->output.event("seek-stale-prefix",1);
                if(seek&0x4000)s->output.event("seek-media-reset",1);
#ifdef OWNICE_TRACK_SWITCH
                if(seek&0x0800)s->output.event("empty-record",1);
                if(seek&0x8000)s->output.event("rtp-flush",1);
#endif
            }
        }
        // Report only once per continuous stall, never log media or absolute times.
        if(rc || !b.channels){
            if(rc>0 && reported && s->output.event)s->output.event("resumed",b.channels);
            waiting=0;reported=0;
        }else if(!waiting || now<waiting)waiting=now;
        else if(!reported && now-waiting>1200000000ULL && s->output.event){
            reported=1;
            if(b.channels==1){
                s->output.event("wait-queued",b.timestamp);
                uint64_t ms=b.due>now?(b.due-now)/1000000:0;
                s->output.event("wait-due-ms",ms>600000?600000:(int)ms);
            }else s->output.event(b.channels==2?"wait-eof":"wait-input",0);
        }
        // A truncated media connection (e.g. after FLUSHBUFFERED) can
        // retire the entire media stream inside the worker. Its control
        // session is still valid. No packet survives. Sleep until another
        // authorized SETUP, without dropping the phone's feature offer.
        if(rc==-1 && b.status==-1 && !b.count && !b.active &&
           !bridge_disconnected(s->bridge) && !bridge_active(s->bridge)){
            s->retired++;
#ifdef OWNICE_ASYNC_MEDIA
            if(s->output.discard_music)s->output.discard_music();
#endif
            s->reason=b.generation;
#ifdef OWNICE_TRACK_SWITCH
            if((b.generation&255)==1 && s->output.event)
                s->output.event((b.timestamp>>16)==4?"apap-length":"rtp-length",b.timestamp&65535);
#endif
            continue;
        }
        // Keep delivery serialized with flush/replacement. The output must
        // copy the packet before returning. Never forward a partial block.
        if(rc<0 || (rc>0 && (!valid(s,&b) || b.due>now ||
                            s->output.write(s->output.context,&b,s->packet)))){
            if(s->output.event)s->output.event("render-failed",rc);
            s->failed=1;
            // Retire this owner. A poisoned stream must not keep a listener
            // open or accept more controls as though playback were healthy.
            struct Bridge103 *dead=s->bridge;
            s->bridge=NULL;
            pthread_mutex_unlock(&s->lock);
            bridge_close(dead);
            return NULL;
        }
        long ns=3000000;
#ifdef OWNICE_TWO_CHANNEL
        ns=stereo_delay_ns(rc,b.channels,now,b.due);
#endif
        pthread_mutex_unlock(&s->lock);
        struct timespec delay={0,ns};
        nanosleep(&delay,NULL);
        pthread_mutex_lock(&s->lock);
    }
    pthread_mutex_unlock(&s->lock);
    return NULL;
}

struct Server103 *server103_open(const char *worker,int fd,ReadClock103 read_clock,
                                void *clock,uint64_t timeline,struct Output103 output){
    union Socket103 addr;
    struct Endpoint103 local,peer;
    socklen_t len=sizeof addr;
    int type=0;
    socklen_t type_len=sizeof type;
    if(!clock || !read_clock || !output.write || output.channels<2 ||
       getsockopt(fd,SOL_SOCKET,SO_TYPE,&type,&type_len) || type!=SOCK_STREAM ||
       getsockname(fd,&addr.sa,&len) || !endpoint103(&local,&addr,len))return NULL;
    len=sizeof addr;
    if(getpeername(fd,&addr.sa,&len) || !endpoint103(&peer,&addr,len) ||
       !route103(&local,&peer))return NULL;
    struct Server103 *s=calloc(1,sizeof *s);
    if(!s)return NULL;
    s->output=output;s->read_clock=read_clock;s->clock=clock;
    s->bridge=bridge_open(worker,local,peer,output.channels,timeline);
    if(!s->bridge || pthread_mutex_init(&s->lock,NULL))goto fail;
    if(!pthread_cond_init(&s->wake,NULL)){
        if(!pthread_create(&s->thread,NULL,render,s))return s;
        pthread_cond_destroy(&s->wake);
    }
    pthread_mutex_destroy(&s->lock);
fail:
    bridge_close(s->bridge);
    free(s);
    return NULL;
}

int server103_request(struct Server103 *s,const char *method,unsigned method_len,
        const char *resource,unsigned resource_len,const void *request,
        const void *host_reply,void **response){
    if(!response)return -1;
    *response=NULL;
    if(!s)return 0;
    pthread_mutex_lock(&s->lock);
    if(s->failed){
        pthread_mutex_unlock(&s->lock);
        return 0;
    }
    int rc=bridge_request(s->bridge,method,method_len,resource,resource_len,
            request,host_reply,response,bridge_now(s->read_clock,s->clock));
#ifdef OWNICE_ASYNC_MEDIA
    // Consume only the matching control reply, before the next poll.
    if(rc==1 && s->output.discard_music && bridge_discard_music(s->bridge))
        s->output.discard_music();
#endif
    if(rc==1 && bridge_active(s->bridge))pthread_cond_signal(&s->wake);
    pthread_mutex_unlock(&s->lock);
    return rc;
}

unsigned server103_retired(struct Server103 *s,unsigned *reason,unsigned *markers){
    pthread_mutex_lock(&s->lock);
    unsigned count=s->retired;
    *reason=s->reason;
    *markers=s->markers;
    s->retired=s->reason=s->markers=0;
    pthread_mutex_unlock(&s->lock);
    return count;
}

int server103_failed(struct Server103 *s){
    if(!s)return 1;
    pthread_mutex_lock(&s->lock);
    int failed=s->failed || bridge_disconnected(s->bridge);
    pthread_mutex_unlock(&s->lock);
    return failed;
}

void server103_close(struct Server103 *s){
    if(!s)return;
    pthread_mutex_lock(&s->lock);
    s->closing=1;
    pthread_cond_signal(&s->wake);
    pthread_mutex_unlock(&s->lock);
    pthread_join(s->thread,NULL);
    bridge_close(s->bridge);
    pthread_cond_destroy(&s->wake);
    pthread_mutex_destroy(&s->lock);
    free(s);
}
