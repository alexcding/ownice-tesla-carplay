"""Package a synthetic CPU test and network feature inventory after an isolated ARM guest checks the installer.

This does not flash the adapter. Pass the output directory from bench_tls_records.sh.
"""
import argparse
import hashlib
from pathlib import Path
import shutil
from statistics import median
import subprocess
import tempfile
import zipfile

BUILD = "2.9.11-oc28+cb3c1df9425c"
FILES = "bin/z-tesla bin/z-tesla-sh.sh zq-openssl.cnf webversion zq-build update.sh"
# SHA-256 of the first ciphertext and tag, cross-checked with Node crypto.
EXPECTED = {
    "chacha20-poly1305": "60300b3df0eaff5c48bc4c9f99bc5ca614e4adfa6435dc34ba6e079151a59ead",
    "aes-128-gcm": "c6aff14a8494b4a8da738a33e5feab7194801b17f83f372e59731cc4513124bd",
    "aes-256-gcm": "ac12fcbb72d9a72667e0466a1acbe99afd93d6b046694b84f9f60e89b6e9627b",
}
SCRIPT = """#!/bin/sh
set -eu
base=/usr/z-loader
[ "$(cat "$base/zj_hardware")" = BOX_1189B ] || exit 1
[ "$(cat "$base/zq-build")" = '@BUILD@' ] || exit 1
report=$base/zjinnova/web/@REPORT@
[ ! -e "$report" ] || exit 1
snapshot() {
    for f in @FILES@; do md5sum "$base/$f" || return 1; done
}
before=$(snapshot)
# BusyBox transfer integrity checks, in addition to checking the installed build.
@CHECKS@
chmod 755 @PROGRAMS@
(
    set -C
    echo "build=@BUILD@"
@RUN@
    after=$(snapshot)
    [ "$before" = "$after" ] || exit 1
    echo complete=1
) > "$report"
"""

RECORDS = """    if [ -r /proc/crypto ]; then
        awk '$1=="driver" && $3 ~ /aes|gcm|ghash|poly1305|chacha|sunxi/ &&
            $3 ~ /^[a-zA-Z0-9_()+,-]+$/ {print "kernel=" $3}
            END {print "crypto_inventory=1"}' /proc/crypto
    fi
    for dev in crypto sunxi_ce cedar_dev g2d; do
        if [ -c "/dev/$dev" ]; then echo "device=$dev"; fi
    done
    for v in generic poly arm; do
        echo "variant=$v"
        "./payload/$v"
    done"""


def validate(text):
    rows = iter(row.split() for row in text.splitlines()
                if row.startswith(("build=", "variant=", "complete=", *EXPECTED)))
    if next(rows, []) != ["build=" + BUILD]:
        raise ValueError("wrong build")
    results = {}
    for variant in ("generic", "poly", "arm"):
        if next(rows, []) != ["variant=" + variant]:
            raise ValueError("unexpected benchmark order")
        for name, digest in EXPECTED.items():
            row = next(rows, [])
            if (len(row) != 7 or row[:2] != [name, "sha256=" + digest] or
                    min(map(int, row[2:])) <= 0):
                raise ValueError("unexpected results for " + name)
            results[variant, name] = median(map(int, row[2:])) / 1e6
    if next(rows, []) != ["complete=1"] or next(rows, None) is not None:
        raise ValueError("incomplete benchmark")
    return results

def rehearse(runtime, files, report):
    with tempfile.TemporaryDirectory() as folder:
        root = Path(folder)
        for subdir in ("dev", "proc", "bin", "payload", "usr/z-loader/bin", "usr/z-loader/zjinnova/web"):
            (root / subdir).mkdir(parents=True)
        shutil.copy(runtime / "root/bin/busybox", root / "bin")
        for name, data in files.items():
            (root / name).write_bytes(data)
        base = root / "usr/z-loader"
        for name in FILES.split():
            (base / name).write_text(BUILD)
        (base / "zj_hardware").write_text("BOX_1189B")
        (root / "init").write_text(f"""#!/bin/busybox sh
/bin/busybox --install -s /bin
export PATH=/bin
mount -t devtmpfs devtmpfs /dev
mount -t proc proc /proc
exec </dev/console >/dev/console 2>&1
sh update.sh && cat /usr/z-loader/zjinnova/web/{report}
poweroff -f
""")
        (root / "init").chmod(0o755)
        archive = root / "guest.cpio"
        try:
            paths = "\n".join(str(p.relative_to(root)) for p in sorted(root.rglob("*"))) + "\n"
            with archive.open("xb") as out:
                subprocess.run(["cpio", "-o", "-H", "newc"], cwd=root, input=paths.encode(),
                               stdout=out, check=True)
            result = subprocess.run([
                "qemu-system-arm", "-machine", "virt", "-cpu", "cortex-a7", "-m", "256",
                "-nographic", "-monitor", "none", "-nic", "none", "-no-reboot",
                "-kernel", runtime / "boot/vmlinuz-6.1.0-50-armmp", "-initrd", archive,
                "-append", "console=ttyAMA0 rdinit=/init panic=1 quiet",
            ], stdout=subprocess.PIPE, text=True, timeout=50, check=True)
            if "lo " not in result.stdout or "active=" not in result.stdout:
                raise ValueError("guest feature query failed")
            validate(result.stdout)
        finally:
            archive.unlink(missing_ok=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("work", type=Path, help="output directory from bench_tls_records.sh")
    parser.add_argument("--read", action="store_true", help="validate and summarize work/device.txt only")
    parser.add_argument("--runtime", type=Path, default=Path("build/runtime"))
    args = parser.parse_args()
    if args.read:
        for (variant, name), ms in validate((args.work / "device.txt").read_text()).items():
            print(f"{variant:8} {name:18} {ms:7.3f} ms/MiB")
        return
    program = args.work / "features"
    subprocess.run(["zig", "cc", "-target", "arm-linux-musleabihf", "-mcpu=cortex_a7",
                    "-O2", "-Wall", "-Wextra", "-Werror", "-static", "-s",
                    Path(__file__).with_name("check_wifi_offload.c"), "-o", program], check=True)
    files = {"payload/" + v: (args.work / v / "bench").read_bytes() for v in ("generic", "poly", "arm")}
    files["payload/features"] = program.read_bytes()
    command = "    ./payload/features\n" + RECORDS
    checks = "\n".join(f'[ "$(md5sum {name} | cut -d" " -f1)" = {hashlib.md5(data).hexdigest()} ] || exit 1'
                       for name, data in files.items())
    script = SCRIPT.replace("@BUILD@", BUILD).replace("@FILES@", FILES).replace("@CHECKS@", checks)
    script = script.replace("@RUN@", command).replace("@PROGRAMS@", " ".join(files))
    name = "zq-records-" + hashlib.sha256(script.encode()).hexdigest()[:12]
    report = name + ".txt"
    files["update.sh"] = script.replace("@REPORT@", report).encode()
    files["payload/LICENSE"] = (args.work / "openssl-1.1.1w/LICENSE").read_bytes()
    rehearse(args.runtime, files, report)
    package = args.work / (name + ".zip")
    with zipfile.ZipFile(package, "w", zipfile.ZIP_DEFLATED) as z:
        for path, data in files.items():
            z.writestr(path, data)
    print("ARM checks passed", package, "report", report)


if __name__ == "__main__":
    main()
