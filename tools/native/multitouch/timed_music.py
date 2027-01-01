"""Install just the stereo clock and intake changes over fast-music."""
from fast_music import BASE, DISPLAY, DIRECT, TRACK, RTP, RESTART, PLAYER, RECOVERY
from session_recovery import RECOVERY_WORKER
from sync_views import package, once, OUT, sha, check, S24, RESTORE

FAST = ('fast-music.zip',
        'd61a8a58c15f09ea7d952f74231a44e0ef90c38a0b41090ba36dd9424a5f2950')
TIMED_WORKER = '506b11d0c87af0e5fc340452640b2377aa1a06e5f3b632d1e1165fa84123bd3b'


def update(old, new):
    check(sha(old[S24]) == RECOVERY_WORKER)
    new[S24] = (OUT/'current/cp103-worker').read_bytes()
    check(sha(new[S24]) == TIMED_WORKER)
    new[RESTORE] = once(old[RESTORE], RECOVERY_WORKER.encode(), TIMED_WORKER.encode())


if __name__ == '__main__':
    package('timed-music', *BASE, b'2.9.11-oc28+39b6397ad118', update, delta_only=True,
            overlays=(DISPLAY,DIRECT,TRACK,RTP,RESTART,PLAYER,RECOVERY,FAST))
