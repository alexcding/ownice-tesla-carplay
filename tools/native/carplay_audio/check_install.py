"""Validate the physical trial's archive swaps and rollback on disposable copies."""
from tempfile import TemporaryDirectory
from zipfile import ZipFile
from pathlib import Path
from subprocess import run
from shutil import which
import os
import sys
sys.path.insert(0,str(Path(__file__).resolve().parent))
from install import WEB, HOME, WORKER, LOG, PLUGIN, CURRENT, PINS
from receiver import OUT, check, sha

with TemporaryDirectory(dir=OUT) as td:
    t=Path(td)
    root=t/"root"
    saved=root/"misc/zq-native/stock"
    def put(p,data):
        p.parent.mkdir(parents=True,exist_ok=True)
        p.write_bytes(data)
    put(root/"usr/z-loader/zj_hardware",b"BOX_1189B")
    put(root/WEB/"zq-build.txt",b"2.9.11-oc28+c39a2bc95188\n")
    home=OUT.parent/"hardware-check"/("home-"+HOME+".zip")
    with ZipFile(home) as h:
        for n in ("cast-build.txt","cast-main.js"):
            put(root/WEB/n,h.read("payload/"+n))
    with ZipFile(CURRENT/"install-103.zip") as z,ZipFile(sys.argv[1]) as stock:
        listing=z.read("misc/zq-native/native.list")
        put(saved/"native.list",listing)
        put(saved/"COMPLETE",b"")
        names=[s.split()[1] for s in listing.decode().splitlines()]
        for path in names:
            for dest in (root,saved):put(dest/path,stock.read(path))
        for name in ["install","rollback"]:
            wd=t/name
            with ZipFile(CURRENT/(name+"-103.zip")) as pkg:
                for f in pkg.namelist():put(wd/f,pkg.read(f))
            env=dict(os.environ,ZQ_ROOT=str(root),ZQ_MISC=str(root/"misc"))
            if name=="install":
                worker=wd/WORKER
                data=worker.read_bytes()
                worker.write_bytes(data[:-1])
                check(run(["sh","update.sh"],cwd=wd,env=env).returncode!=0)
                check(all((root/n).read_bytes()==stock.read(n) for n in names))
                worker.write_bytes(data)
                # Simulate ENOSPC, silent truncation and a failure after
                # publishing the first file. Retry the same unpacked input.
                stub=t/"bin"
                stub.mkdir()
                for cmd in ("cp","mv"):
                    real=which(cmd)
                    check(real is not None)
                    put(stub/cmd, f'''#!/bin/sh
if [ "{cmd}" = "$FAIL_CMD" ]; then
  case "$2" in
    "./$FAIL_SRC"|"$ZQ_ROOT/$FAIL_SRC")
      touch "$HIT"
      if [ "{cmd}" = cp ]; then
        echo partial > "$3"
        exit "$FAIL_STATUS"
      fi
      exit 1 ;;
  esac
fi
exec "{real}" "$@"
'''.encode())
                    (stub/cmd).chmod(0o755)
                hit=t/"injected"
                for cmd,src,status in (("cp",PLUGIN,1),("cp",WORKER,1),("cp",WORKER,0),("mv",WORKER,1)):
                    fault=dict(env,PATH=str(stub)+os.pathsep+env["PATH"],FAIL_CMD=cmd,
                               FAIL_SRC=src,FAIL_STATUS=str(status),HIT=str(hit))
                    check(run(["sh","update.sh"],cwd=wd,env=fault).returncode!=0)
                    check(hit.exists())
                    hit.unlink()
                    check(not any((root/n).exists() for n in (PLUGIN,WORKER,LOG,"misc/zq-native/active")))
                    check(not list((root/WORKER).parent.glob(".cp103-stage-*")))
                    check(all((root/n).read_bytes()==stock.read(n) for n in names))
                    check(all(sha((wd/n).read_bytes())==PINS[n] for n in (PLUGIN,WORKER)))
                print("audio staging failure cleanup and retry verified")
            run(["sh","update.sh"],cwd=wd,env=env,check=True)
            if name=="install":
                check((root/WORKER).stat().st_mode & 0o111)
                check(b"/"+WORKER.encode()+b"\0" in (root/PLUGIN).read_bytes())
                check(all(sha((root/n).read_bytes())==pin for n,pin in PINS.items()))
                check((root/LOG).read_bytes().startswith(b"verified "))
                check(all((root/n).read_bytes()==z.read(n) for n in names+[WORKER,PLUGIN]))
            else:
                check(all((root/n).read_bytes()==stock.read(n) for n in names))
                check(not any((root/n).exists() for n in [WORKER,PLUGIN,LOG]))
            print(name,"verified")
