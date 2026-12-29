/* Observe the old session immediately before command 6. Never retain a
 * controller, walk its mutable array, or publish an address or identifier. */
#include "stream_diag.h"

extern unsigned *zq_controller_events(void);
extern const volatile unsigned *zq_controller_globals(void);
extern const volatile unsigned *zq_controller_selected(void);

void zq_note_controller(unsigned bit) {
    __atomic_fetch_or(zq_controller_events(), bit, __ATOMIC_RELAXED);
}

void zq_trace_restart(void) {
    const volatile unsigned *g = zq_controller_globals();
    /* Server, session, client, controller list. These are presence bits,
     * not a synchronized snapshot of objects owned by the run loop. */
    unsigned present = 0;
    for (unsigned i = 0; i < 4; ++i)
        if (g[i]) present |= 1u << i;
    unsigned selected = !!*zq_controller_selected();
    unsigned events = __atomic_load_n(zq_controller_events(), __ATOMIC_RELAXED);
    zq_diag_write(ZQ_DIAG_WEB "zq-controller.txt", present, selected, events);
}
