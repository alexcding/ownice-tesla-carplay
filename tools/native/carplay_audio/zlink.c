// SPDX-License-Identifier: GPL-3.0-only
#include "zlink.h"
#include <stddef.h>
#include <dlfcn.h>

// The native sender emits audio info (0x2001) followed by the complete
// binary message (0x2002). CP51 must not pass through a PCM limiter.
static int write_main(void *ctx,const struct Reply103 *b,const uint8_t *pcm){
    const struct Zlink103 *route=ctx;
    if(!route || !route->send || !b || !pcm || b->count>route->max_packet ||
       b->channels>route->channels ||
       !((b->channels==6 && b->count==Surround103) || (b->channels==2 && (b->count==Stereo103 || aac103(pcm,b->count)))))
        return -1;
    // Keep the vendor envelope stable. CP51 specifies the actual payload.
    return route->send(pcm,b->count,route->media_type,48000,b->channels,24);
}

struct Output103 zlink103_output(struct Zlink103 *route){
    if(!route || !route->send || route->channels<2 || route->max_packet<Stereo103)
        return (struct Output103){0};
    unsigned width=route->channels>=6 && route->max_packet>=Surround103?6:2;
    return (struct Output103){.channels=width,.write=write_main,.context=route,.forward_aac=1};
}

struct Server103 *zlink103_open(struct Zlink103 *route,void *zlink,void *airplay,
        const char *worker,int control_fd,void *clock,uint64_t timeline){
    if(!route || !zlink || !airplay)return NULL;
    ReadClock103 reader=dlsym(airplay,"AirTunesClock_GetSynchronizedNTPTime");
    route->send=dlsym(zlink,"north_main_audio_data_send");
    return server103_open(worker,control_fd,reader,clock,timeline,zlink103_output(route));
}
