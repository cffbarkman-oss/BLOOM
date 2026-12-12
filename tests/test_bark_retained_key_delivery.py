"""Portable synthetic qualification of the exact fixed retained-key delivery source.

The production source and its 34 methods are unchanged. Only public source reads
are mapped; no real retained file, protected Gate, store or network is reachable.
"""
import builtins
import contextlib
import hashlib
import io
import json
import os
from pathlib import Path
import stat
import sys
import tempfile
import types
import unittest
from unittest import mock

MANIFEST_SHA='fa699940b685e2546ac2fa192669b969a31f8aef6ed83044ee69ea47adc0fbb2'
PACKET='docs/bark/workflow-v2/permission-tests/retained-key-delivery-20261108'
PINS={'bark_control_app.py':'1b12959c97c18b7bdd44948dccded2b0479a9fc32a4fde5496e4d9e0d2eb839d',
      'bark_handoff.py':'cee937adce56d8acf3acee75042ff9abc1eaac4b583d9dd9baf51a5beb3d9f0c',
      'bark_control_publish.py':'471bb8288292e32e4415887829455f659092d38ceac9318ecd937dfe3f243499'}
NAMES={'retained_key_publication.py','test_retained_delivery.py','README.md','GATE-TEMPLATE.json','KEY-METADATA-ONLY.json',
       'SOURCE-PINS.json','qualify-retained-key.command','publish-reviewed-draft.command','OFFLINE-TESTS.txt','DEVELOPMENT-HISTORY.json','RESULT.json'}

def require(ok,reason):
    if not ok:raise AssertionError(reason)

def public_source(root,name,expected):
    p=root/name;require(not any(x.is_symlink() for x in [p,*p.parents]),'Public source alias')
    st=p.lstat();require(stat.S_ISREG(st.st_mode) and st.st_nlink==1,'Ordinary public source required')
    raw=p.read_bytes();require(hashlib.sha256(raw).hexdigest()==expected,'Public source pin changed');return raw

