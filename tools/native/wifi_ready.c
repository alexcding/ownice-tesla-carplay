/* The wireless CarPlay thread and the control reader share a process.
 * Publish the context only after the vendor has copied the whole reply.
 * The existing three-field check remains in the original wait loop. */
extern unsigned *zq_wifi_ready(void);
extern int north_control_request_wifi_send(void);
extern int usleep(unsigned);

void zq_wifi_reply(unsigned context) {
    const unsigned char *info = (const unsigned char *)context;
    if (info[0xb06] && info[0xb26] && info[0xb46])
        __atomic_store_n(zq_wifi_ready(), context, __ATOMIC_RELEASE);
}

void zq_wifi_request(unsigned context) {
    unsigned *ready = zq_wifi_ready();
    __atomic_store_n(ready, 0, __ATOMIC_RELEASE);
    north_control_request_wifi_send();
    for (unsigned i = 0; i < 50; ++i) {
        if (__atomic_load_n(ready, __ATOMIC_ACQUIRE) == context) break;
        usleep(20000);
    }
}
