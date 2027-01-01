// SPDX-License-Identifier: GPL-3.0-only
#pragma once
#include "bridge.h"

struct Server103;
// Called on the render thread. Enqueue one complete 48 kHz PCM block or AAC-LC unit,
// including the CP51 header for both layouts. Return zero on success. Must
// be nonblocking and must not call back into the session.
typedef int (*Write103)(void *context, const struct Reply103 *block, const uint8_t *data);
struct Output103 {
    unsigned channels;
    Write103 write;
    void *context;
    void (*event)(const char *,int);
    int forward_aac; // CP51 v3 stereo only. APAC still renders as CP51 v2.
#ifdef OWNICE_ASYNC_MEDIA
    void (*discard_music)(void);
#endif
};
// Call only from the authenticated CarPlay session owner. The host retains
// its socket, synchronized clock and output until server103_close returns.
struct Server103 *server103_open(const char *worker, int control_fd,
        ReadClock103 read_clock, void *clock, uint64_t timeline, struct Output103 output);
int server103_request(struct Server103 *s, const char *method, unsigned method_len,
        const char *resource, unsigned resource_len, const void *request,
        const void *host_reply, void **response);
// On failure, retire this owner and renegotiate ordinary audio.
unsigned server103_retired(struct Server103 *s,unsigned *reason,unsigned *markers);
int server103_failed(struct Server103 *s);
// Stop dispatch before closing. Close before freeing the session clock.
void server103_close(struct Server103 *s);
