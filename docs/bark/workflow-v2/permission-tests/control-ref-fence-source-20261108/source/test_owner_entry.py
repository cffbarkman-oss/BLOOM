"""New owner-entry fake preflight and lifetime tests, without keys or writes."""
import copy
import hashlib
import importlib.util
import json
from pathlib import Path
from types import SimpleNamespace
import sys
import unittest
from unittest import mock

HERE=Path(__file__).resolve().parent
def load(name,path):
    spec=importlib.util.spec_from_file_location(name,path);value=importlib.util.module_from_spec(spec);sys.modules[name]=value;spec.loader.exec_module(value);return value
e=load('test_ref_fence_owner_entry',HERE/'owner_entry.py')
t=load('test_ref_fence_library_fixture',HERE/'test_ref_fence_adapter.py')

class Tests(unittest.TestCase):
    def setUp(self):
        self.traps=[mock.patch(name,side_effect=AssertionError('LIVE_EFFECT_FORBIDDEN')) for name in
            ['urllib.request.OpenerDirector.open','socket.socket','socket.create_connection','subprocess.Popen',
             'subprocess.run','subprocess.check_output','os.open','os.kill','os.system','sqlite3.connect','getpass.getpass']]
        for trap in self.traps:trap.start();self.addCleanup(trap.stop)
    def bundle_fixture(self):
        state=Path('/PUBLIC-SYNTHETIC-STATE');s=t.old.spec();q={'request_sha256':'1'*64}
        qraw=json.dumps(q).encode();praw=t.a.canonical(t.proof(s));hashes={'entry':'2'*64,'adapter':'3'*64,'source_manifest':'4'*64}
        extra={'schema':'BARK_REF_FENCE_OWNER_ENTRY_QUALIFICATION_V1','operation_id':s['operation_id'],'repository':t.b.app.REPO,
            'pr_number':s['pr_number'],'request_sha256':q['request_sha256'],'base_qualification_sha256':e.digest(qraw),
            'source_hashes':copy.deepcopy(hashes),'proof_sha256':e.digest(praw),'CONTROL_review':'PASS','security_review':'PASS',
            'negative_controls':'PASS','evidence':['SYNTHETIC_ONLY']}
        paths={str(state/'merge-qualifications'/(s['operation_id']+'.json')):qraw,
            str(state/'merge-qualifications'/(s['operation_id']+'.ref-fence.json')):json.dumps(extra).encode(),
            str(state/'merge-requests'/(s['operation_id']+'.ref-fence-proof.json')):praw}
        loads=[]
        def qualified(st,op,**kwargs):loads.append((st,op,kwargs));return s,q,t.old.hold(s),state/'merge-attempts'/str(s['pr_number'])
        app=SimpleNamespace(STATE=state,REPO=t.b.app.REPO,private_directory=lambda p:p,
            private_read=lambda p:paths[str(p)])
        base=SimpleNamespace(app=app,load_qualified=qualified,strict_json=json.loads)
        return base,s,extra,paths,hashes,loads
    def test_source_manifest_and_each_required_source_hash_are_checked(self):
        data={str(HERE/name): (HERE/name).read_bytes() for name in ('owner_entry.py','ref_fence_adapter.py')}
        manifest={'schema':'BARK_REF_FENCE_SYNC_MERGE_ADAPTER_SOURCE_V1','status':'SOURCE_PREPARED_NOT_INSTALLED_NOT_ADMITTED',
            'files':{name:{'sha256':e.digest(data[str(HERE/name)])} for name in ('owner_entry.py','ref_fence_adapter.py')}}
        data[str(HERE/'MANIFEST.json')]=json.dumps(manifest).encode()
        for name,pin in e.MODULES:data[str(e.SCRIPTS/(name+'.py'))]=(e.SCRIPTS/(name+'.py')).read_bytes()
        with mock.patch.object(e,'read_source',side_effect=lambda path:data[str(path)]):
            self.assertEqual(e.source_snapshot()['adapter'],e.ADAPTER_SHA)
            data[str(HERE/'owner_entry.py')]=b'SYNTHETIC_CHANGED'
            with self.assertRaises(ValueError):e.source_snapshot()
            data.pop(str(HERE/'MANIFEST.json'))
            with self.assertRaises(KeyError):e.source_snapshot()
    def test_real_fixed_source_loader_binds_only_pinned_bytes_without_cache(self):
        base,adapter=e.load_runtime()
        self.assertEqual(base.__file__,str(e.SCRIPTS/'bark_control_merge.py'))
        self.assertTrue(callable(adapter.merge_once));self.assertEqual(e.digest((HERE/'ref_fence_adapter.py').read_bytes()),e.ADAPTER_SHA)
    def test_bundle_uses_original_qualification_and_protected_extra_proof(self):
        base,s,extra,paths,hashes,loads=self.bundle_fixture()
        with mock.patch.object(e,'source_snapshot',return_value=hashes):
            value=e.load_bundle(base,t.a,s['operation_id'])
        self.assertEqual(value['extra'],extra);self.assertEqual(len(loads),1)
        self.assertIn('existing_admission_sha256',loads[0][2]);self.assertIsNone(loads[0][2]['existing_admission_sha256'])
    def test_missing_proof_extra_source_hash_or_past_attempt_refuses(self):
        for case in ('proof','extra','source_hash','past_attempt'):
            base,s,extra,paths,hashes,loads=self.bundle_fixture()
            if case in ('proof','extra'):
                suffix='.ref-fence-proof.json' if case=='proof' else '.ref-fence.json'
                paths.pop(next(k for k in paths if k.endswith(suffix)))
            elif case=='source_hash':
                extra['source_hashes']['entry']='5'*64
                paths[next(k for k in paths if k.endswith('.ref-fence.json'))]=json.dumps(extra).encode()
            else:base.load_qualified=mock.Mock(side_effect=ValueError('SYNTHETIC_PRIOR_PR_ATTEMPT'))
            with mock.patch.object(e,'source_snapshot',return_value=hashes),self.subTest(case=case),self.assertRaises((ValueError,KeyError)):
                e.load_bundle(base,t.a,s['operation_id'])
    def run_execute(self,change=None):
        s=t.old.spec();folder=Path('/PUBLIC-SYNTHETIC/attempts');writes=[];calls=[]
        bundle={'spec':s,'base_qualification':{'request_sha256':'1'*64},'folder':folder,'state':Path('/PUBLIC-SYNTHETIC'),
            'extra':{'proof_sha256':'2'*64},'extra_sha256':'3'*64,'proof_raw':b'SYNTHETIC','source_hashes':{'entry':'4'*64},'hold':{}}
        altered=copy.deepcopy(bundle);altered['proof_raw']=b'CHANGED'
        sequences=[bundle,bundle,bundle]
        if change=='prekey':sequences[1]=altered
        if change=='postkey':sequences[2]=altered
        app=SimpleNamespace(private_create=lambda p,raw:writes.append((str(p),raw)),
            hidden=lambda prompt:calls.append('hidden') or 'PUBLIC_DUMMY_PASSPHRASE',config=lambda value:value,
            private_read=lambda p:b'{}' if str(p).endswith('app.json') else b'PUBLIC_DUMMY_ENCRYPTED_BYTES',now=lambda:'SYNTHETIC_TIME')
        class Client:
            def __init__(self,s):self.token='PUBLIC_DUMMY_TOKEN';self.write_attempted=False;self.last_phase='SYNTHETIC';self.last_http_status=None
            def authenticate(self,*args):calls.append('authenticate')
        base=SimpleNamespace(app=app,MergeClient=Client,canonical=t.a.canonical,strict_json=json.loads)
        adapter=SimpleNamespace(merge_once=lambda *args,**kwargs:calls.append('merge') or {'V2_active':False})
        with mock.patch.object(e,'load_bundle',side_effect=sequences) as loadbundle, \
             mock.patch.object(e.sys,'stdin',SimpleNamespace(isatty=lambda:True)), \
             mock.patch.object(e.sys,'stdout',SimpleNamespace(isatty=lambda:True)), \
             mock.patch('builtins.input',return_value='MERGE PR21'),mock.patch('builtins.print'):
            if change:
                with self.assertRaises(ValueError):e.execute(base,adapter,s['operation_id'])
            else:e.execute(base,adapter,s['operation_id'])
        return writes,calls,loadbundle
    def test_prekey_drift_stops_without_admission_secret_or_authentication(self):
        writes,calls,_=self.run_execute('prekey');self.assertEqual(writes,[]);self.assertEqual(calls,[])
    def test_postkey_drift_preserves_admission_failure_and_never_merges(self):
        writes,calls,loads=self.run_execute('postkey')
        self.assertEqual(calls,['hidden','authenticate'])
        self.assertTrue(writes[0][0].endswith('.ADMITTED.json'));self.assertTrue(writes[-1][0].endswith('.FAILURE.json'))
        self.assertIsNotNone(loads.call_args.kwargs['existing_admission_sha256'])
        self.assertNotIn('PUBLIC_DUMMY_PASSPHRASE',str(writes))
    def test_success_calls_one_adapter_after_three_source_checks(self):
        writes,calls,loads=self.run_execute()
        self.assertEqual(calls,['hidden','authenticate','merge']);self.assertEqual(loads.call_count,3)
        self.assertEqual(len(writes),1);self.assertTrue(writes[0][0].endswith('.ADMITTED.json'))

if __name__=='__main__':unittest.main(verbosity=2)
