import contextlib,copy,datetime,hashlib,json,sys,tempfile,unittest
from pathlib import Path
from unittest.mock import patch,Mock
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'scripts'))
import bark_checkpoint_continuation as c
from test_bark_native_recovery_gate import prepare,task as gate_task
REPOSITORY=Path(__file__).resolve().parents[1]
PUBLIC_DOC=REPOSITORY/'docs/bark/workflow-v2'

def correction_register():
 # Complete synthetic contracts: admission tests must not reopen or inherit
 # reservation state from the authoritative, already completed pilot records.
 common={'objective':'Synthetic checkpoint admission test only','priority':'test',
  'human_owner':'Synthetic owner','approval_source':'Synthetic unit-test fixture',
  'dependencies':[],'verification':['Synthetic preflight only'],
  'integration_status':'synthetic','acceptance_evidence':[],
  'title':'Synthetic checkpoint fixture','acceptance_criteria':['Preserve fixture'],
  'review_path':'Synthetic test only','production_release':'not-authorized',
  'handoff_reference':{'location':'synthetic-only','manifest_sha256':'0'*64}}
 correction={**common,**gate_task(),'status':'Reserved',
  'specification':{'path':'synthetic-spec.md','sha256':c.r.gate.SPEC},
  'reservation_status':'ADMITTED_FINITE_MIGRATION_PILOT',
  'manual_owner_dispatch':'OWNER_CHECKPOINT_CORRECTION_LAUNCH_PENDING',
  'dependencies':['001'],'blockers':[]}
 dependency={**common,'id':'001','issue_url':'https://github.com/cffbarkman-oss/BLOOM/issues/16',
  'implementor':'WORKING 1','status':'Merged & Verified','base_commit':c.r.gate.BASE,
  'specification':{'path':'synthetic-dependency.md','sha256':'1'*64},
  'scope':['synthetic/completed-dependency/'],'risk':'LOW','ownership_epoch':1,
  'assignment_revision':1}
 return {'version':3,'tasks':[dependency,correction]}

