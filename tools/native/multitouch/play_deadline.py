"""Apply the bounded play command to the synchronized view-area player."""
from subprocess import run
from sync_views import CAST, once, package
from recovery import WEB, WORK, historical_network


def home(old, new):
    new[CAST] = once(old[CAST], historical_network(), (WEB/'network.js').read_bytes())
    run(['node','--check'],input=new[CAST].split(b'<script>')[1].split(b'</script>')[0],check=True)
    out = WORK/'play-deadline.html'
    out.write_bytes(new[CAST])
    for test in ('test_receivers.cjs','test_media_controls.cjs','test_discovery_wake.cjs'):
        run(['node',WEB/test,out],check=True)


if __name__ == '__main__':
    package('play-deadline', 'sync-views.zip',
            'f2980ad7964c1d9dd358d2eb6e245f950e8cb8b0ff8a4c10d64b5b4b42935b4f',
            b'2.9.11-oc28+9bedf9aea029', home)
