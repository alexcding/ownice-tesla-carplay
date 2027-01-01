"""Install the stereo boundary fix on the pinned direct-media build only."""
from direct_media import BASE, DISPLAY
from sync_views import package, once, OUT, sha, check, PLUGIN, S24, RESTORE

DIRECT = ('direct-media.zip',
          '2ff356b4f39946372e16bb2843d6d89447db12d7c4392d92835346efcd71181f')


def update(old, new):
    for path, file, before, after in (
        (PLUGIN, 'track-switch/libownice103.so',
         '9afe365edc1aab41c098150d730222bcac0caa90b61163a997906736c79590cf',
         '81fc4d4ec5078862d536e1f1a9afd5d51d751da7e4fb2b14ce4686fc8c34f3c7'),
        (S24, 'current/cp103-worker',
         '317eb909c7ab9d060b858e877b06afafbd2f80ea61e817f9e03bde13f48cf472',
         '07ecea228ebfcaa326c91fa26c5b2e92c51b4acb31ee1941726a79edd8a51f1c'),
    ):
        check(sha(old[path]) == before)
        new[path] = (OUT/file).read_bytes()
        check(sha(new[path]) == after)
        new[RESTORE] = once(new[RESTORE], before.encode(), after.encode())


if __name__ == '__main__':
    package('track-switch', *BASE, b'2.9.11-oc28+e2daccd2489d', update,
            delta_only=True, overlays=(DISPLAY, DIRECT))
