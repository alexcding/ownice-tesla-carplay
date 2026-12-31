"""Switch the paired oc28 web entries to the custom Home, or restore them."""
import argparse
import hashlib
import os
import subprocess
import sys
import tempfile
import zipfile
from pathlib import Path

sys.path.insert(0,str(Path(__file__).resolve().parent))
from build import HERE, once, bp, render

# These are the archives verified on BOX_1189B before switching Home.
BASE_SHA='63376e0c3993e132d2287d6ea072d90d24f23a9a25e2bdc374c03ac94124913c'
AUDIO_BASE_SHA='d978a99d2d23589ca11393032c99cbe3c5fa6e2c4a94994f5b27cb717b082a7d'
PREVIEW_SHA='7c43792cb889d638cbd4833c1d6b6da1944e7d4efc6f6d94ca861e16ebfad0fa'
HOME_SHA={
    'home-2.9.11-oc28+8d901368033b.zip':'871350441640c7dc5dc6fb71d59f20037a8fc13eb8045ec74ea3069e7ae4b648',
    'home-2.9.11-oc28+424604af4cb3.zip':'abadeba841988c8af70d29b39ddb7be7c450cae0066064337cd8ace84c71b3e9',
    'home-2.9.11-oc28+558fd37a8837.zip':'5348ba14d50d1442dd24544d07d801aea870ce03460ab49ab361a241a71830b6',
    'home-2.9.11-oc28+490e2329924d.zip':'2893450043e6aaa6ab835478617cb87c178d8cfff27730815d74ff32d8b8a44a',
    'home-2.9.11-oc28+600c75a9873a.zip':'a49816d39ebfa8d9a9bbcdaed49c650de1419af666f7d81b6214ae740034e567',
    'home-2.9.11-oc28+46d3dce45c5a.zip':'7cc699e64b56e2b309162d12495719d45b301bc3655d843c88fd65598d761c2d',
    'home-2.9.11-oc28+3d914fc15fd6.zip':'f72debc67a4a8ca7e6440cb16799338d51108a7d62e0e176a55dfa7aa964f817',
    'home-2.9.11-oc28+6d2e5e5668ea.zip':'90e4989c30ac2cd9043c3344e503081f8d4084306693d749169bd6841cc97a25',
    'home-2.9.11-oc28+bf8a65c982b0.zip':'018572235de00bee8a8fdb7b2e80c9ee00f6b6d097c7ec04ab58d45244897706',
    'home-2.9.11-oc28+7d608f76e084.zip':'228cdfefae5ec87de675bd788c1bd3bc3e3a45c927f11b2c2bc6f6d152056b09',
    'home-2.9.11-oc28+7d0c0eb749f4.zip':'0812a6a68e5117bd14c8afb09d741cdcf5f42e8f885a00f25f05dd667bb58ce9',
    'home-2.9.11-oc28+56cef7365100.zip':'93c820befc6296a214798d74e616d8c10410cf6c2596637e64f9b5c232a499b1',
    'home-2.9.11-oc28+ad682c021ca6.zip':'270208835efad9274e7819643bd4b36c0ec8e238bd638e16e4ccc1e7248b028b',
    'home-2.9.11-oc28+2fd35b2bcda1.zip':'ba49e2721c8b77bc6522e54b1f3b4ed395fc37b9079541dda3a224455e749d1c',
    'home-2.9.11-oc28+022023271b46.zip':'aafd2a9ba5ab7f2c7d35367bd0b947f5fe8c58f247683bb706986b1a1e6379e4',
    'home-2.9.11-oc28+1fe47f219de4.zip':'220b32d5c1a9fcfcf6b6c8febcb24ceb3dbe7a320e1b85fac7c081a84761cec5',
    'home-2.9.11-oc28+8c0f738131eb.zip':'6ad27a1c26abf6b9aae3ec13706c58e328829982cb87ac2a6ee0e3f158859f16',
    'home-2.9.11-oc28+0472b1b37418.zip':'54f17c981d49d851093e76d93c7ab389cc31b664e591aabed5934675e59ef30e',
    'home-2.9.11-oc28+65e66840b221.zip':'bb96de3b50510a70c66b04d8e79b03d2da88891d85eb2b2bfe2ca7dcbae21743',
    'home-2.9.11-oc28+3423ee77f062.zip':'ba2bc749c17db0011a699ffb86b1caf56bd4bead620bd0bd866524f18434b33c',
    'home-2.9.11-oc28+116d9f57785f.zip':'59d9904b727cd71e263ba1605b940b8bf234919558ee8d8479329609e2e4ea8d',
    'home-2.9.11-oc28+0e11224bd142.zip':'c5b6423a439335f3f8867ce90ddd5e1e8615ecdc8d327e05c979c749aaf7487e',
    'home-2.9.11-oc28+69005d5dc2b9.zip':'790b0d0ab33a164922f4291b18349769bb6f9440225257ea0cd54429f715e1a5',
}
ENTRY=b'''<!doctype html>
<meta charset="utf-8">
<title>Ownice T3</title>
<script>
const home=new URL("/cast.html",location.protocol==="https:"?location.origin:"https://www.zbox.link");
home.search=location.search;
location.replace(home);
</script>
<a href="https://www.zbox.link/cast.html">Open Home</a>
'''


