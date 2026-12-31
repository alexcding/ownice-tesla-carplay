"""Generate a silent-to-the-user channel-routing check with the macOS APAC encoder."""
from pathlib import Path
import math
import struct
import subprocess
import wave

OUT = Path(__file__).resolve().parents[3] / "build/carplay-audio"
OUT.mkdir(parents=True, exist_ok=True)
# WAVE 5.1 positions. Isolate one output at a time, including a low-frequency LFE.
with wave.open(str(OUT / "markers.wav"), "wb") as f:
    f.setparams((6, 2, 48000, 0, "NONE", ""))
    for channel in range(6):
        data = bytearray(12 * 12288)
        for i in range(2048, 10240):
            hz = 65 if channel == 3 else 510
            sample = round(4600 * math.sin(math.tau * hz * i / 48000) *
                           math.sin(math.pi * (i - 2048) / 8192)**2)
            struct.pack_into("<h", data, i*12 + channel*2, sample)
        f.writeframes(data)

subprocess.run(["afconvert", "markers.wav", "markers.caf", "-f", "caff", "-d", "LEI16",
                "-l", "MPEG_5_1_A"], cwd=OUT, check=True)
subprocess.run(["afconvert", "markers.caf", "markers.mp4", "-f", "mp4f", "-d", "apac",
                "-l", "MPEG_5_1_D", "-u", "csrc", "36", "-u", "cdrc", "0", "-u", "aspf", "75"],
               cwd=OUT, check=True)
# This only reads the local, single-track output. Reject any non-contiguous media.
b = (OUT / "markers.mp4").read_bytes()
def atom(name):
    i = b.index(name)-4
    n, = struct.unpack_from(">I", b, i)
    if n < 8 or i+n > len(b):
        raise ValueError(name)
    return b[i:i+n]

cookie = atom(b"dapa")
# The macOS 27.3 file encoder adds a scene extension after the 96-bit
# channel config. Generate a channel-only cookie for this fixed fixture.
# Never apply this conversion to incoming sessions or to unknown configs.
if len(cookie) == 53 and cookie[12:26].hex() == "08007c41800c042000404b007c00":
    cookie = struct.pack(">I",27) + cookie[4:26] + b"\0"
sizes = atom(b"stsz")
fixed, count = struct.unpack_from(">II", sizes, 12)
assert not fixed and 72 <= count <= 80 and len(cookie) < 1024
lengths = struct.unpack_from(f">{count}I", sizes, 20)
data = atom(b"mdat")[8:]
assert sum(lengths) == len(data) and 0 < min(lengths) <= max(lengths) <= 8192
with (OUT / "check.bin").open("wb") as out:
    out.write(struct.pack("<II", len(cookie), count))
    out.write(cookie)
    out.write(struct.pack(f"<{count}H", *lengths))
    out.write(data)
print("APAC input", len(cookie), count, len(data), "first type", data[0] >> 6)
