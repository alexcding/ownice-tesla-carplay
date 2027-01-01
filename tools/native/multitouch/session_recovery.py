"""Update only Type 103 recovery and the corresponding build/restore checks."""
from music_buffer import BASE, DISPLAY, DIRECT, TRACK, RTP, RESTART
from stereo_restart import RESTART_HASH
from rtp_flush import PLUGIN_HASH
from sync_views import package, once, OUT, sha, check, PLUGIN, S24, RESTORE

PLAYER = ('music-buffer.zip',
          '329b016191b8d592813e7f6c37eeb69af7d2c7a6ae79666efe012ee2ebe4e864')
RECOVERY_PLUGIN = '12885cbb506fb7863dc6592bc0f62d6a592cc2a5bbd23e406720c5f4f85678f9'
RECOVERY_WORKER = '0382b64d8131fa1e4f564c25da10ada4e53523d76364b200380f20bc2e0f2294'


def update(old, new):
    for path, file, before, after in (
        (PLUGIN, 'session-recovery/libownice103.so', PLUGIN_HASH, RECOVERY_PLUGIN),
        (S24, 'current/cp103-worker', RESTART_HASH, RECOVERY_WORKER),
    ):
        check(sha(old[path]) == before)
        new[path] = (OUT/file).read_bytes()
        check(sha(new[path]) == after)
        new[RESTORE] = once(new[RESTORE], before.encode(), after.encode())


if __name__ == '__main__':
    package('session-recovery', *BASE, b'2.9.11-oc28+b859998ea655', update,
            delta_only=True, overlays=(DISPLAY, DIRECT, TRACK, RTP, RESTART, PLAYER))
