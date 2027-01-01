// SPDX-License-Identifier: GPL-3.0-only
#pragma once
#include "buffer.h"
#include <plist/plist.h>
#include "endpoint.h"
#include "pcm24.h"

namespace cp103 {
// One serialized instance per authenticated control connection. Caller owns
// plist inputs and responses. Use the same session network timeline in ns.
struct Receiver;
struct Output {
    uint8_t wire[WireBytes];
    size_t size;
    uint64_t due;
    uint32_t generation, timestamp;
    unsigned channels;
};
struct Route {
    Endpoint103 local, peer; // addresses from the authenticated control connection
    unsigned channels;  // actual configured display width
    uint64_t timeline;
};
enum Status { Rejected=-1, Pass=0, Handled=1 };

Receiver *create(Route route);
void destroy(Receiver *r);
// Augment the host's /info and initial SETUP reply, preserving HEVC and viewAreas.
Status info(Receiver *r, plist_t response);
Status enable(Receiver *r, plist_t request, plist_t response);
// Full binary plist dictionaries. Pass leaves non-103 streams with the host.
Status control(Receiver *r, const char *method, plist_t request, plist_t response, uint64_t now);
Result receive(Receiver *r); // nonblocking, bounded by one complete record per call
Result output(Receiver *r, uint64_t now, Output *out,bool direct=false);
bool active(const Receiver *r);
uint32_t generation(const Receiver *r);
unsigned queued(const Receiver *r);
unsigned intakeBudget(const Receiver *r);
unsigned retirement(const Receiver *r);
unsigned rejectedSize(const Receiver *r);
unsigned takeMarkers(Receiver *r);
unsigned takeSkip(Receiver *r);
unsigned waitState(const Receiver *r);
}
