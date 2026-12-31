"""Original sparse 24-bit channel markers for silent receiver diagnostics."""
from base64 import b64encode
import json
import re
from pathlib import Path
from subprocess import check_output
from tempfile import TemporaryDirectory

RATES = (48000, 44100, 96000)
FRAMES = 4096


def signal(channels):
    # Use distinct signed markers at separate times. The reference includes
    # small integers that round to silence if a decoder truncates to int16.
    raw = bytearray(FRAMES * channels * 3)
    for channel in range(channels):
        for i in range(128):
            sample = (1 if i == 0 else (i * 7919 + 47 * channel) % 200003 - 100001)
            address = ((128 + channel * 512 + i) * channels + channel) * 3
            raw[address:address+3] = sample.to_bytes(3, "little", signed=True)
    return bytes(raw)


def fixtures():
    ffmpeg = ["ffmpeg", "-nostdin", "-v", "error", "-bitexact"]
    entries = []
    with TemporaryDirectory() as tmp:
        for channels, layout in [(2,"stereo"), (6,"5.1")]:
            raw = signal(channels)
            for rate in RATES:
                for codec, suffix in [("flac","flac"), ("alac","m4a")]:
                    path = Path(tmp) / f"{channels}-{rate}.{suffix}"
                    check_output([*ffmpeg, "-f","s24le","-ar",str(rate),"-channel_layout",layout,
                                  "-i","pipe:0","-c:a",codec,"-sample_fmt","s32p" if codec=="alac" else "s32","-bits_per_raw_sample","24",
                                  "-bitexact","-map_metadata","-1","-metadata","encoder=",
                                  *(["-metadata_header_padding","0","-frame_size","1024"] if codec=="flac" else []),
                                  str(path)], input=raw)
                    info = json.loads(check_output(["ffprobe","-v","error","-show_entries",
                            "stream=codec_name,sample_rate,channels,bits_per_raw_sample:packet=pos,size,duration",
                            "-of","json",str(path)]))
                    s = info["streams"][0]
                    if (s["codec_name"], int(s["sample_rate"]), s["channels"], int(s["bits_per_raw_sample"])) != (codec,rate,channels,24):
                        raise ValueError(s)
                    if check_output([*ffmpeg, "-i",str(path),"-f","s24le","pipe:1"]) != raw:
                        raise ValueError(f"Failed exact 24-bit round trip for {path.name}")
                    data = path.read_bytes()
                    packets = [[int(p[k]) for k in ("pos","size","duration")] for p in info["packets"]]
                    if sum(p[2] for p in packets)!=FRAMES or not all(0<=p and n>0 and p+n<=len(data) for p,n,_ in packets):
                        raise ValueError("Unexpected packet layout")
                    if codec == "flac":
                        if data[:4] != b"fLaC": raise ValueError("Invalid FLAC stream")
                        config = [0, packets[0][0]]
                    else:
                        # MP4 alac sample entry contains a nested alac FullBox.
                        pos = data.index(b"alac",data.index(b"alac")+4)
                        if int.from_bytes(data[pos-4:pos],"big")!=36: raise ValueError("Invalid ALAC config")
                        config = [pos+8,24]
                    # The ALAC low-byte planes are mostly zeros. Omit long
                    # zero runs to keep the on-device Home payload small.
                    parts = []
                    offset = 0
                    for gap in re.finditer(rb"\x00{24,}", data):
                        parts.append([offset,b64encode(data[offset:gap.start()]).decode("ascii")])
                        offset = gap.end()
                    parts.append([offset,b64encode(data[offset:]).decode("ascii")])
                    entries.append(dict(codec=codec, rate=rate, channels=channels, config=config,
                                        packets=packets, size=len(data), parts=parts))
    return entries


if __name__=="__main__":
    data=fixtures()
    print(len(data), "lossless files verified,", len(json.dumps(data)), "JSON bytes")