@contextlib.contextmanager
def correction_fixture():
 with tempfile.TemporaryDirectory() as temp,contextlib.ExitStack() as stack:
  root=Path(temp).resolve();doc=root/'docs';(doc/'pilots').mkdir(parents=True);(doc/'tasks').mkdir()
  state=root/'private';state.mkdir(mode=0o700);folder=state/c.OP;folder.mkdir(mode=0o700)
  source=root/'source';fixture=source/'qualification/native-sonnet-recovery';fixture.parent.mkdir(parents=True)
  reg=correction_register();t=next(t for t in reg['tasks'] if t['id']=='002')
  before=prepare(fixture,t)
  frozen=doc/'pilots/TASK-002-CHECKPOINT-CORRECTION-TASKS.json';frozen.write_text(json.dumps(reg))
  export=doc/'tasks/CURRENT-TASK-EXPORT.json';export.write_text(json.dumps(reg))
  profile=root/'profile';profile.write_bytes((REPOSITORY/'tests/fixtures/task002-native-profile.json').read_bytes());context=root/'context';context.write_text('synthetic')
  work=root/'work';handoff=work/'migration/scripts/bark_handoff.py';handoff.parent.mkdir(parents=True)
  handoff.write_bytes((REPOSITORY/'scripts/bark_handoff.py').read_bytes())
  checkpoint_helper=work/'migration/scripts/bark_checkpoint_gate.py'
  checkpoint_helper.write_bytes(c.HELPER.read_bytes())
  assignment=doc/'pilots/assignment';assignment.write_text('synthetic')
  outcome=state/'phase1-existing-session-reconciliation-20261103/WATCHER-COMPLETE.json';outcome.parent.mkdir()
  outcome.write_text(json.dumps({'observed':{'37742':{'exit_code':0},'37865':{'exit_code':143}}}))
  claude=root/'native';claude.write_bytes(b'never executed');python=root/'python';python.write_bytes(b'never executed')
  bind=doc/'pilots/binding';qual=state/'QUALIFIED-CHECKPOINT-CORRECTION.json'
  pin=c.r.fixture.verify(fixture,t,1,expected_modes={n:0o644 for n in before})
  source_state={'head':c.r.gate.BASE,'worker_index_sha256':'index','shared_index_sha256':'shared','changed_paths':list(before)}
  b={'operation_id':c.OP,'nonce':'b'*32,'admission_valid_until':(datetime.datetime.now(datetime.timezone.utc)+datetime.timedelta(hours=1)).isoformat(),
    'task_sha256':c.r.digest(frozen.read_bytes()),'checkpoint_sha256':pin['checkpoint_sha256'],'preserved_fixture':pin,
    'original_tracked_pids':[37742,37864,37865],'source_before':source_state,'sha256':{},
    'claude_executable':{'path':str(claude),'sha256':c.r.file_digest(claude)},
    'python_executable':{'path':str(python),'sha256':c.r.file_digest(python)}}
  for key,p in {'task':frozen,'export':export,'assignment':assignment,'profile':profile,'context':context,
    'fixture_helper':Path(c.r.fixture.__file__),'wait_helper':c.r.HELPER,'common':Path(c.r.common.__file__),
    'handoff':handoff,'original_outcome':outcome}.items():b['sha256'][key]=c.r.digest(p.read_bytes())
  q={'verdict':'ACCEPT_EXACT_CHECKPOINT_GATE_CORRECTION_ONLY','dispatcher_sha256':c.r.digest(Path(c.__file__).read_bytes()),
    'parser_sha256':c.r.digest(Path(c.r.__file__).read_bytes()),'gate_sha256':c.r.digest(c.HELPER.read_bytes())}
  def rebind():
   bind.write_text(json.dumps(b));q['binding_sha256']=c.r.digest(bind.read_bytes());qual.write_text(json.dumps(q));qual.chmod(0o600)
  rebind()
  for key,value in {'FOLDER':folder,'QUAL':qual,'BIND':bind,'REG':frozen,'ASSIGNMENT':assignment,'HELPER':checkpoint_helper}.items():stack.enter_context(patch.object(c,key,value))
  for key,value in {'WORK':work,'STATE':state,'DOC':doc,'ROOT':source,'PROFILE':profile,'CONTEXT':context,'CLAUDE':claude,'PYTHON':python}.items():stack.enter_context(patch.object(c.r,key,value))
  stack.enter_context(patch.object(c.helper,'BIND',bind));stack.enter_context(patch.object(c.helper.g,'DOC',doc));stack.enter_context(patch.object(c.helper.g,'FIXTURE',fixture))
  stack.enter_context(patch.object(c.r,'stage',side_effect=lambda op:root/'submissions'/op))
  stack.enter_context(patch.object(c.r,'source_guard',return_value=source_state));table=stack.enter_context(patch.object(c.r,'process_table',return_value={}))
  spawn=stack.enter_context(patch.object(c.subprocess,'Popen'))
  yield {'fixture':fixture,'before':before,'folder':folder,'binding':b,'q':q,'rebind':rebind,'table':table,'profile':profile,'export':export,'source_state':source_state,'reg':reg,'frozen':frozen}
  spawn.assert_not_called()

