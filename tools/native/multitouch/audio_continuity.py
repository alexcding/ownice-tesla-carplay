"""One reversible native and player update from the display-buffer build."""
from display_buffer import (BASE, DISPLAY, DIRECT, TRACK, RTP, RESTART, PLAYER,
                            RECOVERY, FAST, TIMED, DELIVERY, refresh_player)
from display_delivery import DELIVERY_PLUGIN, TIMED_WORKER
from historical import continuity_health, display_script
from play_deadline import WEB
from sync_views import MAIN, OUT, PLUGIN, RESTORE, S24, check, once, package, sha

BUFFER = ('display-buffer.zip',
          '20725236b6af347a6e6bed4d8773925c1164781b10fa0c6d95ee438384436b6e')
WORKER_HASH = '9a737fa916737cae231aac9bd7d4edbf02b8b910fb09d052f3627a3ad9651b50'
PLUGIN_HASH = 'a27402cb62e9e6e733be0936b9b8b4c891280a947b707816884fb13a9e5b6639'


def update(old, new):
    for name in ('music-buffer.js', 'session_health.js'):
        data = continuity_health() if name=='session_health.js' else (WEB/name).read_bytes()
        new[MAIN] = once(new[MAIN], display_script(name), data)
    refresh_player(old, new, 'audio-continuity')
    for path, source, before, after in (
        (S24, 'current/cp103-worker', TIMED_WORKER, WORKER_HASH),
        (PLUGIN, 'audio-continuity/libownice103.so', DELIVERY_PLUGIN, PLUGIN_HASH),
    ):
        check(sha(old[path]) == before)
        new[path] = (OUT/source).read_bytes()
        check(sha(new[path]) == after)
        new[RESTORE] = once(new[RESTORE], before.encode(), after.encode())


if __name__ == '__main__':
    package('audio-continuity', *BASE, b'2.9.11-oc28+a7154e2cf687', update, delta_only=True,
            overlays=(DISPLAY,DIRECT,TRACK,RTP,RESTART,PLAYER,RECOVERY,FAST,TIMED,DELIVERY,BUFFER))
