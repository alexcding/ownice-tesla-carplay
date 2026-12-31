"""Exercise install and removal against a fresh disposable web root only."""
import os
import subprocess
import sys
import tempfile
import zipfile
from pathlib import Path

with tempfile.TemporaryDirectory() as tmp:
    test=Path(tmp)
    root=test/'box'
    web=root/'usr/z-loader/zjinnova/web'
    web.mkdir(parents=True)
    install=Path(sys.argv[1])
    remove=install.with_name(install.name.replace('install-', 'remove-'))
    for kind,path in [('install',install),('remove',remove)]:
        with zipfile.ZipFile(path) as z:
            assert set(z.namelist())=={'update.sh','manifest'} | ({
                'payload/cast'+suffix for suffix in ('.html','-build.txt','-preview.html','-player.html',
                    '-main.js','-worker.js','-settings.js')} if kind=='install' else set())
            z.extractall(test/kind)
    payload=test/'install/payload'
    base=(payload/'cast-build.txt').read_text().split()[2]
    def run(kind,success):
        result=subprocess.run(['sh','update.sh'],cwd=test/kind,env=dict(os.environ,ZQ_ROOT=str(root)))
        assert (result.returncode==0)==success
    def snapshot(path):
        return {f.name:f.read_bytes() for f in path.iterdir()}
    (web/'player.html').write_text('original player')
    (web/'zq-build.txt').write_text('wrong build\n')
    run('install',False)
    (web/'zq-build.txt').write_text(base+'\n')
    original=snapshot(web)
    assert len(original)==2
    run('install',True)
    assert snapshot(web)=={**original,**snapshot(payload)}
    run('install',False)
    (web/'cast.html').write_text('different build')
    run('remove',False)
    assert (web/'cast.html').read_text()=='different build'
    (web/'cast.html').write_bytes((payload/'cast.html').read_bytes())
    run('remove',True)
    assert snapshot(web)==original
    print('Install, base guard, collisions, change guard and rollback passed')
