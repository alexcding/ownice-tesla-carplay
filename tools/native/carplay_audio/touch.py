"""Player-only input update on top of guidance103. Requires the pinned USB
readbacks in build/carplay-audio/touch/base-cast-{settings,worker}.js.
"""
from pathlib import Path
from subprocess import run
import sys

sys.path.insert(0, str(Path(__file__).resolve().parent))
from direct_aac import checked
from upgrade import (OUT, MAIN, PAGE, CAST, PLUGIN, S24, MARKER, LOGGER, RESTORE,
                     BUILD_ID_PATH, BUILD_INFO_PATH, CUSTOM_VERSION, WORKER,
                     NATIVE_META, build_identity, make, verify, check, sha, once,
                     VIDEO_JS, SETTINGS_JS)

PLAYER = Path(__file__).resolve().parents[3] / 'player'


def replace_section(base, source, start, end):
    def section(data):
        check(data.count(start) == data.count(end) == 1)
        left = data.index(start)
        return data[left:data.index(end, left)]
    return once(base, section(base), section(source))


def build():
    with checked(OUT/'guidance103.zip', '0d8d9baee6ecff363dbb912fe8f31c6062ce6d1065636dd16f7d78e1c6fe3a81') as z:
        old = {p: z.read(p) for p in (PLUGIN, S24, RESTORE, MAIN, PAGE, CAST,
                                      BUILD_ID_PATH, BUILD_INFO_PATH, MARKER, LOGGER)}
    with checked(OUT/'install-103.zip', '71ebe101f599a61040c0e07731fc400a0c1c491333585fee9b230d7e829a2cb4') as z:
        native = [line.split()[1] for line in z.read(NATIVE_META+'/native.list').decode().splitlines()]
        guards = {p: sha(z.read(p)) for p in native + [WORKER]}
    previous = old[BUILD_ID_PATH].strip()
    check(previous == b'2.9.11-oc28+d9c1627e3f3e')
    check(old[MARKER] == previous+b'\nbase '+old[BUILD_ID_PATH])
    for p, digest in (
        (VIDEO_JS, '7921b0ce471633223bd4db19ea4c4c5ff09e8ec5012608757f2762d803e9658f'),
        (SETTINGS_JS, '755fef459740c64da9d839741351d4b071ccb7f796e68160c3d0cd2fd94929f3'),
    ):
        old[p] = (OUT/'touch'/('base-'+Path(p).name)).read_bytes()
        check(sha(old[p]) == digest)

    # Preserve the installed AirPlay codec preferences and audio recovery.
    new = dict(old)
    worker = (PLAYER/'worker.js').read_bytes()
    for start, end in [(b'const HEVC_MAX_HOLD', b'const HEVC_PENDING'),
                       (b'function scheduleFrame(', b'function onDecoded('),
                       (b'    case "Data":', b'    case "WsOpen":')]:
        new[VIDEO_JS] = replace_section(new[VIDEO_JS], worker, start, end)
    new[SETTINGS_JS] = replace_section(old[SETTINGS_JS], (PLAYER/'zq-settings.js').read_bytes(),
                                       b'  function countMove(', b'  function onWorkerNote(')

    def tag(data):
        return sha(data)[:12].encode()
    for parent, child in ((MAIN, VIDEO_JS), (PAGE, SETTINGS_JS), (PAGE, MAIN)):
        prefix = Path(child).name.encode()+b'?v='
        new[parent] = once(new[parent], prefix+tag(old[child]), prefix+tag(new[child]))
    prefix = b'"audioBuild","'
    new[CAST] = once(old[CAST], prefix+tag(old[MAIN])+b'"', prefix+tag(new[MAIN])+b'"')
    for p in (VIDEO_JS, SETTINGS_JS, MAIN):
        run(['node','--input-type=module','--check'], input=new[p], check=True)

    files = (PLUGIN, S24, RESTORE, MAIN, PAGE, CAST, SETTINGS_JS, VIDEO_JS)
    options = old[BUILD_INFO_PATH].decode().split('options: ')[1].strip()+',touch-pacing'
    identity = build_identity(CUSTOM_VERSION, {p:(new[p],0o644) for p in files}, options)
    new.update({p:b.encode() for p,(b,_) in identity.items()})
    current = new[BUILD_ID_PATH].strip()
    for p in (MARKER, LOGGER):
        check(old[p].count(previous) == 2)
        new[p] = old[p].replace(previous, current)
    check({p for p in old if new[p] == old[p]} == {PLUGIN, S24, RESTORE})
    forward = make('touch103', old, new, guards)
    reverse = make('restore-touch103', new, old, guards)
    verify(old, new, forward, reverse)


if __name__ == '__main__':
    build()
