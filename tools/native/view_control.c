#include "stream_diag.h"
#include "display_dpi.h"
#include "view_display.h"
extern int remove(const char *) __attribute__((visibility("hidden")));
extern void *zq_diag_session(void);
extern int AirPlayReceiverSessionForceKeyFrame(void *, void *, void *) __attribute__((visibility("hidden")));

/* Apply density to the actual negotiated CarPlay display. Leave pixel
 * dimensions and maxFPS untouched, including for recovery heights. */
void zq_display_dpi(unsigned *frame) {
    if (frame[3] && frame[3] == zq_full_width(frame[2])) {
        void *f = fopen(ZQ_PAIRED_DISPLAY, "w");
        if (f) fclose(f);
    } else {
        remove(ZQ_PAIRED_DISPLAY);
    }
    /* A different browser can have an older recovery height cached.
     * Report full negotiated pixels here, never the visible side crop. */
    zq_diag_write(ZQ_DIAG_WEB "zq-video-size.txt", frame[3], frame[2], frame[1]);
    if (frame[3] < 320 || frame[3] > 8192 || frame[2] < 240 || frame[2] > 8192) return;
    unsigned dpi = read_dpi();
    if (!dpi || dpi == 120) return;
    frame[8] = (frame[3] * 254u) / (10u * dpi);
    frame[7] = (frame[2] * 254u) / (10u * dpi);
}

/* The high bit of the two-bit operation is bit 23, the low bit is bit 8.
 * 0 full, 1 narrow, 2 wide side, 3 read configuration. Keep the response's
 * legacy low bit. The echoed word identifies the exact operation.
 * Use the matched AirPlay extension with no completion callback. */
void zq_area_control(unsigned word) {
    void *session = zq_diag_session();
    unsigned index = (word >> 8) & 1;
    int result = session ? AirPlayReceiverSessionForceKeyFrame(session, 0, (void *)word) : -1;
    zq_diag_write(ZQ_DIAG_WEB "zq-video-area.txt", word, index, (unsigned)result);
    /* The browser requests a fresh keyframe once its crop is set. */
}
