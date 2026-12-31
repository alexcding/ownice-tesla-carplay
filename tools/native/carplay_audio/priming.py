"""Build the pinned APAC worker update and its exact reverse for BOX_1189B."""
from pathlib import Path
from subprocess import run
import sys

sys.path.insert(0, str(Path(__file__).resolve().parent))
from direct_aac import checked
from install import PINS as CURRENT_PINS
from historical import reader as pinned_reader, AAC_LABEL, PASSTHROUGH_LABEL
from upgrade import (OUT, MAIN, PAGE, CAST, PLUGIN, S24, MARKER, LOGGER, RESTORE,
                     BUILD_ID_PATH, BUILD_INFO_PATH, CUSTOM_VERSION, WORKER,
                     NATIVE_META, build_identity, make, verify, check, sha, once)


def build(source='aac103', pin='a991d5b022e59a89b3ebf6609eb2d3e737089a2238fea2dc1187f11f9b1f6950',
          expected=b'2.9.11-oc28+a1cc6e176fb1', name='priming103', folder='next-song',
          worker='b91f07ed760c518c25ede03edd5aa5cf4e696e0ac598569bf34f499287bcf5b7',
          plugin=None):
    with checked(OUT/(source+'.zip'), pin) as z:
        old = {p: z.read(p) for p in (PLUGIN, S24, RESTORE, MAIN, PAGE, CAST,
                                      BUILD_ID_PATH, BUILD_INFO_PATH, MARKER, LOGGER)}
    with checked(OUT/'install-103.zip', '71ebe101f599a61040c0e07731fc400a0c1c491333585fee9b230d7e829a2cb4') as z:
        native = [line.split()[1] for line in z.read(NATIVE_META+'/native.list').decode().splitlines()]
        guards = {p: sha(z.read(p)) for p in native + [WORKER]}
    previous = old[BUILD_ID_PATH].strip()
    check(previous == expected)
    check(old[MARKER] == previous+b'\nbase '+old[BUILD_ID_PATH])
    new = dict(old)
    new[S24] = (OUT/folder/'cp103-worker').read_bytes()
    check(sha(new[S24]) == worker)
    new[RESTORE] = once(old[RESTORE].decode(), sha(old[S24]), sha(new[S24])).encode()
    changed = {RESTORE, MARKER, BUILD_ID_PATH, BUILD_INFO_PATH, LOGGER}
    if new[S24] != old[S24]:
        changed.add(S24)
    if plugin:
        new[PLUGIN] = (OUT/folder/'libownice103.so').read_bytes()
        check(sha(new[PLUGIN]) == plugin)
        new[RESTORE] = once(new[RESTORE].decode(), sha(old[PLUGIN]), plugin).encode()
        changed.add(PLUGIN)
    features = 'native-hevc,arm-poly1305,carplay-audio103,ipv6,pcm24,aac-trial,apac-priming'
    if name in ('seek103', 'queue103', 'handoff103', 'guidance103'):
        features = features.replace('aac-trial','aac-passthrough')+',partial-seek'
    if name in ('queue103','handoff103','guidance103'):
        features += ',seek-queue'
    if name in ('passthrough103','handoff103'):
        check(new[S24] == old[S24])
        if not plugin:
            check(new[RESTORE] == old[RESTORE])
            changed.remove(RESTORE)
        features = features.replace('aac-trial','aac-passthrough')
        main = old[MAIN]
        start = main.index(b'// The legacy BOX_1189B stream')
        end = main.index(b'\nconst carPCM=createCarAudio', start)
        reader = main[start:end]
        check(sha(reader) == ('71eb0aacd3997f047a9ea098e076c7e92a8c5907a81c0ba0c250747cc947dbe3'
                              if name=='handoff103' else
                              '4e19bf726eb669d04008e2d3f72793c62779cb5bf2bc35efae5b946d019543d6'))
        web = Path(__file__).resolve().parents[2]/'cast_device'
        new[MAIN] = once(main, reader, pinned_reader(name[:-3]))
        run(['node','--input-type=module','--check'], input=new[MAIN], check=True)
        before, after = (sha(b)[:12].encode() for b in (main,new[MAIN]))
        new[PAGE] = once(old[PAGE], b'cast-main.js?v='+before, b'cast-main.js?v='+after)
        home = once(old[CAST], b'"audioBuild","'+before+b'"', b'"audioBuild","'+after+b'"')
        if name=='handoff103':
            start=home.index(b'const restoreSound=')
            status=home[start:home.index(b'function monitorAudioRate()',start)]
            check(sha(status)=='9b7d73a2aed12a824c2ed91bea6acf662b12777963931dfd4a31d89b5594bd68')
            # Reproduce the historical Home independently of retired speaker controls.
            from tempfile import TemporaryDirectory
            with TemporaryDirectory() as folder:
                source=Path(folder)/'recover_home.js'
                source.write_bytes((web/'recover_home.js').read_bytes())
                run(['patch','-s','-f','-F','0',source.name],cwd=folder,check=True,
                    input=(Path(__file__).resolve().parent/'history/recover-home.patch').read_bytes())
                replacement=source.read_bytes()
            check(sha(replacement)=='e4a28140d7124b9b1f68c458e40b7d96072a11078e055015d847ed5094af9083')
            home=once(home,status,replacement)
            new[CAST]=once(home,b'.state),a?.frames);',b'.state),a?.frames,a?.peakDb??-201);')
        else:
            new[CAST] = once(home,AAC_LABEL.encode(),PASSTHROUGH_LABEL.encode())
        changed.update((MAIN, PAGE, CAST))
    if name=='guidance103':
        check(guards['usr/z-loader/lib/libzlink-main.so']=='46659ea831160fd48d6db053d258dc990ffbade245f118e4181b010672812dbd')
        features+=',navigation-audio'
        web=Path(__file__).resolve().parents[2]/'cast_device'
        main=old[MAIN]
        new[MAIN]=once(main,pinned_reader('handoff'),pinned_reader('guidance'))
        run(['node','--input-type=module','--check'],input=new[MAIN],check=True)
        before,after=(sha(b)[:12].encode() for b in (main,new[MAIN]))
        new[PAGE]=once(old[PAGE],b'cast-main.js?v='+before,b'cast-main.js?v='+after)
        home=once(old[CAST],b'"audioBuild","'+before+b'"',b'"audioBuild","'+after+b'"')
        network=(web/'network.js').read_bytes()
        for left,right,pin in [
            (b'  stage.onclick=',b'  function show(','d0bcf0f737b38c92e6866e7a7cde852e64d71e181b306315241a211328e1703f'),
            (b'  async function commands(',b'  async function mirrors(','f8d85c907ff6416a9188435d53ce0747dd4ae9d189fb4027d2d2874ccb109c4b')]:
            def section(data):
                check(data.count(left)==data.count(right)==1)
                return data[data.index(left):data.index(right)]
            check(sha(section(home))==pin)
            home=once(home,section(home),section(network))
        new[CAST]=home
        changed.update((MAIN,PAGE,CAST))
    identity = build_identity(CUSTOM_VERSION, {p:(new[p],0o644) for p in (PLUGIN,S24,RESTORE,MAIN,PAGE,CAST)},
                              features)
    new.update({p:b.encode() for p,(b,_) in identity.items()})
    current = new[BUILD_ID_PATH].strip()
    check(current != previous)
    for p in (MARKER, LOGGER):
        check(old[p].count(previous) == 2)
        new[p] = old[p].replace(previous, current)
    check({p for p in old if new[p] != old[p]} == changed)
    forward = make(name, old, new, guards)
    rollback = make('restore-'+name, new, old, guards)
    verify(old, new, forward, rollback)


