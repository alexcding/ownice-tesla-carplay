"""Package the pinned VibeCast CLI side by side, with no startup service."""
import hashlib
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import zipfile

sys.path.insert(0, str(Path(__file__).resolve().parent))
from trial import archive, BASE, ROOT

OUT = ROOT / 'build/vibecast/device'
DIST = OUT.parent / 'vibecast-0.2.2-local'
HOME = '2.9.11-oc28+1fe47f219de4'
ARM = '3a4b99725a530ad85ac2692a3c900c54e8370d92deb5e7b0492450f387710dab'
MAC = '8202820b5079a249668ab0f06cb269217fd0e4b6252a19e2ae143d1187928f0a'
LICENSE = 'c7be50cabe9219b38ff5ec920b9b4091d583d44a69c6ff45214e1226af2a012f'

HEADER = '''#!/bin/sh
set -eu
root="${ZQ_ROOT:-}"
loader="$root/usr/z-loader"
web="$loader/zjinnova/web"
dest="$loader/ownice-vibecast-0.2.2"
status="$web/vibecast-install.txt"
[ "$(cat "$loader/zj_hardware")" = BOX_1189B ]
[ ! -L "$dest" ] && [ ! -L "$status" ] || exit 1
digest() { sha256sum "$1" | awk '{print $1}'; }
verify() {
    [ -f "$1/vibecast" ] && [ ! -L "$1/vibecast" ] || exit 1
    [ -f "$1/LICENSE" ] && [ ! -L "$1/LICENSE" ] || exit 1
    [ "$(digest "$1/vibecast")" = @BINARY@ ]
    [ "$(digest "$1/LICENSE")" = @LICENSE@ ]
}
'''.replace('@LICENSE@', LICENSE)

INSTALL = '''[ "$(head -n 1 "$web/zq-build.txt")" = @BASE@ ]
[ "$(head -n 1 "$web/cast-build.txt")" = @HOME@ ]
[ ! -e "$dest" ] && [ ! -e "$status" ] || exit 1
verify payload
[ "$(df -k "$loader" | awk 'END {print $4}')" -ge 24576 ]
mkdir "$dest"
cleanup() {
    rm -f "$dest/vibecast" "$dest/LICENSE"
    rmdir "$dest"
}
trap cleanup EXIT
chmod 755 "$dest"
cp payload/vibecast "$dest/vibecast"
cp payload/LICENSE "$dest/LICENSE"
chmod 755 "$dest/vibecast"
chmod 644 "$dest/LICENSE"
verify "$dest"
(set -C; echo "VibeCast 0.2.2 $(digest "$dest/vibecast")" > "$status")
trap - EXIT
echo "license $(digest "$dest/LICENSE")" >> "$status"
echo "installed, no autostart" >> "$status"
[ "$(awk '$1=="MemAvailable:" {print $2}' "$root/proc/meminfo")" -ge 8192 ] || {
    echo "low memory, skipped startup check" >> "$status"; exit 0
}
# No registration or exposure on the LAN. The fresh data directory has no
# configuration and the explicitly named manifest does not exist.
scratch="$root/run/vibecast-check-$$"
(umask 077; mkdir "$scratch")
trap 'rm -f "$scratch/help" "$scratch/result" "$scratch/installation_id"; rmdir "$scratch"' EXIT
export TOKIO_WORKER_THREADS=1
if "$dest/vibecast" --help >"$scratch/help" 2>&1 && grep -q 'Usage: vibecast' "$scratch/help"; then
    echo "CLI passed" >> "$status"
else
    echo "CLI failed" >> "$status"
    exit 1
fi
rc=0
"$dest/vibecast" --bind-host 127.0.0.1 --data-dir "$scratch" --certs "$scratch/absent.json" >"$scratch/result" 2>&1 || rc=$?
if [ "$rc" = 1 ] && grep -q 'manifest i/o error: No such file' "$scratch/result"; then
    echo "startup stopped at missing Cast certificate manifest" >> "$status"
else
    echo "unexpected startup exit $rc" >> "$status"
    exit 1
fi
'''.replace('@BASE@', BASE).replace('@HOME@', HOME)

REMOVE = '''[ "$(head -n 1 "$status")" = "VibeCast 0.2.2 @BINARY@" ]
verify "$dest"
[ "$(ls -A "$dest" | wc -l)" -eq 2 ]
rm -f "$dest/vibecast" "$dest/LICENSE"
rmdir "$dest"
rm -f "$status"
'''


def files(platform, checksum):
    result = {}
    for name, path, expected in [('vibecast', DIST / platform / 'vibecast', checksum),
                                 ('LICENSE', DIST / 'LICENSE', LICENSE)]:
        data = path.read_bytes()
        if hashlib.sha256(data).hexdigest() != expected:
            raise ValueError(f'Wrong payload for {name}')
        result['payload/' + name] = data
    return result


def validate(platform, checksum, native):
    with tempfile.TemporaryDirectory() as td:
        root = Path(td)
        loader = root / 'usr/z-loader'
        web = loader / 'zjinnova/web'
        for directory in [web, root/'run', root/'proc', root/'payload']:
            directory.mkdir(parents=True)
        (loader/'zj_hardware').write_text('BOX_1189B')
        (web/'zq-build.txt').write_text(BASE)
        (web/'cast-build.txt').write_text('other')
        (root/'proc/meminfo').write_text(f'MemAvailable: {17000 if native else 6000} kB')
        for k, data in files(platform, checksum).items():
            (root/k).write_bytes(data)

        def run(body, ok=True):
            script = (HEADER + body).replace('@BINARY@', checksum)
            r = subprocess.run(['sh', '-c', script], cwd=root, env=dict(os.environ, ZQ_ROOT=td))
            if (r.returncode == 0) != ok:
                raise ValueError(f'Unexpected {platform} installer result {r.returncode}')

        run(INSTALL, False)
        (web/'cast-build.txt').write_text(HOME)
        run(INSTALL)
        run(INSTALL, False)
        report = (web/'vibecast-install.txt').read_text()
        assert ('missing Cast certificate' if native else 'low memory') in report
        dest = loader/'ownice-vibecast-0.2.2'
        (dest/'LICENSE').write_text('conflict')
        run(REMOVE, False)
        (dest/'LICENSE').write_bytes((DIST/'LICENSE').read_bytes())
        run(REMOVE)
        assert not dest.exists() and not (web/'vibecast-install.txt').exists()
        assert not list((root/'run').iterdir())
        print(platform, 'guards, install, conflict detection and rollback passed')


if __name__ == '__main__':
    validate('macos-arm64', MAC, True)
    validate('linux-armv7', ARM, False)
    header = HEADER.replace('@BINARY@', ARM)
    archive('vibecast-0.2.2', INSTALL, files('linux-armv7', ARM), header, OUT)
    archive('remove-vibecast-0.2.2', REMOVE.replace('@BINARY@', ARM), {}, header, OUT)
