"""Generate a short, silent 1080p test pair for the adapter's clip test."""
import base64
import json
from pathlib import Path
from subprocess import run
from tempfile import TemporaryDirectory


def fixture():
    pair = {"duration": 8}
    with TemporaryDirectory() as root:
        for kind, source, codec in [
            ("video", "color=c=0x123553:s=1920x1080:r=12", ["-c:v", "libx264", "-threads", "1", "-g", "12", "-bf", "0"]),
            ("audio", "anullsrc=r=48000:cl=stereo", ["-c:a", "aac", "-b:a", "64k"]),
        ]:
            path = Path(root) / (kind + ".mp4")
            run(["ffmpeg", "-loglevel", "error", "-f", "lavfi", "-i", source, "-t", "8", *codec,
                 "-movflags", "empty_moov+default_base_moof+global_sidx+frag_keyframe",
                 "-frag_duration", "1000000", "-map_metadata", "-1", str(path)], check=True)
            data = path.read_bytes()
            start = data.index(b'sidx') - 4
            end = start + int.from_bytes(data[start:start+4], 'big') - 1
            encoding = "mp4a.40.2"
            if kind == "video":
                config = data.index(b'avcC') + 5
                encoding = "avc1." + data[config:config+3].hex()
            pair[kind] = dict(codec=encoding, index=f"{start}-{end}", sample=base64.b64encode(data).decode())
    return json.dumps(pair, separators=(',', ':')).encode()
