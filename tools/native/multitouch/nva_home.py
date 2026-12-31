"""Give the opt-in NVA receiver a display clock for public HTTPS lookup."""
from pathlib import Path
import sys
from subprocess import run

sys.path.insert(0,str(Path(__file__).resolve().parent))
from overlay import HERE,CAST,WORK,player_update,once,sha,check
from cast_device.build import between
from upgrade import CAST_SERVICE,CAST_INIT,CAST_ROOTS
from zipfile import ZipFile

ARM='c28aa4fa8425b2efc218a7a52bb6d0e51253f55e91188500dadb2efd58254c6f'
PRIOR='30d6f5ea7b18f189ac333ca1e7607dab14f92b42eb80f52abc219981010912d5'

def receiver(old,new,current):
    base=WORK.parent/'persistent-cast/install-6f7f7ca4b66f.zip'
    check(sha(base.read_bytes())=='50093f17aa491e8017f3c78abe2f49aee8c8305e584ebb1ef64ecc490eb2136a')
    with ZipFile(base) as z:
        old[CAST_SERVICE]=z.read('payload/dlna')
        old[CAST_INIT]=z.read('payload/start')
        old[CAST_ROOTS]=new[CAST_ROOTS]=z.read('payload/roots.pem')
    new[CAST_SERVICE]=(WORK.parent/'nva/dlna').read_bytes()
    check(sha(new[CAST_SERVICE])==ARM and sha(old[CAST_SERVICE])==PRIOR)
    init=once(old[CAST_INIT],b'2.9.11-oc28+64de273b79fb',current)
    check(init.count(PRIOR.encode())==2)
    init=init.replace(PRIOR.encode(),ARM.encode())
    new[CAST_INIT]=once(init,b'OWNICE_CAST_BOOT=1',b'OWNICE_CAST_BOOT=1 OWNICE_CAST_NVA=1')
    print('Receiver startup SHA256',sha(new[CAST_INIT]))

def nva_home(data):
    check(sha(data)=='458ffcaa03a8dad37654880ebb438718754c6614ac6cf81dbb75b76b40032583')
    web=HERE.parents[1]/'cast_device'
    html=data.decode()
    old=between(html,'// Do not contact the local service','// Only the fixed event names')
    check(sha(old[:-1].encode())=='bc521e92239bad7e2da03c8d7e047dbb141b7359f880e6068c4df426f0a19c45')
    html=once(html,old,(web/'network.js').read_text()+'\n')
    out=WORK/'nva.html'
    out.write_text(html)
    for test in ('test_receivers.cjs','test_audio_check.cjs','test_media_check.cjs'):
        run(['node',web/test,out],check=True)
    print('Home SHA256',sha(html.encode()))
    return html.encode()

if __name__=='__main__':
    player_update('cast-boot.zip','a238ff0bc7c6ed88ea27f73ac9fa9b7bfb90e0cacce08dd911f8bc428f477f49',
                  b'2.9.11-oc28+64de273b79fb','nva-'+ARM[:12],CAST,nva_home,receiver=receiver)
