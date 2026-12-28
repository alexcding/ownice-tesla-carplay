#include "stream_diag.h"
#include "display_dpi.h"
extern void *zq_diag_session(void);
extern int AirPlayReceiverSessionForceKeyFrame(void *, void *, void *) __attribute__((visibility("hidden")));

/* Called after stock computed both integer millimeter values. Restrict
 * overrides to the two-area display. Leave pixels and maxFPS untouched. */
void zq_display_dpi(unsigned *frame) {
    /* A different browser can have an older recovery height cached.
     * Report full negotiated pixels here, never the visible side crop. */
    zq_diag_write(ZQ_DIAG_WEB "zq-video-size.txt", frame[3], frame[2], frame[1]);
    if (frame[3] != 1920 || (frame[2] != 1080 && frame[2] != 1078)) return;
    unsigned dpi = read_dpi();
    if (!dpi || dpi == 120) return;
    frame[8] = (1920u * 254u) / (10u * dpi);
    frame[7] = (frame[2] * 254u) / (10u * dpi);
}

/* Private control word: 0x5A, query bit, 14-bit request ID, area bit, zero low byte.
 * Use the matched AirPlay extension with no completion callback. */
void zq_area_control(unsigned word) {
    void *session = zq_diag_session();
    unsigned index = (word >> 8) & 1;
    int result = session ? AirPlayReceiverSessionForceKeyFrame(session, 0, (void *)word) : -1;
    zq_diag_write(ZQ_DIAG_WEB "zq-video-area.txt", word, index, (unsigned)result);
    /* The browser requests a fresh keyframe once its crop is set. */
}