def run_portable(root):
    root=Path(root).resolve();packet=root/PACKET
    manifest_raw=public_source(root,PACKET+'/MANIFEST.json',MANIFEST_SHA);manifest=json.loads(manifest_raw)
    require(manifest.get('revision')=='R2' and len(manifest['members'])==11 and {r['path'] for r in manifest['members']}==NAMES,'Exact R2 public member set')
    public={packet/'MANIFEST.json':manifest_raw}
    for row in manifest['members']:
        raw=public_source(root,PACKET+'/'+row['path'],row['sha256']);require(len(raw)==row['bytes'],'Public member size')
        require(bool(stat.S_IMODE((packet/row['path']).lstat().st_mode)&0o111)==bool(int(row['mode'],8)&0o111),'Source execute bit changed')
        public[packet/row['path']]=raw
    helpers={name:public_source(root,(PACKET+'/public-source-fixtures/'+name if name=='bark_control_publish.py' else 'scripts/'+name),pin) for name,pin in PINS.items()}
    # Preload the existing pinned cryptography surface, not an owner path.
    import cryptography
    from cryptography.hazmat.primitives import serialization,hashes
    from cryptography.hazmat.primitives.asymmetric import rsa,padding
    require(cryptography.__version__=='50.0.2','Pinned synthetic cryptography runtime')
    before_modules=dict(sys.modules);before_path=list(sys.path);before_meta=list(sys.meta_path)
    result=None
    try:
        with tempfile.TemporaryDirectory(prefix='bark-retained-public-') as directory:
            work=Path(directory).resolve()/'work';scripts=work/'migration/scripts';scripts.mkdir(parents=True)
            for name,raw in helpers.items():
                path=scripts/name;path.write_bytes(raw);public[path]=raw
            counters={'unknown_reads':0,'runtime_effects':0}
            def denied(*args,**kwargs):counters['runtime_effects']+=1;raise AssertionError('ACTUAL_RUNTIME_OR_PRIVATE_EFFECT_FORBIDDEN')
            def lookup(path):
                try:p=Path(os.fspath(path))
                except TypeError:counters['unknown_reads']+=1;raise AssertionError('Unknown descriptor/read path') from None
                if p not in public:counters['unknown_reads']+=1;raise AssertionError('NONPUBLIC_OR_UNDECLARED_READ_FORBIDDEN')
                return public[p]
            def reader(path,mode='r',*args,**kwargs):
                if mode not in ('r','rb','rt'):return denied()
                raw=lookup(path)
                return io.BytesIO(raw) if 'b' in mode else io.StringIO(raw.decode(kwargs.get('encoding') or 'utf8'))
            with contextlib.ExitStack() as guard:
                for target in ('subprocess.Popen','subprocess.run','subprocess.check_output','subprocess.call','subprocess.check_call',
                               'socket.socket','socket.create_connection','urllib.request.urlopen','urllib.request.OpenerDirector.open',
                               'builtins.input','getpass.getpass','os.execve','os.execv','os.fork','os.kill','os.killpg','os.system',
                               'os.open','os.read','os.write','os.unlink','os.remove','os.rename','os.replace','os.link','os.symlink',
                               'os.mkdir','os.makedirs','os.chmod','os.fchmod','os.truncate','os.ftruncate'):
                    guard.enter_context(mock.patch(target,side_effect=denied))
                guard.enter_context(mock.patch('signal.signal',side_effect=denied))
                guard.enter_context(mock.patch('resource.setrlimit',side_effect=denied))
                guard.enter_context(mock.patch('builtins.open',side_effect=reader));guard.enter_context(mock.patch('io.open',side_effect=reader))
                guard.enter_context(mock.patch.object(Path,'read_bytes',autospec=True,side_effect=lambda p:lookup(p)))
                guard.enter_context(mock.patch.object(Path,'read_text',autospec=True,side_effect=lambda p,*a,**k:lookup(p).decode(k.get('encoding') or 'utf8')))
                fixture=types.ModuleType('retained_delivery_public_fixture');fixture.__file__=str(packet/'test_retained_delivery.py')
                exec(compile(public[packet/'test_retained_delivery.py'],fixture.__file__,'exec'),fixture.__dict__)
                fixture.M.WORK=work
                # The production's original fixed installation/bootstrap guard
                # remains in force: relocating public source cannot admit it.
                with mock.patch.object(sys,'argv',[str(fixture.M.ENTRY),'qualify-read']):
                    try:fixture.M.main()
                    except ValueError:pass
                    else:raise AssertionError('Relocation admitted an actual credential entry')
                suite=unittest.TestLoader().loadTestsFromTestCase(fixture.DeliveryTests)
                require(suite.countTestCases()==34,'Exact unchanged34 source methods')
                stream=io.StringIO();ran=unittest.TextTestRunner(stream=stream,verbosity=2).run(suite)
                require(ran.wasSuccessful(),stream.getvalue())
                require(counters=={'unknown_reads':0,'runtime_effects':0},'A forbidden route was attempted')
                result={'test_methods':ran.testsRun,'failures':len(ran.failures),'errors':len(ran.errors),
                        'unknown_read_attempts':counters['unknown_reads'],'runtime_effect_attempts':counters['runtime_effects'],
                        'original_fixed_bootstrap_rejected':True,'actual_key_read':False,'actual_authentication':False}
            for path,raw in public.items():
                require(path.read_bytes()==raw,'Public fixture changed during tests')
    finally:
        for name in list(sys.modules):
            if name not in before_modules:sys.modules.pop(name,None)
        for name,value in before_modules.items():sys.modules[name]=value
        sys.path[:]=before_path;sys.meta_path[:]=before_meta
    return result

def verify_swallowed_write_rejected(root):
    """A fake successful-looking suite must not hide a blocked write attempt."""
    class SwallowingRunner:
        def run(self,suite):
            try:builtins.open(Path(root)/PACKET/'README.md','wb')
            except AssertionError:pass
            return types.SimpleNamespace(wasSuccessful=lambda:True,testsRun=34,failures=[],errors=[])
    try:
        with mock.patch.object(unittest,'TextTestRunner',return_value=SwallowingRunner()):run_portable(root)
    except AssertionError as error:
        require(str(error)=='A forbidden route was attempted','Wrong counter-regression rejection')
        return True
    raise AssertionError('A swallowed write attempt reported false zero effects')

class RetainedKeyDeliveryPortableTests(unittest.TestCase):
    def test_exact_reviewed_delivery_source_synthetic_only(self):
        result=run_portable(Path(__file__).resolve().parents[1])
        self.assertEqual(result['test_methods'],34);self.assertTrue(result['original_fixed_bootstrap_rejected'])
        self.assertEqual(result['unknown_read_attempts'],0);self.assertEqual(result['runtime_effect_attempts'],0)
        self.assertTrue(verify_swallowed_write_rejected(Path(__file__).resolve().parents[1]))

if __name__=='__main__':unittest.main(verbosity=2)
