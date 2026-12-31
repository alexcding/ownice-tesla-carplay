// SPDX-License-Identifier: GPL-3.0-only
#include "buffer.h"
#include "apac/decoder.h"
#include <stdlib.h>
#include <string.h>
#include <math.h>
// Freestanding placement new keeps the ARM worker independent of libstdc++.
inline void *operator new(size_t, void *ptr) noexcept { return ptr; }

namespace {
// Allocate payloads only on demand. Return Wait to apply backpressure.
constexpr unsigned MaxUnits = SampleRate*120/Frames, MaxBytes = 4*1024*1024;
struct Unit { uint8_t *data; uint32_t time, bytes; };
}
struct Buffered51 {
    apac::ASPDecoder decoder;
    Unit ring[MaxUnits];
    unsigned head, count, bytes;
    bool running, hasNext;
    uint32_t anchor, next;
    uint64_t start;
    float scratch[Frames*Channels];
};

Buffered51 *open51(const uint8_t *p, size_t n, unsigned channels) {
    if (channels < Channels || !p || n < 20 || n > 1024 || memcmp(p+4,"dapa",4) ||
        p[0] || p[1] || (size_t(p[2])<<8 | p[3]) != n) return nullptr;
    apac::GlobalConfig config{};
    config.Reset();
    apac::BitstreamReader bits(p+14, n-14);
    if (config.Deserialize(bits) != apac::kOk || bits.BitsRemaining()<0 ||
        config.sampleRate != SampleRate || config.frameLength != Frames ||
        config.layout.tag != 0x007c0006 || config.numChannels != Channels)
        return nullptr;
    void *mem = malloc(sizeof(Buffered51));
    if (!mem) return nullptr;
    auto *s = new(mem) Buffered51{};
    if (s->decoder.Initialize(config) != apac::kOk ||
        s->decoder.NumChannels()!=Channels || s->decoder.FrameLength()!=Frames) {
        s->~Buffered51(); free(s); return nullptr;
    }
    return s;
}

static void pop(Buffered51 *s) {
    Unit &u = s->ring[s->head];
    s->bytes -= u.bytes;
    free(u.data);
    s->head = (s->head+1)%MaxUnits;
    s->count--;
}

void flush51(Buffered51 *s) {
    s->running = s->hasNext = false;
    while (s->count) pop(s);
    s->decoder.Reset();
}

void close51(Buffered51 *s) {
    if (!s) return;
    flush51(s);
    s->~Buffered51();
    free(s);
}

Result enqueue51(Buffered51 *s, uint32_t t, const uint8_t *unit, size_t len) {
    // Restrict to independently decodable type-1 packets, as measured for
    // CarPlay index 65. Discontinuous input must start a new queue.
    if (!unit || len < 2 || len > 8192 || (unit[0]>>6)!=1 ||
        (s->hasNext && t!=s->next)) return Invalid;
    if (s->count==MaxUnits || s->bytes+len>MaxBytes) return Wait;
    auto *copy = static_cast<uint8_t *>(malloc(len));
    if (!copy) return Wait;
    memcpy(copy,unit,len);
    s->ring[(s->head+s->count)%MaxUnits] = {copy,t,uint32_t(len)};
    s->count++;
    s->bytes+=len;
    s->hasNext=true;
    s->next=t+Frames;
    return Ready;
}

void anchor51(Buffered51 *s, uint32_t t, uint64_t at_ns) {
    s->anchor=t;
    s->start=at_ns;
    s->running=true;
}
void pause51(Buffered51 *s) { s->running=false; }

Result render51(Buffered51 *s, uint64_t now, Block51 *out) {
    if (!out) return Invalid;
    if (!s->running) return Wait;
    // A seek skips whole units in one pass, including across RTP wrap.
    // Reject partial packet starts instead of shifting a channel or timestamp.
    while (s->count && int32_t(s->ring[s->head].time-s->anchor)<0) {
        if (int32_t(s->ring[s->head].time-s->anchor)>-Frames) return Invalid;
        pop(s);
        s->decoder.Reset();
    }
    if (!s->count) return Wait;
    Unit &u=s->ring[s->head];
    uint64_t offset = uint64_t(u.time-s->anchor)*1000000000ULL/SampleRate;
    if (offset>UINT64_MAX-s->start) return Invalid;
    uint64_t pts=s->start+offset;
    if (pts>now) return Wait;
    uint32_t frames=0;
    if (s->decoder.DecodeFrame(u.data,u.bytes,s->scratch,&frames)!=apac::kOk ||
        frames!=Frames) {
        flush51(s);
        return Invalid;
    }
    out->timestamp=u.time;
    out->pts_ns=pts;
    pop(s);
    // The cookie identifies MPEG_5_1_D. Preserve the actual LFE channel.
    constexpr unsigned order[] = {1,2,0,5,3,4};
    for (unsigned i=0; i<Frames; ++i) {
        for (unsigned j=0; j<Channels; ++j) {
            float x=s->scratch[i*Channels+order[j]];
            if (!isfinite(x)) { flush51(s); return Invalid; }
            pack103(out->samples+3*(i*Channels+j),x);
        }
    }
    return Ready;
}

void packet51(uint8_t (&dst)[WireBytes], uint32_t generation, const Block51 &block) {
    static_assert(__BYTE_ORDER__==__ORDER_LITTLE_ENDIAN__, "requires a little-endian target");
    header103(dst,Channels,generation,block.timestamp);
    memcpy(dst+16, block.samples, PcmBytes);
}
