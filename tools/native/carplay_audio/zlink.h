// SPDX-License-Identifier: GPL-3.0-only
#pragma once
#include "server.h"

// libzlink-main.so on stock BOX_1189B. An established main audio route is
// required. Its sender returns success even without a display connection.
// The owner must end the binding on disconnect, focus loss or route change.
typedef int (*MainAudio103)(const void *data, unsigned bytes, unsigned audio_type,
                            unsigned sample_rate, unsigned channels, unsigned bits);
struct Zlink103 {
    MainAudio103 send;
    unsigned media_type;
    unsigned channels;
    unsigned max_packet;
};
struct Output103 zlink103_output(struct Zlink103 *route);

// Bind only from the owner of an established, bounded, focused display
// route. The host supplies its already loaded libzlink-main/libAirPlay
// handles and keeps the route and libraries alive until server103_close.
// No global session lookup or second copy of the vendor server.
struct Server103 *zlink103_open(struct Zlink103 *route, void *zlink, void *airplay,
        const char *worker, int control_fd, void *clock, uint64_t timeline);
