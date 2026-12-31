"""Compare the adapter's HTTPS files to local packages. No device writes."""
import argparse
import subprocess
import time
import zipfile
from pathlib import Path

ap=argparse.ArgumentParser(description=__doc__)
ap.add_argument('base',type=Path)
ap.add_argument('package',type=Path)
ap.add_argument('--before',action='store_true')
args=ap.parse_args()

def check(path,expected):
    response=subprocess.check_output(['curl','--noproxy','*','-sS','--max-time','6','--resolve',
        'www.zbox.link:443:3.3.3.3','-w','%{http_code}','https://www.zbox.link/'+path+'?check='+str(time.time_ns())])
    if expected is None:
        if response[-3:]!=b'404':
            raise SystemExit('Unexpected existing path '+path)
    elif response[-3:]!=b'200' or response[:-3]!=expected:
        raise SystemExit('File mismatch '+path+' HTTP '+response[-3:].decode())
    print(path,'unused' if expected is None else 'verified')

with zipfile.ZipFile(args.base) as base, zipfile.ZipFile(args.package) as package:
    root='usr/z-loader/zjinnova/web/'
    if package.read('payload/cast-build.txt').splitlines()[1]!=b'base '+base.read(root+'zq-build.txt').splitlines()[0]:
        raise SystemExit('Wrong base archive')
    routes='payload/index.html' in package.namelist()
    for name in ['zq-build.txt','assets/index.0917c25d.js','worker.js','zq-settings.js']:
        check(name,base.read(root+name))
    if not routes:
        check('player.html',base.read(root+'player.html'))
        check('',base.read(root+'index.html'))
    for name in package.namelist():
        if name.startswith('payload/'):
            check('' if name=='payload/index.html' else name[8:],None if args.before else package.read(name))
