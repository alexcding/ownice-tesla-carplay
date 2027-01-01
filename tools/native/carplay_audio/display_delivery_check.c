// SPDX-License-Identifier: GPL-3.0-only
// Standalone host test, also run by the isolated ARM stereo probe.
#define _DEFAULT_SOURCE
#include <stdatomic.h>
#include <stdio.h>
#include <unistd.h>
#include <string.h>
static _Atomic unsigned blocks, last_width, stalls, errors, resumed;
static void event(const char *what,int value){
    if(!strcmp(what,"display-blocked-ms") && value>=64)stalls++;
    if(!strcmp(what,"media-send-error"))errors++;
    if(!strcmp(what,"media-send-resumed"))resumed++;
}
#include "display_delivery.h"

static _Atomic unsigned calls, hold, fail, last, prompts;
static int testSend(const void *data,unsigned n,unsigned type,unsigned rate,unsigned ch,unsigned bits){
    if(type!=1 || rate!=48000 || ch!=2 || bits!=24 || !data || n<4)return -1;
    calls++;
    for(unsigned i=0;hold && i<1500;i++)usleep(1000);
    if(hold || fail)return -1;
    if(!memcmp(data,"CPNA",4)){prompts++;return 0;}
    if(n!=Stereo103)return -1;
    uint32_t stamp;
    memcpy(&stamp,(const uint8_t *)data+12,4);
    last=stamp;
    return 0;
}
static int submit(unsigned stamp){
    uint8_t bytes[Stereo103]={0};
    header103(bytes,2,1,stamp);
    return queueDisplay(bytes,sizeof bytes,1,48000,2,24);
}
#define VERIFY(x) do{if(!(x)){fprintf(stderr,"Delivery failed line %d\n",__LINE__);return 1;}}while(0)
#define UNTIL(x) do{for(unsigned i=0;!(x) && i<1000;i++)usleep(1000);VERIFY(x);}while(0)
int checkDelivery(void){
    VERIFY(!startDelivery(NULL) && startDelivery(testSend) && startDelivery(testSend));
    deliverySession(1);
    hold=1;
    VERIFY(!submit(1));
    UNTIL(calls==1);
    uint64_t start=deliveryMs();
    for(unsigned i=2;i<=101;i++)VERIFY(!submit(i));
    VERIFY(deliveryMs()-start<200);
    pthread_mutex_lock(&delivery.mutex);
    int bounded=delivery.music.count==3 && delivery.dropped==97;
    pthread_mutex_unlock(&delivery.mutex);
    VERIFY(bounded);
    usleep(95000);
    hold=0;
    UNTIL(stalls==1);
    VERIFY(!submit(102));
    UNTIL(last==102 && blocks==2);
    VERIFY(calls==2 && last_width==2);

    // Track flush must drop waiting music but preserve navigation.
    hold=1;
    VERIFY(!submit(103));
    UNTIL(calls==3);
    VERIFY(!submit(104));
    uint8_t guide[16]={'C','P','N','A'};
    VERIFY(!queueDisplay(guide,sizeof guide,1,48000,2,24));
    discardMusic();
    VERIFY(!submit(105));
    hold=0;
    UNTIL(last==105 && blocks==3);
    VERIFY(prompts==1 && calls==5);

    // A blocked old call cannot hold up teardown or count in a new session.
    hold=1;
    VERIFY(!submit(106));
    UNTIL(calls==6);
    VERIFY(!submit(107));
    deliverySession(0);
    VERIFY(!submit(108));
    deliverySession(1);
    VERIFY(!submit(109));
    hold=0;
    UNTIL(last==109 && blocks==4);
    VERIFY(calls==7);
    fail=1;
    VERIFY(!submit(110));
    UNTIL(errors==1);
    fail=0;
    VERIFY(!submit(111));
    UNTIL(resumed==1);
    VERIFY(last==111 && blocks==5 && calls==9);
    deliverySession(0);
    fprintf(stderr,"Display delivery blocked send, expiry, flush, reattach and retry passed\n");
    return 0;
}
#ifndef DELIVERY_PROBE
int main(void){return checkDelivery();}
#endif
