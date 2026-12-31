"""Summarize an exported BOX_1189B browser log without collecting identifiers."""
from datetime import datetime,timezone
import json
from pathlib import Path
import sys

def choices(name):
    text=Path(__file__).with_name('probe_log.js').read_text()
    return json.loads(text.split("const "+name+"=",1)[1].split(";",1)[0])

VIEWS=choices("probeViews")
PATHS=choices("mediaPaths")
FORMATS=choices("formatNames")
OUTCOMES=choices("probeOutcomes")
CODECS=["PCM","FLAC","MP4 FLAC","ALAC","AAC","Opus","AC-3","E-AC-3","E-AC-3 spatial","AC-4","APAC"]

def label(values,i):
    return values[i] if 0<=i<len(values) else "unknown"

def describe(kind,v):
    if kind=="view":return label(VIEWS,v[0])+(" · audio active" if v[1] else "")
    if kind=="output":return f"{v[0]} Hz max {v[1]} ch, requested {v[2]}, got {v[3]}, error {v[4]}, mode {v[5]}, output {v[6]}"
    if kind=="codec":
        flags=["no","yes","maybe","probably","?","—"]
        return f"{v[0]} ch {label(CODECS,v[1])} · HTML, MSE, decode = "+", ".join(label(flags,x) for x in v[2:])
    if kind in ("format","format-start"):
        return f"{v[0]} Hz {v[1]} ch {label(FORMATS,v[2])} {'file' if v[3] else 'stream'} "+(label(OUTCOMES,v[4]) if len(v)>4 else "started")
    if kind in ("play","result","heard","media-info"):
        extra={"play":"started","result":"completed, ms, error, reason","media-info":"supported, smooth, efficient","heard":"separate/mixed/missing (0/1/2)"}
        return f"{label(PATHS,v[0])} {v[1]} ch {extra[kind]} {v[2:]}"
    if kind=="audio":
        fields="kbps ch bits Hz out max outHz leadMs gaps resets kicks pictures socket context frames"
        result=" ".join(f"{k}={n}" for k,n in zip(fields.split(),v))
        if len(v)>15:
            result+=" peak="+{-201:"unavailable",-200:"silent"}.get(v[15],f"{v[15]}dBFS")
        return result
    return str(v)

def read(path):
    if path.stat().st_size>196608:raise ValueError("Unexpected snapshot size")
    for i,line in enumerate(path.read_bytes().splitlines(),1):
        try:
            obj=json.loads(line)
            when=datetime.fromtimestamp(obj["At"]/1000,timezone.utc).isoformat(timespec='milliseconds')
            kind=obj["Kind"]
            print(when,"Chrome",obj['Chromium'],kind,describe(kind,obj["Values"]))
        except (KeyError,IndexError,ValueError,TypeError,OverflowError,OSError):
            print(f"Skipped incomplete event at line {i}",file=sys.stderr)
if __name__=="__main__":
    read(Path(sys.argv[1]))
