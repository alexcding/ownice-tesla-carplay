// SPDX-License-Identifier: GPL-3.0-only
#pragma once
#include "zlink.h"
#include <string.h>

// BOX_1189B libzlink-main: cp_AltAudioData_cb passes PCM, byte count,
// sample rate, channel count and bits per sample to the alternate sender.
typedef int (*AltSend)(const void *,unsigned,unsigned,unsigned,unsigned);
typedef void (*SetAlt)(AltSend);
enum { GuideMax=4096, GuideHeader=12 };

static int sendGuide(MainAudio103 send,const void *data,unsigned bytes,
                     unsigned rate,unsigned channels,unsigned bits){
    if(!send || !data || !bytes || (channels!=1 && channels!=2) ||
       (bits!=16 && bits!=24) || bytes%(channels*(bits/8)) ||
       rate<8000 || rate>48000 || bytes>32768)return -1;
    uint8_t packet[GuideHeader+GuideMax]={'C','P','N','A',1,channels,bits,0};
    // Little-endian ARM. Keep each split on a sample-frame boundary.
    memcpy(packet+8,&rate,4);
    unsigned frame=channels*(bits/8),limit=GuideMax-GuideMax%frame;
    const uint8_t *p=data;
    while(bytes){
        unsigned n=bytes<limit?bytes:limit;
        memcpy(packet+GuideHeader,p,n);
        // Use the existing display envelope. CPNA carries the real format.
        if(send(packet,n+GuideHeader,1,48000,2,24))return -2;
        p+=n;bytes-=n;
    }
    return 0;
}
