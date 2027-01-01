"""Check the receiver's actual table parser, rotation and packaged link logger."""
from pathlib import Path
from subprocess import run, check_output
from tempfile import TemporaryDirectory
from zipfile import ZipFile

root=Path(__file__).resolve().parents[3]
source=(root/'tools/native/carplay_audio/receiver.c').read_text()
native=source[source.index('static const char path[]='):source.index('static unsigned word(')]
native+=source[source.index('static int connected('):source.index('static int display(')]
native=native.replace('/usr/z-loader/zjinnova/web/','')
with TemporaryDirectory() as td:
    d=Path(td)
    harness='''#include <stdio.h>
#include <unistd.h>
#include <stdatomic.h>
#include <pthread.h>
#include <fcntl.h>
#include <sys/stat.h>
#include <string.h>
static _Atomic unsigned blocks,last_width;
'''+native+'''
int main(void){
    event("music-play",1);
    return !connected("tcp");
}
'''
    run(['cc','-DOWNICE_DISPLAY_PORTS','-Wall','-Werror','-pthread','-x','c','-','-o','check'],
        input=harness,text=True,cwd=d,check=True)
    log=d/'zq-audio103.txt'
    log.write_bytes(b'x'*16384)
    def row(local,remote=12345,state='01'):
        return f' 0: 00000000:{local:04X} 00000000:{remote:04X} {state} 0 0\n'
    for table,attached in [(row(7002),True),(row(7112),True),(row(7002,state='0A'),False),
                           (row(9002,7112),False),(row(5002),False),(row(9112)+row(7112),True)]:
        (d/'tcp').write_text(table)
        assert run(['./check'],cwd=d).returncode==int(not attached)
    assert (d/'zq-audio103-prev.txt').read_bytes()==b'x'*16384
    assert log.read_text().startswith('music-play 1 blocks=0 ch=0 up=')
    with ZipFile(root/'build/carplay-audio/display-ports.zip') as z:
        sh=z.read('etc/init.d/S99zq-audio-log').decode()
        awk=sh.split('set -- $(awk -v low="$low" \x27')[1].split("\x27 /proc/meminfo")[0]
        run(['node','--check'],input=z.read('usr/z-loader/zjinnova/web/cast.html').split(b'<script>')[1].split(b'</script>')[0],check=True)
    for table,expected in [(row(9002),1),(row(9112),2),(row(9002)+row(9112),3),
                           (row(9112,state='0A'),0),(row(7112),0)]:
        (d/'tcp').write_text(table)
        assert int(check_output(['awk',awk,str(d/'tcp')]).split()[-1])==expected
print('Audio and control ports, inactive sockets, rotation, and packaged page passed')
