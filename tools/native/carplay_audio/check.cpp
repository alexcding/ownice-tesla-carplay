// SPDX-License-Identifier: GPL-3.0-only
#include "buffer.h"
#include <stdio.h>
#include <stdlib.h>
#include <unistd.h>
#include <grp.h>
#include <time.h>
#include <string.h>
#define CHECK(x) do { if (!(x)) {printf("failed line %d\n",__LINE__);return 1;} } while(0)

static uint64_t clock_ns() {
    timespec ts;
    clock_gettime(CLOCK_MONOTONIC,&ts);
    return uint64_t(ts.tv_sec)*1000000000+ts.tv_nsec;
}

int main() {
    FILE *f=fopen("check.bin","rb");
    CHECK(f);
    CHECK(setgroups(0,nullptr)==0 && setgid(65534)==0 && setuid(65534)==0);
    uint8_t cookie[1024], packet[8192];
    uint32_t n, count;
    uint16_t len[80];
    CHECK(fread(&n,4,1,f)==1 && n<=sizeof cookie);
    CHECK(fread(&count,4,1,f)==1 && count>=72 && count<=80);
    CHECK(fread(cookie,1,n,f)==n && fread(len,2,count,f)==count);
    CHECK(!open51(cookie,n,2) && !open51(cookie,n-1,6));
    auto *s=open51(cookie,n,6);
    CHECK(s);
    uint32_t base=0xffffc000u, total=0;
    for (unsigned i=0; i<count; ++i) {
        CHECK(len[i]<=sizeof packet && fread(packet,1,len[i],f)==len[i]);
        // Local MP4 starts with a silent type-2 priming packet.
        if (!i && (packet[0]>>6)==2) continue;
        CHECK(enqueue51(s,base+total*Frames,packet,len[i])==Ready);
        ++total;
    }
    fclose(f);
    CHECK(total>=72 && enqueue51(s,base,packet,len[count-1])==Invalid);
    Block51 out;
    uint64_t anchor=2500000000ULL, begin=clock_ns(), elapsed=0;
    CHECK(render51(s,anchor,&out)==Wait);
    anchor51(s,base,anchor);
    uint64_t energy[6][6]={};
    Block51 markers{};
    uint8_t wire[WireBytes];
    for (unsigned i=0;i<total;i++) {
        uint32_t time=base+i*Frames;
        if (i==20) {
            pause51(s);
            CHECK(render51(s,UINT64_MAX,&out)==Wait);
            anchor51(s,time,anchor+1000000000);
        }
        uint64_t pts=anchor+(i>=20 ? 1000000000ULL : 0)+
            uint64_t(i>=20 ? i-20 : i)*Frames*1000000000/SampleRate;
        CHECK(render51(s,pts-1,&out)==Wait);
        CHECK(render51(s,pts,&out)==Ready && out.timestamp==time && out.pts_ns==pts);
        packet51(wire,1,out);
        CHECK(!memcmp(wire+16,out.samples,PcmBytes));
        unsigned channel=i/12;
        // Retain 128 samples per marker only from this generated fixture.
        if (channel<6 && i%12==7)
            memcpy(markers.samples+channel*128*6*3,out.samples,128*6*3);
        if(channel<6 && i%12>=3 && i%12<=10)
            for (unsigned j=0;j<Frames*Channels;j++) {
                int64_t x=unpack103(out.samples+3*j);
                energy[channel][j%6]+=x*x;
            }
    }
    elapsed=clock_ns()-begin;
    printf("frames %u decode-us %llu\n",total*Frames,(unsigned long long)(elapsed/1000));
    bool mapped=true;
    for(unsigned i=0;i<6;i++) {
        unsigned peak=0;
        for (unsigned j=0;j<6;j++)
            if (energy[i][j]>energy[i][peak]) peak=j;
        printf("marker %u peak %u\n",i,peak);
        if(peak!=i || !energy[i][i]) mapped=false;
    }
    CHECK(mapped);
    CHECK(enqueue51(s,base+total*Frames,packet,len[count-1])==Ready);
    flush51(s);
    anchor51(s,0,anchor);
    CHECK(render51(s,UINT64_MAX,&out)==Wait);
    CHECK(enqueue51(s,0,packet,len[count-1])==Ready);
    CHECK(render51(s,anchor,&out)==Ready && out.timestamp==0);
    // Bound both duration and byte capacity even under backpressure.
    flush51(s);
    for (unsigned i=0;i<SampleRate*120/Frames;i++)
        CHECK(enqueue51(s,i*Frames,packet,len[count-1])==Ready);
    CHECK(enqueue51(s,(SampleRate*120/Frames)*Frames,packet,len[count-1])==Wait);
    close51(s);
    markers.timestamp=base;
    packet51(wire,27,markers);
    printf("packet ");
    for(unsigned i=0;i<WireBytes;i++)printf("%02x",wire[i]);
    printf("\n");
    puts("APAC 5.1 order pause wrap restart passed");
}
