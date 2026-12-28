/* Experimental two-area main display. Screen, HID and video share a canvas.
 * Both areas start at (0,0), so the browser can use source-pixel coordinates. */
extern void *CFDictionaryCreateMutable(void *, long, const void *, const void *);
extern void CFDictionarySetValue(void *, const void *, const void *) __attribute__((visibility("hidden")));
extern void *CFDictionaryGetValue(const void *, const void *);
extern void *CFArrayCreateMutable(void *, long, const void *);
extern void CFArrayAppendValue(void *, const void *);
extern long CFArrayGetCount(const void *);
extern void *CFArrayGetValueAtIndex(void *, long);
extern void *CFNumberCreateInt64(long long);
extern long long CFGetInt64(const void *, int *);
extern unsigned CFGetTypeID(const void *), CFArrayGetTypeID(void), CFDictionaryGetTypeID(void), CFStringGetTypeID(void);
extern void *CFStringCreateWithCString(void *, const char *, unsigned);
extern void CFRelease(const void *);
extern const void *zq_dict_keys(void), *zq_dict_values(void), *zq_array_values(void);
extern unsigned *zq_view_ready(void);
/* Unlike the callback tables, the CoreUtils Boolean is a pointer variable. */
extern void *const *zq_cf_true(void);
extern void *zq_display_uuid(void *, int *);
extern int AirPlayReceiverSessionSendCommand(void *, void *, void *, void *);

static void drop(void *value) { if (value) CFRelease(value); }
static void *str(const char *s) { return CFStringCreateWithCString(0, s, 0x08000100); }
static void *dict(void) { return CFDictionaryCreateMutable(0, 0, zq_dict_keys(), zq_dict_values()); }
static void *array(void) { return CFArrayCreateMutable(0, 0, zq_array_values()); }
static void *get(void *d, const char *s) {
    void *k = str(s);
    void *v = k ? CFDictionaryGetValue(d, k) : 0;
    drop(k);
    return v;
}
static int matches(void *d, const char *s, int value) {
    void *v = get(d, s);
    int err = -1;
    return v && CFGetInt64(v, &err) == value && !err;
}
static int put(void *d, const char *s, void *v) {
    void *k = str(s);
    if (k && v) CFDictionarySetValue(d, k, v);
    int ok = k && v && CFDictionaryGetValue(d, k) == v;
    drop(k);
    return ok;
}
static int number(void *d, const char *s, int n) {
    void *v = CFNumberCreateInt64(n);
    int ok = put(d, s, v);
    drop(v);
    return ok;
}
static void *adjacent(unsigned index) {
    void *a = array(), *n = CFNumberCreateInt64(1 - index);
    if (a && n) CFArrayAppendValue(a, n);
    drop(n);
    if (a && CFArrayGetCount(a) != 1) { drop(a); return 0; }
    return a;
}
static void *rect(int width, int height) {
    void *r = dict();
    if (r && number(r, "originXPixels", 0) && number(r, "originYPixels", 0) &&
        number(r, "widthPixels", width) && number(r, "heightPixels", height)) return r;
    drop(r);
    return 0;
}
static int append_area(void *areas, int width, int height) {
    void *area = rect(width, height), *safe = rect(width, height);
    int ok = area && safe && put(safe, "drawUIOutsideSafeArea", *zq_cf_true()) &&
        put(area, "safeArea", safe);
    if (ok) CFArrayAppendValue(areas, area);
    drop(safe);
    drop(area);
    return ok;
}

