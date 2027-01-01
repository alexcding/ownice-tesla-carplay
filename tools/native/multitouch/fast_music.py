"""Audio-only browser recovery and quicker 24-bit stereo startup on BOX_1189B."""
from session_recovery import BASE, DISPLAY, DIRECT, TRACK, RTP, RESTART, PLAYER
from sync_views import MAIN, PAGE, CAST, once, package, sha, run, check
from play_deadline import WEB, WORK
from historical import display_script, fast_buffer, prior_script

RECOVERY = ('session-recovery.zip',
            '8ec23c9f74898b63d424a3f16cf0c4f5e50b4427b3bce425671e37548c06106d')


def update(old, new):
    main = once(old[MAIN], prior_script('music-buffer.js'), fast_buffer())
    main = once(main, prior_script('session_health.js'), display_script('session_health.js'))
    main = once(main, b'setInterval(()=>zqHealthMetrics.check(t,liveCarAudio,readAudioEvents),3000);',
                b'setInterval(()=>zqHealthMetrics.tick(t,liveCarAudio,readAudioEvents),1000);')
    new[MAIN] = once(main, b'const zqHealthMetrics=createSessionHealth(',
                     b'window.carAudioAwaitingSetup=()=>zqHealthMetrics.awaitingSetup;\n'
                     b'const zqHealthMetrics=createSessionHealth(')
    new[PAGE] = once(old[PAGE], b'cast-main.js?v='+sha(old[MAIN])[:12].encode(),
                     b'cast-main.js?v='+sha(new[MAIN])[:12].encode())
    home = once(old[CAST], b'"audioBuild","'+sha(old[PAGE])[:12].encode(),
                b'"audioBuild","'+sha(new[PAGE])[:12].encode())
    new[CAST] = once(home, b'    !receiving?"Connected',
                     '    !receiving && w.carAudioAwaitingSetup?.()?'
                     '"Waiting for iPhone. If Music stays at 0:00, select a song in Library → Songs.":\n'
                     '    !receiving?"Connected'.encode())
    verify_player(old, new, 'fast-music')


def verify_player(old, new, name):
    run(['node','--input-type=module','--check'],input=new[MAIN],check=True)
    run(['node','--check'],input=new[CAST].split(b'<script>')[1].split(b'</script>')[0],check=True)
    WORK.mkdir(exist_ok=True)
    player = WORK/(name+'-main.js')
    page = WORK/(name+'-home.html')
    player.write_bytes(new[MAIN])
    page.write_bytes(new[CAST])
    for test in ('music_buffer','guidance','music_format','recover_audio','audio_handoff','session_health','audio_rate'):
        run(['node', WEB/('test_'+test+'.cjs'), player],check=True)
    run(['node', WEB/'test_receivers.cjs',page],check=True)
    check({p for p in new if old[p]!=new[p]}=={MAIN,PAGE,CAST})


if __name__ == '__main__':
    package('fast-music', *BASE, b'2.9.11-oc28+d59700165574', update, delta_only=True,
            overlays=(DISPLAY,DIRECT,TRACK,RTP,RESTART,PLAYER,RECOVERY))
