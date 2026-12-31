"""Negotiate stereo only and pace worker requests against the media clock."""
from pathlib import Path
from subprocess import run
import sys
sys.path.insert(0, str(Path(__file__).resolve().parent))
from overlay import HERE, PLUGIN, WORK, check, player_update, sha, checked, OUT, MAIN

BASE = ('stereo-pcm.zip','605a8ca9f69377dbdd6b8bb591c065191c817d50f4ffaf6690b0ba51a15b36c9')


def receiver(data):
    check(sha(data)=='eb5b75dd6ccfc4e031df5aefd8853132419ef619b7d8e8fe07f99369bd2d34a8')
    plugin = (OUT/'two-channel/libownice103.so').read_bytes()
    check(sha(plugin)=='ed3f3311a57ec87575918ad7f0bbac0878154c0a1146ce555931ca2b5a289ccf')
    return plugin


if __name__=='__main__':
    web=HERE.parents[1]/'cast_device'
    with checked(OUT/BASE[0],BASE[1]) as z:
        out=WORK/'stereo-pcm-main.js'
        out.write_bytes(z.read(MAIN))
    for test in ('test_guidance.cjs','test_recover_audio.cjs','test_audio_handoff.cjs'):
        run(['node',web/test,out],check=True)
    player_update(*BASE,b'2.9.11-oc28+8b28a4e8acd5','two-channel',PLUGIN,receiver)