if __name__ == '__main__':
    if sys.argv[1:] == ['--trace']:
        build('priming103', '752931da0c385edc590f0907317cd77bb90251ccc9cc86f534f9c7baea66a41d',
              b'2.9.11-oc28+928667d0fe8b', 'trace103', 'trace',
              '532b9cfcefe2be41fce772d763005cdcd722c1935bbb2a9d3dc9aa4e13cdf176',
              'd1d52312906985bcf813e474cf8583d00177553aa0b3c41bcf430f0a6026f30f')
    elif sys.argv[1:] == ['--empty-apap']:
        build('trace103', 'e51bdd2b70a2c10324a978eda6fedfbd54322f9387a07ed9b6566791bd9651a4',
              b'2.9.11-oc28+2d51b83c6d79', 'empty103', 'empty',
              '6ff1d661f0e02a528fbe1414e313549e3576cc439a7c2ebc6713907cf36dc266',
              '4c162af3fa9c305a068cc03e142ab9b9141495747ab02ca560c8bb3d3a968e94')
    elif sys.argv[1:] == ['--passthrough']:
        build('empty103', '9556ae4149e08643942fab1315cde4661da9da1e4a610a2672f9f6e56b3542f6',
              b'2.9.11-oc28+7316d29c07ec', 'passthrough103', 'passthrough',
              '6ff1d661f0e02a528fbe1414e313549e3576cc439a7c2ebc6713907cf36dc266',
              'ca4640dc8cea754dabe64a32e1bbdcfdde62336e8bfe36454b9821da9501c0cc')
    elif sys.argv[1:] == ['--seek']:
        build('passthrough103', 'a3a2a80636f15d6819d4965659d23e043356d17d19b61dcca7b898719820f752',
              b'2.9.11-oc28+7594793923f5', 'seek103', 'seek',
              '2fb30553fedb37c479ce1973ca035aec9a28609a0406d403100c2b81394f254a',
              '2212a82f432a9f5936f88e46bef0febd016c66f2df7db482db85eab071122c33')
    elif sys.argv[1:] == ['--queue']:
        build('seek103', '73147ced091a4cfeb1dea63cf9f786e677889b62591ec4b7a22bacd147f89721',
              b'2.9.11-oc28+b67212ce716f', 'queue103', 'queue',
              '49c2ba4890af04eaf54a2eb5593e9ec67195e68c575358b90dd3f601ca4c5e28',
              '9b6eaf5ac35c428040dae2fb9cb76c0e4a432a47d920de7036833d9a5c90c99a')
    elif sys.argv[1:] == ['--handoff']:
        build('queue103','7b89ecf6c1df5fde539166630856206b6127b34d7d72a0c81313de881b169e70',
              b'2.9.11-oc28+a57f2b0ce912','handoff103','queue',
              '49c2ba4890af04eaf54a2eb5593e9ec67195e68c575358b90dd3f601ca4c5e28')
    elif sys.argv[1:] == ['--guidance']:
        build('handoff103','713c0cfad3f7fc149538c14318722d88ac1f63f86e324108a6a7552ef6cd4cc3',
              b'2.9.11-oc28+a256d3af0db8','guidance103','current',
              CURRENT_PINS[S24],CURRENT_PINS[PLUGIN])
    elif len(sys.argv) == 1:
        build()
    else:
        raise SystemExit('Usage: priming.py [--trace | --empty-apap | --passthrough | --seek | --queue | --handoff | --guidance]')
