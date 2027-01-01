"""Rebuild every AAC-to-guidance delta without touching archived outputs."""
from pathlib import Path
import runpy
from shutil import copyfile
import sys
from tempfile import TemporaryDirectory
sys.path.insert(0,str(Path(__file__).resolve().parent))
import upgrade
import direct_aac

def test():
    real=upgrade.OUT
    with TemporaryDirectory(dir=real) as temp:
        scratch=Path(temp)/'carplay-audio'
        scratch.mkdir()
        inputs=['install-103.zip','resume103.zip','libownice103.so','cp103-worker',
                '../probe-log/sound.zip','../probe-log/resume-export.zip','../probe-log/resume-clear-export.zip']
        for folder in ['next-song','trace','empty','passthrough','seek','queue','guidance']:
            inputs.append(folder+'/cp103-worker')
            if folder!='next-song':
                inputs.append(folder+'/libownice103.so')
        for path in inputs:
            (scratch/path).parent.mkdir(exist_ok=True,parents=True)
            copyfile(real/path,scratch/path)
        args=sys.argv
        try:
            upgrade.OUT=direct_aac.OUT=scratch
            direct_aac.build()
            for option in ('','--trace','--empty-apap','--passthrough','--seek','--queue','--handoff','--guidance'):
                sys.argv=['priming.py']+([option] if option else [])
                runpy.run_path(str(Path(__file__).with_name('priming.py')),run_name='__main__')
            upgrade.check(upgrade.sha((scratch/'handoff103.zip').read_bytes())==
                '713c0cfad3f7fc149538c14318722d88ac1f63f86e324108a6a7552ef6cd4cc3')
            upgrade.check(upgrade.sha((scratch/'guidance103.zip').read_bytes())==
                '0d8d9baee6ecff363dbb912fe8f31c6062ce6d1065636dd16f7d78e1c6fe3a81')
            # A mismatching existing package must survive even a valid rebuild.
            archive=scratch/'aac103.zip'
            archive.write_bytes(b'preserve')
            try:
                direct_aac.build()
            except ValueError as exc:
                upgrade.check('Refusing to overwrite' in str(exc))
            else:
                raise AssertionError('overwrote historical input')
            upgrade.check(archive.read_bytes()==b'preserve')
        finally:
            sys.argv=args
            upgrade.OUT=direct_aac.OUT=real
    print('Historical chain and overwrite protection passed')

if __name__=='__main__':
    test()
