/* Single-contact input over the stock 2.9.11 loopback control stream. */
#include <stddef.h>
#include <stdint.h>

extern int FoxClientConnect(int fd, int port);
extern int setsockopt(int, int, int, const void *, unsigned);
extern int *zq_control_fd(void);
extern void *zq_control_mutex(void);
extern int pthread_mutex_lock(void *);
extern int pthread_mutex_unlock(void *);
extern int send(int, const void *, unsigned, int);
extern int close(int);
extern void zq_shutdown_control(int);

int zq_control_connect(int fd, int port) {
    int result = FoxClientConnect(fd, port);
    if (result == 0) {
        const int on = 1;
        /* Linux IPPROTO_TCP, TCP_NODELAY. A failed hint leaves a usable socket. */
        (void)setsockopt(fd, 6, 1, &on, sizeof(on));
    }
    return result;
}

/* Serialize the owner's close with the entire send, including shutdown.
 * Otherwise the numeric descriptor could be recycled between retries. */
void zq_control_close(int fd) {
    void *mutex = zq_control_mutex();
    pthread_mutex_lock(mutex);
    *zq_control_fd() = 0;
    close(fd);
    pthread_mutex_unlock(mutex);
}

/* The stock initializer fills all 56 bytes including the protobuf descriptor.
 * Keep its serializer and field presence bits, including for zero coordinates. */
struct input {
    uint32_t base[3], kind, has_x, x, has_y, y, has_state, state, other[4];
};
_Static_assert(sizeof(struct input) == 56, "input ABI");
extern void zj__control__input__init(struct input *);
extern size_t zj__control__input__get_packed_size(const struct input *);
extern size_t zj__control__input__pack(const struct input *, uint8_t *);

struct message {
    uint32_t magic, kind, length;
    uint8_t body[64];
};
_Static_assert(offsetof(struct message, body) == 12, "loopback header ABI");

static int send_touch(int fd, uint32_t x, uint32_t y, uint32_t state) {
    if (fd <= 0) return 0; /* stock disconnected state */
    struct input input;
    struct message msg;
    zj__control__input__init(&input);
    input.kind = 8;
    input.has_x = input.has_y = input.has_state = 1;
    input.x = x;
    input.y = y;
    input.state = state;
    msg.magic = 0x9988; /* little endian, reserved bytes zero */
    msg.kind = input.kind;
    msg.length = zj__control__input__get_packed_size(&input);
    if (!msg.length || msg.length > sizeof(msg.body) ||
        zj__control__input__pack(&input, msg.body) != msg.length) return -1;

    /* Keep the mutex across short writes. Once a prefix is on the wire,
     * the next command must never be read as the rest of this message. */
    unsigned left = offsetof(struct message, body) + msg.length;
    const uint8_t *p = (const uint8_t *)&msg;
    while (left) {
        int n = send(fd, p, left, 0x4000); /* Linux MSG_NOSIGNAL */
        if (n <= 0 || (unsigned)n > left) {
            if (p != (const uint8_t *)&msg) zq_shutdown_control(fd);
            return -1;
        }
        left -= n;
        p += n;
    }
    return 0;
}

int zq_touch_event(uint32_t x, uint32_t y, uint32_t state) {
    void *mutex = zq_control_mutex();
    if (pthread_mutex_lock(mutex)) return -1;
    int result = send_touch(*zq_control_fd(), x, y, state);
    pthread_mutex_unlock(mutex);
    return result;
}
