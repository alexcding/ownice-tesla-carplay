// SPDX-License-Identifier: GPL-3.0-only
// One-shot CPU and bit-exactness check. No sockets, recording or playback.
#include "buffer.h"
extern "C" {
#include <libavcodec/avcodec.h>
}
#include <stdio.h>
#include <stdlib.h>
#include <grp.h>
#include <time.h>
#include <unistd.h>
#include <sys/resource.h>
#define REQUIRE(x) do{if(!(x)){printf("failure line=%d\n",__LINE__);exit(1);}}while(0)

constexpr int N=72*1024;
static uint8_t pcm[N*6*3];
static uint8_t cookie[27];
struct Packet{uint16_t n;uint8_t b[8192];};
static Packet in[73];
static uint64_t usec(){
    timespec ts;
    REQUIRE(clock_gettime(CLOCK_PROCESS_CPUTIME_ID,&ts)==0);
    return uint64_t(ts.tv_sec)*1000000+ts.tv_nsec/1000;
}
static void source(FILE *fp,int ch){
    const int count=ch==2?73:72;
    int bytes=0;
    for(int i=0;i<count;i++){
        REQUIRE(fread(&in[i].n,2,1,fp)==1 && in[i].n && in[i].n<=8192);
        REQUIRE(fread(in[i].b,in[i].n,1,fp)==1);
        if(i || ch==6)bytes+=in[i].n;
    }
    for(int r=0;r<3;r++){
        uint64_t start;
        if(ch==2){
            const AVCodec *codec=avcodec_find_decoder(AV_CODEC_ID_AAC);
            auto *a=avcodec_alloc_context3(codec);
            REQUIRE(a && codec);
            a->extradata=(uint8_t*)av_mallocz(2+AV_INPUT_BUFFER_PADDING_SIZE);
            REQUIRE(a->extradata);
            a->extradata[0]=0x11;a->extradata[1]=0x90;a->extradata_size=2;
            auto *f=av_frame_alloc();
            REQUIRE(f && avcodec_open2(a,codec,nullptr)==0);
            start=usec();
            for(int i=0;i<count;i++){
                if(i==1)start=usec();
                AVPacket p{};
                REQUIRE(!av_new_packet(&p,in[i].n));
                memcpy(p.data,in[i].b,in[i].n);
                REQUIRE(!avcodec_send_packet(a,&p) && !avcodec_receive_frame(a,f));
                av_packet_unref(&p);
                REQUIRE(f->format==AV_SAMPLE_FMT_FLTP && f->nb_samples==Frames && f->ch_layout.nb_channels==2);
                if(i)for(int j=0;j<Frames*2;j++)
                    pack103(pcm+3*((i-1)*Frames*2+j),((float*)f->data[j%2])[j/2]);
                av_frame_unref(f);
            }
            printf("src AAC 2 %d %llu\n",bytes,(unsigned long long)(usec()-start));
            av_frame_free(&f);avcodec_free_context(&a);
        }else{
            auto *s=open51(cookie,sizeof cookie,6);
            REQUIRE(s);
            start=usec();anchor51(s,0,0);
            for(int i=0;i<count;i++){
                Block51 block;
                REQUIRE(enqueue51(s,i*Frames,in[i].b,in[i].n)==Ready);
                REQUIRE(render51(s,UINT64_MAX,&block)==Ready);
                memcpy(pcm+i*PcmBytes,block.samples,PcmBytes);
            }
            printf("src APAC 6 %d %llu\n",bytes,(unsigned long long)(usec()-start));
            close51(s);
        }
    }
}
static void test(AVCodecID id,int level,int ch){
    const bool aac=id==AV_CODEC_ID_AAC;
    const auto *codec=avcodec_find_encoder(id);
    auto *enc=avcodec_alloc_context3(codec);
    auto *f=av_frame_alloc(),*d=av_frame_alloc();
    AVPacket *packets[76]={};
    int count=0;
    auto *p=av_packet_alloc();
    REQUIRE(codec && enc && f && d && p);
    enc->sample_fmt=aac?AV_SAMPLE_FMT_FLTP:id==AV_CODEC_ID_ALAC?AV_SAMPLE_FMT_S32P:AV_SAMPLE_FMT_S32;
    enc->sample_rate=48000;enc->time_base={1,48000};enc->thread_count=1;
    if(ch==2)enc->ch_layout=AVChannelLayout AV_CHANNEL_LAYOUT_STEREO;
    else enc->ch_layout=AVChannelLayout AV_CHANNEL_LAYOUT_5POINT1_BACK;
    if(aac)enc->bit_rate=256000;
    else {enc->bits_per_raw_sample=24;enc->compression_level=level;}
    if(id==AV_CODEC_ID_FLAC)enc->frame_size=1024;
    REQUIRE(!avcodec_open2(enc,codec,nullptr));
    int size=enc->frame_size;
    REQUIRE(size>0 && N%size==0);
    f->format=enc->sample_fmt;f->sample_rate=48000;f->nb_samples=size;
    REQUIRE(!av_channel_layout_copy(&f->ch_layout,&enc->ch_layout) && !av_frame_get_buffer(f,0));
    AVCodecContext *dec=nullptr;
    if(!aac){
        auto *par=avcodec_parameters_alloc();
        dec=avcodec_alloc_context3(avcodec_find_decoder(id));
        REQUIRE(par && dec && !avcodec_parameters_from_context(par,enc));
        REQUIRE(!avcodec_parameters_to_context(dec,par));
        avcodec_parameters_free(&par);
        REQUIRE(!avcodec_open2(dec,avcodec_find_decoder(id),nullptr));
    }
    uint64_t ec=0,dc=0,largest=0;
    int bytes=0,samples=0;
    auto begin=usec();
    for(int i=0;i<=N;i+=size){
        auto t=usec();
        if(i<N){
            REQUIRE(!av_frame_make_writable(f));
            f->pts=i;
            for(int j=0;j<size*ch;j++){
                int32_t v=unpack103(pcm+3*(i*ch+j));
                if(aac)((float*)f->data[j%ch])[j/ch]=v/8388608.f;
                else if(id==AV_CODEC_ID_ALAC)((int32_t*)f->data[j%ch])[j/ch]=v*256;
                else ((int32_t*)f->data[0])[j]=v*256;
            }
        }
        REQUIRE(!avcodec_send_frame(enc,i<N?f:nullptr));
        for(;;){
            int rc=avcodec_receive_packet(enc,p);
            if(rc==AVERROR(EAGAIN)||rc==AVERROR_EOF)break;
            REQUIRE(!rc);
            bytes+=p->size;
            if(p->size){
                REQUIRE(count<76);
                packets[count++]=p;
                p=av_packet_alloc();REQUIRE(p);
            }else av_packet_unref(p);
        }
        const auto dt=usec()-t;
        if(dt>largest)largest=dt;
    }
    ec=usec()-begin;
    if(dec){
        const auto decodeStart=usec();
        for(int i=0;i<count;i++){
            REQUIRE(!avcodec_send_packet(dec,packets[i]) && !avcodec_receive_frame(dec,d));
            av_frame_unref(d);
        }
        dc=usec()-decodeStart;
        avcodec_flush_buffers(dec);
        for(int i=0;i<count;i++){
            REQUIRE(!avcodec_send_packet(dec,packets[i]) && !avcodec_receive_frame(dec,d));
                REQUIRE((d->format==AV_SAMPLE_FMT_S32P || d->format==AV_SAMPLE_FMT_S32) &&
                        d->ch_layout.nb_channels==ch && d->sample_rate==48000 && samples+d->nb_samples<=N);
                for(int j=0;j<d->nb_samples*ch;j++){
                    int32_t actual=d->format==AV_SAMPLE_FMT_S32P?((int32_t*)d->data[j%ch])[j/ch]:((int32_t*)d->data[0])[j];
                    REQUIRE(actual==unpack103(pcm+3*(samples*ch+j))*256);
                }
                samples+=d->nb_samples;
            av_frame_unref(d);
        }
    }
    for(int i=0;i<count;i++)av_packet_free(&packets[i]);
    REQUIRE(aac || samples==N);
    printf("enc %s %d %d %d %d %llu %llu %llu %d\n",codec->name,level,ch,size,bytes,
           (unsigned long long)ec,(unsigned long long)dc,(unsigned long long)largest,samples);
    av_frame_free(&f);av_frame_free(&d);av_packet_free(&p);
    avcodec_free_context(&enc);avcodec_free_context(&dec);
}
int main(){
    setvbuf(stdout,nullptr,_IOLBF,0);
    REQUIRE(!setgroups(0,nullptr) && !setgid(65534) && !setuid(65534) && geteuid()==65534);
    REQUIRE(nice(12)!=-1);
    av_log_set_level(AV_LOG_ERROR);
    FILE *fp=fopen("fixture.bin","rb");
    REQUIRE(fp && fread(cookie,sizeof cookie,1,fp)==1);
    for(int ch=2;ch<=6;ch+=4){
        source(fp,ch);
        printf("pcm %d %d\n",ch,N*ch*3);
        for(int r=0;r<3;r++){
            test(AV_CODEC_ID_FLAC,0,ch);
            test(AV_CODEC_ID_ALAC,1,ch);
            test(AV_CODEC_ID_FLAC,5,ch);
            test(AV_CODEC_ID_ALAC,2,ch);
        }
        if(ch==2)test(AV_CODEC_ID_AAC,-1,2);
    }
    REQUIRE(getc(fp)==EOF);fclose(fp);
    struct rusage usage{};
    REQUIRE(!getrusage(RUSAGE_SELF,&usage));
    printf("rss-kib %ld\n",usage.ru_maxrss);
}
