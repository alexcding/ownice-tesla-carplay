#include "../native/cast_demux.h"

static int endpoint(int type, int port) {
    int fd = socket(AF_INET, type, 0);
    struct sockaddr_in address = {.sin_family=AF_INET, .sin_port=htons(port)};
    // The isolated guest has only a restricted QEMU user network.
    if (fd < 0 || bind(fd, (struct sockaddr *)&address, sizeof address)) {
        perror("bind"); exit(1);
    }
    return fd;
}

int main(void) {
    signal(SIGPIPE, SIG_IGN);
    int udp = endpoint(SOCK_DGRAM, 19000), server = endpoint(SOCK_STREAM, 19001);
    if (listen(server, 1)) return 1;
    puts("MP2T READY");
    fflush(stdout);
    int out = accept(server, NULL, NULL);
    if (out < 0) return 1;
    uint8_t packet[65536];
    for (;;) {
        ssize_t n = recv(udp, packet, sizeof packet, 0);
        if (n < 0 && errno != EINTR) return 1;
        if (n > 0) rtp(out, packet, (size_t)n);
    }
}
