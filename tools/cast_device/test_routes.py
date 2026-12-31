"""Build the same integrated player from two pinned Homes and check both reverses."""
import subprocess
import sys
from pathlib import Path
from tempfile import TemporaryDirectory
from zipfile import ZipFile

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]


def test(stock):
    base = ROOT/'build/airplay-rea/receiver-audio.zip'
    with TemporaryDirectory() as tmp:
        out = Path(tmp)
        originals = {}
        for rev in ('8d901368033b', '424604af4cb3'):
            prior = ROOT/'build/hardware-check'/f'home-2.9.11-oc28+{rev}.zip'
            # routes.py also executes each install and its reverse on disk.
            subprocess.run([sys.executable, '-I', HERE/'routes.py', stock, base,
                            prior, '--carplay-audio', '--out', out], check=True)
            with ZipFile(prior) as z:
                originals[z.read('payload/cast-build.txt')] = {
                    n:z.read(n) for n in z.namelist() if n.startswith('payload/')}
        homes = list(out.glob('from-*/home-*.zip'))
        assert len(homes) == 2 and homes[0].name == homes[1].name
        for home in homes:
            reverse = home.with_name('restore-'+home.name)
            with ZipFile(reverse) as z:
                expected = originals.pop(z.read('payload/cast-build.txt'))
                assert all(z.read(n) == data for n,data in expected.items())
            with ZipFile(home) as z:
                main = out/'cast-main.js'
                main.write_bytes(z.read('payload/cast-main.js'))
            subprocess.run(['node', HERE/'test_guidance.cjs', main], check=True)
            subprocess.run(['node', HERE/'test_continuity.cjs', home, '--integrated'], check=True)
        assert not originals
        print('Distinct source Homes retained independent, verified rollback packages.')


if __name__ == '__main__':
    test(sys.argv[1])
