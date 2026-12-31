"""Deploy just the Home audio player and meter on the verified IPv6/CP51 trial."""
from pathlib import Path
import hashlib
import sys

sys.path.insert(0,str(Path(__file__).resolve().parent))
from routes import HERE, HOME_SHA, bp, checked, once, package, scratch
from cast_device.continuity import track_route

BASE = "2.9.11-oc28+47d2226d7c4a"
BASE_SHA = "c36af77e9696d03281e360d98c8495e673b35f8ae40b6fb3dbc3d3521c1bad98"
OUT = bp.ROOT / "build/carplay-audio"


def digest(b):
    return hashlib.sha256(b).hexdigest()


def revise(data, start, end, pin, source):
    before = data[data.index(start):data.index(end, data.index(start))]
    if digest(before) != pin:
        raise ValueError("Unrecognized " + source)
    return once(data, before, (HERE/source).read_bytes())


def main():
    shell = OUT.parent/"hardware-check"/"home-2.9.11-oc28+8d901368033b.zip"
    with checked(shell, HOME_SHA[shell.name]) as z:
        old = {"cast.html":z.read("payload/cast.html")}
    with checked(OUT/"direct24.zip", BASE_SHA) as z:
        base = z.read(bp.BUILD_INFO_PATH)
        for name in ("cast-main.js", "cast-player.html", "cast-build.txt"):
            old[name] = z.read(bp.WEB+"/"+name)
    if base.splitlines()[0].decode() != BASE:
        raise ValueError("Unexpected base")
    original = old["cast-main.js"]
    bundle = revise(original, b"// BOX_1189B currently", b"\nconst carPCM=createCarAudio",
                    "d4c7487815e7579dd67239c304e7cfc5abb1508be5958096d7e2b87662ed7cda", "carplay-audio.js")
    bundle = track_route(bundle.decode()).encode()
    home = revise(old["cast.html"], b"const $=selector=>document.querySelector(selector);",
                  b"\nfunction unmount() {", "418fb38c9873e950aa0c9b5111fb89244677be03e7f593647c86b0f250c7037d", "device.js")
    page = once(old["cast-player.html"], b"cast-main.js?v="+digest(original)[:12].encode(),
                b"cast-main.js?v="+digest(bundle)[:12].encode())
    new = {"cast-main.js":bundle, "cast-player.html":page, "cast.html":home}
    installer = once((HERE/"routes.sh").read_text(), "@BASE@", BASE).encode()
    inputs = {k:(v,0o644) for k,v in new.items()}
    inputs["update.sh"] = (installer,0o755)
    ident = bp.build_identity(bp.CUSTOM_VERSION, inputs, "Home")[bp.BUILD_ID_PATH][0].strip()
    new["cast-build.txt"] = f"{ident}\nbase {BASE}\n".encode()
    paths = [OUT/f"{name}-{ident}.zip" for name in ("home","restore-home")]
    package(paths[0], installer, old, new)
    package(paths[1], installer, new, old)
    scratch(paths, base, old, new)
    (OUT/"music-player.mjs").write_bytes(bundle)


if __name__ == "__main__":
    main()
