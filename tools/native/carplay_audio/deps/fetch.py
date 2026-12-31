"""Materialise the pinned ARMv7 dependencies without installing packages on the host."""
from pathlib import Path
import hashlib
import io
import subprocess
import tarfile
import zlib

src = Path(__file__).resolve().parent

def checked(url, name, sha):
    f = Path(name)
    if not f.exists():
        subprocess.run(["curl","--retry","2","-fsSL","--max-time","120",url,"-o",name+".part"],check=True)
        tmp=Path(name+".part")
        if hashlib.sha256(tmp.read_bytes()).hexdigest()!=sha:
            raise ValueError(name)
        tmp.replace(f)
    if hashlib.sha256(f.read_bytes()).hexdigest()!=sha:
        raise ValueError(name)
    return f

def install_apk(path):
    blob=path.read_bytes()
    # Skip signature and package metadata. Never run Alpine installer scripts.
    for _ in range(2):
        unpack=zlib.decompressobj(31)
        unpack.decompress(blob)
        blob=unpack.unused_data
    with tarfile.open(fileobj=io.BytesIO(blob)) as archive:
        for item in archive:
            n=item.name
            if not item.isfile() or '..' in Path(n).parts:
                continue
            if n.startswith('usr/include/') or (n.startswith('usr/lib/') and n.endswith('.a')):
                target=Path('sysroot')/n
                target.parent.mkdir(parents=True,exist_ok=True)
                target.write_bytes(archive.extractfile(item).read())

Path("apk").mkdir(exist_ok=True)
for line in (src/"alpine.lock").read_text().splitlines():
    name,sha=line.split()
    repo="community" if name.startswith("libplist-") else "main"
    install_apk(checked(f"https://dl-cdn.alpinelinux.org/alpine/v3.23/{repo}/armv7/{name}", "apk/"+name,sha))

checked('https://ffmpeg.org/releases/ffmpeg-7.1.3.tar.xz','ffmpeg.tar.xz',
        'f0bf043299db9e3caacb435a712fc541fbb07df613c4b893e8b77e67baf3adbe')
