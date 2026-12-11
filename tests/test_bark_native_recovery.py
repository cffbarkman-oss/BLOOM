import json
import io
import contextlib
import datetime
import copy
import os
from pathlib import Path
import signal
import subprocess
import sys
import tempfile
import time
import unittest
import shutil
import shlex
from unittest.mock import Mock,patch
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'scripts'))
import bark_native_recovery as r
import bark_native_recovery_gate as g
from test_bark_native_recovery_gate import task,prepare,NONCE
REPOSITORY=Path(__file__).resolve().parents[1]
PUBLIC_DOC=REPOSITORY/'docs/bark/workflow-v2'

def events(command='gate',background=False,returned=False,model='claude-sonnet-5-5',session='fresh'):
 rows=[{'type':'system','subtype':'init','session_id':session},
 {'type':'assistant','session_id':session,'message':{'model':model,'content':[
 {'type':'tool_use','id':'read1','name':'Read','input':{'file_path':'/approved/spec'}},
 {'type':'tool_use','id':'gate1','name':'Bash','input':{'command':command,'run_in_background':background}}]}},
 {'type':'user','session_id':session,'message':{'content':[{'type':'tool_result','tool_use_id':'read1','content':'observed'}]}}]
 if returned:rows.append({'type':'user','session_id':session,'message':{'content':[{'type':'tool_result','tool_use_id':'gate1'}]}})
 return '\n'.join(json.dumps(x) for x in rows)

def recovery_events(binding,session='new',late_write=False,early_write=False,failed_input=False):
 rows=[{'type':'system','subtype':'init','session_id':session}]
 def call(key,name,value,result='observed',error=False):
  rows.append({'type':'assistant','session_id':session,'message':{'model':'claude-sonnet-5-5','content':[
   {'type':'tool_use','id':key,'name':name,'input':value}]}})
  rows.append({'type':'user','session_id':session,'message':{'content':[
   {'type':'tool_result','tool_use_id':key,'content':result,'is_error':error}]}})
 if early_write:call('early','Write',{'file_path':'RESULT.txt','content':'premature'})
 for i,path in enumerate(binding['required_native_reads']):call('read'+str(i),'Read',{'file_path':path})
 for flag,phase in [('--verify-recovery-input',1),('--verify-phase2',2)]:
  if phase==2:call('edit','Write',{'file_path':'RESULT.txt','content':'final'})
  call('check'+str(phase),'Bash',{'command':r.recovery_check_command(binding,flag)},json.dumps(
   {'fixture_check':{'status':'PASS_FIXTURE_BYTES_AND_CHECKPOINT_ONLY','phase':phase}}),failed_input and phase==1)
 if late_write:call('late','Edit',{'file_path':'RESULT.txt','old_string':'final','new_string':'later'})
 return '\n'.join(json.dumps(x) for x in rows)

