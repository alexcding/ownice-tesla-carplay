"""Limit post-marker stereo restart waits on the pinned RTP flush build."""
from rtp_flush import BASE, DISPLAY, DIRECT, TRACK, WORKER_HASH
from sync_views import package, once, OUT, sha, check, S24, RESTORE

RTP = ('rtp-flush.zip',
       'ee895274bed610599d96a3b4b999794c0a484fd0da27aece3a6bc86b271a5b91')
RESTART_HASH = '91ea9e927b746cc984a50acf1b54b7275ca465726bdc4d145235e4851d80d340'


def update(old, new):
    check(sha(old[S24]) == WORKER_HASH)
    new[S24] = (OUT/'current/cp103-worker').read_bytes()
    check(sha(new[S24]) == RESTART_HASH)
    new[RESTORE] = once(old[RESTORE], WORKER_HASH.encode(), RESTART_HASH.encode())


if __name__ == '__main__':
    package('stereo-restart', *BASE, b'2.9.11-oc28+697d96afc463', update,
            delta_only=True, overlays=(DISPLAY, DIRECT, TRACK, RTP))
