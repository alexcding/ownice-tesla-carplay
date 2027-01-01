// SPDX-License-Identifier: GPL-3.0-only
#pragma once
// BOX_1189B: one process-wide display sender. The vendor call may block.
// Never hold a session/queue lock while sending, and never create a second
// sender to get around a blocked first one. Only copied packets cross threads.
#include "zlink.h"
#include <pthread.h>
#include <signal.h>
#include <stdatomic.h>
#include <time.h>

enum { MusicSlots=3, GuideSlots=10, ExpiryMs=64 };
struct DisplayPacket {
    uint64_t queued;
    unsigned size;
    uint8_t data[Stereo103];
};
struct DisplayRing {
    struct DisplayPacket *slots;
    unsigned capacity, head, count;
};
static struct DisplayPacket musicSlots[MusicSlots],guideSlots[GuideSlots];
static struct {
    pthread_mutex_t mutex;
    pthread_cond_t wake;
    struct DisplayRing music, guide;
    MainAudio103 send;
    unsigned epoch, dropped, failures;
    int active;
} delivery={
    .mutex=PTHREAD_MUTEX_INITIALIZER,.wake=PTHREAD_COND_INITIALIZER,
    .music={.slots=musicSlots,.capacity=MusicSlots},
    .guide={.slots=guideSlots,.capacity=GuideSlots}
};

static uint64_t deliveryMs(void){
    struct timespec ts;
    clock_gettime(CLOCK_MONOTONIC,&ts);
    return (uint64_t)ts.tv_sec*1000+ts.tv_nsec/1000000;
}

static void dropFront(struct DisplayRing *r){
    r->head=(r->head+1)%r->capacity;
    r->count--;
}

static void discardMusic(void){
    pthread_mutex_lock(&delivery.mutex);
    delivery.epoch++;
    delivery.music.count=0;
    pthread_mutex_unlock(&delivery.mutex);
}

static void deliverySession(int active){
    pthread_mutex_lock(&delivery.mutex);
    delivery.epoch++;
    delivery.music.count=delivery.guide.count=0;
    delivery.failures=delivery.dropped=0;
    delivery.active=active;
    pthread_mutex_unlock(&delivery.mutex);
}

static int queueDisplay(const void *data,unsigned bytes,unsigned kind,unsigned rate,unsigned ch,unsigned bits){
    if(!data || bytes<4 || bytes>Stereo103 || kind!=1 || rate!=48000 || ch!=2 || bits!=24)return -1;
    int guide=!memcmp(data,"CPNA",4);
    if(!guide && (bytes!=Stereo103 || memcmp(data,"CP51",4)))return -1;
    pthread_mutex_lock(&delivery.mutex);
    if(delivery.active){
        struct DisplayRing *r=guide?&delivery.guide:&delivery.music;
        if(r->count==r->capacity){
            dropFront(r);
            delivery.dropped++;
        }
        struct DisplayPacket *p=&r->slots[(r->head+r->count)%r->capacity];
        p->queued=deliveryMs();
        p->size=bytes;
        memcpy(p->data,data,bytes);
        r->count++;
        pthread_cond_signal(&delivery.wake);
    }
    pthread_mutex_unlock(&delivery.mutex);
    return 0;
}

static void *displayPump(void *unused){
    (void)unused;
    sigset_t mask;
    sigemptyset(&mask);
    sigaddset(&mask,SIGPIPE);
    pthread_sigmask(SIG_BLOCK,&mask,NULL);
    pthread_mutex_lock(&delivery.mutex);
    for(;;){
        while(!delivery.guide.count && !delivery.music.count)
            pthread_cond_wait(&delivery.wake,&delivery.mutex);
        int guide=delivery.guide.count!=0;
        struct DisplayRing *r=guide?&delivery.guide:&delivery.music;
        struct DisplayPacket *src=&r->slots[r->head];
        uint64_t begin=deliveryMs();
        dropFront(r);
        if(begin-src->queued>=ExpiryMs){delivery.dropped++;continue;}
        unsigned epoch=delivery.epoch,n=src->size;
        uint8_t data[Stereo103];
        memcpy(data,src->data,n);
        pthread_mutex_unlock(&delivery.mutex);

        int rc=delivery.send(data,n,1,48000,2,24);
        uint64_t elapsed=deliveryMs()-begin;
        pthread_mutex_lock(&delivery.mutex);
        // A vendor-owned in-flight write cannot be recalled. Never account
        // its completion to a newer song, session or disconnected owner.
        if(epoch!=delivery.epoch)continue;
        if(elapsed>=ExpiryMs){
            // Once unblocked, resume at the live edge, without a burst.
            while(delivery.music.count>1){dropFront(&delivery.music);delivery.dropped++;}
        }
        unsigned dropped=delivery.dropped;
        delivery.dropped=0;
        unsigned failed=delivery.failures, count=0;
        if(!guide){
            if(rc)delivery.failures++;
            else{
                delivery.failures=0;
                atomic_store(&last_width,2);
                count=atomic_fetch_add(&blocks,1)+1;
            }
        }
        pthread_mutex_unlock(&delivery.mutex);
        if(elapsed>=ExpiryMs)event("display-blocked-ms",elapsed>600000?600000:(int)elapsed);
        if(dropped)event("display-expired",dropped);
        if(guide){
            if(rc)event("guide-send-error",rc);
        }else if(rc){
            if(!failed)event("media-send-error",rc);
        }else{
            if(failed)event("media-send-resumed",failed);
            if(count==1)event("media-accepted",1);
            if(count%512==1){
                unsigned low=0;
                for(unsigned i=Header103;i<n;i+=3)low+=!!data[i];
                event("sent-bits",24);
                event("nonzero-low-bytes",low);
            }
        }
        pthread_mutex_lock(&delivery.mutex);
    }
    return NULL;
}

// Called serially by the owner, with process-lifetime code and storage.
static int startDelivery(MainAudio103 send){
    if(!send)return 0;
    if(delivery.send)return delivery.send==send;
    delivery.send=send;
    pthread_t thread;
    if(pthread_create(&thread,NULL,displayPump,NULL)){
        delivery.send=NULL;
        return 0;
    }
    pthread_detach(thread);
    return 1;
}
