"""Immutable source/transfer/receipt audit. No restore, native CLI, model or network probe."""
import pathlib,sys,json,subprocess,hashlib,base64,sqlite3,tempfile
root=pathlib.Path(sys.argv[1]).resolve();repo=root
candidate='740022b783d1b7b46470cb98de106ed4de4919ac';accepted='998af6b96fec3109c7fb8fd276836a6f02bda4b8';package='6fa881b0097ad17756505676b1c3262b41b44c5b'
git=lambda rev,p:subprocess.check_output(['git','show',rev+':'+p],cwd=repo);sha=lambda b:hashlib.sha256(b).hexdigest();obj=lambda rev,p:json.loads(git(rev,p));prefix='docs/bark/engineering/2026-10-26-ae-pilot/'
manifest=obj(candidate,'engineering/ae-pilot/NATIVE-INVOCATION-SOURCES.json');base=manifest['base']
def source_audit():
 for row in manifest['files']:
  b=(root/row['path']).read_bytes();assert sha(b)==row['sha256'];assert b==git(candidate,row['path'])
  if row.get('unchanged_from_checkpoint'):assert b==git(base,row['path'])==git(accepted,row['path'])
source_audit();assert len(manifest['files'])==9
assert subprocess.check_output(['git','diff','--name-only',accepted,candidate,'--','engineering/ae-pilot'],cwd=repo,text=True).splitlines()==['engineering/ae-pilot/NATIVE-INVOCATION-FINAL-TESTS.txt','engineering/ae-pilot/NATIVE-INVOCATION-REVIEW.txt','engineering/ae-pilot/NATIVE-INVOCATION-SOURCES.json','engineering/ae-pilot/NATIVE-INVOCATION-TESTS.txt','engineering/ae-pilot/native-invocation.mjs','engineering/ae-pilot/test/native-invocation.test.mjs']
assert git(package,prefix+'native-invocation-review/BASE-TO-CANDIDATE.patch')==subprocess.check_output(['git','diff','--abbrev=7',base,candidate],cwd=repo)
disposition=obj(package,prefix+'native-invocation-review/CHECKER-DISPOSITION.json');rpc='engineering/ae-pilot/journal-rpc.py'
assert git(base,rpc)==git(candidate,rpc)==git(accepted,rpc)
assert sha(git(candidate,rpc))==disposition['actual_base_and_candidate_sha256']
assert sha(git(disposition['historical_expected_matches_pre_correction_commit'],rpc))==disposition['historical_expected_sha256']
assert git(base,'engineering/ae-pilot/verify.mjs')==git(candidate,'engineering/ae-pilot/verify.mjs')==git(accepted,'engineering/ae-pilot/verify.mjs')
transfer='af882e2573e667b48b5ff2b4fab40e58fca5e7d2';receipt=obj(transfer,prefix+'transfer/2026-10-26/OWNERSHIP-TRANSFER.json');inspection=obj('021ffd181ba13d7fb0d2b82918f1686c7769b08d',prefix+'transfer/2026-10-26/BACKUP-INSPECTION.json');t=inspection['connector_transport']
assert all(sha(chunk.encode())==digest for chunk,digest in zip(t['chunks'],t['chunk_sha256']));assert len(t['chunks'])==t['chunk_count']==6
data=base64.b64decode(''.join(t['chunks']),validate=True);assert len(data)==receipt['backup_bytes']==inspection['bytes']==53248;assert sha(data)==receipt['backup_sha256']==inspection['sha256']=='77d8a2708cb5b307c062167784d3b9459e7d38245e0d37bc4096bdcc925e0fc0'
assert data==subprocess.check_output(['git','cat-file','blob',receipt['backup_git_blob']],cwd=repo)
assert receipt['status']=='SOURCE_QUIESCENT_RELEASED_PENDING_DESTINATION_VERIFICATION' and receipt['source_writer_lock_quiescent_verified'] is True and receipt['source_new_writer_started'] is False and receipt['source_native_dispatch_enabled'] is False
with tempfile.TemporaryDirectory(prefix='native-backup-readonly-') as tmp:
 p=pathlib.Path(tmp)/'backup.sqlite';p.write_bytes(data);db=sqlite3.connect('file:'+str(p)+'?mode=ro&immutable=1',uri=True)
 try:
  assert db.execute('PRAGMA integrity_check').fetchone()[0]=='ok';meta=db.execute('select schema,generation from meta').fetchone();assert meta==(1,2)
  state=db.execute('select state,fence,revision,session,turn from attempts').fetchone();assert state==('reconciling',2,5,receipt['source_session'],None)
  outbox=db.execute('select effect,kind,status,identity from outbox').fetchall();assert outbox==[('AE-T01-native-v1:dispatch','dispatch','acknowledged',receipt['source_session'])]
 finally:db.close()