def checked(path,expected):
    if hashlib.sha256(path.read_bytes()).hexdigest()!=expected:
        raise ValueError(f'Unexpected archive {path}')
    return zipfile.ZipFile(path)


def package(path,installer,old,new):
    def md5(data):
        return hashlib.md5(data).hexdigest()
    order=sorted(new,key=lambda n:(n=='cast-build.txt',n in ('index.html','player.html'),n))
    manifest=''.join(f'{md5(old[n])} {md5(new[n])} {n}\n' for n in order if old[n]!=new[n])
    entries={'update.sh':installer,'manifest':manifest.encode(),**{'payload/'+n:new[n] for n in order}}
    with zipfile.ZipFile(path,'w') as archive:
        for name,data in entries.items():
            info=zipfile.ZipInfo(name)
            info.external_attr=(0o755 if name=='update.sh' else 0o644)<<16
            archive.writestr(info,data,compress_type=zipfile.ZIP_DEFLATED)
    with zipfile.ZipFile(path) as archive:
        if archive.namelist()!=list(entries) or any(archive.read(n)!=b for n,b in entries.items()):
            raise ValueError('Archive verification failed')
    print(path, path.stat().st_size, 'bytes', [line.split()[-1] for line in manifest.splitlines()])


def scratch(paths,base,old,new):
    with tempfile.TemporaryDirectory() as tmp:
        root=Path(tmp)
        web=root/bp.WEB
        web.mkdir(parents=True)
        for name,body in old.items():
            (web/name).write_bytes(body)
        for path in paths:
            with zipfile.ZipFile(path) as z:
                z.extractall(root/path.stem)
        def run(i,ok):
            r=subprocess.run(['sh','update.sh'],cwd=root/paths[i].stem,env=dict(os.environ,ZQ_ROOT=tmp))
            if (r.returncode==0)!=ok:
                raise ValueError('Unexpected installer result')
        def compare(expected):
            if {f.name:f.read_bytes() for f in web.iterdir()}!={**expected,'zq-build.txt':base}:
                raise ValueError('Unexpected files on scratch adapter')
        (web/'zq-build.txt').write_bytes(b'wrong')
        run(0,False)
        (web/'zq-build.txt').write_bytes(base)
        probe=next(n for n in new if n!='cast-build.txt' and new[n]!=old[n])
        (web/probe).write_bytes(b'other edit')
        run(0,False)
        (web/probe).write_bytes(old[probe])
        compare(old)
        run(0,True)
        compare(new)
        run(0,False)
        run(1,True)
        compare(old)
        print('Base and conflict checks, update and exact rollback passed')


def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument('stock',type=Path)
    p.add_argument('base',type=Path)
    p.add_argument('preview',type=Path,nargs='?',help='Verified initial preview or installed Home package')
    p.add_argument('--carplay-audio',action='store_true',help='Update web files on the paired audio firmware')
    p.add_argument('--player-only',action='store_true',help='Preserve the installed Home, previews and public entries')
    p.add_argument('--out',type=Path,default=bp.ROOT/'build/cast-device')
    args=p.parse_args()
    if not args.carplay_audio and not args.preview:
        p.error('Expected an installed Home package')
    with checked(args.base,AUDIO_BASE_SHA if args.carplay_audio else BASE_SHA) as z:
        base=z.read(bp.BUILD_INFO_PATH)
        old={n:z.read(bp.WEB+'/'+n) for n in ('index.html','player.html')}
        if args.carplay_audio:
            prefix=bp.WEB+'/'
            old.update({n[len(prefix):]:z.read(n) for n in z.namelist() if n.startswith(prefix+'cast')})
    if args.preview:
        prior=HOME_SHA.get(args.preview.name,PREVIEW_SHA)
        with checked(args.preview,prior) as z:
            old.update({n[8:]:z.read(n) for n in z.namelist() if n.startswith('payload/')})
    native=base.splitlines()[0].decode()
    installer=once((HERE/'routes.sh').read_text(),'@BASE@',native).encode()
    with bp.fetch_base(args.stock) as stock:
        new={n:s.encode() for n,s in render(stock,carplay_audio=args.carplay_audio).items()}
    new.update({'index.html':ENTRY,'player.html':ENTRY})
    if args.player_only:
        for name in ('index.html','player.html','cast.html','cast-preview.html'):
            new[name]=old[name]
    inputs={k:(v,0o644) for k,v in new.items()}
    inputs['update.sh']=(installer,0o755)
    ident=bp.build_identity(bp.CUSTOM_VERSION,inputs,'Home')[bp.BUILD_ID_PATH][0].strip()
    new['cast-build.txt']=f'{ident}\nbase {native}\n'.encode()
    if set(new)!=set(old):
        raise ValueError('Unexpected update inventory')
    # The same destination may have different reverse payloads and preconditions.
    source=bp.build_identity(bp.CUSTOM_VERSION,{k:(v,0o644) for k,v in old.items()},
                             'Home')[bp.BUILD_ID_PATH][0].strip()
    folder=args.out/f'from-{source}'
    folder.mkdir(exist_ok=True,parents=True)
    paths=[folder/f'{kind}-{ident}.zip' for kind in ('home','restore-home')]
    package(paths[0],installer,old,new)
    package(paths[1],installer,new,old)
    scratch(paths,base,old,new)


if __name__=='__main__':
    main()
