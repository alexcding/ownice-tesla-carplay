// RTP/MP2T -> length-prefixed Annex B and AAC bridge. One unprotected
// H.264 or HEVC video PES per picture and one AAC ADTS stream. No decoding on the receiver.
#include <arpa/inet.h>
#include <errno.h>
#include <signal.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>

static uint8_t video_buf[2 * 1024 * 1024], audio_buf[65536];
struct stream {
    uint8_t *data;
    size_t capacity, used, expected;
    int pid, cc, active;
    uint32_t pts;
};
static struct stream video = {.data=video_buf,.capacity=sizeof video_buf,.pid=-1,.cc=-1};
static struct stream audio = {.data=audio_buf,.capacity=sizeof audio_buf,.pid=-1,.cc=-1};
static int sequence = -1, waiting = 1;

static unsigned be16(const uint8_t *p) { return (p[0] << 8) | p[1]; }
static void discard(struct stream *s) {
    s->used = s->expected = s->active = 0;
    s->cc = -1;
    if (s == &video) waiting = 1;
}
static void reset(void) { discard(&video); discard(&audio); }

static void send_all(int socket, const void *buf, size_t n) {
    const uint8_t *p = buf;
    while (n) {
        ssize_t sent = write(socket, p, n);
        if (sent < 0 && errno == EINTR) continue;
        if (sent <= 0) exit(1);
        p += sent;
        n -= sent;
    }
}

// The test streams repeat parameter sets before every IDR. After packet loss,
// require a complete restart point in one PES, never a CRA or a delta alone.
static int restart_picture(const uint8_t *frame, size_t used) {
    unsigned avc = 0, hevc = 0;
    for (size_t i = 3; i + 1 < used; ++i) {
        if (frame[i-3] || frame[i-2] || frame[i-1] != 1 || (frame[i] & 128)) continue;
        unsigned type = frame[i] & 31;
        if (type == 7 || type == 8) avc |= 1u << type;
        if (type == 5 && avc == ((1u << 7) | (1u << 8))) return 1;
        // Single-layer HEVC, nonzero temporal_id_plus1.
        if ((frame[i] & 1) || (frame[i+1] & 0xf8) || !(frame[i+1] & 7)) continue;
        type = frame[i] >> 1;
        if (type >= 32 && type <= 34) hevc |= 1u << (type - 32);
        if ((type == 19 || type == 20) && hevc == 7) return 1;
    }
    return 0;
}

static void finish(int out, struct stream *s) {
    const uint8_t *frame = s->data;
    size_t used = s->used;
    if (!s->active || !used || (s->expected && used != s->expected)) { discard(s); return; }
    if (s == &video && waiting) {
        if (!restart_picture(frame, used)) { discard(s); return; }
        waiting = 0;
    }
    // Bit 31 marks AAC. Its payload begins with the low 32 PTS bits (90 kHz).
    uint32_t size = htonl(s == &audio ? 0x80000000u | (uint32_t)(used+4) : (uint32_t)used);
    send_all(out, &size, sizeof size);
    if (s == &audio) {
        uint32_t pts = htonl(s->pts);
        send_all(out, &pts, sizeof pts);
    }
    send_all(out, frame, used);
    s->active = 0;
    s->used = s->expected = 0;
}

static void ts(int out, const uint8_t *p) {
    if (p[0] != 0x47) { reset(); return; }
    int id = be16(p+1) & 8191;
    struct stream *s = id == video.pid ? &video : id == audio.pid ? &audio : NULL;
    size_t offset = 4;
    if (p[3] & 0x20) offset += 1 + p[4];
    if ((p[1] & 0x80) || (p[3] & 0xc0) || offset > 188) {
        if (s) discard(s);
        return;
    }
    if (!(p[3] & 0x10) || offset == 188) return;
    const uint8_t *data = p + offset;
    size_t n = 188 - offset;
    int count = p[3] & 15;
    if (s && s->cc >= 0 && count != ((s->cc + 1) & 15)) discard(s);
    if (p[1] & 0x40) {
        if (n < 9 || memcmp(data, "\0\0\1", 3)) {
            if (s) discard(s);
            return;
        }
        struct stream *kind = (data[3] & 0xf0) == 0xe0 ? &video :
                              (data[3] & 0xe0) == 0xc0 ? &audio : NULL;
        if (!kind || (s && kind != s) || (kind->pid >= 0 && kind->pid != id)) {
            if (s) discard(s);
            return;
        }
        s = kind;
        if (s->active) finish(out, s);
        size_t header = 9 + data[8], size = be16(data+4);
        if (header > n || (size && size+6 <= header) || (data[6] & 0x30)) {
            discard(s); return;
        }
        if (s == &audio) {
            if (!size || !(data[7] & 0x80) || header < 14 ||
                !(data[9]&data[11]&data[13]&1)) { discard(s); return; }
            s->pts = ((uint32_t)(data[9]&6)<<29) | ((uint32_t)(be16(data+10)>>1)<<15)
                     | (be16(data+12)>>1);
        }
        s->pid = id;
        s->expected = size ? size + 6 - header : 0;
        s->active = 1;
        data += header;
        n -= header;
    }
    if (!s || !s->active) return;
    s->cc = count;
    if (n > s->capacity - s->used || (s->expected && s->used+n > s->expected)) {
        discard(s); return;
    }
    memcpy(s->data+s->used, data, n);
    s->used += n;
    if (s->expected && s->used == s->expected) finish(out,s);
}

static void rtp(int out, const uint8_t *p, size_t n) {
    if (n < 12 || p[0] >> 6 != 2 || (p[1] & 127) != 33) return;
    size_t offset = 12 + 4 * (p[0] & 15);
    if (p[0] & 16) {
        if (n < offset+4) return;
        offset += 4 + 4 * be16(p+offset+2);
    }
    if (p[0] & 32) {
        if (!p[n-1] || p[n-1] > n) return;
        n -= p[n-1];
    }
    if (offset >= n || (n-offset)%188) return;
    int seq = be16(p+2);
    if (sequence >= 0) {
        uint16_t delta = (uint16_t)(seq - sequence);
        if (!delta || delta > 32767) return;
        if (delta != 1) reset(); // wait for parameter sets and IDR
    }
    sequence = seq;
    for (; offset < n; offset += 188) ts(out, p+offset);
}

