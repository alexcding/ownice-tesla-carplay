// SPDX-License-Identifier: GPL-3.0-only
#pragma once
#include <stdint.h>

// A ready packet has the deadline of the block just rendered. A queued
// wait has the next deadline. Keep pumping the socket between deadlines.
static inline long stereo_delay_ns(int ready,unsigned state,uint64_t now,uint64_t due){
    const uint64_t block=1024ULL*1000000000/48000;
    const long cap=10000000;
    if(!ready && !state)return cap; // paused or waiting for an anchor
    if(!due || (!ready && state!=1))return 3000000;
    if(ready>0){
        if(due>UINT64_MAX-block)return 3000000;
        due+=block;
    }
    if(due<=now || due-now<500000)return 500000;
    return due-now>(uint64_t)cap?cap:(long)(due-now);
}
