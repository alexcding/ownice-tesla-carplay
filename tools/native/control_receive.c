/* Only the control loop uses these handlers. The audio and video listeners
 * have their own calls to the stock header and body readers. */
#include <stdint.h>

extern int RecvFromClient(int, void *, int);

int zq_read_control(int fd, void *out, int length) {
    if (!out || length <= 0) return -1;
    uint8_t *p = out;
    int left = length;
    while (left) {
        int n = RecvFromClient(fd, p, left);
        /* Returning -1 makes the control loop discard the unfinished message
         * and return to its owner, which closes the socket and accepts again. */
        if (n <= 0 || n > left) return -1;
        p += n;
        left -= n;
    }
    return length;
}

int zq_control_header(int fd, uint32_t *kind) {
    uint32_t header[3];
    if (zq_read_control(fd, header, sizeof(header)) < 0 ||
        (header[0] & 0xffff) != 0x9988 || header[2] > INT32_MAX) return -1;
    /* Bytes 2 and 3 are unspecified padding in stock control messages. */
    *kind = header[1];
    return (int)header[2];
}
