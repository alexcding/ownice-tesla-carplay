"""Short 24-bit channel ID signals for direct media and MSE diagnostics."""
from base64 import b64encode
from gzip import compress
from pathlib import Path
from subprocess import check_output
from tempfile import TemporaryDirectory

RATE = 48000
FFMPEG = ["ffmpeg", "-nostdin", "-v", "error", "-bitexact"]


def pulses(channels):
    # One 1 s slot per channel. A quiet rounded triangle uses integer
    # arithmetic in both the Python reference and browser WAV generator.
    raw = bytearray(RATE * channels * channels * 3)
    for c in range(channels):
        period = 640 if c == 3 else 96
        for i in range(19200):
            x = (period // 4 - abs(i % period - period // 2))
            sample = x * (period // 2 - abs(x)) * (10 if c == 3 else 440)
            fade = min(960, i, 19200-i)
            sample = int(sample * fade / 960)
            offset = ((c * RATE + 9600 + i) * channels + c) * 3
            raw[offset:offset+3] = sample.to_bytes(3, "little", signed=True)
    return bytes(raw)


def boxes(data):
    at = 0
    while at < len(data):
        size = int.from_bytes(data[at:at+4], "big")
        if size < 8 or at + size > len(data):
            raise ValueError("Invalid MP4 box")
        yield at, data[at+4:at+8], size
        at += size


def media_fixtures():
    tests = {}
    with TemporaryDirectory() as tmp:
        for n, layout in [(2, "stereo"), (6, "5.1"), (8, "7.1")]:
            raw = pulses(n)
            path = Path(tmp) / f"{n}.mp4"
            check_output([*FFMPEG, "-f", "s24le", "-ar", str(RATE), "-channel_layout", layout,
                          "-i", "pipe:0", "-c:a", "flac", "-lpc_type", "fixed", "-max_prediction_order", "4",
                          "-sample_fmt", "s32", "-bits_per_raw_sample", "24", "-bitexact",
                          "-map_metadata", "-1", "-strict", "experimental", "-movflags",
                          "+empty_moov+default_base_moof+skip_trailer", "-frag_duration", "1000000",
                          str(path)], input=raw)
            data = path.read_bytes()
            offsets = list(boxes(data))
            kinds = [kind for _, kind, _ in offsets]
            if kinds[:2] != [b'ftyp', b'moov'] or kinds[2:] != [b'moof', b'mdat'] * (len(kinds[2:]) // 2):
                raise ValueError("Unexpected FLAC fragment layout")
            if len(kinds) < 6 or data[:offsets[2][0]].count(b'dfLa') != 1:
                raise ValueError("Missing FLAC metadata or fragments")
            start = data.index(b'dfLa') + 12
            info = bytearray(data[start:start+34])
            # The fragmented container has no total at encoder start. Fill
            # the 36-bit count in native STREAMINFO for seeking and duration.
            props = int.from_bytes(info[10:18], "big")
            if (props >> 36) != ((RATE << 8) | ((n - 1) << 5) | 23):
                raise ValueError("Unexpected stream format")
            info[10:18] = ((props >> 36 << 36) | (RATE * n)).to_bytes(8, 'big')
            header = b'fLaC\x80\x00\x00\x22' + info
            parts = [pos for pos, kind, size in offsets if kind == b'moof'] + [len(data)]
            payloads = [(pos + 8, pos + size) for pos, kind, size in offsets if kind == b'mdat']
            native = header + b''.join(data[a:b] for a, b in payloads)
            for blob in (data, native):
                if check_output([*FFMPEG, "-i", "pipe:0", "-f", "s24le", "pipe:1"], input=blob) != raw:
                    raise ValueError("Channel test failed round trip")
            tests[n] = dict(mp4=b64encode(compress(data, mtime=0)).decode(), header=b64encode(header).decode(),
                            parts=parts, payloads=payloads)
    return tests


if __name__ == "__main__":
    for width, test in media_fixtures().items():
        print(width, "channels,", len(test["mp4"]), "base64 bytes,", len(test["parts"])-1, "fragments")
