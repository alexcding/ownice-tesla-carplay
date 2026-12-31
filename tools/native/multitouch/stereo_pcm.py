"""Use the installed Type 103 stereo decoder for the Tesla browser."""
from pathlib import Path
from subprocess import run
import sys
sys.path.insert(0, str(Path(__file__).resolve().parent))
from overlay import HERE, PLUGIN, WORK, check, player_update, sha, checked, OUT, MAIN

BASE = ('qnet-cast.zip','e1caf2ad9af4374cc585957776365ca850a1dc0397f0f50912004b9e51666e82')


def receiver(data):
    check(sha(data)=='380bcc3dc194a1efee41e482c5abc0384bb38895111d4639a7d4d2bebb0636cd')
    plugin = (OUT/'stereo-pcm/libownice103.so').read_bytes()
    check(sha(plugin)=='eb5b75dd6ccfc4e031df5aefd8853132419ef619b7d8e8fe07f99369bd2d34a8')
    return plugin


if __name__=='__main__':
    web=HERE.parents[1]/'cast_device'
    with checked(OUT/BASE[0],BASE[1]) as z:
        out=WORK/'stereo-pcm-main.js'
        out.write_bytes(z.read(MAIN))
    for test in ('test_guidance.cjs','test_recover_audio.cjs','test_audio_handoff.cjs'):
        run(['node',web/test,out],check=True)
    player_update(*BASE,b'2.9.11-oc28+57914bc8701f','stereo-pcm',PLUGIN,receiver)
