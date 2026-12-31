"""Run the actual CarPlay audio session instructions from paired oc28 builds."""
import sys
from pathlib import Path
from zipfile import ZipFile
from hashlib import sha256

sys.path.insert(0, str(Path(__file__).resolve().parent))
from carplay_audio import BASE, OUTPUT, patch_receiver
from cast_sim.audio_route import trace


def images(stock, package, receiver):
    hashes = {
        "z-tesla": receiver,
        "libzlink.so": "e161f6110013775dc18b1a1cd586b356a681ebe79dc051b5d60e7b6ba1dd666a",
        "libzlink-main.so": "46659ea831160fd48d6db053d258dc990ffbade245f118e4181b010672812dbd",
        "libAudioStream.so": "3330df315446c4a1bf9a8e2b72bca9613851855576729ed055b8fd3d796942df",
        "libAirPlay.so": "25f0c19c6de90890146f05b7323c88d7279b05469f75c8d945cdb71bf61a4f11",
    }
    result = {}
    for name, digest in hashes.items():
        path = "usr/z-loader/" + ("bin/" if name == "z-tesla" else "lib/") + name
        data = (package if path in package.namelist() else stock).read(path)
        if sha256(data).hexdigest() != digest:
            raise ValueError("Unexpected component: " + name)
        result[name] = data
    return result


def check(stock, baseline, paired):
    with ZipFile(stock) as base, ZipFile(baseline) as old, ZipFile(paired) as new:
        before = images(base, old, BASE)
        after = images(base, new, OUTPUT)
        assert after["z-tesla"] == patch_receiver(before["z-tesla"])
        for path in old.namelist():
            if path.endswith(("crypto-build.json", "OPENSSL-LICENSE", "restore.sh", "native.list")):
                assert old.read(path) == new.read(path), path
    for phone in (0, 1):
        print("baseline", phone, trace(before, phone, False))
        print("paired", phone, trace(after, phone, True, already_patched=True))


if __name__ == "__main__":
    check(*sys.argv[1:])
