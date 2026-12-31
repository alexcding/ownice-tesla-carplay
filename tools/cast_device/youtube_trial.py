"""Build a guarded, temporary YouTube + Bilibili service. No device I/O."""
import hashlib
import os
from pathlib import Path
import ssl
import sys
import tempfile
import subprocess
import time
import zipfile

sys.path.insert(0, str(Path(__file__).resolve().parent))
import trial

TARGET = trial.ROOT / 'build/youtube'
PREVIOUS = '2.9.11-oc28+1fe47f219de4'
NEW = '2.9.11-oc28+4cd50c3bdcb4'
PRIOR = trial.OUT.parent / 'verified-1fe47f219de4'
# SHA-256 of public Google Trust Services R1-R4 roots in the host trust store.
ROOTS = [
    '2a575471e31340bc21581cbd2cf13e158463203ece94bcf9d3cc196bf09a5472',
    'c45d7bb08e6d67e62e4235110b564e5f78fd92ef058c840aea4e6455d7585c60',
    '15d5b8774619ea7d54ce1ca6d0b0c403e037a917f131e8a04e1e6b7a71babce5',
    '71cca5391f9e794b04802530b363e121da8a3043bb26662fea4dca7fc951a4bd',
]


def sha(data):
    return hashlib.sha256(data).hexdigest()


def change(text, old, new):
    if text.count(old) != 1:
        raise ValueError('Unexpected trial script')
    return text.replace(old, new)


def build():
    output=TARGET/'queue'
    with zipfile.ZipFile(output/f'home-{NEW}.zip') as z:
        assert z.read('payload/cast-build.txt').splitlines()[0] == NEW.encode()
        assert b'yt-panel' in z.read('payload/cast.html')
    original = change(trial.HEADER, trial.HOME, trial.CURRENT)
    for name, digest in [
        ('remove-unified','b04a984e7d15f14b003c3b4f300fd22355f36bc3ae1da2b5aef827d735662c6f'),
        ('unified','234629d25520b00950dc4f74d9a8d886f5707d34209509b5dc5b299f059147fd'),
    ]:
        path = PRIOR / (name+'.zip')
        if sha(path.read_bytes()) != digest:
            raise ValueError('Previous trial mismatch')
        with zipfile.ZipFile(path) as z:
            entries = {n:z.read(n) for n in z.namelist()}
        script = entries.pop('update.sh').decode()
        if not script.startswith(original):
            raise ValueError('Previous installer guard changed')
        trial.archive('previous-'+name, script[len(original):], entries,
                      change(trial.HEADER, trial.HOME, PREVIOUS), TARGET)

    store = ssl.create_default_context(cafile='/etc/ssl/cert.pem')
    trusted = {sha(c):c for c in store.get_ca_certs(binary_form=True)}
    pem = ''.join(ssl.DER_cert_to_PEM_cert(trusted[d]) for d in ROOTS).encode()
    arm = (trial.ARM/'dlna').read_bytes()
    if arm[:6] != b'\x7fELF\x01\x01' or arm[18:20] != b'\x28\0' or b'generate_screen_id' not in arm:
        raise ValueError('Expected ARMv7 YouTube build')
    clip = (trial.OUT/'cast-trial.mp4').read_bytes()
    header = change(trial.HEADER, trial.HOME, NEW)
    def render(script):
        return (trial.SHARED+script).replace('@HOME@',trial.HOME).replace('@TIME@',str(int(time.time()))).replace(
            '@ARM@',sha(arm)).replace('@CLIP@',sha(clip)).replace('@ROOTS@',sha(pem))
    install = change(trial.INSTALL, '-live -bilibili ', '-live -unified -youtube ')
    install = change(install, 'mkdir "$dir"', '''[ "$(digest payload/roots.pem)" = @ROOTS@ ]
mkdir "$dir"''')
    install = change(install, 'echo "starting"', '''cp payload/roots.pem "$dir/roots.pem"
chmod 644 "$dir/roots.pem"
[ "$(digest "$dir/roots.pem")" = @ROOTS@ ]
echo "starting"''')
    install = render(change(install, 'export OWNICE_CAST_TRIAL', 'export OWNICE_YT_USB_TEST=1 SSL_CERT_FILE="$dir/roots.pem" OWNICE_CAST_TRIAL'))
    remove = change(trial.REMOVE, 'if [ -f "$dir/pid" ];', '''if [ -e "$dir/roots.pem" ]; then [ "$(digest "$dir/roots.pem")" = @ROOTS@ ]; fi
  if [ -f "$dir/pid" ];''')
    remove = render(change(remove, 'rm -f "$dir/dlna"', 'rm -f "$dir/roots.pem" "$dir/dlna"'))
    files = {'payload/dlna':arm,'payload/cast-trial.mp4':clip,'payload/roots.pem':pem}
    with tempfile.TemporaryDirectory() as folder:
        root = Path(folder)
        web = root/'usr/z-loader/zjinnova/web'
        for d in (web, root/'payload', root/'proc', root/'run'):
            d.mkdir(parents=True)
        (root/'usr/z-loader/zj_hardware').write_text('BOX_1189B')
        (web/'zq-build.txt').write_text(trial.BASE)
        (web/'cast-build.txt').write_text(NEW)
        (web/'cast-trial.txt').write_text('Ownice cast preflight '+trial.HOME+'\n')
        for name,data in files.items():
            (root/name).write_bytes(data)
        # Exercise staging and rollback without spawning an ARM process.
        stage = install[:install.index('chown 65534')]+install[install.index('cp payload/roots.pem'):install.index('echo "starting"')]+install[install.index('ln -s '):]
        def check(body, expected):
            result = subprocess.run(['sh','-c',header+body],cwd=root,env=dict(os.environ,ZQ_ROOT=folder))
            assert (result.returncode==0)==expected
        (root/'proc/meminfo').write_text('MemAvailable: 11000 kB')
        check(stage,False)
        (root/'proc/meminfo').write_text('MemAvailable: 24000 kB')
        check(stage,True)
        check(stage,False)
        roots = root/'run/ownice-cast-trial/roots.pem'
        roots.write_bytes(b'changed')
        check(remove,False)
        roots.write_bytes(pem)
        check(remove,True)
        assert not roots.parent.exists() and not (web/'cast-dlna.json').is_symlink()
    trial.archive('youtube-bilibili',install,files,header,output)
    trial.archive('remove-youtube-bilibili',remove,{},header,output)
    print('Scratch install, memory, hash checks and rollback passed')


if __name__ == '__main__':
    build()
