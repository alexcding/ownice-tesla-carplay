/* SETUP can precede /info. The stock display builder knows the physical
 * geometry before either request. Share only the paired-layout capability
 * between the two libraries, in the adapter's volatile runtime directory. */
#define ZQ_PAIRED_DISPLAY "/dev/zq-paired-display"

#ifdef ZQ_EXTENDED_VIEWS
#include "multitouch/layouts.h"
#endif

/* Match only the declared canvases and their two-line recovery variants. */
static inline unsigned zq_full_width(unsigned h) {
#ifdef ZQ_EXTENDED_VIEWS
    const unsigned short (*layout)[2] = zq_layout(h);
    if (layout) return layout[0][0];
#endif
    if (h == 920 || h == 918) return 1184;
    if (h == 720 || h == 718) return 1280;
    if (h == 1080 || h == 1078) return 1920;
    if (h == 1296 || h == 1294) return 2304;
    if (h == 1440 || h == 1438) return 2560;
    return 0;
}
/* Index 0 always fills the stream. Index 1 trims height on the side-sized
 * canvas and width on landscape canvases. */
static inline unsigned zq_secondary_width(unsigned w) {
    if (w == 1184) return w;
    if (w == 1280) return 784;
    if (w == 2304) return 1408;
    if (w == 2560) return 1552;
    return 1168;
}
/* The third area preserves the aspect ratio of the wider Tesla side
 * window, with aligned widths and even heights for each display. */
static inline unsigned zq_wide_width(unsigned w) {
    return w == 2560 ? 1584 : w == 2304 ? 1424 : w == 1920 ? 1184 : 0;
}
static inline unsigned zq_wide_height(unsigned w) {
    return w == 2560 ? 1230 : w == 2304 ? 1106 : w == 1920 ? 920 : 0;
}