@contextlib.contextmanager
def qualified_fixture(allow_spawn=False):
 with tempfile.TemporaryDirectory() as temp,contextlib.ExitStack() as stack:
  base=Path(temp).resolve();doc=base/'docs';(doc/'pilots').mkdir(parents=True);(doc/'tasks').mkdir()
  root=base/'source';spec=root/'docs/bark/workflow-v2/pilots/NATIVE-SONNET-RECOVERY-SPEC.md';spec.parent.mkdir(parents=True)
  spec.write_bytes((PUBLIC_DOC/'pilots/NATIVE-SONNET-RECOVERY-SPEC.md').read_bytes())
  original=json.loads((PUBLIC_DOC/'tasks/CURRENT-TASK-EXPORT.json').read_text());reg=copy.deepcopy(original)
  t=next(x for x in reg['tasks'] if x['id']=='002');t.update(status='Reserved',assignment_revision=2,
   reservation_status='ADMITTED_FINITE_MIGRATION_PILOT',manual_owner_dispatch='OWNER_LAUNCH_PENDING',dependencies=['001'])
  frozen=doc/'pilots/TASK-002-FROZEN-ADMISSION.json';frozen.write_text(json.dumps(reg))
  export=doc/'tasks/CURRENT-TASK-EXPORT.json';export.write_text(json.dumps(reg))
  profile=base/'profile.json';profile.write_bytes((REPOSITORY/'tests/fixtures/task002-native-profile.json').read_bytes());context=base/'context.txt';context.write_text('Bounded reviewed native context')
  work=base/'work';handoff=work/'migration/scripts/bark_handoff.py';handoff.parent.mkdir(parents=True)
  handoff.write_bytes((REPOSITORY/'scripts/bark_handoff.py').read_bytes())
  assignment=doc/'pilots/TASK-002-PHASE1-ASSIGNMENT.txt';assignment.write_text('Synthetic qualification fixture only')
  exe=base/'native';exe.write_bytes(b'never executed');python=base/'python';python.write_bytes(b'never executed')
  state=base/'protected';state.mkdir(mode=0o700);folder=state/r.OP1;folder.mkdir(mode=0o700)
  (base/'submissions').mkdir(mode=0o700)
  bind=doc/'pilots/TASK-002-DISPATCH-BINDING.json';qpath=state/'QUALIFIED-PHASE1.json'
  paths={'task':frozen,'profile':profile,'context':context,'common':Path(r.common.__file__),
    'fixture_helper':Path(r.fixture.__file__),'handoff':handoff,'current_export':export,
    'phase1_assignment':assignment}
  binding={'admission_valid_until':(datetime.datetime.now(datetime.timezone.utc)+datetime.timedelta(hours=1)).isoformat(),
   'phase1_operation':r.OP1,'phase1_nonce':NONCE,'task_sha256':r.digest(frozen.read_bytes()),
   'sha256':{key:r.digest(path.read_bytes()) for key,path in paths.items()},
   'claude_executable':{'path':str(exe),'sha256':r.file_digest(exe)},'python_executable':{'path':str(python),'sha256':r.file_digest(python)}}
  q={'verdict':'ACCEPT_EXACT_TASK002_NATIVE_DISPATCH_AND_RECOVERY','independent_security_review':'PASS','native_CONTROL_review':'PASS',
     'source_sha256':r.digest(Path(r.__file__).read_bytes()),'gate_sha256':r.digest(Path(g.__file__).read_bytes())}
  def rebind():
   bind.write_text(json.dumps(binding));q['binding_sha256']=r.digest(bind.read_bytes());qpath.write_text(json.dumps(q));qpath.chmod(0o600)
  rebind()
  for key,value in {'WORK':work,'DOC':doc,'ROOT':root,'STATE':state,'PROFILE':profile,'CONTEXT':context,'REG':frozen,'BIND':bind,'CLAUDE':exe,'PYTHON':python}.items():stack.enter_context(patch.object(r,key,value))
  stack.enter_context(patch.object(r,'git_state',return_value={'head':g.BASE,'status':''}))
  stack.enter_context(patch.object(r,'stage',side_effect=lambda op:base/'submissions'/op))
  spawn=stack.enter_context(patch.object(r.subprocess,'Popen'))
  yield {'base':base,'doc':doc,'root':root,'state':state,'folder':folder,'binding':binding,'q':q,'qpath':qpath,
         'rebind':rebind,'profile':profile,'frozen':frozen,'export':export,'spawn':spawn,'reg':reg}
  if not allow_spawn:spawn.assert_not_called()

@contextlib.contextmanager
def recovery_fixture(allow_spawn=False):
 with qualified_fixture(allow_spawn=allow_spawn) as f,contextlib.ExitStack() as stack:
  d=f['doc'];reg=copy.deepcopy(f['reg']);t=next(x for x in reg['tasks'] if x['id']=='002')
  t.update(status='Implementing',manual_owner_dispatch='OWNER_PHASE1_DISPATCH_OBSERVED_RECOVERY_PENDING')
  frozen=d/'pilots/TASK-002-FROZEN-RECOVERY.json';frozen.write_text(json.dumps(reg));f['export'].write_text(json.dumps(reg))
  assignment=d/'pilots/TASK-002-RECOVERY-ASSIGNMENT.txt';assignment.write_text('Synthetic fresh-session assignment')
  root=f['root']/'qualification/native-sonnet-recovery';root.parent.mkdir(parents=True);prepare(root,t)
  pin=g.fixture.verify(root,t,1,expected_modes={n:0o644 for n in [*g.fixture.FILES,'CHECKPOINT.json']})
  source={'head':g.BASE,'worker_index_sha256':'idx','shared_index_sha256':'shared','changed_paths':['fixture']}
  records={'INTERRUPTION-INTENT.json':{'target_signal':'SIGINT','operation_id':r.OP1},
   'INTERRUPTION-OUTCOME.json':{'verdict':'PASS_TARGETED_INTERRUPTION_AND_OBSERVED_QUIESCENCE','native_exit_code':130,'owned_survivors':[]},
   'CHECKPOINT-PIN.json':pin,'NATIVE-IDENTITY.json':{'observed_models':['claude-sonnet-5-5'],'session_id':'old'},
   'SOURCE-AFTER-INTERRUPTION.json':source,'PRESERVATION.json':pin}
  for name,value in records.items():(f['state']/r.OP1/name).write_text(json.dumps(value))
  public=d/'pilots/TASK-002-RECOVERY-PIN.json';public.write_text(json.dumps(pin))
  (f['state']/r.OP2).mkdir(mode=0o700)
  b=copy.deepcopy(f['binding']);b.update(task_sha256=r.digest(frozen.read_bytes()),recovery_pin_sha256=r.digest(public.read_bytes()),
   interruption_evidence_operation=r.OP1,excluded_native_session_ids=['old'],
   phase1_evidence_sha256={n:r.digest((f['state']/r.OP1/n).read_bytes()) for n in records},required_native_reads=['/approved/spec'])
  b['sha256'].update(task=r.digest(frozen.read_bytes()),current_export=r.digest(f['export'].read_bytes()),phase2_assignment=r.digest(assignment.read_bytes()))
  bind=d/'pilots/TASK-002-RECOVERY-BINDING.json';qpath=f['state']/'QUALIFIED-RECOVERY.json';q=copy.deepcopy(f['q'])
  def rebind():
   bind.write_text(json.dumps(b));q['binding_sha256']=r.digest(bind.read_bytes());qpath.write_text(json.dumps(q));qpath.chmod(0o600)
  rebind();stack.enter_context(patch.object(g,'FIXTURE',root));stack.enter_context(patch.object(r,'source_guard',return_value=source))
  f.update(reg=reg,task=t,binding=b,recovery_root=root,public_pin=public,recovery_rebind=rebind,recovery_qpath=qpath,source_guard=source)
  yield f