dest='3013ee9ff26fcb14c85d9e253a954f1d2b9e8627';dp=prefix+'destination/2026-10-26/'
restore=obj(dest,dp+'RESTORE-ACCEPTANCE.json');owner=obj(dest,dp+'DESTINATION-OWNERSHIP-ACCEPTANCE.json');session=obj(dest,dp+'ORIGINAL-SESSION-AVAILABILITY.json')
assert restore['backup_bytes']==len(data) and restore['backup_sha256']==sha(data) and restore['schema']==1 and restore['generation_before_writer']==2
assert restore['ownership_release_verified'] and owner['live_writer_lock_exclusive_verified'] and owner['fenced_writer_generation']==3
assert owner['attempt_metadata']['revision']==6 and owner['attempt_metadata']['fence']==3 and owner['attempt_metadata']['session']==receipt['source_session']
assert owner['outbox_metadata'][0]['status']=='acknowledged' and owner['model_dispatch'] is False
assert owner['old_session_portable'] is False and session['matchingFiles']==0 and session['rawCopied'] is False
runtime='ac5eb7dc4cec51ac86ba025982711ddf367b5244';rp=prefix+'runtime-01/';r=obj(runtime,rp+'RUNTIME-01-RECEIPT.json');exact=obj(runtime,rp+'EXACT-PROFILE-TRUSTED-CANARY.json');prep=obj(runtime,rp+'NEW-TRIAL-PREPARATION.json')
assert r['trusted_metadata']['mode']=='700' and r['masked_metadata']['mode']=='000'
assert not any(r[k] for k in ['shared_host_chmod_chown','shared_service_restart','global_permissions_changed','native_dispatch'])
assert r['minimal_canary_pass'] and r['exact_prepared_profile_canary_pass'] and r['daemon_access_denied_inside_worker']
assert exact['allCanariesPass'] and not exact['modelExecuted'] and not exact['daemonSocketExposedToWorker']
profile=exact['profile'];assert profile['filesystem'][':root']=='deny' and profile['filesystem'][':minimal']=='read';assert 'permissions.ae_pilot_task.network.enabled=false' in profile['configOverrides'];assert profile['threadOptions']['model']=='gpt-6.1-sol' and profile['threadOptions']['modelReasoningEffort']=='xhigh';assert 'sandboxMode' not in profile['threadOptions'] and 'networkAccessEnabled' not in profile['threadOptions']
assert profile['wrapperPrefix']==['--no-daemon'] and profile['execOptions']==['--ignore-user-config','--strict-config']
assert prep['state']=='NOT_RESERVED_NOT_DISPATCHED' and prep['new_session_required'] and prep['model_requests_performed']==0 and 'uniqueness must not be bypassed' in prep['new_trial_gate']
assert subprocess.check_output(['git','diff','--name-only',candidate,runtime,'--','engineering/ae-pilot'],cwd=repo).strip()==b''
controls=[]
for rel in ['engineering/ae-pilot/native-invocation.mjs','engineering/ae-pilot/model-control.mjs']:
 p=root/rel;b=p.read_bytes()
 try:
  p.write_bytes(b+b'\n// independent corruption\n')
  try:source_audit()
  except AssertionError:controls.append(rel)
  else:raise AssertionError('corruption accepted')
 finally:p.write_bytes(b)
source_audit();print(json.dumps({'status':'PASS_BOUNDED_AUDIT_NOT_CANDIDATE_ACCEPTANCE','candidate':candidate,'nativeSourceEntries':9,'reusedSourcesEqualAccepted998':7,'exactDiffPackageVerified':True,'historicalCheckerNotWeakened':True,'backupBytes':len(data),'backupSha256':sha(data),'chunkHashesAndOriginalBlobMatch':True,'sourceQuiescentRelease':True,'backupSchemaGeneration':[1,2],'destinationExclusiveFenceRevision':[3,6],'originalAcknowledgedOutboxRetained':True,'oldSessionPortable':False,'newTrialStillUnreservedAndUndispatched':True,'runtimeCanaries':'RETAINED_NO_MODEL_PASS_NOT_RERUN','effectiveNewModelToolsAccountAndMcp':'NOT_PROVED_BY_NO_MODEL_CANARIES','actualFileControls':controls,'transferredWriterOpenedByReviewer':False,'backupRestoreByReviewer':False,'nativeModelTransportProbeByReviewer':False,'rawRowsOrBase64Emitted':False},indent=2))
