"""Refresh Home on the pinned active-route build. Keep the paired player and diagnostics."""
from pathlib import Path
from subprocess import run
import sys

sys.path.insert(0, str(Path(__file__).resolve().parent))
from overlay import HERE, CAST, WORK, check, once, player_update, sha
from cast_device.build import between


def receivers(data):
    check(sha(data)=='5fb72ed1c3b5cfe88ab289667af5fbbb3effa6e61a5e7beb44a42dcfba92e1f6')
    home = data.decode()
    web = HERE.parents[1]/'cast_device'
    def read(name):
        return (web/name).read_text()

    # Retain the installed diagnostic controls and their matching fixtures.
    template = read('receivers.html')
    wireless = '        <h3>Wireless projection</h3>'
    cast = '        <section id="cast-settings">'
    home = once(home, between(home, cast, '      </section>\n      <section id="video"'), '')
    home = once(home, between(home, '        <section id="music-settings">', wireless),
                between(template, cast, wireless))
    home = once(home, between(home, '// Do not contact the local service',
                             '// Only the fixed event names'), read('network.js')+'\n')
    home = once(home, between(home, '// Original, silent 24-bit test vectors.',
                             '\nattachAudioChecks('), read('audio_check.js'))

    # Preserve the field recorder, speaker recovery, diagnostic page and frame cache key.
    device = read('device.js')
    def insert(anchor, extra):
        nonlocal device
        device = once(device, anchor, anchor+'\n'+extra)
    insert('  const available=active?.mode==="home";','  window.logPlayerView?.(active?.mode);')
    device = once(device, 'if(!available && dialog.open) dialog.close();',
                  'if(!available && dialog.open && !(page==="receivers" && $("#audio-check").open)) dialog.close();')
    device = once(device, 'function monitorAudioRate(){', read('recover_home.js')+'function monitorAudioRate(){')
    insert('  function refreshRate(){','    refreshSound();')
    insert('function startPlayer(){','  if(openAudioPage())return;')
    src = 'frame.src="/cast-player.html"+url.search;'
    device = once(device,src,between(home,'url.searchParams.set("audioBuild",',src)+src)
    home = once(home,between(home,'const $=selector=>document.querySelector(selector);',
                             'function unmount() {'), device+'\n')
    WORK.mkdir(exist_ok=True)
    output = WORK/'receivers.html'
    output.write_text(home)
    for test in ('test_receivers.cjs','test_audio_check.cjs','test_media_check.cjs'):
        run(['node',web/test,output],check=True)
    return home.encode()


if __name__ == '__main__':
    player_update('active-route.zip','e4df656b2dfc589f8b3f8e1d17240dea4669e8eb93fa7259057b7c5ff5382417',
                  b'2.9.11-oc28+757503fd3edc','receiver-settings',CAST,receivers)
