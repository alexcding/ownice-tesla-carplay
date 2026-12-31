"""Create one-shot device test and its matching report removal package."""
from hashlib import sha256
import struct
import argparse
from pathlib import Path
from subprocess import run
from zipfile import ZipFile, ZipInfo, ZIP_DEFLATED

args = argparse.ArgumentParser(description=__doc__)
args.add_argument("--receiver",action="store_true",help="Load paired audio libraries in the unprivileged USB diagnostic")
args.add_argument("--installed-handoff",action="store_true",help="Require a256d3af0db8")
args.add_argument("--installed-resume",action="store_true",help="Require eee312229381")
args.add_argument("--installed-aac",action="store_true",help="Require a1cc6e176fb1")
args.add_argument("--installed-seek",action="store_true",help="Require b67212ce716f")
args.add_argument("--installed-passthrough",action="store_true",help="Require 7594793923f5")
args.add_argument("--installed-empty",action="store_true",help="Require 7316d29c07ec")
args.add_argument("--installed-trace",action="store_true",help="Require 2d51b83c6d79")
args.add_argument("--installed-priming",action="store_true",help="Require 928667d0fe8b")
args.add_argument("--installed-rejoin",action="store_true",help="Require 47d2226d7c4a")
args.add_argument("--installed-startup",action="store_true",help="Require startup trial b362f05e62b7")
args.add_argument("--installed-24",action="store_true",help="Require IPv6/S24 trial 3a6227c9aeae")
args.add_argument("--installed-103",action="store_true",help="Verify the first native Type 103 trial")
args.add_argument("--session", action="store_true")
args.add_argument("--compact", action="store_true")
args.add_argument("--stock-rollback", action="store_true",
                  help="Require the verified stock library on the same oc28 web build")
options = args.parse_args()
if options.compact and not options.session:
    args.error("--compact requires --session")
out = Path(__file__).resolve().parents[3] / "build/carplay-audio"
files = {n: (out/n).read_bytes() for n in ("check", "check.bin")}
compact = options.compact
if options.session:
    files["check"]=(out/"current"/"session-check").read_bytes()
    for n in ("bridge-check","libcp103-bridge.so","cp103-worker"):
        if compact and n=="cp103-worker":
            continue
        files[n]=(out/"current"/n).read_bytes()
    from subprocess import check_output
    adts=check_output(["ffmpeg","-v","error","-i",str(out/"markers.wav"),"-ac","2",
                       "-ar","48000","-frames:a","5","-c:a","aac","-f","adts","pipe:1"])
    data=bytearray()
    while adts:
        assert adts[:2]==b"\xff\xf1"
        n=(int.from_bytes(adts[3:6],"big")>>5)&8191
        assert 7<n<=len(adts)
        data+=struct.pack("<H",n-7)+adts[7:n]
        adts=adts[n:]
    files["aac.bin"]=bytes(data)
assert files["check"][:6] == b"\x7fELF\x01\x01" and files["check"][18:20] == b"\x28\0"
if options.receiver:
    import sys
    sys.path.insert(0,str(Path(__file__).resolve().parent))
    from receiver import BASE, build
    build()
    for name in ["libAirPlay.so","libownice103.so"]:
        files[name]=((out if name=="libAirPlay.so" else out/"current")/name).read_bytes()
    with ZipFile(BASE) as z:
        for name in ["libzlink-main.so","libzlink.so","libScreenStream.so"]:
            files[name]=z.read("usr/z-loader/lib/"+name)
checks = "".join(f'[ "$(digest {n})" = "{sha256(b).hexdigest()}" ]\n' for n,b in files.items())
base = "2.9.11-oc28+c39a2bc95188"
library = ("963f33856cb90649d9625485eb9ee302ea63a964465a0149ac9e6f6e25a1ef8a"
           if options.stock_rollback else
           "25f0c19c6de90890146f05b7323c88d7279b05469f75c8d945cdb71bf61a4f11")
installed = (options.installed_handoff, options.installed_103, options.installed_24, options.installed_startup,
             options.installed_rejoin, options.installed_resume, options.installed_aac,
             options.installed_priming, options.installed_trace, options.installed_empty, options.installed_passthrough, options.installed_seek)
if any(installed):
    if sum(installed) + options.stock_rollback != 1:
        args.error("Choose one installed generation")
    base="2.9.11-oc28+3a6227c9aeae" if options.installed_24 else "2.9.11-oc28+79dbd76e49ab"
    if options.installed_handoff:base="2.9.11-oc28+a256d3af0db8"
    if options.installed_resume:base="2.9.11-oc28+eee312229381"
    if options.installed_aac:base="2.9.11-oc28+a1cc6e176fb1"
    if options.installed_seek:base="2.9.11-oc28+b67212ce716f"
    if options.installed_passthrough:base="2.9.11-oc28+7594793923f5"
    if options.installed_empty:base="2.9.11-oc28+7316d29c07ec"
    if options.installed_trace:base="2.9.11-oc28+2d51b83c6d79"
    if options.installed_priming:base="2.9.11-oc28+928667d0fe8b"
    if options.installed_rejoin:base="2.9.11-oc28+47d2226d7c4a"
    if options.installed_startup:base="2.9.11-oc28+b362f05e62b7"
    library="5eb9ab4dea1e388403e04cdbd4e139f4cad555d83cd875df7ac39bf164e0a14a"
