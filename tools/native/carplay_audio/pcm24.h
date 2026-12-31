// SPDX-License-Identifier: GPL-3.0-only
#pragma once
#include <stdint.h>
#include <string.h>

enum { Header103=16, Stereo103=16+1024*2*3, Surround103=16+1024*6*3 };
static inline void header103(uint8_t *p,unsigned channels,uint32_t generation,uint32_t time){
    const uint8_t fmt[]={'C','P','5','1',2,(uint8_t)channels,24,48};
    memcpy(p,fmt,8);
    memcpy(p+8,&generation,4);
    memcpy(p+12,&time,4);
}
// CP51 v3 carries one raw AAC-LC access unit. Byte 6 is zero because
// compressed audio has no PCM depth. ASC 0x1190 is fixed by the 48 kHz
// stereo profile. Keep this length disjoint from all unframed PCM sizes.
enum { MaxAAC103=1536 };
static inline int aac103(const void *data,unsigned n){
    const uint8_t fmt[]={'C','P','5','1',3,2,0,48};
    return n>Header103 && n<=Header103+MaxAAC103 && !memcmp(data,fmt,8);
}
// Finite normalized decoder output. Round once, saturate before conversion.
static inline void pack103(uint8_t *p,float x){
    double y=(double)x*8388608.0;
    int32_t v=y>=8388607.0?8388607:y<=-8388608.0?-8388608:(int32_t)(y+(y<0?-0.5:0.5));
    p[0]=(uint8_t)v;
    p[1]=(uint8_t)((uint32_t)v>>8);
    p[2]=(uint8_t)((uint32_t)v>>16);
}
static inline int32_t unpack103(const uint8_t *p){
    return p[0]+256*p[1]+65536*(int8_t)p[2];
}
