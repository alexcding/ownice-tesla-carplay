"""Keep the current stereo player and logs with the single DLNA receiver."""
from pathlib import Path
from subprocess import run
import sys

sys.path.insert(0,str(Path(__file__).resolve().parent))
from overlay import OUT, CAST, checked, HERE, CAST_INIT, CAST_SERVICE, WORK, check, once, player_update, sha
from cast_device.build import between

BASE=('connections.zip','e056a69ce66868ec36701750382cd2cd60f5788e62ff0ee6952b05fd533465ff')
WEB=HERE.parents[1]/'cast_device'


def receiver(data):
    check(sha(data)=='492e65cf3eb276710022d240df759a18414423941b1f63162df16641fc2124ce')
    arm=(WORK.parent/'live-cast/arm/dlna').read_bytes()
    check(sha(arm)=='5b61edc705dd6c78dffd102d362acc94da8411b1ab587aeeb9ecce863e83b205')
    check(b'passport-login/web/qrcode' not in arm)
    return arm


def startup(old,new,current):
    init=new[CAST_INIT]
    init=once(init,b'Only encrypted Bilibili session data persists.',b'Standard DLNA, no TV account.')
    init=once(init,between(init,b'  if [ ! -e "$app/.login" ]',b'  : > dlna.json || exit 1'),b'')
    check(b'.login' not in init and current in init)
    new[CAST_INIT]=init


def home(data):
    # Rebuild the archived baseline with its exact picker and history controls.
    with checked(OUT/'single-cast.zip','2719ef4a26e6ef03705316bc2d7eec4c58b28e44eb17faf009dd4341cbcbc920') as z:
        network=between(z.read(CAST),b'// Do not contact the local service',b'// Only the fixed event names')
    network=once(network,b'(pin.dlnaClock || pin.nva)',b'pin.dlnaClock')
    network=once(network,b'      pin=info;',b'      window.connectionNote?.("Cast ready");\n      pin=info;')
    network=once(network,b'    status.textContent=message;\n    devices',
                 b'    if(!leaving)window.connectionNote?.("Cast offline");\n    status.textContent=message;\n    devices')
    network=network[:network.index(b'  return {get name(){return name}')]+between(
        data,b'  async function clearConnections(){',b'// Log only known state names').rstrip()+b'\n'
    check(sha(network)=='f0591bd7bd3cf4ac590a071ed9a7acfbecaac122792c6728d74cc39eecd37bb9')
    prior=between(data,b'// The current display owns this login.',b'// Log only known state names')
    data=once(data,prior,network+b'\n')
    check(all(x not in data for x in (b'installBiliLogin',b'ownice.bili.display',b'dashSegments',b'pin.nva')))
    run(['node','--check'],input=data.split(b'<script>')[1].split(b'</script>')[0],check=True)
    out=WORK/'standard-dlna.html'
    out.write_bytes(data)
    for test in ('test_receivers.cjs','test_media_controls.cjs'):
        run(['node',WEB/test,out],check=True)
    return data


if __name__=='__main__':
    player_update(*BASE,b'2.9.11-oc28+677c047ae799','standard-dlna',CAST_SERVICE,
                  receiver,home=home,receiver=startup,installed_cast=BASE)
