"""Reproduce the project-authored readers used by the pinned delta chain."""
from pathlib import Path
from subprocess import run
from tempfile import TemporaryDirectory
from receiver import sha, check

HERE=Path(__file__).resolve().parent
WEB=HERE.parents[1]/'cast_device'
READERS={
    'stereo':'6fdac95562df4bcfba40376419d98625ae8d0cbf8408fc4b00d4129fa87955ce',
    'lean':'c43ae5ae637fff91b000a5818380fb8f33b61c3888528e83529d873978f11e03',
    'shared':'574aae4ccaae5c6e5c816f699dc4dba04ea45a3bc1502c14e0c9874d8d4d6a9d',

    'guidance':'470d469be3eb36ecd838ab7f9ded4a8eb658d67786a2b67b9bda4963ff01424b',
    'handoff':'a7e8bc2c6f3572d4bc9586f49d08de787cd9bfd565b6c8c764cbfad8e1ea5839',
    'passthrough':'71eb0aacd3997f047a9ea098e076c7e92a8c5907a81c0ba0c250747cc947dbe3',
    'aac':'4e19bf726eb669d04008e2d3f72793c62779cb5bf2bc35efae5b946d019543d6',
}
AAC_LABEL='        stats.codec==="PCM pending"?"AAC unavailable · Returning to PCM":'
PASSTHROUGH_LABEL='        stats.codec==="AAC unavailable"?"AAC unavailable · Reconnect CarPlay audio":'

def reader(generation):
    # Each patch is against the preceding pinned reader. A mismatch must
    # fail before writing an archive, even if patch could apply with fuzz.
    with TemporaryDirectory() as folder:
        source=Path(folder)/'reader.js'
        source.write_bytes((WEB/'carplay-audio.js').read_bytes())
        for name,digest in READERS.items():
            delta=HERE/'history'/(name+'.patch')
            run(['patch','-s','-f','-F','0','reader.js'],cwd=folder,
                input=delta.read_bytes(),check=True)
            data=source.read_bytes()
            check(sha(data)==digest)
            if generation==name:
                return data
    raise ValueError(generation)


def _previous(name, data, patch, digest):
    with TemporaryDirectory() as folder:
        source = Path(folder)/name
        source.write_bytes(data)
        run(['patch','-s','-f','-F','0',source.name],cwd=folder,
            input=(HERE/'history'/patch).read_bytes(),check=True)
        data = source.read_bytes()
        check(sha(data)==digest)
        return data


def handoff_status():
    return _previous('recover_home.js',(WEB/'recover_home.js').read_bytes(),
                     'recover-home.patch',
                     'e4a28140d7124b9b1f68c458e40b7d96072a11078e055015d847ed5094af9083')


def active_reader():
    return _previous('reader.js',reader('shared'),'active-route.patch',
                     'b4cd3b78a79169e3fbd6074bd679e4248ebd97922ab842901a4ee7f49a7772c5')


def guidance_controls(previous):
    check(sha(previous)=='72370dae5b36f44af257b279c64c9eb81f6972e015f3b57ba7327164be156fbd')
    return _previous('commands.js',previous,'guidance-controls.patch',
                     '8a94513117b370bc8b08c3100378acd1ee7bbb23df2a0d4146eaff4d886ada9d')


def shared_network(previous):
    check(sha(previous)=='85b5010b7ee37e32c08f6eb0f11f7cfe345af6c614c9605d2cf860ab21cf79b0')
    return _previous('network.js',previous,'shared-output.patch',
                     '4c1f1885585a48047ff3f7817119e1aa32f8124a9d679c8a0c55ae0eb02b10bd')


def continuity_health():
    return _previous('session_health.js',(WEB/'session_health.js').read_bytes(),
                     'continuity-health.js.patch',
                     'b4b44fc6f44e1f62c7989a2a6cbbac29e938006345b317e639619041268e1104')


def display_script(name):
    """Reconstruct the exact player helpers in a7154e2cf687."""
    patch,digest = {
        'music-buffer.js':('display-buffer.js.patch','1c4c1bc5b22f274e23ee076c4c583e65173dc45f695a0e7a161d20b1973552c6'),
        'session_health.js':('display-health.js.patch','21284452205ee1abaa514cd3ff8d719260eb621b6f72665c3a4db6e200e3d719'),
    }[name]
    data=continuity_health() if name=='session_health.js' else (WEB/name).read_bytes()
    return _previous(name,data,patch,digest)


def fast_buffer():
    name='music-buffer.js'
    return _previous(name,display_script(name),'fast-music-buffer.js.patch',
                     'df620668f1aa478725bbe901945bd7cfd0628f313824345ae310c299e664ec0d')


def prior_script(name):
    """Recover the pre-fast-music helper used by a pinned web delta."""
    digest = {
        'session_health.js':'67a0ff0c8edb1d827fc5521b641e0a8e847afe88aeabb6b5d493066060682db6',
        'music-buffer.js':'b2cc13ebeead5b4cc54061905021c1c2345e1c41174eaad49a536b5d76fec608',
    }[name]
    data=fast_buffer() if name=='music-buffer.js' else display_script(name)
    return _previous(name,data,name+'.patch',digest)
