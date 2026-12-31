// SPDX-License-Identifier: GPL-3.0-only
#pragma once
#include <stdint.h>
#include <string.h>

namespace cp103 {
// A type-103 stream can switch codecs without another SETUP. Resolve its
// configuration on receipt so later control messages cannot retag queued PCM.
struct Configuration {
    uint64_t id;
    unsigned index, size;
    uint8_t atom[1024];
};
namespace config {
struct Span {
    const uint8_t *p;
    unsigned len;
    bool skip(unsigned n){
        if(n>len)return false;
        p+=n;len-=n;return true;
    }
    bool descriptor(unsigned &type,Span &body){
        if(!len)return false;
        type=*p;skip(1);
        unsigned n=0;
        for(int i=0;i<4 && len;i++){
            unsigned b=*p;skip(1);
            n=(n<<7)|(b&127);
            if(!(b&128)){
                body={p,n};
                return skip(n);
            }
        }
        return false;
    }
};
static bool aac(Span data){
    // MPEG-4 ES_Descriptor, DecoderConfigDescriptor, DecoderSpecificInfo.
    Span es{},decoder{},asc{};
    unsigned type;
    if(!data.descriptor(type,es) || type!=3 || data.len || es.len<3)return false;
    unsigned flags=es.p[2];
    es.skip(3);
    if((flags&128) && !es.skip(2))return false;
    if((flags&64) && (!es.len || !es.skip(es.p[0]+1)))return false;
    if((flags&32) && !es.skip(2))return false;
    bool found=false;
    while(es.len){
        if(!es.descriptor(type,decoder))return false;
        if(type!=4)continue;
        if(decoder.len<13 || decoder.p[0]!=0x40 || (decoder.p[1]>>2)!=5)return false;
        decoder.skip(13);
        while(decoder.len){
            if(!decoder.descriptor(type,asc))return false;
            if(type!=5)continue;
            if(found || asc.len!=2 || asc.p[0]!=0x11 || asc.p[1]!=0x90)return false;
            found=true;
        }
    }
    return found;
}
static bool atoms(Span data,unsigned depth,Configuration &out){
    if(depth>4)return false;
    while(data.len){
        const uint8_t *p=data.p;
        if(data.len<8 || p[0] || p[1])return false;
        unsigned n=p[2]*256u+p[3];
        if(n<8 || !data.skip(n))return false;
        if(!memcmp(p+4,"dapa",4)){
            if(out.size || n<20 || n>sizeof out.atom || p[12]!=8 || p[13])return false;
            out.size=n;
            memcpy(out.atom,p,n);
        }else if(!memcmp(p+4,"frma",4)){
            if(n!=12 || memcmp(p+8,"apac",4))return false;
        }else if(!memcmp(p+4,"apac",4)){
            if(n<12 || p[8] || p[9] || p[10] || p[11] || !atoms({p+12,n-12},depth+1,out))
                return false;
        }
    }
    return true;
}
static bool parse(const uint8_t *data,unsigned len,unsigned width,Configuration &out){
    if(!data || !len || len>sizeof out.atom)return false;
    out.size=0;
    out.index=data[0]==3?23:65;
    if(out.index==23)return aac({data,len});
    return width>=6 && atoms({data,len},0,out) && out.size;
}
}
}
