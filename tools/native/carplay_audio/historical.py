"""Reproduce the project-authored readers used by the pinned delta chain."""
from pathlib import Path
from subprocess import run
from tempfile import TemporaryDirectory
from receiver import sha, check

HERE=Path(__file__).resolve().parent
WEB=HERE.parents[1]/'cast_device'
READERS={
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
