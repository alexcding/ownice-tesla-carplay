// SPDX-License-Identifier: GPL-3.0-only
#pragma once
#include <stdint.h>
#include <stddef.h>
#include "pcm24.h"

// Single owner on the audio worker. Only pass complete, authenticated APAC
// access units. All times refer to the same session clock in nanoseconds.
struct Buffered51;
enum Result { Invalid = -1, Wait = 0, Ready = 1 };
enum { Frames = 1024, Channels = 6, SampleRate = 48000, PcmBytes = Frames*Channels*3 };
struct Block51 {
    uint32_t timestamp;
    uint64_t pts_ns;
    uint8_t samples[PcmBytes]; // FL FR FC LFE LS RS
};
Buffered51* open51(const uint8_t *dapa, size_t size, unsigned output_channels);
void close51(Buffered51 *s);
Result enqueue51(Buffered51 *s, uint32_t timestamp, const uint8_t *unit, size_t len);
void anchor51(Buffered51 *s, uint32_t timestamp, uint64_t at_ns);
void pause51(Buffered51 *s);
void flush51(Buffered51 *s);
Result render51(Buffered51 *s, uint64_t now_ns, Block51 *out);

// One binary message on the adapter-to-display connection. The session
// owner advances generation on replacement, pause/seek and discontinuity.
enum { WireBytes = 16 + PcmBytes };
void packet51(uint8_t (&dst)[WireBytes], uint32_t generation, const Block51 &block);