header = f"""#!/bin/sh
set -eu
web=/usr/z-loader/zjinnova/web
[ "$(cat /usr/z-loader/zj_hardware)" = BOX_1189B ]
[ "$(head -n 1 "$web/zq-build.txt")" = "{base}" ]
digest() {{ sha256sum "$1" | awk '{{print $1}}'; }}
[ "$(digest /usr/z-loader/lib/libAirPlay.so)" = "{library}" ]
result="$web/cp51-@TAG@.txt"
[ ! -L "$result" ]
"""
if options.receiver and not (options.session and (options.stock_rollback or any(installed))):
    args.error("--receiver needs --session and a pinned installed generation")
session = "aac.bin" in files
names = " ".join(files)
cleanup_files = list(files) + (["cp103-worker"] if compact else [])
removal = " ".join(f'"$dir/{n}"' for n in cleanup_files)
platform = ""
entry = "chmod 755 check"
if session:
    platform = '[ "$(digest /usr/z-loader/lib/libCoreUtils.so)" = "454c697fd9ec9142babc310044807c64bbca496a66ad3676036e54b1676f1c30" ]'
    if options.stock_rollback:
        platform += '\n' + '\n'.join(
            f'[ "$(digest /usr/z-loader/lib/{name})" = "{digest}" ]'
            for name, digest in (
                ("libzlink-main.so", "9cba83a9297299dcacd3acd0d1e1fd1d73750c62f733f28dc77eb75df7452e2e"),
                ("libzlink.so", "980f51e20bc721abc2a1eec85eada1aad7d3d5cfdab49f1df34befa53f1161f1"),
            ))
    else:
        platform += '\n' + '\n'.join(
            f'[ "$(digest /usr/z-loader/lib/{name})" = "{digest}" ]'
            for name, digest in (
                ("libzlink-main.so", "46659ea831160fd48d6db053d258dc990ffbade245f118e4181b010672812dbd"),
                ("libzlink.so", "e161f6110013775dc18b1a1cd586b356a681ebe79dc051b5d60e7b6ba1dd666a"),
            ))
    entry = ("chmod 755 check bridge-check\nln check cp103-worker" if compact
             else "chmod 755 check bridge-check cp103-worker")
# Move only our hash-checked, one-shot payloads out of the unpack directory.
# Measure remaining memory after staging so a cross-filesystem copy is counted.
test = header + f"""[ ! -e "$result" ]
(set -C; echo 'CarPlay @TAG@' > "$result")
{checks}{platform}
dir=/run/ownice-cp51-@TAG@
mkdir "$dir"
trap 'rm -f {removal}; rmdir "$dir"' EXIT
chmod 755 "$dir"
for f in {names}; do
    [ -f "$f" ] && [ ! -L "$f" ]
    mv "$f" "$dir/$f"
done
cd "$dir"
{checks}{entry}
(
trap '' HUP
trap 'rm -f {removal}; rmdir "$dir"' EXIT
# Let the updater release its own temporary archive before measuring.
for attempt in 1 2 3 4 5; do
    sleep 1
    available=$(awk '$1=="MemAvailable:" {{print $2}}' /proc/meminfo)
    [ "$available" -le 9000 ] || break
done
echo "available-kib $available" >> "$result"
df -k /misc /usr/z-loader | awk 'NR>1{{print "space-kib",$4}}' >> "$result"
if [ -f /misc/zq-native/stock/COMPLETE ];then echo backup-present >> "$result";fi
[ "$available" -gt 9000 ]
echo verified >> "$result"
ulimit -c 0
ulimit -t 6
./check >> "$result" 2>&1 || {{ echo "check exit $?" >> "$result"; exit 1; }}
echo complete >> "$result"
) </dev/null >/dev/null 2>&1 &
trap - EXIT
"""
tag = sha256(test.encode()).hexdigest()[:12]
cleanup = header + """[ "$(head -n 1 "$result")" = 'CarPlay @TAG@' ]
rm -f "$result"
"""
for name, script, payload in (("probe", test, files), ("clean", cleanup, {})):
    body = script.replace("@TAG@",tag).encode()
    run(["sh", "-n"],input=body,check=True)
    entries = {"update.sh": body, **payload}
    path = out / f"{name}-{tag}.zip"
    with ZipFile(path, "w") as z:
        for n,b in entries.items():
            info = ZipInfo(n)
            info.external_attr = (0o755 if n=="update.sh" else 0o644)<<16
            z.writestr(info,b,compress_type=ZIP_DEFLATED)
    with ZipFile(path) as z:
        assert {n:z.read(n) for n in z.namelist()}==entries
    print(path.name,sha256(path.read_bytes()).hexdigest())
