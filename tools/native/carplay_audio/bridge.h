// SPDX-License-Identifier: GPL-3.0-only
#pragma once
#include <stdint.h>
#include "endpoint.h"
#include "pcm24.h"

// Same-host ARM ABI, one private SOCK_SEQPACKET pair per authenticated
// session. No filesystem socket or public listener for control messages.
enum { ControlLimit=65536, ControlDiscard103=1 };
struct Request103 {
    uint64_t now, timeline;
    struct Endpoint103 local, peer;
    uint32_t channels, requestBytes, responseBytes;
    char method[32];
};
struct Reply103 {
    uint64_t due;
    int32_t status;
    uint32_t count, channels, generation, timestamp, active;
};

struct Bridge103;
// The owner supplies the NTP reader for its already synchronized CarPlay
// clock. Do not apply a Unix epoch offset to this shared network timeline.
typedef uint64_t (*ReadClock103)(void *clock);
uint64_t bridge_now(ReadClock103 reader, void *clock);
struct Bridge103 *bridge_open(const char *worker, struct Endpoint103 local, struct Endpoint103 peer,
                              unsigned channels, uint64_t timeline);
// All methods serialized by the owning CarPlay session. The caller releases
// the returned CF object if non-null. Preserve the host reply on pass/error.
int bridge_control(struct Bridge103 *b, const char *method, const void *request,
                   const void *original, void **response, uint64_t session_ns);
// Only for the owner of an authenticated CarPlay connection. Method and
// resource are parsed HTTP/RTSP spans, not necessarily NUL-terminated.
// The original host handles its routes first, including all other streams.
// A 1 means the caller owns *response, 0 passes through, -1 rejects.
int bridge_request(struct Bridge103 *b, const char *method, unsigned method_len,
                   const char *resource, unsigned resource_len,
                   const void *request, const void *original, void **response,
                   uint64_t session_ns);
int bridge_poll(struct Bridge103 *b,int direct, uint64_t session_ns, struct Reply103 *reply,
                uint8_t *pcm, unsigned capacity);
int bridge_disconnected(const struct Bridge103 *b);
int bridge_active(const struct Bridge103 *b);
#ifdef OWNICE_ASYNC_MEDIA
int bridge_discard_music(const struct Bridge103 *b);
#endif
void bridge_close(struct Bridge103 *b);
