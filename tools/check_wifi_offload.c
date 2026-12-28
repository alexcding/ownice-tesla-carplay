/* Query only the named Linux network offload features. No packet traffic,
 * interface configuration, addresses or station information. */
#include <linux/ethtool.h>
#include <linux/sockios.h>
#include <net/if.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/ioctl.h>
#include <sys/socket.h>
#include <unistd.h>

static int read_features(int fd, const char *device) {
    struct ifreq req = {0};
    strcpy(req.ifr_name, device);
    struct ethtool_sset_info *info = calloc(1, sizeof(*info) + sizeof(__u32));
    if (!info) return 1;
    info->cmd = ETHTOOL_GSSET_INFO;
    info->sset_mask = 1ULL << ETH_SS_FEATURES;
    req.ifr_data = (void *)info;
    unsigned n = 0;
    if (ioctl(fd, SIOCETHTOOL, &req) == 0 && info->sset_mask) n = info->data[0];
    free(info);
    if (!n || n > 512) return 1;
    unsigned blocks = (n + 31) / 32;
    struct ethtool_gstrings *names = calloc(1, sizeof(*names) + n * ETH_GSTRING_LEN);
    struct ethtool_gfeatures *features = calloc(1, sizeof(*features) + blocks * sizeof(*features->features));
    int status = 1;
    if (!names || !features) goto done;
    names->cmd = ETHTOOL_GSTRINGS;
    names->string_set = ETH_SS_FEATURES;
    names->len = n;
    req.ifr_data = (void *)names;
    if (ioctl(fd, SIOCETHTOOL, &req) || names->len != n) goto done;
    features->cmd = ETHTOOL_GFEATURES;
    features->size = blocks;
    req.ifr_data = (void *)features;
    if (ioctl(fd, SIOCETHTOOL, &req) || features->size != blocks) goto done;
    for (unsigned i = 0; i < n; ++i) {
        char name[ETH_GSTRING_LEN+1] = {0};
        memcpy(name, names->data + i * ETH_GSTRING_LEN, ETH_GSTRING_LEN);
        if (!strstr(name,"checksum") && !strstr(name,"scatter-gather") &&
            !strstr(name,"segmentation") && !strstr(name,"receive-offload") &&
            !strstr(name,"rx-gro") && !strstr(name,"rx-lro") &&
            !strstr(name,"tls-")) continue;
        if (strspn(name, "abcdefghijklmnopqrstuvwxyz0123456789-") != strlen(name)) continue;
        const struct ethtool_get_features_block *b = &features->features[i/32];
        unsigned bit = 1u << (i%32);
        printf("%s %s active=%u changeable=%u\n", device, name, !!(b->active & bit),
               !!(b->available & ~b->never_changed & bit));
        status = 0;
    }
done:
    free(names);
    free(features);
    return status;
}

int main(void) {
    alarm(5);
    int fd = socket(AF_INET, SOCK_DGRAM, 0);
    if (fd < 0) return 1;
    if (read_features(fd, "lo")) puts("lo unavailable");
    if (read_features(fd, "wlan0")) puts("wlan0 unavailable");
    close(fd);
    return 0;
}
