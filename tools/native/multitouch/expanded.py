"""Build the extended CarPlay display pair from stock, preserving audio and HID."""
import argparse
import json
import sys
from pathlib import Path
from subprocess import run
from zipfile import ZipFile
sys.path.insert(0,str(Path(__file__).resolve().parent))
from overlay import (OUT, MAIN, PAGE, PLUGIN, S24, RESTORE, MARKER, LOGGER, CAST_INIT,
                     CAST, VIDEO_JS, SETTINGS_JS, ZLINK, BUILD_INFO_PATH, BUILD_ID_PATH,
                     CUSTOM_VERSION, NATIVE_META, WORKER, checked, sha, make, verify, check,
                     build_identity, once, WORK, HERE)
from build import native
from receiver import AIR, build as add_audio
from native_hevc import patch_native
from layouts import header, layouts

def libraries(stock):
    check((HERE/'layouts.h').read_text()==header())
    result={}
    with ZipFile(stock) as z:
        for file in (AIR,ZLINK):
            name=Path(file).name
            folder=WORK/'expanded'/name
            lib,_=patch_native(name,z.read(file),folder,diagnostics=True,keep_video_focus=True,
                               view_areas=True,fast_touch=True,fast_wifi_info=True,extended_views=True)
            result[file]=add_audio(lib,folder) if file==AIR else native(lib)
            print(name,sha(result[file]))
    return result

BASE='cb054c32e3e24dc133cff4b106ab0511448f75dcb52045a57176d721c80407e0'
PREVIOUS=b'2.9.11-oc28+3db2305a8ff4'
PLAYER=HERE.parents[2]/'player'

def replace_section(data,start,end,new):
    return once(data,data[data.index(start):data.index(end,data.index(start))],new)

def settings(data):
    s=data.decode()
    profiles=once((PLAYER/'expanded-views.js').read_text(),'/*LAYOUTS*/[]',json.dumps(list(layouts())))
    s=replace_section(s,'  const DISPLAYS =','  function viewProfile',profiles)
    s=once(s,'  const settings = load();','  const settings = load();\n  if (settings.res==="high") settings.res="scale13";')
    s=replace_section(s,'        const paired = ctrl.phone','        if (canvas)', '''        const paired = ctrl.phone === 5 && display.areas.some(([x,y]) =>
          x===w && (y===h || (y===display.h && h===display.h-2)));
''')
    s=replace_section(s,'    .player-box canvas[data-zq-width="${display.w}"]','    /* CarPlay gets', '''    ${display.areas.map(([w,h])=>`
      .player-box canvas[data-zq-width="${w}"]{width:${w}px}
      .player-box canvas[data-zq-height="${h}"]{height:${h}px}`).join("")}
    .player-box canvas[data-zq-height="${display.h-2}"]{height:${display.h-2}px}
''')
    s=replace_section(s,'      const area = index === 2','    }\n    const advanced', '''      const [width,height] = profile.areas[index];
      preview.textContent = `${index ? "Window" : "Fullscreen"} · ${width}×${height}`;
''')
    run(['node','--check'],input=s.encode(),check=True)
    return s.encode()

def build(stock):
    with checked(OUT/'view-areas.zip',BASE) as z:
        files=(PLUGIN,S24,RESTORE,MAIN,PAGE,CAST,VIDEO_JS,SETTINGS_JS,ZLINK)
        old={p:z.read(p) for p in (*files,BUILD_ID_PATH,BUILD_INFO_PATH,MARKER,LOGGER,CAST_INIT)}
    check(old[BUILD_ID_PATH].strip()==PREVIOUS)
    with checked(OUT/'install-103.zip','71ebe101f599a61040c0e07731fc400a0c1c491333585fee9b230d7e829a2cb4') as z:
        native_files=[line.split()[1] for line in z.read(NATIVE_META+'/native.list').decode().splitlines()]
        guards={p:sha(z.read(p)) for p in native_files+[WORKER] if p not in (ZLINK,AIR)}
        old[AIR]=z.read(AIR)
    new=dict(old)
    new.update(libraries(stock))
    check(sha(new[AIR])=='35267f894c48eb8031cc8012cd2df4efb3daf233cf335b5e51ad0b4ccc297f57')
    check(sha(new[ZLINK])=='b58446fc436ac47f093a0cf91c08b8455a3ecab29f0c68458bc71717629b3ccd')
    new[MAIN]=replace_section(old[MAIN],b'// Included only in the experimental',b'const zqAreas=',(PLAYER/'view-areas.js').read_bytes())
    run(['node','--input-type=module','--check'],input=new[MAIN],check=True)
    new[SETTINGS_JS]=settings(old[SETTINGS_JS])
    for path,parent in ((MAIN,PAGE),(SETTINGS_JS,PAGE),(PAGE,CAST)):
        prefix=Path(path).name.encode()+b'?v=' if parent==PAGE else b'"audioBuild","'
        new[parent]=once(new[parent],prefix+sha(old[path])[:12].encode(),prefix+sha(new[path])[:12].encode())
    opts=old[BUILD_INFO_PATH].decode().split('options: ')[1].strip()+',expanded-views'
    identity=build_identity(CUSTOM_VERSION,{p:(new[p],0o644) for p in (*files,AIR)},opts)
    new.update({p:b.encode() for p,(b,_) in identity.items()})
    current=new[BUILD_ID_PATH].strip()
    for p,n in ((LOGGER,2),(CAST_INIT,1),(MARKER,2)):
        check(old[p].count(PREVIOUS)==n)
        new[p]=old[p].replace(PREVIOUS,current)
    verify(old,new,make('expanded-views',old,new,guards),make('restore-expanded-views',new,old,guards))

if __name__=='__main__':
    parser=argparse.ArgumentParser()
    parser.add_argument('--firmware',required=True,type=Path)
    build(parser.parse_args().firmware)
