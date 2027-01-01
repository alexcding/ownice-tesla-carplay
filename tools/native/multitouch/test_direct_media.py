"""Compile the media callback without a socket probe and exercise sender recovery."""
from pathlib import Path
from subprocess import run
from tempfile import TemporaryDirectory

audio = Path(__file__).resolve().parents[1]/'carplay_audio'
source = (audio/'receiver.c').read_text()
callback = source[source.index('static int output('):source.index('// Keep the original alternate route')]
test = r'''
#include <assert.h>
#include <stdatomic.h>
#include "pcm24.h"
static _Atomic unsigned blocks, last_width;
static unsigned waiting, decoded, decoded_width, calls, failures, accepted, resumed;
static uint8_t data[Stereo103];
static void event(const char *what, int value){
    if(!strcmp(what,"media-send-error")){assert(value==-1); failures++;}
    if(!strcmp(what,"media-send-resumed")){assert(value==(resumed ? 1 : 30)); resumed++;}
    if(!strcmp(what,"media-accepted")){assert(value==1); accepted++;}
}
static int send_main(const void *buf,unsigned n,unsigned type,unsigned rate,unsigned ch,unsigned bits){
    assert(buf==data && n==Stereo103 && type==1 && rate==48000 && ch==2 && bits==24);
    uint32_t stamp;
    memcpy(&stamp,data+12,4);
    assert(stamp==calls*1024);
    calls++;
    return calls<=30 || calls==70 ? -1 : 0;
}
''' + callback + r'''
int main(void){
    for(unsigned i=0;i<100;i++){
        header103(data,2,1,i*1024);
        assert(!output(data,Stereo103,1,48000,2,24));
        if(i==29)assert(!blocks && !accepted && failures==1);
    }
    assert(calls==100 && decoded==100 && blocks==69 && last_width==2);
    assert(!waiting && failures==2 && resumed==2 && accepted==1);
}
'''
with TemporaryDirectory() as tmp:
    exe = Path(tmp)/'check'
    run(['cc','-std=c11','-Wall','-Wextra','-Werror','-DOWNICE_DIRECT_MEDIA',
         '-I',str(audio),'-x','c','-','-o',str(exe)],input=test.encode(),check=True)
    run([str(exe)],check=True)
print('Direct media passed startup and midstream send failures without replay')
