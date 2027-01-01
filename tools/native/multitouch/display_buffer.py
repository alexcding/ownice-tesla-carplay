"""Bound the player backlog after the display stops reading audio."""
from display_delivery import BASE, DISPLAY, DIRECT, TRACK, RTP, RESTART, PLAYER, RECOVERY, FAST, TIMED
from fast_music import verify_player
from historical import display_script, fast_buffer
from sync_views import CAST, MAIN, PAGE, once, package, sha

DELIVERY = ('display-delivery.zip',
            '004c341e70b3ed02f5b279cd7eff4b512fae65f8293db5e858d7e4b8de83e697')


def update(old, new):
    new[MAIN] = once(old[MAIN], fast_buffer(), display_script('music-buffer.js'))
    refresh_player(old, new, 'display-buffer')


def refresh_player(old, new, name):
    for parent, child, prefix in ((PAGE, MAIN, b'cast-main.js?v='), (CAST, PAGE, b'"audioBuild","')):
        new[parent] = once(old[parent], prefix+sha(old[child])[:12].encode(),
                           prefix+sha(new[child])[:12].encode())
    verify_player(old, new, name)


if __name__ == '__main__':
    package('display-buffer', *BASE, b'2.9.11-oc28+54a4e108ee2f', update, delta_only=True,
            overlays=(DISPLAY,DIRECT,TRACK,RTP,RESTART,PLAYER,RECOVERY,FAST,TIMED,DELIVERY))
