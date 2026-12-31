// Simulator boundary after AirPlay negotiation. Decode one stream at a time.
// Input: fourcc, sized codec config, then sized raw access units (BE32 sizes).
// Output per packet: BE32 rate, BE32 frame count, interleaved stereo float32 LE.
// The ARM guest never opens an audio device.
#include <arpa/inet.h>
#include <errno.h>
#include <netinet/tcp.h>
#include <signal.h>
#include <stdio.h>
#include <string.h>
#include <unistd.h>
#include <libavcodec/avcodec.h>

static int transfer(int fd, void *p, size_t len, int sending) {
    unsigned char *bytes = p;
    while (len) {
        ssize_t n = sending ? write(fd, bytes, len) : read(fd, bytes, len);
        if (n < 0 && errno == EINTR) continue;
        if (n <= 0) return 0;
        bytes += n;
        len -= n;
    }
    return 1;
}

static unsigned size_field(int fd) {
    uint32_t size;
    return transfer(fd, &size, sizeof size, 0) ? ntohl(size) : 0;
}

static int output(int fd, const AVFrame *frame) {
    float pcm[4096 * 2];
    int count = frame->nb_samples, rate = frame->sample_rate;
    if (count <= 0 || count > 4096 || frame->ch_layout.nb_channels != 2 ||
        (rate != 44100 && rate != 48000)) return 0;
    for (int c = 0; c < 2; c++) {
        const void *p = frame->data[c];
        for (int i = 0; i < count; i++) {
            float value;
            switch (frame->format) {
            case AV_SAMPLE_FMT_S16P: value = ((const int16_t *)p)[i] / 32768.0f; break;
            case AV_SAMPLE_FMT_S32P: value = ((const int32_t *)p)[i] / 2147483648.0f; break;
            case AV_SAMPLE_FMT_FLTP: value = ((const float *)p)[i]; break;
            default: return 0;
            }
            pcm[i * 2 + c] = value;
        }
    }
    uint32_t header[] = {htonl(rate), htonl(count)};
    return transfer(fd, header, sizeof header, 1) &&
           transfer(fd, pcm, count * 2 * sizeof(float), 1);
}

static void decode(int fd) {
    char type[4];
    if (!transfer(fd, type, sizeof type, 0)) return;
    unsigned n = size_field(fd);
    int alac = !memcmp(type, "alac", 4);
    if (alac ? n != 36 : (memcmp(type, "aace", 4) || n != 4)) return;
    const AVCodec *codec = avcodec_find_decoder(alac ? AV_CODEC_ID_ALAC : AV_CODEC_ID_AAC);
    AVCodecContext *ctx = avcodec_alloc_context3(codec);
    AVPacket *packet = av_packet_alloc();
    AVFrame *frame = av_frame_alloc();
    if (!ctx || !packet || !frame) goto cleanup;
    ctx->extradata = av_mallocz(n + AV_INPUT_BUFFER_PADDING_SIZE);
    ctx->extradata_size = n;
    if (!ctx->extradata || !transfer(fd, ctx->extradata, n, 0)) goto cleanup;
    if (alac) {
        const uint8_t *a = ctx->extradata;
        if (memcmp(a + 4, "alac", 4) || (a[17] != 16 && a[17] != 24) || a[21] != 2)
            goto cleanup;
        ctx->sample_rate = a[32] * 16777216u + a[33] * 65536u + a[34] * 256u + a[35];
    } else {
        // MPEG-4 AudioSpecificConfig, escaped AOT 39 and stereo channel config.
        const uint8_t *a = ctx->extradata;
        if (a[0] != 0xf8 || (a[1] & 0xe1) != 0xe0 || (a[2] >> 5) != 2) goto cleanup;
        int index = (a[1] >> 1) & 15;
        if (index != 3 && index != 4) goto cleanup;
        ctx->sample_rate = index == 3 ? 48000 : 44100;
    }
    if (ctx->sample_rate != 44100 && ctx->sample_rate != 48000) goto cleanup;
    av_channel_layout_default(&ctx->ch_layout, 2);
    if (avcodec_open2(ctx, codec, NULL) < 0) goto cleanup;
    while ((n = size_field(fd)) && n <= 65536) {
        if (av_new_packet(packet, n) < 0 || !transfer(fd, packet->data, n, 0)) break;
        if (avcodec_send_packet(ctx, packet) < 0 || avcodec_receive_frame(ctx, frame) < 0)
            break;
        if ((!alac && ctx->profile != AV_PROFILE_AAC_ELD) || !output(fd, frame)) break;
        av_packet_unref(packet);
        av_frame_unref(frame);
    }
cleanup:
    av_frame_free(&frame);
    av_packet_free(&packet);
    avcodec_free_context(&ctx);
}

int main(void) {
    signal(SIGPIPE, SIG_IGN);
    int server = socket(AF_INET, SOCK_STREAM, 0);
    struct sockaddr_in addr = {.sin_family = AF_INET, .sin_port = htons(19004)};
    if (bind(server, (void *)&addr, sizeof addr) || listen(server, 2)) return 1;
    puts("AIR AUDIO READY");
    fflush(stdout);
    for (;;) {
        int fd = accept(server, NULL, NULL);
        if (fd < 0) { if (errno == EINTR) continue; return 1; }
        int one = 1;
        setsockopt(fd, IPPROTO_TCP, TCP_NODELAY, &one, sizeof one);
        decode(fd);
        close(fd);
    }
}
