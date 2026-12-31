#include "stereo_pacing.h"
#include <assert.h>
#include <stdio.h>
int main(void){
    const uint64_t interval=1024ULL*1000000000/48000;
    assert(stereo_delay_ns(0,0,1,0)==10000000);
    assert(stereo_delay_ns(0,3,1,0)==3000000);
    assert(stereo_delay_ns(0,1,1,900001)==900000);
    assert(stereo_delay_ns(1,2,interval+1,1)==500000);
    assert(stereo_delay_ns(1,2,1,UINT64_MAX)==3000000);
    uint64_t now=1,due=1;
    unsigned polls=0,blocks=0;
    while(blocks<480){
        int ready=now>=due;
        long delay=stereo_delay_ns(ready,ready?2:1,now,due);
        assert(delay>=500000 && delay<=10000000);
        if(ready){assert(now==due);due+=interval;blocks++;}
        now+=delay;
        polls++;
    }
    assert(polls<=3*blocks);
    printf("%u scheduled blocks, %u polls at ideal clock\n",blocks,polls);
}
