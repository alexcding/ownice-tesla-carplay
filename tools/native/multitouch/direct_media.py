"""Deliver buffered CarPlay media without polling display sockets."""
from sync_views import package, once, OUT, sha, check, PLUGIN, RESTORE

BASE = ('saved-resolution.zip',
        'fc93dd03cedeccc945b9a0c5e8087d59ed0f4a5012d41e5e4e8f8b1a7d7dfda6')
DISPLAY = ('display-ports.zip',
           '66d43468cd907f64a10fb0d1a88dc2733cd87b97a1ef06ce33d86d8e1bd2060d')


def update(old, new):
    plugin = (OUT/'direct-media/libownice103.so').read_bytes()
    check(sha(old[PLUGIN]) == '6f0e7d157e6bbaf531da519221650bf23799557a208f1ba3bff843ae772adfd6')
    check(sha(plugin) == '9afe365edc1aab41c098150d730222bcac0caa90b61163a997906736c79590cf')
    new[PLUGIN] = plugin
    new[RESTORE] = once(old[RESTORE], sha(old[PLUGIN]).encode(), sha(plugin).encode())


if __name__ == '__main__':
    package('direct-media', *BASE, b'2.9.11-oc28+224c9bbe38e4', update,
            delta_only=True, overlays=(DISPLAY,))
