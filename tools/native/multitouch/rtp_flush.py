"""Update stereo RTP handling on the verified track-switch installation."""
from track_switch import BASE, DISPLAY, DIRECT
from sync_views import package, once, OUT, sha, check, PLUGIN, S24, RESTORE

TRACK = ('track-switch.zip',
         '1858f7a5890c54e6a5f694b92db46a9996075999fdea56528372db20ccb05f9d')
WORKER_HASH = '3c3bd722efa3577067e9aadc998dd322164c6b0627f62afb175d416478788ad8'
PLUGIN_HASH = '3606ee9bd1ce6daa4eb5483a629d62570eed3b88992ac42ad70765998f93d02d'


def update(old, new):
    for path, file, before, after in (
        (PLUGIN, 'rtp-flush/libownice103.so',
         '81fc4d4ec5078862d536e1f1a9afd5d51d751da7e4fb2b14ce4686fc8c34f3c7', PLUGIN_HASH),
        (S24, 'current/cp103-worker',
         '07ecea228ebfcaa326c91fa26c5b2e92c51b4acb31ee1941726a79edd8a51f1c', WORKER_HASH),
    ):
        check(sha(old[path]) == before)
        new[path] = (OUT/file).read_bytes()
        check(sha(new[path]) == after)
        new[RESTORE] = once(new[RESTORE], before.encode(), after.encode())


if __name__ == '__main__':
    package('rtp-flush', *BASE, b'2.9.11-oc28+01aa2a4a5530', update,
            delta_only=True, overlays=(DISPLAY, DIRECT, TRACK))