/* High half holds the negotiated height. Low half is the query result. */
void zq_declare_areas(void *info) {
    __atomic_store_n(zq_view_ready(), 0, __ATOMIC_RELEASE);
    void *displays = get(info, "displays");
    if (!displays || CFGetTypeID(displays) != CFArrayGetTypeID() || CFArrayGetCount(displays) != 1) return;
    void *d = CFArrayGetValueAtIndex(displays, 0);
    if (!d || CFGetTypeID(d) != CFDictionaryGetTypeID() ||
        !matches(d, "widthPixels", 1920) ||
        get(d, "viewAreas") || get(d, "initialViewArea") || get(d, "adjacentViewAreas")) return;
    /* A silent-session restart deliberately changes the height by two. */
    unsigned height = matches(d, "heightPixels", 1080) ? 1080 : 1078;
    if (height == 1078 && !matches(d, "heightPixels", 1078)) return;
    /* Stock 1S70 does not label the main display. Do not relabel other displays. */
    if (get(d, "type") ? !matches(d, "type", 110) : !number(d, "type", 110)) return;
    /* Match DiPlay's host-driven configuration. Transition support belongs
     * to the display and the two area rectangles share its UUID. */
    void *areas = array(), *adj = adjacent(0), *initial = CFNumberCreateInt64(0);
    void *vk = str("viewAreas"), *ik = str("initialViewArea"), *ak = str("adjacentViewAreas");
    if (areas && adj && initial && vk && ik && ak && append_area(areas, 1920, height) &&
        append_area(areas, 1168, height) && CFArrayGetCount(areas) == 2 &&
        put(d, "viewAreaTransitionControl", *zq_cf_true())) {
        CFDictionarySetValue(d, vk, areas);
        CFDictionarySetValue(d, ik, initial);
        CFDictionarySetValue(d, ak, adj);
        if (CFDictionaryGetValue(d, vk) == areas && CFDictionaryGetValue(d, ik) == initial &&
            CFDictionaryGetValue(d, ak) == adj)
            __atomic_store_n(zq_view_ready(), (height << 16) | 1, __ATOMIC_RELEASE);
    }
    drop(vk); drop(ik); drop(ak);
    drop(areas); drop(adj); drop(initial);
}

/* VideoConfig header fields are little-endian IEEE 754. Only accept an
 * exact, top-left 1168-wide view at the declared height.
 * The check runs once per configuration record, not on video frames. */
void zq_area_config(const unsigned *header) {
    unsigned *state = zq_view_ready();
    unsigned seen = __atomic_load_n(state, __ATOMIC_ACQUIRE);
    if (!seen) return;
    unsigned height = (seen >> 16) == 1080 ? 0x44870000 : 0x4486c000;
    int side = header[4] == 0x44f00000 && header[5] == height &&
        header[8] == 0 && header[9] == 0 && header[10] == 0x44920000 && header[11] == height;
    unsigned next = (seen & 0xffff0000) | (side ? 1168 : 1);
    __atomic_compare_exchange_n(state, &seen, next, 0, __ATOMIC_RELEASE, __ATOMIC_RELAXED);
}

/* A query reads only the last configuration. A normal return code describes
 * submission only. It is not a phone acknowledgement. */
int zq_switch_area(void *session, unsigned index) {
    unsigned *state = zq_view_ready();
    unsigned seen = __atomic_load_n(state, __ATOMIC_ACQUIRE);
    if (!session || !seen) return -2;
    if (index == 3) return (int)(seen & 0xffff);
    if (index > 1) return -2;
    if (!index) {
        unsigned full = (seen & 0xffff0000) | 1;
        __atomic_compare_exchange_n(state, &seen, full, 0, __ATOMIC_RELEASE, __ATOMIC_RELAXED);
    }
    int err = -1;
    void *uuid = zq_display_uuid(0, &err);
    if (err || !uuid || CFGetTypeID(uuid) != CFStringGetTypeID()) { drop(uuid); return -3; }
    void *cmd = dict(), *params = dict(), *type = str("updateViewArea"), *adj = adjacent(index);
    int status = -4;
    if (cmd && params && put(params, "uuid", uuid) && number(params, "viewAreaIndex", index) &&
        number(params, "animationDurationMillis", 300) && put(params, "adjacentViewAreas", adj) &&
        put(cmd, "type", type) && put(cmd, "params", params))
        status = AirPlayReceiverSessionSendCommand(session, cmd, 0, 0);
    drop(adj); drop(type); drop(params); drop(cmd); drop(uuid);
    return status;
}
