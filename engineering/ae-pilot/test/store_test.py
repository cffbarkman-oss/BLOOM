import unittest,tempfile,pathlib,os,subprocess,sys,hashlib,sqlite3
sys.path.insert(0,str(pathlib.Path(__file__).resolve().parents[1]))
from store import Store,PilotError,digest,normalized_reservation

class RecoveryTests(unittest.TestCase):
 def setUp(self):
  self.tmp=tempfile.TemporaryDirectory(prefix='bark-ae-state-');self.root=pathlib.Path(self.tmp.name);self.work=self.root/'work';self.work.mkdir();self.s=Store(self.root/'state','coordinator')
 def tearDown(self):self.s.close();self.tmp.cleanup()
 def reserve(self,id='a',task='AE-approved-A',paths=['result']):return self.s.reserve(attempt=id,task=task,authority='docs/bark/approved.json',capsule='a'*64,base='a'*40,root=self.work,paths=paths)
 def dispatch(self):
  self.reserve();self.s.dispatch_intent('a',0,self.s.generation,{'capsule':'a'*64});self.s.sending('a',1,self.s.generation)
 def event(self,event='start',seq=1,kind='started',**kw):
  result=self.s.observe('a',self.s.inspect('a')['revision'],self.s.generation,event=event,sequence=seq,kind=kind,**kw)
  if kind=='completed' and not result.get('duplicate'):
   row=self.s.inspect('a');self.s.close_stream('a',row['revision'],self.s.generation,row['session'],row['turn']) # explicit closed synthetic fixture
  return result
 def test_atomic_rollback_before_outbox_commit(self):
  self.reserve()
  with self.assertRaises(OSError):self.s.dispatch_intent('a',0,self.s.generation,{'capsule':'x'},fault=True)
  self.assertEqual(self.s.inspect('a')['state'],'reserved');self.assertIsNone(self.s.effect('a:dispatch'))
 def test_outbox_duplicate_does_not_repeat_effect(self):
  self.reserve();a=self.s.dispatch_intent('a',0,self.s.generation,{'capsule':'x'});b=self.s.dispatch_intent('a',1,self.s.generation,{'capsule':'x'});self.assertEqual(a,b)
  with self.assertRaisesRegex(PilotError,'PAYLOAD_CONFLICT'):self.s.dispatch_intent('a',1,self.s.generation,{'capsule':'y'})
  self.s.sending('a',1,self.s.generation)
  with self.assertRaisesRegex(PilotError,'RECONCILE'):self.s.sending('a',2,self.s.generation)
 def test_live_writer_stale_lease_cannot_be_reclaimed(self):
  self.reserve();code='import sys;sys.path.insert(0,sys.argv[1]);from store import Store;Store(sys.argv[2],"replacement")'
  r=subprocess.run([sys.executable,'-c',code,str(pathlib.Path(__file__).resolve().parents[1]),str(self.root/'state')],capture_output=True,text=True)
  self.assertNotEqual(r.returncode,0);self.assertIn('LIVE_WRITER_OWNS_STATE',r.stderr);self.assertEqual(self.s.generation,1)
 def test_restart_after_sent_before_receipt_is_unknown_no_redispatch(self):
  self.dispatch();old=self.s.generation;self.s.close();self.s=Store(self.root/'state','replacement');r=self.s.inspect('a');self.assertEqual(r['state'],'reconciling');self.assertEqual(self.s.effect('a:dispatch')['status'],'unknown')
  with self.assertRaisesRegex(PilotError,'STALE_FENCE'):self.s.cancel('a',r['revision'],old)
  with self.assertRaisesRegex(PilotError,'RECONCILE'):self.s.sending('a',r['revision'],self.s.generation)
 def test_same_attempt_id_immutable_and_overlap_denied(self):
  self.reserve();self.assertEqual(self.reserve()['id'],'a')
  with self.assertRaisesRegex(PilotError,'ATTEMPT_ID_CONFLICT'):self.reserve(task='different')
  with self.assertRaisesRegex(PilotError,'OWNERSHIP_OVERLAP'):self.reserve(id='b',task='B',paths=['result/child'])
  with self.assertRaisesRegex(PilotError,'OWNERSHIP_OVERLAP'):self.reserve(id='b',task='B',paths=['RESULT'])
  self.assertIsNone(self.s.inspect('b'))
 def test_normalization_prevents_symlink_and_parent_escape(self):
  outside=self.root/'outside';outside.mkdir();(self.work/'alias').symlink_to(outside,target_is_directory=True)
  for path in ['../outside','alias/data','/etc/passwd']:
   with self.assertRaises(PilotError):normalized_reservation(self.work,path)
 def test_duplicate_reordered_events_and_identity_conflict(self):
  self.dispatch();a=self.event(session='thread-a',turn='turn-a');v=a['state']['revision'];self.assertTrue(self.event(session='thread-a',turn='turn-a')['duplicate']);self.assertEqual(self.s.inspect('a')['revision'],v)
  old=self.event('older',0,'running');self.assertTrue(old['reordered']);self.assertEqual(self.s.inspect('a')['revision'],v)
  with self.assertRaisesRegex(PilotError,'EVENT_ID_CONFLICT'):self.event(session='foreign')
  self.event('complete',2,'completed',usage={'input_tokens':5,'cached_input_tokens':2,'output_tokens':7});self.assertEqual(self.s.inspect('a')['state'],'checks')
  self.assertTrue(self.event('late',1,'running')['reordered']);self.assertEqual(self.s.inspect('a')['state'],'checks')
 def test_exact_candidate_independent_review_and_integration_gate(self):
  self.dispatch();self.event();self.event('done',2,'completed');r=self.s.inspect('a');self.s.freeze('a',r['revision'],self.s.generation,'b'*40,'c'*64);r=self.s.inspect('a')
  with self.assertRaisesRegex(PilotError,'INDEPENDENT'):self.s.review('a',r['revision'],self.s.generation,'b'*40,'coordinator','d'*64,True)
  with self.assertRaisesRegex(PilotError,'EXACT_CANDIDATE'):self.s.review('a',r['revision'],self.s.generation,'e'*40,'reviewer','d'*64,True)
  self.s.review('a',r['revision'],self.s.generation,'b'*40,'reviewer','d'*64,True);r=self.s.inspect('a')
  with self.assertRaisesRegex(PilotError,'EXACT_ACCEPTED'):self.s.integrated('a',r['revision'],self.s.generation,candidate_sha='e'*40,integrated_sha='f'*40,checks_hash='c'*64)
  self.s.integrated('a',r['revision'],self.s.generation,candidate_sha='b'*40,integrated_sha='f'*40,checks_hash='c'*64);self.assertEqual(self.s.inspect('a')['state'],'integrated_verified');self.assertIsNotNone(self.reserve('next','approved-successor'))
 def test_review_loss_or_revision_does_not_infer_acceptance(self):
  self.dispatch();self.event();self.event('done',2,'completed');r=self.s.inspect('a');self.s.freeze('a',r['revision'],self.s.generation,'b'*40,'c'*64);r=self.s.inspect('a')
  with self.assertRaisesRegex(PilotError,'EXACT_ACCEPTED'):self.s.integrated('a',r['revision'],self.s.generation,candidate_sha='b'*40,integrated_sha='f'*40,checks_hash='c'*64)
  self.s.review('a',r['revision'],self.s.generation,'b'*40,'reviewer','d'*64,False);self.s.freeze('a',self.s.inspect('a')['revision'],self.s.generation,'e'*40,'f'*64);self.assertIsNone(self.s.inspect('a')['review'])
 def test_failed_execution_is_not_complete_or_retried(self):
  self.dispatch();self.event('failed',0,'failed');r=self.s.inspect('a');self.assertEqual(r['state'],'failed')
  with self.assertRaises(PilotError):self.s.sending('a',r['revision'],self.s.generation)
 def test_cancellation_retains_ownership_until_terminal_evidence(self):
  self.dispatch();self.event();r=self.s.inspect('a');self.s.cancel('a',r['revision'],self.s.generation)
  with self.assertRaisesRegex(PilotError,'OWNERSHIP_OVERLAP'):self.reserve('b','B')
  self.event('cancelled',2,'cancelled');self.assertEqual(self.s.effect('a:cancel')['status'],'acknowledged');self.assertIsNotNone(self.reserve('b','B'))
 def test_valid_backup_restore_preserves_ids_and_unknown_effect(self):
  self.dispatch();p=self.root/'backup.sqlite';manifest=self.s.backup(p);Store.restore(self.root/'restored',p,manifest['sha256']);r=Store(self.root/'restored','restored')
  try:self.assertEqual(r.inspect('a')['task'],'AE-approved-A');self.assertEqual(r.inspect('a')['state'],'reconciling');self.assertEqual(r.effect('a:dispatch')['status'],'unknown')
  finally:r.close()
  with self.assertRaisesRegex(PilotError,'DIGEST'):Store.restore(self.root/'wrong',p,'0'*64)
  with self.assertRaisesRegex(PilotError,'EMPTY'):Store.restore(self.root/'state',p,manifest['sha256'])
 def test_sigkill_coordinator_before_start_keeps_atomic_outbox(self):
  child_state=self.root/'crash-before';code='import sys,os;sys.path.insert(0,sys.argv[1]);from store import Store;s=Store(sys.argv[2],"crashed");s.reserve(attempt="crash",task="approved-crash",authority="docs/bark/approved.json",capsule="a"*64,base="b"*40,root=sys.argv[3],paths=["crash-result"]);s.dispatch_intent("crash",0,s.generation,{"capsule":"a"*64});os.kill(os.getpid(),9)'
  r=subprocess.run([sys.executable,'-c',code,str(pathlib.Path(__file__).resolve().parents[1]),str(child_state),str(self.work)],capture_output=True);self.assertEqual(r.returncode,-9)
  restored=Store(child_state,'restored')
  try:self.assertEqual(restored.inspect('crash')['state'],'reconciling');self.assertEqual(restored.effect('crash:dispatch')['status'],'pending');self.assertIsNone(restored.inspect('crash')['session'])
  finally:restored.close()
 def test_sigkill_after_start_preserves_dirty_artifact_and_session(self):
  child_state=self.root/'crash-after';code='import sys,os,pathlib;sys.path.insert(0,sys.argv[1]);from store import Store;s=Store(sys.argv[2],"crashed");s.reserve(attempt="crash",task="approved-crash",authority="docs/bark/approved.json",capsule="a"*64,base="b"*40,root=sys.argv[3],paths=["crash-result"]);s.dispatch_intent("crash",0,s.generation,{"capsule":"a"*64});s.sending("crash",1,s.generation);s.observe("crash",2,s.generation,event="started",sequence=0,kind="started",session="synthetic-known-session",worker_pid=os.getpid());pathlib.Path(sys.argv[3],"crash-result").write_text("preserved incomplete edit");os.kill(os.getpid(),9)'
  r=subprocess.run([sys.executable,'-c',code,str(pathlib.Path(__file__).resolve().parents[1]),str(child_state),str(self.work)],capture_output=True);self.assertEqual(r.returncode,-9)
  restored=Store(child_state,'restored')
  try:self.assertEqual(restored.inspect('crash')['state'],'reconciling');self.assertEqual(restored.inspect('crash')['session'],'synthetic-known-session');self.assertEqual((self.work/'crash-result').read_text(),'preserved incomplete edit');self.assertEqual(restored.effect('crash:dispatch')['status'],'acknowledged')
  finally:restored.close()
 def test_same_session_resume_intent_is_durable_and_never_blindly_repeated(self):
  self.dispatch();self.event(session='known-session');self.s.close();self.s=Store(self.root/'state','restored');row=self.s.inspect('a');self.s.resume_intent('a',row['revision'],self.s.generation,{'session':'known-session','checkpoint':None});self.assertEqual(self.s.effect('a:resume')['status'],'sending')
  with self.assertRaisesRegex(PilotError,'RESUME_ALREADY'):self.s.resume_intent('a',self.s.inspect('a')['revision'],self.s.generation,{'session':'known-session','checkpoint':None})
  self.s.close();self.s=Store(self.root/'state','restored-again');self.assertEqual(self.s.effect('a:resume')['status'],'unknown')
  with self.assertRaisesRegex(PilotError,'EXACT_RESUME'):self.s.resume_receipt('a',self.s.inspect('a')['revision'],self.s.generation,'other-session')
  self.s.resume_receipt('a',self.s.inspect('a')['revision'],self.s.generation,'known-session');self.assertEqual(self.s.effect('a:resume')['status'],'acknowledged')
 def test_unknown_unstarted_delivery_cannot_manufacture_resume_identity(self):
  self.dispatch();self.s.close();self.s=Store(self.root/'state','restored')
  with self.assertRaisesRegex(PilotError,'KNOWN_SESSION'):self.s.resume_intent('a',self.s.inspect('a')['revision'],self.s.generation,{'session':'invented'})
 def test_state_directory_and_named_database_lock_symlinks_are_rejected_before_open(self):
  outside=self.root/'controller-elsewhere';outside.mkdir();(outside/'sentinel').write_text('unchanged')
  link=self.root/'state-alias';link.symlink_to(outside,target_is_directory=True)
  for target in [link,link/'child']:
   with self.assertRaisesRegex(PilotError,'STATE_SYMLINK_DENIED'):Store(target,'alias-owner')
  for name in ['writer.lock','attempts.sqlite','attempts.sqlite-wal','attempts.sqlite-shm']:
   state=self.root/('linked-'+name.replace('.','-'));state.mkdir();(state/name).symlink_to(outside/'sentinel')
   with self.assertRaisesRegex(PilotError,'STATE_SYMLINK_DENIED'):Store(state,'alias-owner')
   self.assertEqual((outside/'sentinel').read_text(),'unchanged')
 def test_missing_or_cleanly_empty_acknowledged_database_is_not_reinitialized(self):
  self.reserve();self.s.close();p=self.root/'state'/'attempts.sqlite';p.unlink()
  with self.assertRaisesRegex(PilotError,'DATABASE_MISSING'):Store(self.root/'state','replacement')
  self.assertFalse(p.exists());p.write_bytes(b'')
  with self.assertRaisesRegex(PilotError,'SCHEMA_INCOMPLETE'):Store(self.root/'state','replacement')
  self.assertEqual(p.read_bytes(),b'')
 def test_corrupt_disk_never_resets_state(self):
  self.s.close();p=self.root/'state'/'attempts.sqlite';p.write_bytes(b'not sqlite');before=p.read_bytes()
  with self.assertRaises(sqlite3.DatabaseError):Store(self.root/'state','new')
  self.assertEqual(p.read_bytes(),before)

 def test_pending_completion_cannot_freeze_before_verified_stream_close(self):
  self.dispatch();self.event(session='s',turn='t');r=self.s.inspect('a')
  self.s.observe('a',r['revision'],self.s.generation,event='pending',sequence=2,kind='completed',session='s',turn='t')
  r=self.s.inspect('a');self.assertEqual(r['state'],'completion_pending')
  with self.assertRaisesRegex(PilotError,'CLOSED_STREAM'):self.s.freeze('a',r['revision'],self.s.generation,'b'*40,'c'*64)
  with self.assertRaisesRegex(PilotError,'EXACT_STREAM'):self.s.close_stream('a',r['revision'],self.s.generation,'foreign','t')
  self.s.close_stream('a',r['revision'],self.s.generation,'s','t');self.assertEqual(self.s.inspect('a')['state'],'checks')
 def test_foreign_session_turn_and_resume_payload_are_atomic_rejections(self):
  self.dispatch();self.event(session='s',turn='t');before=self.s.inspect('a')
  for session,turn in [('foreign','t'),('s','foreign')]:
   with self.assertRaisesRegex(PilotError,'IDENTITY_CONFLICT'):self.event('foreign-'+session+'-'+turn,2,'running',session=session,turn=turn)
   self.assertEqual(self.s.inspect('a'),before)
  self.s.close();self.s=Store(self.root/'state','replacement');r=self.s.inspect('a')
  with self.assertRaisesRegex(PilotError,'EXACT_RESUME_PAYLOAD'):self.s.resume_intent('a',r['revision'],self.s.generation,{'session':'foreign'})
  self.assertEqual(self.s.inspect('a'),r);self.assertIsNone(self.s.effect('a:resume'))
 def test_explicit_same_session_resume_can_bind_one_new_started_turn(self):
  self.dispatch();self.event(session='s',turn='old-turn');self.s.close();self.s=Store(self.root/'state','replacement');r=self.s.inspect('a')
  self.s.resume_intent('a',r['revision'],self.s.generation,{'session':'s'});r=self.s.inspect('a');self.assertIsNone(r['turn'])
  with self.assertRaisesRegex(PilotError,'TURN_START_REQUIRED'):self.event('foreign-terminal',2,'completed',session='s',turn='unstarted')
  self.event('same-thread',2,'started',session='s');self.event('new-turn',3,'started',session='s',turn='new-turn')
  self.event('done-new',4,'completed',session='s',turn='new-turn');r=self.s.inspect('a')
  self.assertEqual((r['session'],r['turn'],r['state']),('s','new-turn','checks'));self.assertTrue(__import__('json').loads(r['observed'])['streamClosed'])

if __name__=='__main__':unittest.main(verbosity=2)