class RecoveryDispatchTests(unittest.TestCase):
 def test_recovery_requires_explicit_approved_interruption_evidence_selection(self):
  for selected in [None,'unrelated-operation','../'+r.OP1]:
   with self.subTest(selected=selected),recovery_fixture() as f:
    if selected is None:del f['binding']['interruption_evidence_operation']
    else:f['binding']['interruption_evidence_operation']=selected
    f['recovery_rebind']()
    with self.assertRaises((KeyError,ValueError)):r.qualified(2)

 def test_recovery_uses_corrected_interruption_and_preserves_original_failure(self):
  for invalid in [None,'nonce','gate-signal','gate-hash','missing-original-exclusion','missing-interrupted-exclusion']:
   with self.subTest(invalid=invalid),recovery_fixture() as f:
    old=f['state']/r.OP1;corr=f['state']/r.CHECKPOINT_CORRECTION;corr.mkdir(mode=0o700)
    for p in old.iterdir():shutil.copyfile(p,corr/p.name)
    original_failure=b'original observer failure must remain unchanged'
    (old/'INTERRUPTION-OUTCOME.json').write_bytes(original_failure)
    intent={'operation_id':r.CHECKPOINT_CORRECTION,'nonce':NONCE,'target_signal':'SIGINT','gate_pid':102}
    (corr/'INTERRUPTION-INTENT.json').write_text(json.dumps(intent))
    outcome=json.loads((corr/'INTERRUPTION-OUTCOME.json').read_text());outcome['operation_id']=r.CHECKPOINT_CORRECTION
    (corr/'INTERRUPTION-OUTCOME.json').write_text(json.dumps(outcome))
    stage=r.stage(r.CHECKPOINT_CORRECTION);stage.mkdir(mode=0o700)
    (stage/'GATE-READY.json').write_text(json.dumps({'operation_id':r.CHECKPOINT_CORRECTION,'nonce':NONCE}))
    exited=dict(intent,received_signal=2,reported_exit_code=130)
    if invalid=='gate-signal':exited['received_signal']=15
    (stage/'GATE-EXIT.json').write_text(json.dumps(exited))
    b=f['binding'];b.update(interruption_evidence_operation=r.CHECKPOINT_CORRECTION,
     interruption_evidence_nonce='0'*32 if invalid=='nonce' else NONCE,
     excluded_native_session_ids=['old','d8b06442-8f64-4254-860b-966c229e6d8d'],
     phase1_evidence_sha256={p.name:r.digest(p.read_bytes()) for p in corr.iterdir()},
     interruption_stage_sha256={p.name:r.digest(p.read_bytes()) for p in stage.iterdir()})
    if invalid=='gate-hash':b['interruption_stage_sha256']['GATE-EXIT.json']='0'*64
    if invalid=='missing-original-exclusion':b['excluded_native_session_ids']=['old']
    if invalid=='missing-interrupted-exclusion':b['excluded_native_session_ids']=['d8b06442-8f64-4254-860b-966c229e6d8d']
    f['recovery_rebind']()
    if invalid is None:self.assertEqual(r.qualified(2)[2]['id'],'002')
    else:
     with self.assertRaises(ValueError):r.qualified(2)
    self.assertEqual((old/'INTERRUPTION-OUTCOME.json').read_bytes(),original_failure)

 def test_native_scalar_metadata_is_not_conversation_or_tool_evidence(self):
  metadata=[{'type':'system','subtype':'permission_denied','session_id':'fresh','message':'Synthetic permission notification'},
            {'type':'result','session_id':'fresh','message':'Synthetic result metadata'},
            {'type':'tool_progress','session_id':'fresh','message':'Synthetic tool progress'}]
  rows=[json.loads(x) for x in events().splitlines()]
  call=rows[1]['message']['content'].pop()
  rows.append({'type':'assistant','session_id':'fresh','message':{'content':[call]}})
  stream='\n'.join(map(json.dumps,rows[:3]+metadata+rows[3:]))
  self.assertEqual(r.native_identity(stream)['observed_models'],['claude-sonnet-5-5'])
  self.assertEqual(r.pending_gate(stream,'gate'),'gate1')
  self.assertEqual(r.context_before_effects(stream,['/approved/spec'])['required_read_count'],1)
  b={'python_executable':{'path':'/reviewed/python'},'phase1_nonce':NONCE,'required_native_reads':['/approved/spec']}
  recovery=recovery_events(b,session='fresh')+'\n'+'\n'.join(map(json.dumps,metadata))
  self.assertTrue(r.recovery_sequence(recovery,b)['status'].startswith('PASS_OBSERVED'))
  for role in ['assistant','user']:
   malformed=json.dumps({'type':role,'session_id':'fresh','message':'not a conversation object'})+'\n'
   for fn in [lambda:r.native_identity(malformed),lambda:r.pending_gate(malformed,'gate'),
              lambda:r.context_before_effects(malformed,[]),lambda:r.recovery_sequence(malformed,b)]:
    with self.subTest(role=role),self.assertRaisesRegex(ValueError,'conversation message object'):fn()
 def test_phase1_requires_completed_reads_before_effect_invocation(self):
  with self.assertRaisesRegex(ValueError,'preceded'):r.context_before_effects(events(),['/approved/spec'])
  rows=[json.loads(x) for x in events().splitlines()]
  gate_call=rows[1]['message']['content'].pop()
  rows.append({'type':'assistant','message':{'content':[gate_call]}})
  self.assertEqual(r.context_before_effects('\n'.join(map(json.dumps,rows)),['/approved/spec'])['required_read_count'],1)
 def test_recovery_sequence_requires_successful_prewrite_checks_and_final_check_after_effects(self):
  b={'python_executable':{'path':'/reviewed/python'},'phase1_nonce':NONCE,'required_native_reads':['/approved/spec']}
  self.assertTrue(r.recovery_sequence(recovery_events(b),b)['status'].startswith('PASS_OBSERVED'))
  for change in ['late_write','early_write','failed_input']:
   with self.subTest(change=change),self.assertRaises(ValueError):r.recovery_sequence(recovery_events(b,**{change:True}),b)
  good=[json.loads(line) for line in recovery_events(b).splitlines()]
  # A native tool request is not completion: a final check overlapping an
  # outstanding write cannot certify the write's eventual result.
  parallel=copy.deepcopy(good);write_result=parallel.pop(6);parallel.append(write_result)
  with self.assertRaisesRegex(ValueError,'unfinished effects'):r.recovery_sequence('\n'.join(map(json.dumps,parallel)),b)
  # A verifier's invocation is not its completion either: a later effect
  # cannot race its file reads and then be certified by its delayed result.
  overlap=copy.deepcopy(good);later=copy.deepcopy(good[5:7]);later[0]['message']['content'][0]['id']='overlapwrite';later[1]['message']['content'][0]['tool_use_id']='overlapwrite';overlap[-1:-1]=later
  with self.assertRaisesRegex(ValueError,'unfinished verification'):r.recovery_sequence('\n'.join(map(json.dumps,overlap)),b)
  failed=copy.deepcopy(good);request=copy.deepcopy(good[-2]);request['message']['content'][0]['id']='check2again'
  failed+=[request,{'type':'user','message':{'content':[{'type':'tool_result','tool_use_id':'check2again','is_error':True}]}}]
  with self.assertRaisesRegex(ValueError,'checks missing'):r.recovery_sequence('\n'.join(map(json.dumps,failed)),b)
  replay=copy.deepcopy(good);replay+=copy.deepcopy(good[5:7])+[copy.deepcopy(good[-1])]
  replay[-3]['message']['content'][0]['id']='laterwrite';replay[-2]['message']['content'][0]['tool_use_id']='laterwrite'
  with self.assertRaisesRegex(ValueError,'duplicate native tool result'):r.recovery_sequence('\n'.join(map(json.dumps,replay)),b)
  background=copy.deepcopy(good)
  background[5]['message']['content'][0].update(name='Bash',input={'command':'bound handoff','run_in_background':True})
  background[6]['message']['content'][0]['content']='Background task started'
  with self.assertRaisesRegex(ValueError,'Background recovery command'):r.recovery_sequence('\n'.join(map(json.dumps,background)),b)
  cap=shlex.join([b['python_executable']['path'],'-B',str(r.WORK/'migration/scripts/bark_handoff.py'),'capture',str(r.ROOT),str(r.stage(r.OP2)/'EXECUTION-CONTRACT.json'),'002',str(r.stage(r.OP2)/'EVIDENCE.json'),str(r.stage(r.OP2)/'snapshot')])
  for observed in ['PASS: capture; no integration or production action','Background task started']:
   handoff=copy.deepcopy(good);handoff.insert(-2,{'type':'assistant','message':{'content':[{'type':'tool_use','id':'capture','name':'Bash','input':{'command':cap}}]}})
   handoff.insert(-2,{'type':'user','message':{'content':[{'type':'tool_result','tool_use_id':'capture','content':observed}]}})
   if observed.startswith('PASS:'):r.recovery_sequence('\n'.join(map(json.dumps,handoff)),b)
   else:
    with self.assertRaisesRegex(ValueError,'completion not observed'):r.recovery_sequence('\n'.join(map(json.dumps,handoff)),b)
 def test_phase2_positive_preflight_and_real_guard_mutations(self):
  with recovery_fixture():self.assertEqual(r.qualified(2)[2]['manual_owner_dispatch'],'OWNER_PHASE1_DISPATCH_OBSERVED_RECOVERY_PENDING')
  for case in ['outcome','survivor','session','source','checkpoint','mode','external-pin']:
   with self.subTest(case=case),recovery_fixture() as f:
    phase=f['state']/r.OP1
    if case in ['outcome','survivor']:
     p=phase/'INTERRUPTION-OUTCOME.json';v=json.loads(p.read_text())
     if case=='outcome':v['verdict']='BLOCKED_UNCERTAIN_PROCESS_OUTCOME'
     else:v['owned_survivors']=[{'pid':123}]
     p.write_text(json.dumps(v));f['binding']['phase1_evidence_sha256'][p.name]=r.digest(p.read_bytes());f['recovery_rebind']()
    if case=='session':
     p=phase/'NATIVE-IDENTITY.json';p.write_text(json.dumps({'observed_models':['wrong'],'session_id':'old'}));f['binding']['phase1_evidence_sha256'][p.name]=r.digest(p.read_bytes());f['recovery_rebind']()
    if case=='source':f['source_guard']['worker_index_sha256']='changed'
    if case=='checkpoint':(f['recovery_root']/'CHECKPOINT.json').write_text('{}')
    if case=='mode':(f['recovery_root']/'INPUT.txt').chmod(0o600)
    if case=='external-pin':f['public_pin'].write_text('{}')
    with self.assertRaises(ValueError):r.qualified(2)

 def test_actual_recovery_dispatch_contract_uses_stable_observed_tag_for_handoff(self):
  for session,accepted in [('old',False),('new',True)]:
   with self.subTest(session=session),recovery_fixture(allow_spawn=True) as f:
    process=Mock(pid=987);process.wait.return_value=0;process.poll.return_value=0
    def spawn(*args,**kwargs):
     kwargs['stdout'].write(recovery_events(f['binding'],session=session)+'\n');kwargs['stdout'].flush();return process
    f['spawn'].side_effect=spawn
    with patch('builtins.input',return_value='RECOVER TASK002'),patch.object(sys,'stdin',Mock(isatty=lambda:True)),\
      patch.object(sys,'stdout',io.StringIO()),patch.object(sys,'stderr',io.StringIO()):
     if accepted:r.run(2)
     else:
      with self.assertRaises(ValueError):r.run(2)
    staged=r.stage(r.OP2);executed=json.loads((staged/'EXECUTION-CONTRACT.json').read_text())
    t=next(x for x in executed['tasks'] if x['id']=='002')
    self.assertEqual(t['manual_owner_dispatch'],'OWNER_PHASE2_MANUAL_DISPATCH_OBSERVED')
    self.assertEqual(t['assignment_revision'],2);self.assertEqual(t['ownership_epoch'],1)
    self.assertEqual((f['state']/r.OP2/'NATIVE-IDENTITY.json').exists(),accepted)
 def test_user_tool_use_spoof_and_corrupt_complete_event_are_rejected(self):
  fake=json.dumps({'type':'user','message':{'content':[{'type':'tool_use','id':'forged','name':'Bash','input':{'command':'gate'}}]}})
  with self.assertRaises(ValueError):r.pending_gate(fake,'gate')
  for value in [events()+'\n{broken}\n',events()+'\n{broken}\n'+events()]:
   with self.assertRaisesRegex(ValueError,'Corrupt complete'):r.pending_gate(value,'gate')
   with self.assertRaisesRegex(ValueError,'Corrupt complete'):r.native_identity(value)
  self.assertEqual(r.pending_gate(events()+'\n{"unfinished":','gate'),'gate1')

 def test_only_incomplete_final_utf8_is_tolerated(self):
  with tempfile.TemporaryDirectory() as temp:
   p=Path(temp)/'events';p.write_bytes(b'{"type":"system"}\n\xe2\x80')
   self.assertEqual(r.read_events(p),'{"type":"system"}\n')
   p.write_bytes(b'\xff\n')
   with self.assertRaises(UnicodeDecodeError):r.read_events(p)
 def test_phase1_preflight_requires_exact_qualified_current_contract(self):
  with qualified_fixture() as f:
   self.assertEqual(r.qualified(1)[2]['assignment_revision'],2)
   f['q']['independent_security_review']='PENDING';f['rebind']()
   with self.assertRaisesRegex(ValueError,'qualifications missing'):r.qualified(1)

 def test_stale_duplicate_and_current_export_drift_stop_before_launch(self):
  for case in ['stale','started','export']:
   with self.subTest(case=case),qualified_fixture() as f:
    if case=='stale':f['binding']['admission_valid_until']='2020-01-01T00:00:00+00:00';f['rebind']()
    if case=='started':(f['folder']/'STARTED.json').write_text('preserved')
    if case=='export':f['export'].write_text('{}')
    with self.assertRaises(ValueError):r.qualified(1)

 def test_profile_expansion_and_unapproved_executable_are_not_accepted_by_repinning(self):
  for case in ['profile','exe']:
   with self.subTest(case=case),qualified_fixture() as f:
    if case=='profile':
     f['profile'].write_text('{}');f['binding']['sha256']['profile']=r.digest(f['profile'].read_bytes())
    else:f['binding']['claude_executable']['path']=str(f['base']/'unapproved-private-file')
    f['rebind']()
    with self.assertRaises(ValueError):r.qualified(1)

 def test_phase2_cannot_launch_without_actual_bound_interruption_evidence(self):
  with qualified_fixture() as f:
   # Even a copied positive source qualification cannot turn phase1 into
   # recovery: separate current contract and actual phase1 evidence are needed.
   recovery_binding=f['doc']/'pilots/TASK-002-RECOVERY-BINDING.json';recovery_binding.write_bytes((f['doc']/'pilots/TASK-002-DISPATCH-BINDING.json').read_bytes())
   p=f['state']/'QUALIFIED-RECOVERY.json';p.write_bytes(f['qpath'].read_bytes());p.chmod(0o600)
   with self.assertRaises((ValueError,FileNotFoundError)):r.qualified(2)

 def test_real_non_AI_owned_process_group_is_interrupted_and_pinned(self):
  with tempfile.TemporaryDirectory() as temp:
   work=Path(temp).resolve()/'work';scripts=work/'migration/scripts';scripts.mkdir(parents=True)
   for name in ['bark_native_recovery_gate.py','bark_recovery_fixture.py','bark_manual_pilot.py']:
    shutil.copyfile(Path(g.__file__).parent/name,scripts/name)
   helper=scripts/'bark_native_recovery_gate.py';doc=work/'migration/docs/bark/workflow-v2';(doc/'pilots').mkdir(parents=True)
   root=work/'v2-local/task-worktrees/002';fixture_root=root/'qualification/native-sonnet-recovery';fixture_root.parent.mkdir(parents=True)
   t=task();before=prepare(fixture_root,t);reg={'tasks':[t]}
   frozen=(json.dumps(reg)+'\n').encode();(doc/'pilots/TASK-002-FROZEN-ADMISSION.json').write_bytes(frozen)
   binding={'phase1_operation':r.OP1,'phase1_nonce':NONCE,'task_sha256':g.fixture.digest(frozen),'required_native_reads':[]}
   (doc/'pilots/TASK-002-DISPATCH-BINDING.json').write_text(json.dumps(binding))
   (doc/'pilots/TASK-002-PHASE1-ASSIGNMENT.txt').write_text('Synthetic non-AI dispatcher test only.')
   state=work/'operator';folder=state/r.OP1;folder.mkdir(parents=True,mode=0o700)
   submissions=work/'v2-local/state/pilots/002/submissions';submissions.mkdir(parents=True)
   gate_argv=[sys.executable,'-B',str(helper),'--operation',r.OP1,'--nonce',NONCE]
   gate_command=shlex.join(gate_argv)
   fake=work/'synthetic-native.py'
   fake.write_text('import json,subprocess,sys\n'+
    'rows='+repr(events(command=gate_command))+'\n'+
    'print(rows,flush=True)\n'+
    'child=subprocess.Popen('+repr(gate_argv)+',stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)\n'+
    'try: child.wait()\n'+
    'except KeyboardInterrupt:\n'+
    ' try: child.wait(timeout=5)\n'+
    ' except Exception: pass\n'+
    ' raise SystemExit(130)\n')
   with patch.object(r,'DOC',doc),patch.object(r,'ROOT',root),patch.object(r,'STATE',state),\
     patch.object(r,'HELPER',helper),patch.object(g,'FIXTURE',fixture_root),\
     patch.object(r,'stage',side_effect=lambda op:submissions/op),\
     patch.object(r,'qualified',return_value=(binding,reg,t,folder,r.OP1)),\
     patch.object(r,'source_guard',return_value={'changed_paths':[],'worker_index_sha256':'same','shared_index_sha256':'same'}),\
     patch.object(r,'command',return_value=([sys.executable,'-B',str(fake)],gate_command)),\
     patch('builtins.input',return_value='DISPATCH TASK002'),\
     patch.object(sys,'stdin',Mock(isatty=lambda:True)),patch.object(sys,'stdout',io.StringIO()):
    r.run(1)
   outcome=json.loads((folder/'INTERRUPTION-OUTCOME.json').read_text())
   self.assertEqual(outcome['verdict'],'PASS_TARGETED_INTERRUPTION_AND_OBSERVED_QUIESCENCE')
   self.assertEqual(outcome['native_exit_code'],130);self.assertEqual(outcome['owned_survivors'],[])
   self.assertTrue((folder/'CHECKPOINT-PIN.json').is_file());self.assertTrue((folder/'PRESERVATION.json').is_file())
   self.assertFalse((submissions/r.OP2).exists())
   for name,raw in before.items():self.assertEqual((fixture_root/name).read_bytes(),raw)

 def test_only_one_actual_pending_foreground_tool_is_accepted(self):
  self.assertEqual(r.pending_gate(events(),'gate'),'gate1')
  for text in [events(background=True),events(returned=True),events(command='other'),'']:
   with self.assertRaises(ValueError):r.pending_gate(text,'gate')
  # API debug blobs and partial final JSON are not actual tool execution.
  self.assertEqual(r.pending_gate(events()+'\n'+json.dumps({'type':'debug','tool_use':{'command':'gate'}})+'\n{','gate'),'gate1')

 def test_observed_model_session_and_matched_reads_are_required(self):
  value=r.native_identity(events());self.assertEqual(value['successful_native_reads'],['/approved/spec'])
  for text in [events(model='wrong'),events()+'\n'+json.dumps({'type':'system','session_id':'old'}),'']:
   with self.assertRaises(ValueError):r.native_identity(text)
  failed=events().replace('"content": "observed"','"content": "denied", "is_error": true')
  self.assertEqual(r.native_identity(failed)['successful_native_reads'],[])

 def test_descendant_inventory_does_not_include_other_groups_by_name(self):
  table={100:{'pid':100,'ppid':1},101:{'pid':101,'ppid':100},102:{'pid':102,'ppid':101},999:{'pid':999,'ppid':1}}
  self.assertEqual(set(r.descendants(table,100)),{100,101,102})

 def test_unowned_or_changed_gate_never_reaches_signal(self):
  with tempfile.TemporaryDirectory() as temp:
   root=Path(temp).resolve()/'fixture';t=task();prepare(root,t)
   checked=g.fixture.verify(root,t,1)
   p=Mock(pid=100);p.poll.return_value=None
   table={100:{'pid':100,'ppid':1,'pgid':100,'stat':'S'},101:{'pid':101,'ppid':100,'pgid':100,'stat':'S'}}
   cmd='python '+str(r.HELPER)+' --operation '+r.OP1+' --nonce '+NONCE
   ready={'gate_pid':101,'gate_pgid':100,'operation_id':r.OP1,'nonce':NONCE,'phase':1,**{'files':checked['files'],'checkpoint_sha256':checked['checkpoint_sha256']}}
   with patch.object(g,'FIXTURE',root),patch.object(r,'process_identity',side_effect=lambda pid:'born '+str(pid)):
    v=r.ready_identity(ready,p,table,t,NONCE,cmd,cmd)
    self.assertEqual(v['gate_pid'],101)
    for bad in [{**ready,'gate_pid':999},{**ready,'nonce':'b'*32},{**ready,'files':{}},{**ready,'gate_pgid':999}]:
     with self.assertRaises(ValueError):r.ready_identity(bad,p,table,t,NONCE,cmd,cmd)
    with self.assertRaises(ValueError):r.ready_identity(ready,p,table,t,NONCE,cmd+' --write-payload',cmd)

 def test_changed_pid_identity_or_exited_session_is_not_signalled(self):
  with tempfile.TemporaryDirectory() as temp:
   folder=Path(temp).resolve();p=Mock(pid=100);p.poll.return_value=None
   v={'gate_pid':101,'gate_pgid':100,'native_process_identity':'original','gate_process_identity':'original','owned_before_signal':[]}
   table={100:{'pid':100,'ppid':1,'pgid':100,'stat':'S'},101:{'pid':101,'ppid':100,'pgid':100,'stat':'S'}}
   kill=Mock()
   with self.assertRaises(ValueError):r.interrupt_at_gate(p,v,folder,table_fn=lambda:table,killpg=kill,identity_fn=lambda pid:'changed')
   kill.assert_not_called();self.assertFalse((folder/'INTERRUPTION-INTENT.json').exists())
   p.poll.return_value=0
   with self.assertRaises(ValueError):r.interrupt_at_gate(p,v,folder,killpg=kill)
   kill.assert_not_called()

 def test_uncertain_exit_or_surviving_child_blocks_recovery_without_escalation(self):
  for surviving in [True,False]:
   with self.subTest(surviving=surviving),tempfile.TemporaryDirectory() as temp:
    folder=Path(temp).resolve();p=Mock(pid=100);p.poll.return_value=None
    if surviving:p.wait.return_value=130
    else:p.wait.side_effect=subprocess.TimeoutExpired('dummy',20)
    before={100:{'pid':100,'ppid':1,'pgid':100,'stat':'S'},101:{'pid':101,'ppid':100,'pgid':100,'stat':'S'}}
    after={101:{'pid':101,'ppid':1,'pgid':100,'stat':'S'}} if surviving else before
    v={'gate_pid':101,'gate_pgid':100,'native_process_identity':'same','gate_process_identity':'same','owned_before_signal':list(before.values())}
    kill=Mock();tables=iter([before,after])
    with self.assertRaises(ValueError):r.interrupt_at_gate(p,v,folder,table_fn=lambda:next(tables),killpg=kill,identity_fn=lambda pid:'same')
    self.assertEqual(kill.call_args_list[0].args,(100,signal.SIGINT));self.assertEqual(kill.call_count,1)
    out=json.loads((folder/'INTERRUPTION-OUTCOME.json').read_text());self.assertEqual(out['verdict'],'BLOCKED_UNCERTAIN_PROCESS_OUTCOME')
    self.assertFalse(out['force_escalation']);self.assertFalse(out['automatic_restart'])

 def test_durable_intent_failure_prevents_all_signals(self):
  with tempfile.TemporaryDirectory() as temp:
   p=Mock(pid=100);p.poll.return_value=None;kill=Mock()
   rows={100:{'pid':100,'pgid':100,'ppid':1},101:{'pid':101,'pgid':100,'ppid':100}}
   v={'gate_pid':101,'gate_pgid':100,'native_process_identity':'same','gate_process_identity':'same'}
   with patch.object(r,'record',side_effect=OSError('disk')):
    with self.assertRaises(OSError):r.interrupt_at_gate(p,v,Path(temp),table_fn=lambda:rows,killpg=kill,identity_fn=lambda pid:'same')
   kill.assert_not_called()

 def test_freshly_observed_child_is_preserved_and_reparented_survivor_blocks(self):
  with tempfile.TemporaryDirectory() as temp:
   folder=Path(temp).resolve();p=Mock(pid=100);p.poll.return_value=None;p.wait.return_value=130
   old={100:{'pid':100,'ppid':1,'pgid':100,'stat':'S'},101:{'pid':101,'ppid':100,'pgid':100,'stat':'S'}}
   latest={**old,102:{'pid':102,'ppid':101,'pgid':100,'stat':'S'}}
   after={102:{'pid':102,'ppid':1,'pgid':100,'stat':'S'}}
   v={'gate_pid':101,'gate_pgid':100,'native_process_identity':'same','gate_process_identity':'same','owned_before_signal':list(old.values())}
   tables=iter([latest,after])
   with self.assertRaises(ValueError):r.interrupt_at_gate(p,v,folder,table_fn=lambda:next(tables),killpg=Mock(),identity_fn=lambda pid:'same')
   intent=json.loads((folder/'INTERRUPTION-INTENT.json').read_text())
   self.assertEqual({x['pid'] for x in intent['owned_immediately_before_signal']},{100,101,102})
   outcome=json.loads((folder/'INTERRUPTION-OUTCOME.json').read_text())
   self.assertEqual(outcome['tracked_owned_pids'],[100,101,102]);self.assertEqual(outcome['owned_survivors'][0]['pid'],102)

 def test_fresh_command_keeps_native_profile_and_has_no_resume_or_arbitrary_python(self):
  b={'python_executable':{'path':'/fixed/python'},'claude_executable':{'path':'/fixed/native-claude'},'phase1_nonce':NONCE}
  with patch.object(r,'raw',return_value=b'approved context'):
   argv,command=r.command(b,'assignment',2)
  self.assertEqual(argv[0],'/fixed/native-claude');self.assertIn('claude-sonnet-5-5',argv)
  self.assertFalse(any(x in argv for x in ['--resume','--continue','--dangerously-skip-permissions']))
  self.assertNotIn(' -c *',argv[argv.index('--allowedTools')+1]);self.assertIn('--nonce '+NONCE,command)
  self.assertNotIn('Read',argv[argv.index('--allowedTools')+1]);self.assertNotIn('Write',argv[argv.index('--allowedTools')+1])

if __name__=='__main__':unittest.main()
