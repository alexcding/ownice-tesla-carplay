"""Retry silent replacement media without changing the receiver or Wi-Fi."""
from audio_continuity import (BASE, DISPLAY, DIRECT, TRACK, RTP, RESTART, PLAYER,
                              RECOVERY, FAST, TIMED, DELIVERY, BUFFER, refresh_player)
from historical import continuity_health
from play_deadline import WEB
from sync_views import MAIN, once, package

CONTINUITY = ('audio-continuity.zip',
              '98f2dd9b5d07246ee16c03deb7720d41d449b8fdca105b7dfc89862a42e15311')


def update(old, new):
    new[MAIN] = once(old[MAIN], continuity_health(), (WEB/'session_health.js').read_bytes())
    refresh_player(old, new, 'media-rejoin')


if __name__ == '__main__':
    package('media-rejoin', *BASE, b'2.9.11-oc28+cc7c5f9ba15b', update, delta_only=True,
            overlays=(DISPLAY,DIRECT,TRACK,RTP,RESTART,PLAYER,RECOVERY,FAST,TIMED,DELIVERY,BUFFER,CONTINUITY))
