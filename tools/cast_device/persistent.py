"""Build and verify the reversible BOX_1189B receiver add-on. No device I/O."""
from pathlib import Path
from tempfile import TemporaryDirectory
from zipfile import ZipFile
from hashlib import sha256
import os
import subprocess
import sys

HERE = Path(__file__).resolve().parent
sys.path.insert(0,str(HERE))
from trial import ROOT, archive

OUT = ROOT/'build/persistent-cast'
HOME = '2.9.11-oc28+64de273b79fb'
ARM = '30d6f5ea7b18f189ac333ca1e7607dab14f92b42eb80f52abc219981010912d5'
PAGE = '458ffcaa03a8dad37654880ebb438718754c6614ac6cf81dbb75b76b40032583'
ROOTS = 'fafd72bc11392b26e7eae068084ae94890b078acb0fd69433bd0e689bbf86984'
EPOCH = '1798588800'


def checked(data,digest):
    if sha256(data).hexdigest()!=digest:
        raise ValueError('Unexpected input for '+digest)
    return data


def render(file, **fields):
    text=(HERE/file).read_text()
    for key,value in fields.items():
        token='@'+key+'@'
        if not text.count(token):
            raise ValueError(token)
        text=text.replace(token,value)
    subprocess.run(['sh','-n'],input=text.encode(),check=True)
    return text


def test(install,remove,files,html):
    with TemporaryDirectory(dir=OUT) as td:
        root=Path(td)
        web=root/'usr/z-loader/zjinnova/web'
        for folder in (web, root/'etc/init.d',root/'misc/zq-native',root/'proc',root/'payload'):
            folder.mkdir(parents=True)
        (root/'misc/zq-native/active').touch()
        (root/'usr/z-loader/zj_hardware').write_text('BOX_1189B')
        (web/'cast-dlna.json').symlink_to('/run/ownice-cast-trial/dlna.json')
        for path in ['cast-build.txt','zq-build.txt']:
            (web/path).write_text(HOME+'\n')
        (web/'cast.html').write_bytes(html)
        for file,data in files.items():
            (root/file).write_bytes(data)
        def run(script,success):
            r=subprocess.run(['sh','-c',script],cwd=root,env=dict(os.environ,ZQ_ROOT=td))
            if (r.returncode==0)!=success:
                raise ValueError('Unexpected installer result')
        (root/'proc/meminfo').write_text('MemAvailable: 12000 kB')
        run(install,False)
        (root/'proc/meminfo').write_text('MemAvailable: 18000 kB')
        (root/'payload/start').write_text('broken')
        run(install,False)
        (root/'payload/start').write_bytes(files['payload/start'])
        run(install,True)
        run(install,False)
        pem=root/'usr/z-loader/ownice-cast/roots.pem'
        pem.write_text('other')
        run(remove,False)
        pem.write_bytes(files['payload/roots.pem'])
        run(remove,True)
        assert not pem.parent.exists() and not (root/'etc/init.d/S99ownice-cast').exists()
        assert not (web/'ownice-cast.txt').is_symlink()
        assert (web/'cast-dlna.json').is_symlink()
    print('Memory, corrupt staging, double install, modified files and rollback passed')


if __name__=='__main__':
    arm=checked((OUT/'dlna').read_bytes(),ARM)
    with ZipFile(ROOT/'build/youtube/queue/youtube-bilibili.zip') as z:
        roots=checked(z.read('payload/roots.pem'),ROOTS)
    html=checked((ROOT/'build/multitouch/cast-boot.html').read_bytes(),PAGE)
    start=render('cast_start.sh',HOME=HOME,ARM=ARM,ROOTS=ROOTS,EPOCH=EPOCH).encode()
    files={'payload/dlna':arm,'payload/roots.pem':roots,'payload/start':start}
    def script(action):
        return render('cast_install.sh',HOME=HOME,ARM=ARM,ROOTS=ROOTS,INIT=sha256(start).hexdigest(),
                      ACTION=action,PAGE=PAGE)
    install,remove=script('install'),script('remove')
    test(install,remove,files,html)
    for name,body,data in [('install',install,files),('remove',remove,{})]:
        archive(name+'-'+sha256(start).hexdigest()[:12],body,data,header='',folder=OUT)
