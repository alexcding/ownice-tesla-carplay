/* Two independent digitizers, slot ID, state, little-endian X, Y.
 * Coordinates are in the active CarPlay display's logical units. */
#include <stdint.h>
#include "../stream_diag.h"

extern void *malloc(unsigned);
extern void *touch_device(void);
extern unsigned *touch_seen(void);
extern int HIDDevicePostReport(void *, const void *, unsigned);

static void le16(uint8_t *p, unsigned n) {
    p[0] = n;
    p[1] = n >> 8;
}

__attribute__((noinline))
static void encode(uint8_t *r, unsigned x, unsigned y, unsigned down) {
    r[0] = 0;
    r[1] = down != 0;
    le16(r+2, x);
    le16(r+4, y);
    r[6] = 1;
    r[7] = (x & y & 0x40000000u) != 0;
    le16(r+8, (x >> 16) & 0x3fff);
    le16(r+10, (y >> 16) & 0x3fff);
}

#define STATUS ZQ_DIAG_WEB "zq-touch-hid.txt"
// Run the actual packer at registration. No input is posted to the phone.
static int check_slots(void) {
    uint8_t r[12];
    encode(r,0x43450012u,0x467800abu,1);
    static const uint8_t pair[] = {0,1,18,0,171,0,1,1,0x45,3,0x78,6};
    for (unsigned i=0; i<sizeof(pair); i++) if (r[i]!=pair[i]) return 0;
    encode(r,0x43450012u,0x467800abu,0);
    if (r[1] || !r[7] || r[6]!=1) return 0;
    encode(r,0x43450012u,0x067800abu,0);
    return !r[1] && !r[7];
}

int dual_descriptor(uint8_t **result, unsigned *size, uint16_t w, uint16_t h) {
    // Screen with two logical finger collections. Use the dimensions
    // supplied by the receiver, including when the view area is cropped.
    static const uint8_t header[] = {5,13,9,4,0xa1,1};
    static const uint8_t finger[] = {
        5,13,9,0x22,0xa1,2, 9,0x38,0x75,8,0x95,1,0x81,2,
        0x15,0,0x25,1, 9,0x33,0x75,1,0x95,1,0x81,2,0x95,7,0x81,3,
        5,1,0x26,0,0,9,0x30,0x75,16,0x95,1,0x81,2,
        0x26,0,0,9,0x31,0x81,2,0xc0
    };
    unsigned length = sizeof(header) + 2*sizeof(finger) + 1;
    uint8_t *buf = malloc(length);
    if (!buf) return -6728;
    unsigned offset = 0;
    for (unsigned i=0; i<sizeof(header); i++) buf[offset++] = header[i];
    for (unsigned slot=0; slot<2; slot++) {
        uint8_t *p = buf + offset;
        for (unsigned i=0; i<sizeof(finger); i++) p[i] = finger[i];
        le16(p+33,w);
        le16(p+44,h);
        offset += sizeof(finger);
    }
    buf[offset] = 0xc0;
    *result = buf;
    *size = length;
    *touch_seen() = 0;
    zq_diag_write(STATUS, check_slots() ? length : 0, w, h);
    return 0;
}

void dual_touch(unsigned x, unsigned y, unsigned down) {
    void *device = touch_device();
    if (!device) return;
    uint8_t report[12];
    encode(report,x,y,down);
    int rc = HIDDevicePostReport(device,report,sizeof(report));
    // Record the first dual submission once per session. No coordinates.
    if (report[1] && report[7] && !*touch_seen()) {
        *touch_seen() = 1;
        zq_diag_write(STATUS, sizeof(report), 2, rc);
    }
}
