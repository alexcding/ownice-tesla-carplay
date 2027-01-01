"""Recognize both player ports and distinguish their connection records."""
from sync_views import package, once, LOGGER, CAST, OUT, check, ZLINK, AIR
from rate_events import update
from zipfile import ZipFile


def display(old,new):
    update(old,new,display_ports=True)
    script=once(old[LOGGER], b'$2 ~ /:232A$/ {display=1}',
                b'$2 ~ /:232A$/ {secure=1}\n      FILENAME ~ /\\/tcp6?$/ && $4=="01" && $2 ~ /:2398$/ {plain=1}')
    new[LOGGER]=once(script,b'll+0,display+0',b'll+0,secure+2*plain')
    page=once(old[CAST],b'( [0-3] [01] [01] [01] [01])?',b'( [0-3] [01] [01] [0-3] [01])?')
    new[CAST]=once(page,b'display==="1"?"Display connected":"Display offline"',
                   b'["Display offline","Display connected (9002)","Display connected (9112)","Both display ports connected"][display]')


if __name__=='__main__':
    package('display-ports','saved-resolution.zip',
            'fc93dd03cedeccc945b9a0c5e8087d59ed0f4a5012d41e5e4e8f8b1a7d7dfda6',
            b'2.9.11-oc28+8a4f53bb2ccb',display,delta_only=True)
    for prefix in ('','restore-'):
        with ZipFile(OUT/(prefix+'display-ports.zip')) as z:
            check(not {ZLINK,AIR}.intersection(z.namelist()))
