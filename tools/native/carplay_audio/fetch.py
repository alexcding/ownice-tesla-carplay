"""Fetch only the pinned MHI2 APAC source dependency into ignored build space."""
from concurrent.futures import ThreadPoolExecutor
from hashlib import sha1
from pathlib import Path
import subprocess

HERE = Path(__file__).resolve().parent
OUT = HERE.parents[2] / "build/carplay-audio/mhi2"
REV = "ac6817a38d68e34a8e8d38f08e84f2a08644af89"


def fetch(line):
    blob, path = line.split()
    target = OUT / path
    if OUT not in target.resolve().parents:
        raise ValueError(path)
    if target.exists():
        data = target.read_bytes()
    else:
        url = f"https://raw.githubusercontent.com/maxim-smirnov/mhi2-carplay-cluster/{REV}/{path}"
        data = subprocess.check_output(["curl", "-fsSL", "--retry", "2", "--max-time", "45", url])
    if sha1(f"blob {len(data)}\0".encode() + data).hexdigest() != blob:
        raise ValueError(f"Unexpected Git blob for {path}")
    if not target.exists():
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(data)


if __name__ == "__main__":
    with ThreadPoolExecutor(5) as pool:
        list(pool.map(fetch, (HERE / "decoder.lock").read_text().splitlines()))
