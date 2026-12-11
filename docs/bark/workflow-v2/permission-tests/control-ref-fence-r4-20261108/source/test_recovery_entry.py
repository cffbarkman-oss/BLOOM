"""Public in-memory tests only; no keys, private stores, processes or network."""
import contextlib
import copy
import hashlib
import io
import json
from pathlib import Path
import sys
import types
import unittest
from unittest import mock

HERE=Path(__file__).resolve().parent
raw=(HERE/'recovery_entry.py').read_bytes();r=types.ModuleType('recovery_under_test');r.__file__=str(HERE/'recovery_entry.py');exec(compile(raw,r.__file__,'exec'),r.__dict__)
def encode(v):return json.dumps(v,sort_keys=True,separators=(',',':')).encode()
def checked(ok,message):
 if not ok:raise ValueError(message)

class Tests(unittest.TestCase):
 def setUp(self):
  self.stack=contextlib.ExitStack();self.addCleanup(self.stack.close)
  for name in ['urllib.request.OpenerDirector.open','urllib.request.urlopen','socket.socket','socket.create_connection','subprocess.Popen','subprocess.run','subprocess.check_output','os.open','os.kill','os.system','sqlite3.connect','getpass.getpass']:
   self.stack.enter_context(mock.patch(name,side_effect=AssertionError('LIVE_EFFECT_FORBIDDEN')))
 def fixture(self):
  state=Path('/PUBLIC_RECOVERY_STATE');folder=state/'merge-attempts/24';calls=[];writes=[]
  old={**r.FIXED,'operation_id':r.OLD,'head_branch':'control/deepseek-auth-driver-source-20261108','publication_kind':'ordinary-single-parent','publication_operation':'deepseek-auth-driver-source-20261108','check_ids':[1,2,3,4,5,6],'version':1,'commit_title':'PUBLIC RECOVERY','commit_message':'PUBLIC FIXTURE ONLY'}
  spec={**old,'operation_id':r.NEW};data={};originals={key:b'PUBLIC_ORIGINAL_RECORD' for key in r.ORIGINAL_SHA}
  originals['merge-requests/'+r.OLD+'.json']=encode(old)
  originals['merge-attempts/24/'+r.OLD+'.ADMITTED.json']=encode({'operation_id':r.OLD,'request_sha256':r.digest(encode(old)),'owner_authorized_merge_and_prospective_hold':True})
  originals['merge-attempts/24/'+r.OLD+'.FAILURE.json']=encode({'operation_id':r.OLD,'merge_put_attempted':False,'automatic_retry_allowed':False,'error_class':'ValueError'})
  pins={key:r.digest(value) for key,value in originals.items()}
  for key,value in originals.items():data[str(state/key)]=value
  hashes={'entry':'1'*64,'adapter':'2'*64,'source_manifest':'3'*64,'recovery_entry':'4'*64}
  cfg=encode({'PUBLIC':'CONFIG'});hold=encode({'PUBLIC':'CURRENT_HOLD'});data[str(state/'app.json')]=cfg;data[str(state/'credentials/app-key.pkcs8.pem')]=b'PUBLIC_ENCRYPTED_TEST_BYTES'
  q={'version':1,'verdict':'ACCEPT_EXACT_ORDINARY_PUBLICATION_INTEGRATION_MERGE','request_sha256':r.digest(encode(spec)),'source_hashes':{'base':'5'*64},'CONTROL_review':'PASS','security_review':'PASS','negative_controls':'PASS','evidence':['PUBLIC'],'publication_request_sha256':'6'*64,'publication_started_sha256':'7'*64,'publication_complete_sha256':'8'*64,'writer_hold_sha256':r.digest(hold),'app_config_sha256':r.digest(cfg)}
  data[str(state/'merge-requests'/(r.NEW+'.json'))]=encode(spec);data[str(state/'merge-qualifications'/(r.NEW+'.json'))]=encode(q);data[str(state/'merge-holds'/(r.NEW+'.json'))]=hold
  proof=b'PUBLIC_CURRENT_PROOF';data[str(state/'merge-requests'/(r.NEW+'.ref-fence-proof.json'))]=proof
  extra={'schema':'BARK_REF_FENCE_OWNER_RECOVERY_QUALIFICATION_V1','operation_id':r.NEW,'repository':r.FIXED['repository'],'pr_number':24,'request_sha256':q['request_sha256'],'base_qualification_sha256':r.digest(encode(q)),'source_hashes':hashes,'proof_sha256':r.digest(proof),'CONTROL_review':'PASS','security_review':'PASS','negative_controls':'PASS','evidence':['PUBLIC_REVIEW'],'original_operation_id':r.OLD,'original_records_sha256':pins}
  data[str(state/'merge-qualifications'/(r.NEW+'.ref-fence.json'))]=encode(extra)
  files=[folder/(r.OLD+'.ADMITTED.json'),folder/(r.OLD+'.FAILURE.json')]
  def read(path):return data[str(path)]
  def create(path,raw):
   if str(path) in data:raise ValueError('NO_OVERWRITE')
   data[str(path)]=raw;writes.append((str(path),raw));files.append(path)
  app=types.SimpleNamespace(STATE=state,REPO=r.FIXED['repository'],private_read=read,private_directory=lambda p:p,private_create=create,require=checked,require_qualified_setup=lambda s:calls.append('setup'),now=lambda:'PUBLIC_TIME',hidden=lambda p:calls.append('hidden') or 'PUBLIC_DUMMY_PASSPHRASE',config=lambda v:v)
  class Client:
   def __init__(self,s):self.token='PUBLIC_DUMMY';self.write_attempted=False;self.last_phase='NOT_AUTHENTICATED';self.last_http_status=None
   def authenticate(self,*args):calls.append('auth')
  base=types.SimpleNamespace(app=app,publication=types.SimpleNamespace(operation=lambda op:op,qualified_extension=lambda s:calls.append('extension')),intent=lambda s:copy.deepcopy(s),strict_json=json.loads,source_hashes=lambda:{'base':'5'*64},exact_app_config=lambda c:calls.append('config'),validate_ordinary_publication=lambda *args:calls.append('publication'),writer_hold=lambda *args,**kw:calls.append('hold'),canonical=encode,MergeClient=Client,load_qualified=mock.Mock(side_effect=AssertionError('NORMAL_LOADER_FORBIDDEN')))
  adapter=types.SimpleNamespace(proof=lambda p,sha,s:checked(r.digest(p)==sha,'PROOF'),failure_details=lambda e:{'reason_class':'UNCLASSIFIED_GUARD_OR_TRANSPORT'},merge_once=mock.Mock(return_value={'V2_active':False}))
  self.stack.enter_context(mock.patch.dict(r.ORIGINAL_SHA,pins,clear=True));self.stack.enter_context(mock.patch.object(r,'recovery_source_snapshot',return_value=hashes));self.stack.enter_context(mock.patch.object(r.importlib.metadata,'version',return_value='50.0.2'))
  self.stack.enter_context(mock.patch.object(Path,'iterdir',lambda path:iter(files) if path==folder else (_ for _ in ()).throw(AssertionError('OTHER_DIRECTORY_FORBIDDEN'))))
  return types.SimpleNamespace(base=base,adapter=adapter,entry=object(),spec=spec,q=q,extra=extra,data=data,originals=originals,pins=pins,files=files,folder=folder,state=state,calls=calls,writes=writes)
 def load(self,f,**kw):return r.load_bundle(f.entry,f.base,f.adapter,r.NEW,**kw)
 def test_exact_originals_and_original_validation_calls_retained(self):
  f=self.fixture();b=self.load(f);self.assertEqual(b['original']['original_records_sha256'],f.pins);self.assertEqual(f.calls,['setup','extension','config','publication','hold']);f.base.load_qualified.assert_not_called()
 def test_each_changed_original_record_rejected(self):
  f=self.fixture()
  for key in f.originals:
   path=str(f.state/key);old=f.data[path];f.data[path]=old+b'X'
   with self.subTest(key=key),self.assertRaises(r.RecoveryGuard):self.load(f)
   f.data[path]=old
  self.assertFalse(f.writes)
 def test_true_put_flag_rejected_even_if_new_hash_were_supplied(self):
  f=self.fixture();key='merge-attempts/24/'+r.OLD+'.FAILURE.json';value=json.loads(f.data[str(f.state/key)]);value['merge_put_attempted']=True;f.data[str(f.state/key)]=encode(value);r.ORIGINAL_SHA[key]=r.digest(encode(value))
  with self.assertRaisesRegex(r.RecoveryGuard,'ORIGINAL_FAILURE_NOT_NO_PUT'):self.load(f)
 def test_extra_markers_and_other_recoveries_rejected(self):
  f=self.fixture()
  for suffix in ['STARTED.json','PUT-RESULT.json','COMPLETE.json','unexpected','other-recovery.FAILURE.json',r.NEW+'.ADMITTED.json']:
   extra=f.folder/(r.OLD+'.'+suffix);f.files.append(extra)
   with self.subTest(suffix=suffix),self.assertRaisesRegex(r.RecoveryGuard,'ATTEMPT_SET'):self.load(f)
   f.files.remove(extra)
 def test_exact_own_admission_permitted_only_post_auth(self):
  f=self.fixture();p=f.folder/(r.NEW+'.ADMITTED.json');f.files.append(p);f.data[str(p)]=b'PUBLIC_OWN_ADMISSION'
  with self.assertRaises(r.RecoveryGuard):self.load(f)
  self.assertEqual(self.load(f,existing_admission_sha256=r.digest(f.data[str(p)]))['spec'],f.spec)
  with self.assertRaisesRegex(r.RecoveryGuard,'OWN_ADMISSION_DRIFT'):self.load(f,existing_admission_sha256='0'*64)
 def test_other_recovery_attempt_record_blocks_post_auth(self):
  f=self.fixture();p=f.folder/(r.NEW+'.ADMITTED.json');f.files.extend([p,f.folder/(r.NEW+'.FAILURE.json')]);f.data[str(p)]=b'PUBLIC_OWN_ADMISSION'
  with self.assertRaisesRegex(r.RecoveryGuard,'ATTEMPT_SET'):self.load(f,existing_admission_sha256=r.digest(f.data[str(p)]))
 def test_all_critical_source_identity_axes_rejected(self):
  f=self.fixture();path=str(f.state/'merge-requests'/(r.NEW+'.json'));original=f.data[path]
  for key in r.SAME_FIELDS:
   s=copy.deepcopy(f.spec);s[key]=['OTHER'] if key=='check_ids' else 'OTHER';f.data[path]=encode(s)
   # Keep request qualification coherent so the source guard itself is exercised.
   q=copy.deepcopy(f.q);q['request_sha256']=r.digest(encode(s));f.data[str(f.state/'merge-qualifications'/(r.NEW+'.json'))]=encode(q)
   with self.subTest(field=key),self.assertRaises(r.RecoveryGuard):self.load(f)
  f.data[path]=original
 def test_original_operation_cannot_be_replayed(self):
  f=self.fixture()
  for op in [r.OLD,'pr24-other']:
   with self.subTest(op=op),self.assertRaisesRegex(r.RecoveryGuard,'RECOVERY_OPERATION'):r.load_recovery_qualified(f.base,f.state,op)
 def test_existing_qualification_guards_not_weakened(self):
  f=self.fixture();path=str(f.state/'merge-qualifications'/(r.NEW+'.json'))
  for key,value in [('source_hashes',{}),('CONTROL_review','FAIL'),('security_review','FAIL'),('negative_controls','FAIL'),('evidence',[]),('writer_hold_sha256','0'*64),('app_config_sha256','0'*64)]:
   q=copy.deepcopy(f.q);q[key]=value;f.data[path]=encode(q)
   with self.subTest(field=key),self.assertRaises(ValueError):self.load(f)
  f.data[path]=encode(f.q)
 def test_extra_recovery_scope_and_original_hash_binding_required(self):
  f=self.fixture();path=str(f.state/'merge-qualifications'/(r.NEW+'.ref-fence.json'))
  for key,value in [('schema','OTHER'),('original_operation_id','OTHER'),('original_records_sha256',{}),('source_hashes',{}),('proof_sha256','0'*64),('CONTROL_review','FAIL')]:
   e=copy.deepcopy(f.extra);e[key]=value;f.data[path]=encode(e)
   with self.subTest(field=key),self.assertRaises(ValueError):self.load(f)
 def run_entry(self,change=None):
  f=self.fixture();b=self.load(f);altered=copy.deepcopy(b);altered['proof_raw']=b'CHANGED';seq=[b,b,b]
  if change=='prekey':seq[1]=altered
  if change=='postkey':seq[2]=altered
  with mock.patch.object(r,'load_bundle',side_effect=seq),mock.patch.object(r.sys,'stdin',types.SimpleNamespace(isatty=lambda:True)),mock.patch.object(r.sys,'stdout',types.SimpleNamespace(isatty=lambda:True)),mock.patch('builtins.input',return_value='MERGE PR24'),mock.patch('builtins.print'):
   if change:
    with self.assertRaises(r.RecoveryGuard):r.execute(f.entry,f.base,f.adapter,r.NEW)
   else:r.execute(f.entry,f.base,f.adapter,r.NEW)
  return f
 def test_prekey_drift_has_zero_effects(self):
  f=self.run_entry('prekey');self.assertFalse(f.writes);self.assertNotIn('hidden',f.calls);f.adapter.merge_once.assert_not_called()
 def test_postkey_drift_preserves_admission_failure_without_merge(self):
  f=self.run_entry('postkey');self.assertEqual([Path(p).name for p,b in f.writes],[r.NEW+'.ADMITTED.json',r.NEW+'.FAILURE.json']);f.adapter.merge_once.assert_not_called();self.assertNotIn('PUBLIC_DUMMY_PASSPHRASE',str(f.writes))
 def test_success_calls_adapter_once_preserves_originals(self):
  f=self.run_entry();self.assertEqual(f.adapter.merge_once.call_count,1);self.assertIs(f.adapter.merge_once.call_args.kwargs['owner_authorized'],True)
  self.assertEqual([Path(p).name for p,b in f.writes],[r.NEW+'.ADMITTED.json'])
  self.assertTrue(all(f.data[str(f.state/key)]==value for key,value in f.originals.items()))
 def test_composed_recovery_entry_runs_real_adapter_once(self):
  # Exact recovery gate and real R4 adapter compose with only public in-memory I/O.
  f=self.fixture();path=HERE/'test_ref_fence_adapter.py';helper=types.ModuleType('public_composed_ref_fixture');helper.__file__=str(path);exec(compile(path.read_bytes(),str(path),'exec'),helper.__dict__)
  a=helper.a;b=helper.b;c=helper.Client();c.spec=copy.deepcopy(f.spec);c.path=b.paths(c.spec);c.override={'pr':helper.old.pr(c.spec)};c.override['pr']['mergeable_state']='blocked';c.last_phase='NOT_AUTHENTICATED';c.last_http_status=None;c.token='PUBLIC_DUMMY'
  c.authenticate=lambda *args:f.calls.append('auth')
  f.base.MergeClient=lambda s:c;f.base.BOT=b.BOT;f.base.PREFIX=b.PREFIX;f.base.app.REPO_ID=b.app.REPO_ID;f.base.pr_identity=b.pr_identity;f.base.payload=b.payload;f.base.writer_hold=b.writer_hold
  hold=helper.old.hold(f.spec);hold['owner_phrase']='MERGE PR24';hr=encode(hold);f.data[str(f.state/'merge-holds'/(r.NEW+'.json'))]=hr;f.q['writer_hold_sha256']=r.digest(hr);qr=encode(f.q);f.data[str(f.state/'merge-qualifications'/(r.NEW+'.json'))]=qr
  pr=encode(helper.proof(f.spec));f.data[str(f.state/'merge-requests'/(r.NEW+'.ref-fence-proof.json'))]=pr;extra=copy.deepcopy(f.extra);extra['base_qualification_sha256']=r.digest(qr);extra['proof_sha256']=r.digest(pr);f.data[str(f.state/'merge-qualifications'/(r.NEW+'.ref-fence.json'))]=encode(extra)
  with mock.patch.object(r.sys,'stdin',types.SimpleNamespace(isatty=lambda:True)),mock.patch.object(r.sys,'stdout',types.SimpleNamespace(isatty=lambda:True)),mock.patch('builtins.input',return_value='MERGE PR24'),mock.patch('builtins.print'):
   result=r.execute(f.entry,f.base,a,r.NEW)
  self.assertEqual(sum(method=='PUT' for method,path in c.calls),1);self.assertEqual(c.policy_calls,8)
  self.assertEqual([Path(path).name for path,raw in f.writes],[r.NEW+'.ADMITTED.json',r.NEW+'.STARTED.json',r.NEW+'.PUT-RESULT.json',r.NEW+'.COMPLETE.json'])
  self.assertFalse(result['V2_active']);self.assertFalse(result['writer_hold_released']);self.assertTrue(all(f.data[str(f.state/key)]==value for key,value in f.originals.items()))

 def test_failure_projection_never_includes_raw_error(self):
  f=self.fixture();secret='RAW_ERROR_WITH_PRIVATE_HEADER';v=r.safe_failure(f.adapter,ValueError(secret),'LOAD',None);self.assertNotIn(secret,str(v));self.assertEqual(v['reason_class'],'UNCLASSIFIED_GUARD_OR_TRANSPORT')
  v=r.safe_failure(f.adapter,r.RecoveryGuard('ATTEMPT_SET'),'LOAD',None);self.assertEqual(v['reason_class'],'ATTEMPT_SET')

if __name__=='__main__':unittest.main(verbosity=2)
