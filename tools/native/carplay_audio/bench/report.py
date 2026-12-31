"""Summarize a complete output of run.cpp. Timings are CPU time for 1.536 s of input."""
from statistics import median
from pathlib import Path
from collections import defaultdict
import sys
def results(path):
    rows=defaultdict(list)
    duration=72*1024/48000
    data=path.read_text().splitlines()
    if data[-1]!='complete':raise ValueError('truncated result')
    for item in data:
        fields=item.split()
        if fields[0]=='enc':
            name=fields[1]
            level,ch,frames,size,enc,dec,peak,matched=map(int,fields[2:])
            if name!='aac' and matched!=73728:raise ValueError('inexact match')
            rows[(ch,name,level,frames)].append((size,enc,dec))
        elif fields[0]=='src':
            ch,size,dec=map(int,fields[2:])
            rows[(ch,fields[1],-1,1024)].append((size,0,dec))
        elif fields[0]=='pcm':
            ch,size=map(int,fields[1:])
            rows[(ch,'PCM',-1,1024)].append((size,0,0))
    if len(rows)!=13:raise ValueError('missing codec')
    print('channel codec preset block runs Mbps enc_core_pct dec_core_pct')
    for key,r in sorted(rows.items()):
        size,enc,dec=map(median,zip(*r))
        if key[1]!='aac':
            rate=f'{size*8/duration/1e6:.3f}'
        else:
            rate='padded'
        pct=lambda us:f'{us/(duration*10000):.1f}' if us else '-'
        print(*key,len(r),rate,pct(enc),pct(dec))
if __name__=='__main__':results(Path(sys.argv[1]))
