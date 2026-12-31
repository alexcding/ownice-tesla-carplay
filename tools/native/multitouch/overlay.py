"""Web-only floating gesture controls for the pinned two-contact T3 build."""
from pathlib import Path
from subprocess import run
import sys

sys.path.insert(0, str(Path(__file__).resolve().parent))
from build import (HERE, OUT, WORK, MAIN, PAGE, CAST, PLUGIN, S24, MARKER, LOGGER,
                   RESTORE, BUILD_ID_PATH, BUILD_INFO_PATH, CUSTOM_VERSION, WORKER,
                   ZLINK, VIDEO_JS, SETTINGS_JS, NATIVE_META, TARGET, build_identity,
                   checked, make, verify, check, sha, once)
from upgrade import BT, CAST_INIT, CAST_SERVICE, CAST_ROOTS


def player_update(source, pin, expected, name, child, transform, *, receiver=None, remove_option=None, home=None, installed_cast=None, settings=None, bundle=None):
    files = (PLUGIN,S24,RESTORE,MAIN,PAGE,CAST,VIDEO_JS,SETTINGS_JS,ZLINK)
    with checked(OUT/source,pin) as z:
        old = {p:z.read(p) for p in (*files,BUILD_ID_PATH,BUILD_INFO_PATH,MARKER,LOGGER)}
        # The persistent receiver checks Home's build marker at startup.
        if CAST_INIT in z.namelist():
            old[CAST_INIT] = z.read(CAST_INIT)
    with checked(OUT/'install-103.zip','71ebe101f599a61040c0e07731fc400a0c1c491333585fee9b230d7e829a2cb4') as z:
        native = [line.split()[1] for line in z.read(NATIVE_META+'/native.list').decode().splitlines()]
        guards = {p:sha(z.read(p)) for p in native+[WORKER] if p!=ZLINK}
    previous = old[BUILD_ID_PATH].strip()
    check(previous==expected and sha(old[ZLINK])==TARGET)
    if child == CAST_SERVICE or bundle:
        # Web-only archives retain the guard but omit the installed add-on.
        archive, digest = installed_cast
        with checked(OUT/archive, digest) as z:
            for p in (CAST_SERVICE, CAST_ROOTS):
                old[p] = z.read(p)
                check(sha(old[p]).encode() in old[CAST_INIT])
        files += (CAST_SERVICE, CAST_ROOTS)
    if child == BT:
        from zipfile import ZipFile
        with ZipFile(OUT.parent/'airplay-rea/receiver-audio.zip') as z:
            old[BT]=z.read(BT)
        check(sha(old[BT])=='42bfa90351cda4b6a72ea5960b00f9d62bdf19e8231db95e248462d7954a9b03')
        files += (BT,)
    new = dict(old)
    if bundle:
        check(child==MAIN and settings and home)
        new[VIDEO_JS],new[CAST_SERVICE],logger = bundle(old[VIDEO_JS],old[CAST_SERVICE])
        check(logger.count(b'@BUILD@')==2)
        files += (LOGGER,)
        new[LOGGER]=logger
    new[child] = transform(old[child])
    if bundle:
        prefix=b'cast-worker.js?v='
        new[MAIN]=once(new[MAIN],prefix+sha(old[VIDEO_JS])[:12].encode(),prefix+sha(new[VIDEO_JS])[:12].encode())
    if child == PLUGIN:
        new[RESTORE] = once(old[RESTORE],sha(old[PLUGIN]).encode(),sha(new[PLUGIN]).encode())
    if child == CAST_SERVICE and home is not None:
        new[CAST] = home(old[CAST])
    def tag(data):
        return sha(data)[:12].encode()
    if child not in (CAST, CAST_SERVICE, PLUGIN, BT):
        prefix = Path(child).name.encode()+b'?v='
        new[PAGE] = once(old[PAGE],prefix+tag(old[child]),prefix+tag(new[child]))
        if settings:
            check(child == MAIN)
            new[SETTINGS_JS] = settings(old[SETTINGS_JS])
            prefix = Path(SETTINGS_JS).name.encode()+b'?v='
            new[PAGE] = once(new[PAGE],prefix+tag(old[SETTINGS_JS]),prefix+tag(new[SETTINGS_JS]))
        prefix = b'"audioBuild","'
        page = home(old[CAST]) if home else old[CAST]
        new[CAST] = once(page,prefix+tag(old[PAGE])+b'"',prefix+tag(new[PAGE])+b'"')
    options = old[BUILD_INFO_PATH].decode().split('options: ')[1].strip().split(',')
    if child == PLUGIN and name == 'stereo-pcm':
        check(options.count('aac-passthrough')==1)
        options.remove('aac-passthrough')
    if remove_option:
        check(options.count(remove_option)==1)
        options.remove(remove_option)
    else:
        options.append(name)
    options = ','.join(options)
    identity = build_identity(CUSTOM_VERSION,{p:(new[p],0o644) for p in files},options)
    new.update({p:b.encode() for p,(b,_) in identity.items()})
    current = new[BUILD_ID_PATH].strip()
    for p in (MARKER,LOGGER):
        check(old[p].count(previous)==2)
        new[p] = old[p].replace(previous,current)
    changed = {child,BUILD_ID_PATH,BUILD_INFO_PATH,MARKER,LOGGER}
    if bundle:
        new[LOGGER]=logger.replace(b'@BUILD@',current)
        changed.update((VIDEO_JS,CAST_SERVICE))
        prior=sha(old[CAST_SERVICE]).encode()
        check(old[CAST_INIT].count(prior)==2)
        new[CAST_INIT]=old[CAST_INIT].replace(prior,sha(new[CAST_SERVICE]).encode())
    if child == PLUGIN:
        changed.add(RESTORE)
    if CAST_INIT in old:
        new[CAST_INIT] = once(new[CAST_INIT],previous,current)
        changed.add(CAST_INIT)
    if child == CAST_SERVICE:
        if home is not None:
            changed.add(CAST)
        prior = sha(old[child]).encode()
        check(new[CAST_INIT].count(prior)==2)
        new[CAST_INIT] = new[CAST_INIT].replace(prior,sha(new[child]).encode())
    elif child not in (CAST, PLUGIN, BT):
        changed.update((PAGE, CAST))
    if settings:
        changed.add(SETTINGS_JS)
    check({p for p in old if new[p]!=old[p]} == changed)
    if receiver is not None:
        receiver(old,new,current)
    forward = make(name,old,new,guards)
    reverse = make('restore-'+name,new,old,guards)
    verify(old,new,forward,reverse)


def add_overlay(original):
    overlay = (HERE.parents[2]/'player/gesture-overlay.js').read_bytes()
    start = b'  function buildUI() {'
    settings = once(original,start,overlay+b'\n'+start+b'\n    if (rawTouch) syncGestures = mountGestureOverlay();')
    # Reuse the player lifecycle check without creating a second timer.
    tick = b'  let initialDeadline = null;\n  setInterval(() => {'
    updated = once(settings,tick,b'  let syncGestures;\n'+tick+b'\n    syncGestures?.();')
    run(['node','--check'],input=updated,check=True)
    WORK.mkdir(exist_ok=True)
    (WORK/'overlay.js').write_bytes(updated)
    return updated


def build():
    player_update('multitouch.zip','614082eb5f45a53a36ee52c9741683885c23526eb08887be28d2bbae82b1e8ab',
                  b'2.9.11-oc28+ff4751c67054','gesture-overlay',SETTINGS_JS,add_overlay)


if __name__ == '__main__':
    build()
