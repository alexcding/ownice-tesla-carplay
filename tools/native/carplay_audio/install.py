"""Build the native-only BOX_1189B trial, rollback and a readback check."""
from pathlib import Path
from zipfile import ZipFile
from hashlib import md5
import json
import sys
import subprocess
import argparse
sys.path.insert(0,str(Path(__file__).resolve().parent))
from receiver import BASE, AIR, OUT, build, check, sha
from build_patch import write_zip, CUSTOM_VERSION, WEB, BUILD_ID_PATH, BUILD_INFO_PATH, WEBVERSION_PATH
from build_patch import BASE_MD5, NATIVE_META, RESTORE_UPDATE_SH
PLUGIN="usr/z-loader/lib/libownice103.so"
LEGACY_WORKER=NATIVE_META+"/cp103-worker"
WORKER="usr/z-loader/lib/ownice-cp103-s24"
CURRENT=OUT/"current"
START="usr/z-loader/bin/z-link.sh"
LOG=WEB+"/zq-audio103.txt"
HOME="2.9.11-oc28+8d901368033b"
LEGACY_PINS={
    AIR:"5eb9ab4dea1e388403e04cdbd4e139f4cad555d83cd875df7ac39bf164e0a14a",
    PLUGIN:"51762ef3ef4e4ecec5c962b8fc2e3cbd7479e63eb108ed0a8b193b5b63db691e",
    LEGACY_WORKER:"aedde4b4c7c90fd9a20f53028e9af5db8bfd29d107c3a0aa7e8e4a09aed7b609",
}

PINS={
    AIR:LEGACY_PINS[AIR],
    PLUGIN:"5812f85c261ccbd61bd69ef94cf986c4d1e9c2772ff48933140c7d3e0c6fda12",
    WORKER:"9a737fa916737cae231aac9bd7d4edbf02b8b910fb09d052f3627a3ad9651b50",
}

def once(s,a,b):
    check(s.count(a)==1)
    return s.replace(a,b,1)

def verify(file,digest,action):
    return f'[ "$(digest "{file}")" = "{digest}" ] || {action}\n'

