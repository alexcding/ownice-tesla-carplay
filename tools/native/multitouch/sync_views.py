"""Synchronize presentation with the paired receiver's VideoConfig report."""
from pathlib import Path
from subprocess import run
from expanded import (PLAYER, OUT, MAIN, PAGE, CAST, VIDEO_JS, SETTINGS_JS, ZLINK,
                      AIR, PLUGIN, S24, RESTORE, BUILD_ID_PATH, BUILD_INFO_PATH,
                      MARKER, LOGGER, CAST_INIT, WORKER, NATIVE_META, CUSTOM_VERSION,
                      build_identity, check, checked, sha, once, make, verify)

BASE = '1512e29bd8b8182b1c89ad7fd482abd96d711be65b596748faec8095ea690c3f'
PREVIOUS = b'2.9.11-oc28+18b5c2de4ba5'


def worker(data):
    s = data.decode()
    draw = 'function draw(source, w, h) {'
    s = once(s, draw, (PLAYER/'layout-hold.js').read_text() + draw + '''
  if (layoutHeld && source.clone) {
    layoutFrame?.close();
    layoutFrame = source.clone();
    return;
  }''')
    s = once(s, '    case "InitRenderer":', '''    case "HoldLayout": holdLayout(); break;
    case "PresentLayout": endLayout(true); break;
    case "CancelLayout": endLayout(false); break;
    case "InitRenderer":
      endLayout(false);''')
    s = once(s, '    case "ResetRenderer":', '    case "ResetRenderer":\n      endLayout(false);')
    return s.encode()


def controller(data):
    # Same worker FIFO as UpdateFrame. A superseded poll never releases a
    # newer hold. Leave initial attach and silent-session recovery live.
    s = data.decode()
    s = once(s, 'function createViewAreas({ready,', 'function createViewAreas({layout, ready,')
    s = once(s, '  function reset() {\n    clearTimeout(timer);',
             '  function reset() {\n    layout("CancelLayout");\n    clearTimeout(timer);')
    s = once(s, '      report(name + " requested");',
             '      if (current !== null && source === "attached") layout("HoldLayout");\n      report(name + " requested");')
    for line in ('      if (source === "attached") refresh(false);',
                 '          if (source === "attached") refresh();'):
        s = once(s, line, line+'\n'+line[:line.index('if')]+'layout("PresentLayout");')
    s = once(s, 'const expected = index > 2 ?', 'const expected = !index ? 0 : index > 2 ?')
    s = once(s, 'if (index && !querying && code === 0)', 'if ((index || current !== null) && !querying && code === 0)')
    s = once(s, 'const waits = [30, 40, 60, 90, 140, 220, 350, 500, 650];',
             'const waits = [40, 90, 100, 100, 100, 100, 100, 120, 150, 200, 300, 450, 600];')
    s = once(s, 'const zqAreas=createViewAreas({viewProfile:',
             'const zqAreas=createViewAreas({layout:id=>A?.postMessage({id}),viewProfile:')
    return s.encode()


def package(name, archive, digest, previous, transform, *, delta_only=False, overlays=()):
    files = (PLUGIN,S24,RESTORE,MAIN,PAGE,CAST,VIDEO_JS,SETTINGS_JS,ZLINK,AIR)
    with checked(OUT/archive, digest) as z:
        old = {p:z.read(p) for p in (*files,BUILD_ID_PATH,BUILD_INFO_PATH,MARKER,LOGGER,CAST_INIT)}
    for filename, expected in overlays:
        # Reconstruct the installed state in memory from a pinned partial update.
        check(delta_only)
        with checked(OUT/filename, expected) as z:
            paths = set(z.namelist())
            check(not {ZLINK,AIR}.intersection(paths))
            for p in old.keys() & paths:
                old[p] = z.read(p)
    check(old[BUILD_ID_PATH].strip() == previous)
    with checked(OUT/'install-103.zip','71ebe101f599a61040c0e07731fc400a0c1c491333585fee9b230d7e829a2cb4') as z:
        native = [line.split()[1] for line in z.read(NATIVE_META+'/native.list').decode().splitlines()]
        guards = {p:sha(z.read(p)) for p in native+[WORKER] if p not in old}
    new = dict(old)
    transform(old,new)
    opts = old[BUILD_INFO_PATH].decode().split('options: ')[1].strip()+','+name
    identity_files=files+(LOGGER,) if delta_only else files
    identity = build_identity(CUSTOM_VERSION,{p:(new[p],0o644) for p in identity_files},opts)
    new.update({p:b.encode() for p,(b,_) in identity.items()})
    current = new[BUILD_ID_PATH].strip()
    for p,n in ((LOGGER,2),(CAST_INIT,1),(MARKER,2)):
        check(new[p].count(previous)==n)
        new[p] = new[p].replace(previous,current)
    verify(old,new,make(name,old,new,guards,delta_only=delta_only),
           make('restore-'+name,new,old,guards,delta_only=delta_only))
    print(current,sha((OUT/(name+'.zip')).read_bytes()))


def resize(old,new):
    new[VIDEO_JS] = worker(old[VIDEO_JS])
    new[MAIN] = controller(old[MAIN])
    for path,parent in ((VIDEO_JS,MAIN),(MAIN,PAGE),(PAGE,CAST)):
        prefix = Path(path).name.encode()+b'?v=' if parent!=CAST else b'"audioBuild","'
        new[parent] = once(new[parent],prefix+sha(old[path])[:12].encode(),prefix+sha(new[path])[:12].encode())
    for path in (VIDEO_JS,MAIN):
        run(['node','--input-type=module','--check'],input=new[path],check=True)


def build():
    package('sync-views', 'expanded-views.zip', BASE, PREVIOUS, resize)


if __name__ == '__main__':
    build()
