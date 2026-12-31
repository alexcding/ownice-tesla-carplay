"""Clear the numeric audio trial only, retaining the recorder and its open append handle."""
from pathlib import Path
import sys,subprocess,tempfile,hashlib
sys.path.insert(0,str(Path(__file__).resolve().parent))
from log_space import header,OUT,HOME
from trial import archive
from routes import once
prefix=once(header,HOME,'2.9.11-oc28+77ffb907d4f7')+'''
dir=/usr/z-loader/ownice-audio-log
state="$web/zq-audio-log-status.txt"
[ ! -L "$dir" ] && [ ! -L "$state" ] || exit 1
[ "$(head -1 "$state")" = "trial 78e891c1c5555de2666945a8ecc0f7e2bb43bcdca67b32b9c2a88b9c51b6ff71" ]
'''
script='''
[ -f "$dir/events" ] && [ ! -L "$dir/events" ] || exit 1
[ "$(wc -c < "$dir/events")" -le 196608 ]
: > "$dir/events"
sync
[ ! -s "$dir/events" ]
echo "diagnostic events cleared 0 bytes" >> "$state"
'''
with tempfile.TemporaryDirectory() as tmp:
 d=Path(tmp)
 (d/'events').write_text("test")
 (d/'state').write_text("ready")
 subprocess.run(['sh','-ec','dir=$1; state=$1/state; '+script.replace('\nsync\n','\n'),'sh',tmp],check=True)
 assert not (d/'events').read_bytes()
 (d/'events').unlink()
 (d/'events').symlink_to(d/'state')
 assert subprocess.run(['sh','-ec','dir=$1; state=$1/state; '+script,'sh',tmp]).returncode
archive('clear-events',script,header=prefix,folder=OUT)