def main(stock):
    check(CUSTOM_VERSION=="2.9.11-oc28" and md5(stock.read_bytes()).hexdigest()==BASE_MD5)
    build()
    with ZipFile(BASE) as z,ZipFile(stock) as original:
        files=[line.split()[1] for line in z.read(NATIVE_META+"/native.list").decode().splitlines()]
        check(len(files)==6)
        entries={p:(z.read(p),z.getinfo(p).external_attr>>16) for p in z.namelist()
                 if p in files or p.startswith(NATIVE_META+"/") or p==WEBVERSION_PATH}
        originals={p:sha(original.read(p)) for p in files}
        installer=z.read("update.sh").decode()
        for p,digest in PINS.items():
            artifact={AIR:OUT/"libAirPlay.so",PLUGIN:CURRENT/"libownice103.so",
                      WORKER:CURRENT/"cp103-worker"}[p]
            b=artifact.read_bytes()
            check(sha(b)==digest)
            entries[p]=(b,0o755 if p==WORKER else 0o644)
        check(b"/"+WORKER.encode()+b"\0" in entries[PLUGIN][0])
        check(sha(entries["usr/z-loader/bin/z-tesla"][0])=="5191a44d1677f812f0bdfe9abd6d5eecab0108266a5c2ddf281a53e5d588df41")
        reports=json.loads(entries[NATIVE_META+"/hevc-build.json"][0])
        for report in reports:
            if report["file"]=="libAirPlay.so":
                report["audio103_sha256"]=PINS[AIR]
        entries[NATIVE_META+"/hevc-build.json"]=(json.dumps(reports,indent=2)+"\n",0o644)
        # Prior watchdog recorded status 141. Scope SIGPIPE handling to the
        # receiver child, retaining the supervisor's failure accounting.
        launch=once(z.read(START).decode(),'    "$EXE_PATH/bin/z-link"\n',
            """    (trap '' PIPE; exec "$EXE_PATH/bin/z-link")
""")
        entries[START]=(launch.encode(),0o755)
        restore=z.read(NATIVE_META+"/restore.sh").decode()
    guard="""digest() { sha256sum "$1" | awk '{print $1}'; }
[ "$(cat "$ROOT/usr/z-loader/zj_hardware")" = BOX_1189B ] || exit 1
"""
    pre=guard+f"""[ "$(head -n 1 "$ROOT/{WEB}/cast-build.txt")" = "{HOME}" ] || exit 1
[ "$(head -n 1 "$ROOT/{BUILD_INFO_PATH}")" = "2.9.11-oc28+c39a2bc95188" ] || exit 1
[ -f "$ZQ/stock/COMPLETE" ] && [ ! -e "$ZQ/active" ] || exit 1
"""
    pre+=verify("$ROOT/"+WEB+"/cast-main.js","02b2807e74e8117234ef51a90709a9ebc25b10444e5c6387525991a9ebb298ba","exit 1")
    for p in files:
        pre+=verify("$ROOT/"+p,originals[p],"exit 1")+verify("$ZQ/stock/"+p,originals[p],"exit 1")
    for p in [PLUGIN,WORKER,LOG]:
        pre+=f'[ ! -e "$ROOT/{p}" ] && [ ! -L "$ROOT/{p}" ] || exit 1\n'
    for p in files+[PLUGIN,WORKER]:
        pre+=verify("./"+p,sha(entries[p][0]),"exit 1")
    # Keep both copies private on the destination filesystem until verified.
    # After publication, rollback only removes files matching the pinned pair.
    stage="""  stage="$ROOT/usr/z-loader/lib/.cp103-stage-$$"
  mkdir -m 700 "$stage" || exit 1
  trap 'rm -f "$stage/plugin" "$stage/worker"; rmdir "$stage"' EXIT
  trap 'exit 1' HUP INT TERM
"""
    clean="  digest() { sha256sum \"$1\" | awk '{print $1}'; }\n"
    for p,name in [(PLUGIN,"plugin"),(WORKER,"worker")]:
        stage+=f'  cp -p "./{p}" "$stage/{name}" || exit 1\n'
        stage+=verify("$stage/"+name,PINS[p],"exit 1")
        clean+=f'  if [ -f "$ROOT/{p}" ] && [ "$(digest "$ROOT/{p}")" = "{PINS[p]}" ]; then rm -f "$ROOT/{p}"; fi\n'
    # Remove the package copies only after both renames. Otherwise the
    # vendor's recursive copy in step 4 would overwrite the verified files.
    stage+=f'''  chmod 755 "$stage/worker" || exit 1
  mv "$stage/plugin" "$ROOT/{PLUGIN}" || exit 1
  mv "$stage/worker" "$ROOT/{WORKER}" || exit 1
  rm -f "./{PLUGIN}" "./{WORKER}" || exit 1
'''
    clean+=f'  rm -f "$ROOT/{LOG}"\n'
    restore=once(restore,'  rm -f "$ZQ/active"\n',clean+'  rm -f "$ZQ/active"\n')
    entries[NATIVE_META+"/restore.sh"]=(restore,0o755)
    installer=once(installer,"# 1. Back up",pre+"\n# 1. Back up")
    installer=once(installer,'touch "$ZQ/active"\n',
        'stage_audio() (\n'+stage+')\nstage_audio || fail_restore "audio staging failed"\ntouch "$ZQ/active"\n')
    post=""
    for p in files+[PLUGIN,WORKER]:
        post+=verify("$ROOT/"+p,sha(entries[p][0]),'fail_restore "native readback failed"')
    post+=f'echo "verified $(cat "$ROOT/{BUILD_ID_PATH}")" > "$ROOT/{LOG}" || fail_restore "audio report failed"\n'
    installer=once(installer,"# 5. Activation",post+"sync\n# 5. Activation")
    entries["update.sh"]=(installer,0o755)
    rollback=once(RESTORE_UPDATE_SH,'# Use this package',guard+'# Use this package')
    recovery={"update.sh":(rollback,0o755),NATIVE_META+"/restore.sh":(restore,0o755),
              WEBVERSION_PATH:entries[WEBVERSION_PATH]}
    for script in (installer,restore,launch,rollback):
        subprocess.run(["sh","-n"],input=script.encode(),check=True)
    for name,payload,opts in [("install",entries,"native-only,native-hevc,arm-poly1305,carplay-audio103"),
                              ("rollback",recovery,"restore-native")]:
        out=CURRENT/(name+"-103.zip")
        write_zip(out,CUSTOM_VERSION,payload,opts)
        with ZipFile(out) as z:
            ident=z.read(BUILD_ID_PATH).decode().strip()
            print(name,ident,out.stat().st_size,sha(out.read_bytes()))
            check(z.testzip() is None)

if __name__=="__main__":
    args=argparse.ArgumentParser(description=__doc__)
    args.add_argument("--firmware",type=Path,required=True)
    main(args.parse_args().firmware)
