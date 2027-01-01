"""Move stereo display delivery off the live CarPlay session thread."""
from timed_music import BASE, DISPLAY, DIRECT, TRACK, RTP, RESTART, PLAYER, RECOVERY, FAST, TIMED_WORKER
from session_recovery import RECOVERY_PLUGIN
from sync_views import package, once, OUT, sha, check, PLUGIN, S24, RESTORE

TIMED = ('timed-music.zip',
         '50f63a083fe562f69c28b25eb06afbbad276d3661ce07d64306e435289ced3c5')
DELIVERY_PLUGIN = 'eb441eac1f407deec189f72ecc4648476e24b2649b3d949748718eef4b8d22c7'


def update(old, new):
    check(sha(old[S24]) == TIMED_WORKER)
    check(sha(old[PLUGIN]) == RECOVERY_PLUGIN)
    new[PLUGIN] = (OUT/'display-delivery/libownice103.so').read_bytes()
    check(sha(new[PLUGIN]) == DELIVERY_PLUGIN)
    new[RESTORE] = once(old[RESTORE], RECOVERY_PLUGIN.encode(), DELIVERY_PLUGIN.encode())


if __name__ == '__main__':
    package('display-delivery', *BASE, b'2.9.11-oc28+af1fee0a96bb', update, delta_only=True,
            overlays=(DISPLAY,DIRECT,TRACK,RTP,RESTART,PLAYER,RECOVERY,FAST,TIMED))
