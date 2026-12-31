"""Keep HEVC and the paired receiver, returning all audio requests to the vendor."""
from pathlib import Path
from subprocess import run
from zipfile import ZipFile
import os
import sys
sys.path.insert(0, str(Path(__file__).resolve().parent))
from upgrade import (OUT, HERE, S24, MAIN, PAGE, RESTORE, PLUGIN, MARKER,
                     LIVE_PLUGIN_HASH, BUILD_ID_PATH, BUILD_INFO_PATH, CUSTOM_VERSION,
                     build_identity, sha, check, once, make, verify, NATIVE_META, WORKER)


def build():
    zig = OUT.parent / "airplay-alac"
    plugin = OUT / "vendor-audio.so"
    run(["zig", "cc", "-target", "arm-linux-gnueabihf.2.17", "-mcpu=cortex_a7",
         "-O2", "-std=c11", "-s", "-Wall", "-Wextra", "-Werror", "-shared", "-fPIC",
         "-fvisibility=hidden", "-Wl,-soname,libownice103.so", "-Wl,-z,defs",
         HERE / "vendor_audio.c", "-o", plugin], check=True, cwd=OUT,
        env=dict(os.environ, ZIG_GLOBAL_CACHE_DIR=str(zig / "zig"),
                 ZIG_LOCAL_CACHE_DIR=str(zig / "zig-local")))
    data = plugin.read_bytes()
    check(sha(data) == "95d5f564e60d4ddd499956cc1513ec1178dc8babc56bd24833f523a5af8b16f3")
    native = OUT / "install-103.zip"
    check(sha(native.read_bytes()) == "71ebe101f599a61040c0e07731fc400a0c1c491333585fee9b230d7e829a2cb4")
    with ZipFile(native) as z:
        files = z.read(NATIVE_META+"/native.list").decode().splitlines()
        guards = {p: sha(z.read(p)) for p in [line.split()[1] for line in files]+[WORKER]}
    previous = OUT / "direct24.zip"
    check(sha(previous.read_bytes()) == "c36af77e9696d03281e360d98c8495e673b35f8ae40b6fb3dbc3d3521c1bad98")
    with ZipFile(previous) as z:
        old = {p:z.read(p) for p in (PLUGIN, S24, MAIN, PAGE, RESTORE, MARKER, BUILD_ID_PATH, BUILD_INFO_PATH)}
    check(old[BUILD_ID_PATH].strip() == b"2.9.11-oc28+47d2226d7c4a")
    check(sha(old[PLUGIN]) == LIVE_PLUGIN_HASH)
    new = {p:old[p] for p in (S24, MAIN, PAGE)}
    new[PLUGIN] = data
    new[RESTORE] = once(old[RESTORE].decode(), LIVE_PLUGIN_HASH, sha(data)).encode()
    ident = build_identity(CUSTOM_VERSION, {p:(b,0o644) for p,b in new.items()},
                           "native-hevc,arm-poly1305,vendor-audio")
    new.update({p:b.encode() for p,(b,_) in ident.items()})
    new[MARKER] = new[BUILD_ID_PATH]+b"base "+new[BUILD_ID_PATH]
    forward = make("vendor-audio", old, new, guards)
    reverse = make("restore-apac", new, old, guards)
    verify(old, new, forward, reverse)


if __name__ == "__main__":
    build()
