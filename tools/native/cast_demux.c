// The live receiver supplies datagrams over a private pipe. No ports or
// persistent files, and each projection starts with a fresh parser.
#include "cast_demux.h"
int main(void) {
    uint8_t packet[65536], header[2];
    while (fread(header,1,2,stdin)==2) {
        size_t len=be16(header);
        if (len<12 || fread(packet,1,len,stdin)!=len) return 1;
        rtp(STDOUT_FILENO,packet,len);
    }
    return ferror(stdin) ? 1 : 0;
}