class CheckpointCorrectionTests(unittest.TestCase):
 def test_synthetic_fixture_does_not_read_authoritative_task_export(self):
  original=c.r.load;live=PUBLIC_DOC/'tasks/CURRENT-TASK-EXPORT.json'
  def no_live_export(path):
   if Path(path)==live:raise AssertionError('Unit fixture read authoritative task export')
   return original(path)
  with patch.object(c.r,'load',side_effect=no_live_export),correction_fixture() as f:
   self.assertEqual(c.preflight()[2]['reservation_status'],'ADMITTED_FINITE_MIGRATION_PILOT')
   self.assertEqual(f['reg']['tasks'][0]['status'],'Merged & Verified')
 def test_rebound_completed_or_unadmitted_reservation_still_rejected(self):
  for reservation in ['COMPLETED_FINITE_MIGRATION_PILOT_PRESERVED','NOT_ADMITTED']:
   with self.subTest(reservation=reservation),correction_fixture() as f:
    next(t for t in f['reg']['tasks'] if t['id']=='002')['reservation_status']=reservation
    raw=json.dumps(f['reg']).encode();f['frozen'].write_bytes(raw);f['export'].write_bytes(raw)
    b=f['binding'];b['task_sha256']=c.r.digest(raw)
    b['sha256']['task']=b['sha256']['export']=c.r.digest(raw);f['rebind']()
    with self.assertRaisesRegex(ValueError,'No current correction reservation'):c.preflight()

 def test_executed_common_and_handoff_dependency_byte_drift_is_rejected(self):
  for name in ['common','handoff']:
   with self.subTest(target=name),correction_fixture():
    target=Path(c.r.common.__file__) if name=='common' else c.r.WORK/'migration/scripts/bark_handoff.py'
    original=c.r.raw
    with patch.object(c.r,'raw',side_effect=lambda path:b'changed dependency bytes' if Path(path)==target else original(path)):
     with self.assertRaisesRegex(ValueError,'Correction input changed'):c.preflight()
 def test_correction_ready_identity_accepts_only_fixed_operation_and_helper(self):
  with correction_fixture() as f:
   b=f['binding'];_,pin=c.helper.check(c.OP,b['nonce']);process=Mock(pid=100);process.poll.return_value=None
   table={100:{'pid':100,'ppid':1,'pgid':100,'stat':'S'},101:{'pid':101,'ppid':100,'pgid':101,'stat':'S'}}
   ready={'operation_id':c.OP,'nonce':b['nonce'],'phase':1,'gate_pid':101,'gate_pgid':101,
     'files':pin['files'],'checkpoint_sha256':pin['checkpoint_sha256']}
   import shlex
   command=shlex.join(['/reviewed/python','-B',str(c.HELPER),'--operation',c.OP,'--nonce',b['nonce']])
   with patch.object(c.r,'process_identity',return_value='synthetic'):
    self.assertEqual(c.r.ready_identity(ready,process,table,c.preflight()[2],b['nonce'],command,command,
      expected_operation=c.OP,expected_helper=c.HELPER)['operation_id'],c.OP)
    for op,helper in [('unapproved',c.HELPER),(c.OP,Path('/unapproved/helper'))]:
     with self.assertRaises(ValueError):c.r.ready_identity(ready,process,table,c.preflight()[2],b['nonce'],command,command,expected_operation=op,expected_helper=helper)
 def test_readonly_positive_preserves_checkpoint_and_all_original_files(self):
  with correction_fixture() as f:
   self.assertEqual(c.preflight()[2]['id'],'002')
   self.assertEqual({p.name:p.read_bytes() for p in f['fixture'].iterdir()},f['before'])
   self.assertEqual(list(f['folder'].iterdir()),[])
 def test_live_original_process_and_source_drift_block_before_launch(self):
  for case in ['process','source','bytes','mode']:
   with self.subTest(case=case),correction_fixture() as f:
    if case=='process':f['table'].return_value={37742:{'pid':37742}}
    elif case=='source':f['binding']['source_before']={};f['rebind']()
    elif case=='bytes':(f['fixture']/'payload.bin').write_bytes(b'wrong')
    else:(f['fixture']/'CHECKPOINT.json').chmod(0o600)
    with self.assertRaises(ValueError):c.preflight()
 def test_stale_or_duplicate_stage_contract_drift_and_profile_expansion_block(self):
  for case in ['stale','started','export','profile']:
   with self.subTest(case=case),correction_fixture() as f:
    if case=='stale':f['binding']['admission_valid_until']='2020-01-01T00:00:00+00:00';f['rebind']()
    elif case=='started':(f['folder']/'STARTED.json').write_text('preserved')
    elif case=='export':f['export'].write_text('{}')
    else:f['profile'].write_text('{}');f['binding']['sha256']['profile']=c.r.digest(f['profile'].read_bytes());f['rebind']()
    with self.assertRaises(ValueError):c.preflight()
