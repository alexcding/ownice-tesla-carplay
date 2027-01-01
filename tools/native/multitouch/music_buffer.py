"""Web-only adaptive 24-bit stereo queue for the verified stereo restart build."""
from stereo_restart import BASE, DISPLAY, DIRECT, TRACK, RTP
from sync_views import MAIN, PAGE, CAST, OUT, once, package, sha, run, check
from play_deadline import WEB, WORK
from historical import reader, prior_script

RESTART = ('stereo-restart.zip',
           'f547a44755818e56c05a9a7bcc14cad4932ca794b3750754dc217df17e8fd817')


def update(old, new):
    new[MAIN] = once(old[MAIN], reader('stereo'),
                     prior_script('music-buffer.js')+(WEB/'carplay-audio.js').read_bytes())
    new[CAST] = once(old[CAST], b'      const timing="";', b'''      const timing=stats.renderer==="worklet" ?
        " \\u00b7 Buffer "+(stats.leadMs||0)+" ms \\u00b7 Gaps "+stats.underruns : "";''')
    new[PAGE] = once(old[PAGE], b'cast-main.js?v='+sha(old[MAIN])[:12].encode(),
                     b'cast-main.js?v='+sha(new[MAIN])[:12].encode())
    # display-ports retained the saved-resolution iframe key in Home.
    new[CAST] = once(new[CAST], b'"audioBuild","1da9ca226314"',
                     b'"audioBuild","'+sha(new[PAGE])[:12].encode()+b'"')
    run(['node','--input-type=module','--check'],input=new[MAIN],check=True)
    run(['node','--check'],input=new[CAST].split(b'<script>')[1].split(b'</script>')[0],check=True)
    WORK.mkdir(exist_ok=True)
    main=WORK/'music-buffer-main.js'
    home=WORK/'music-buffer-home.html'
    main.write_bytes(new[MAIN])
    home.write_bytes(new[CAST])
    for test in ('music_buffer','guidance','music_format','recover_audio','audio_handoff','session_health','audio_rate'):
        run(['node',WEB/('test_'+test+'.cjs'),main],check=True)
    run(['node',WEB/'test_receivers.cjs',home],check=True)
    check({p for p in new if old[p]!=new[p]}=={MAIN,PAGE,CAST})


if __name__=='__main__':
    package('music-buffer', *BASE, b'2.9.11-oc28+2d6409002508', update,
            delta_only=True, overlays=(DISPLAY,DIRECT,TRACK,RTP,RESTART))
