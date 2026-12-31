/* Screen, HID and video share a canvas. Each area starts at (0,0), so the
 * browser can use source-pixel coordinates without an offset. */
#include "view_display.h"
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
static long long integer(void *d, const char *s) {
    void *v = get(d, s);
    int err = -1;
    long long value = v ? CFGetInt64(v, &err) : 0;
    return err ? 0 : value;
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
static unsigned area_count(unsigned full) {
#ifdef ZQ_EXTENDED_VIEWS
    if (full >= 1920) return 9;
#endif
    return zq_wide_width(full) ? 3 : 2;
}
static void *adjacent(unsigned index, unsigned full) {
    void *a = array();
    unsigned count = area_count(full);
    for (unsigned i = 0; a && i < count; i++) {
        if (i == index) continue;
        void *n = CFNumberCreateInt64(i);
        if (n) CFArrayAppendValue(a, n);
        drop(n);
    }
    if (a && CFArrayGetCount(a) != (long)count - 1) { drop(a); return 0; }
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

#ifdef ZQ_EXTENDED_VIEWS
static unsigned area_height(const unsigned short *r, unsigned h) {
    return r[1] < h ? r[1] : h;
}
static int append_views(void *areas,unsigned full,unsigned h) {
    const unsigned short (*table)[2]=zq_layout(h);
    if (!table) return append_area(areas,full,h) &&
        append_area(areas,zq_secondary_width(full),full == 1184 ? 666 : h);
    for (unsigned i=0;i<area_count(full);i++)
        if (!append_area(areas,table[i][0],area_height(table[i],h))) return 0;
    return 1;
}
#endif

/* High half holds the negotiated height. Low half is the query result. */
void zq_declare_areas(void *info) {
    __atomic_store_n(zq_view_ready(), 0, __ATOMIC_RELEASE);
    void *displays = get(info, "displays");
    if (!displays || CFGetTypeID(displays) != CFArrayGetTypeID() || CFArrayGetCount(displays) != 1) return;
    void *d = CFArrayGetValueAtIndex(displays, 0);
    if (!d || CFGetTypeID(d) != CFDictionaryGetTypeID() ||
        get(d, "viewAreas") || get(d, "initialViewArea") || get(d, "adjacentViewAreas")) return;
    /* A silent-session restart deliberately changes the height by two. */
    long long height = integer(d, "heightPixels");
#ifdef ZQ_EXTENDED_VIEWS
    if (height < 718 || height > 1620) return;
#else
    if (height < 718 || height > 1440) return;
#endif
    unsigned full = zq_full_width(height);
    if (!full || integer(d, "widthPixels") != full) return;
    /* Stock 1S70 does not label the main display. Do not relabel other displays. */
    if (get(d, "type") ? integer(d, "type") != 110 : !number(d, "type", 110)) return;
    /* Match DiPlay's host-driven configuration. Transition support belongs
     * to the display and all area rectangles share its UUID. */
    void *areas = array(), *adj = adjacent(0,full), *initial = CFNumberCreateInt64(0);
    void *vk = str("viewAreas"), *ik = str("initialViewArea"), *ak = str("adjacentViewAreas");
    if (areas && adj && initial && vk && ik && ak &&
#ifdef ZQ_EXTENDED_VIEWS
        append_views(areas,full,height) && CFArrayGetCount(areas)==(long)area_count(full) &&
#else
        append_area(areas, full, height) &&
        append_area(areas, zq_secondary_width(full), full == 1184 ? 666 : height) &&
        (!zq_wide_width(full) || append_area(areas, zq_wide_width(full), zq_wide_height(full))) &&
        CFArrayGetCount(areas) == (zq_wide_width(full) ? 3 : 2) &&
#endif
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

/* Encode the known integer dimensions (512..4095) as exact IEEE 754
 * binary32 bits without touching the caller's VFP registers. */
static unsigned pixel_bits(unsigned n) {
    if (n >= 2048) return 0x45000000u + ((n - 2048) << 12);
    if (n >= 1024) return 0x44800000u + ((n - 1024) << 13);
    return 0x44000000u + ((n - 512) << 14);
}

/* Confirm only a declared crop with matching display size and origin. */
void zq_area_config(const unsigned *header) {
    unsigned *state = zq_view_ready();
    unsigned seen = __atomic_load_n(state, __ATOMIC_ACQUIRE);
    unsigned h = seen >> 16, full = zq_full_width(h);
    if (!full) return;
    unsigned height = pixel_bits(h), width = pixel_bits(full);
    unsigned side = zq_secondary_width(full), wide = zq_wide_width(full);
    unsigned result = 1;
    if (header[4] == width && header[5] == height && !header[8] && !header[9]) {
#ifdef ZQ_EXTENDED_VIEWS
        const unsigned short (*table)[2]=zq_layout(h);
        if (table) {
            for (unsigned i=0;i<area_count(full);i++)
                if (header[10]==pixel_bits(table[i][0]) &&
                    header[11]==pixel_bits(area_height(table[i],h)))
                    result = i==0 ? 0 : i<=2 ? table[i][0] : 0x4000u+i;
        } else
#endif
        if (full == 1184) {
            if (header[10] == width && header[11] == pixel_bits(666)) result = 666;
            if (header[10] == width && header[11] == height) result = h;
        } else if (header[10] == pixel_bits(side) && header[11] == height) {
            result = side;
        } else if (wide && header[10] == pixel_bits(wide) && header[11] == pixel_bits(zq_wide_height(full))) {
            result = wide;
        }
    }
    unsigned next = (seen & 0xffff0000) | result;
    __atomic_compare_exchange_n(state, &seen, next, 0, __ATOMIC_RELEASE, __ATOMIC_RELAXED);
}

/* A query reads only the last configuration. A normal return code describes
 * submission only. It is not a phone acknowledgement. */
int zq_switch_area(void *session, unsigned index) {
    unsigned *state = zq_view_ready();
    unsigned seen = __atomic_load_n(state, __ATOMIC_ACQUIRE);
    if (!session || !seen) return -2;
    if (index == 3) return (int)(seen & 0xffff);
    unsigned full = zq_full_width(seen >> 16);
#ifdef ZQ_EXTENDED_VIEWS
    if (index>3) index--; // operation 3 is reserved for queries
    if (!full || index >= area_count(full)) return -2;
    const unsigned short (*table)[2]=zq_layout(seen >> 16);
    unsigned target = table ? (index==0 ? 0 : index<=2 ? table[index][0] : 0x4000u+index) :
        full==1184 ? (index ? 666 : seen >> 16) : index ? zq_secondary_width(full) : 0;
#else
    if (!full || index > 2 || (index == 2 && !zq_wide_width(full))) return -2;
    unsigned target = full == 1184 ? (index ? 666 : seen >> 16) :
                      index == 2 ? zq_wide_width(full) : index ? zq_secondary_width(full) : 0;
#endif
    if ((seen & 0xffff) != target) {
        unsigned pending = (seen & 0xffff0000) | 1;
        __atomic_compare_exchange_n(state, &seen, pending, 0, __ATOMIC_RELEASE, __ATOMIC_RELAXED);
    }
    int err = -1;
    void *uuid = zq_display_uuid(0, &err);
    if (err || !uuid || CFGetTypeID(uuid) != CFStringGetTypeID()) { drop(uuid); return -3; }
    void *cmd = dict(), *params = dict(), *type = str("updateViewArea"), *adj = adjacent(index,full);
    int status = -4;
    if (cmd && params && put(params, "uuid", uuid) && number(params, "viewAreaIndex", index) &&
        number(params, "animationDurationMillis", full == 1184 ? 0 : 300) && put(params, "adjacentViewAreas", adj) &&
        put(cmd, "type", type) && put(cmd, "params", params))
        status = AirPlayReceiverSessionSendCommand(session, cmd, 0, 0);
    drop(adj); drop(type); drop(params); drop(cmd); drop(uuid);
    return status;
}
