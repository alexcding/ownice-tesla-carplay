"""Update the Home network bridge on the verified receiver-settings build."""
from pathlib import Path
from subprocess import run
import sys

sys.path.insert(0, str(Path(__file__).resolve().parent))
from overlay import HERE, CAST, WORK, check, once, player_update, sha
from cast_device.build import between


def network(data):
    check(sha(data)=='7c327bf4d7a4391c2ddeebfda075e3ac62d7180b2ee342bdf444f5455a43e820')
    home = data.decode()
    web = HERE.parents[1]/'cast_device'
    original = between(home, '// Do not contact the local service', '// Only the fixed event names')
    home = once(home, original, (web/'network.js').read_text()+'\n')
    home = once(home, 'Start the receiver on the adapter, then check again.',
                'Waiting for the adapter to start the receiver.')
    output = WORK/'cast-boot.html'
    WORK.mkdir(exist_ok=True)
    output.write_text(home)
    for test in ('test_receivers.cjs','test_audio_check.cjs','test_media_check.cjs'):
        run(['node',web/test,output],check=True)
    return home.encode()


if __name__ == '__main__':
    player_update('receiver-settings.zip','bbaa0f16e094da5f6bc3630a1fe18a545a84de337152a803a3e0e7e062d12ee5',
                  b'2.9.11-oc28+661b1024f75b','cast-boot',CAST,network)
