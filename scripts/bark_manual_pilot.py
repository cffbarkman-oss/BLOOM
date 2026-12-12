"""Owner-operated one-shot Task001 dispatch. No keys, GitHub writes or integration."""
from pathlib import Path
import argparse,datetime,hashlib,json,os,signal,stat,subprocess,sys
WORK=Path(__file__).resolve().parents[2]
DOC=WORK/'migration/docs/bark/workflow-v2'
STATE=WORK/'v2-local/control-records/pilot-dispatch/001'
CONFIG=WORK/'v2-local/state/pilots/001/config.toml'
ROOT=WORK/'v2-local/task-worktrees/001'
STAGE=WORK/'v2-local/state/pilots/001/submissions/task-001-owner-scorecard-20261101'
BASE='0c600fe8275746ec8fa4a39e33b9b3e128e74bcd'
SPEC='docs/bark/workflow-v2/pilots/SCORECARD-OWNER-REPORT-SPEC.md'
SPEC_HASH='267a2d7e0f443b70a5d258489e54ac9882a443ea72e3fd77c81810d09cdc2b59'
SCOPE=['scripts/bark_scorecard.py','tests/test_bark_scorecard.py','docs/bark/workflow-v2/SCORECARD-REPORT.md']
OP='task-001-owner-scorecard-20261101'
CORRECTION=False
ORIGINAL_STATE=STATE
ORIGINAL_STAGE=STAGE
ORIGINAL_MANIFEST='c86b277a328766a9604e232f013ee5b7c86335e9e5eb8cf2796c2fd583765181'
RUNTIME_FILES=['STARTED.json','PROCESS.json','EXIT.json','INTERRUPTED.json','RECOVERY.json','EVENTS.local.jsonl','STDERR.local.txt','WORKER-FINAL.txt']
ENV={k:v for k,v in os.environ.items() if k in ['PATH','HOME','LANG','LC_ALL','TMPDIR','USER','LOGNAME','SHELL']}
GIT_ENV={'PATH':'/usr/bin:/bin','GIT_CONFIG_GLOBAL':'/dev/null','GIT_CONFIG_SYSTEM':'/dev/null','GIT_CONFIG_NOSYSTEM':'1','GIT_NO_REPLACE_OBJECTS':'1'}
def require(ok,message):
 if not ok:raise ValueError(message)
class OwnedProcessStateError(ValueError):
 pass
def raw(path):
 path=Path(path);require(path.resolve()==path.absolute(),'Symlink path refused')
 fd=os.open(path,os.O_RDONLY|os.O_NOFOLLOW)
 try:
  info=os.fstat(fd);require(stat.S_ISREG(info.st_mode) and info.st_size<16*1024*1024,'Invalid or oversized metadata')
  data=os.read(fd,info.st_size+1);require(len(data)==info.st_size,'Racing metadata')
  return data
 finally:os.close(fd)
def digest(data):return hashlib.sha256(data).hexdigest()
def private_json(path,value):
 require(path.parent.resolve()==path.parent.absolute(),'State parent symlink refused')
 fd=os.open(path,os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW,0o600)
 try:
  data=(json.dumps(value,indent=2)+'\n').encode()
  while data:
   written=os.write(fd,data);require(written>0,'Incomplete state write');data=data[written:]
  os.fsync(fd)
 finally:os.close(fd)
 directory=os.open(path.parent,os.O_RDONLY)
 try:os.fsync(directory)
 finally:os.close(directory)
def git_state():
 command=['/usr/bin/git','--no-optional-locks','--no-replace-objects','-c','core.hooksPath=/dev/null','-c','core.fsmonitor=false','-C',str(ROOT)]
 return {name:subprocess.check_output(command+args,env=GIT_ENV,text=True).strip() for name,args in [('head',['rev-parse','HEAD']),('status',['status','--porcelain','--untracked-files=all'])]}
def validate(intent,config,register,now):
 require(intent['operation_id']==OP and intent['task_id']=='001','Wrong operation/task')
 expiry=datetime.datetime.fromisoformat(intent['source_freshness_valid_until'])
 require(expiry.tzinfo is not None and now<=expiry,'Admission source snapshot needs operator refresh; ownership is not revoked')
 require(config['model']=='gpt-6.1-sol' and config['model_reasoning_effort']=='medium','Model/effort substitution refused')
 require(config['approval_policy']=='never' and config['default_permissions']=='worker','Unexpected execution policy')
 require(config['permissions']['worker']['network']['enabled'] is False,'Worker network must be disabled')
 require(all(config['features'].get(k) is False for k in ['apps','plugins','multi_agent']),'Worker capabilities changed')
 require(register['version']==3,'Current contract required')
 tasks=register['tasks'];require([x['id'] for x in tasks]==['001','002'],'Unexpected task set')
 task=tasks[0]
 require(task['issue_url']=='https://github.com/cffbarkman-oss/BLOOM/issues/16' and task['implementor']=='WORKING 1','Wrong Issue/owner')
 require(task['status']==('Needs Correction' if CORRECTION else 'Reserved') and task['reservation_status']=='ADMITTED_FINITE_MIGRATION_PILOT','No finite reservation')
 require(task['manual_owner_dispatch']=='OWNER_LAUNCH_PENDING','Dispatch state changed')
 require(task['base_commit']==BASE and task['specification']['path']==SPEC and task['specification']['sha256']==SPEC_HASH,'Base/spec drift')
 require(task['scope']==SCOPE and task['dependencies']==[] and task['risk']=='LOW','Task scope/dependencies/risk changed')
 require(task['ownership_epoch']==1 and task['assignment_revision']==(3 if CORRECTION else 2),'Reservation identity changed')
 require(tasks[1]['status']=='Blocked' and tasks[1]['reservation_status']=='NOT_ADMITTED','Other task state needs operator reconciliation')
 if CORRECTION:
  require(task['handoff_reference']['manifest_sha256']==ORIGINAL_MANIFEST,'Wrong correction predecessor')
  require(task['last_review_sha256']=='38ca71b387f486e941b6f9f1a259bb3f0bc2a3f5b080428132d69e0de400c403','Wrong correction review')
 else:require(task['handoff_reference'] is None,'Task already submitted')
 return task
def correction_source(handoff):
 require(json.loads(raw(ORIGINAL_STATE/'EXIT.json'))['owned_process_running'] is False,'Original worker outcome unresolved')
 require(json.loads(raw(ORIGINAL_STATE/'EXIT.json'))['exit_code']==0,'Original worker did not finish')
 require(digest((WORK/'bark-core/.git/index').read_bytes())==json.loads(raw(ORIGINAL_STATE/'STARTED.json'))['original_index_before_sha256'],'Original shared index changed')
 require(digest(handoff.git(ROOT,'ls-files','--stage','-v','-z'))=='9ab46bcbbaadbef6fcce85f9121bc18e7f8e70aa975e57258542cd3c33a02d58','Worker index changed')
 snapshot=ORIGINAL_STAGE/'snapshot'
 require(digest(raw(snapshot/'MANIFEST.json'))==ORIGINAL_MANIFEST,'Original handoff pin changed')
 manifest=handoff.verify(snapshot)
 require(manifest['task']['assignment_revision']==2 and manifest['task']['ownership_epoch']==1,'Wrong original reservation')
 for row in manifest['files']:
  require(handoff.file_record(ROOT,row['path'])[0]==row,'Existing source differs from preserved handoff: '+row['path'])
 names={x.decode() for x in handoff.git(ROOT,'ls-files','-z').split(b'\0') if x}
 names|={x.decode() for x in handoff.git(ROOT,'ls-files','--others','--exclude-standard','-z').split(b'\0') if x}
 names|={x.decode() for x in handoff.git(ROOT,'ls-files','--others','--ignored','--exclude-standard','-z').split(b'\0') if x and handoff.covered(x.decode(),SCOPE)}
 require(names=={r['path'] for r in manifest['files']},'Existing source membership changed')
def preflight():
 import tomllib
 intent=json.loads(raw(STATE/'INTENT.json'))
 require(not any((STATE/name).exists() or (STATE/name).is_symlink() for name in RUNTIME_FILES),'Attempt already started or runtime receipts conflict; reconcile, never rerun')
 require(not STAGE.exists() and not STAGE.is_symlink(),'Staging already exists; preserve and reconcile')
 paths={'launcher':Path(__file__).resolve(),'config':CONFIG,'assignment':DOC/'pilots'/('TASK-001-CORRECTION-OWNER-DISPATCH.txt' if CORRECTION else 'TASK-001-OWNER-DISPATCH.txt'),'register':DOC/'pilots'/('TASK-001-FROZEN-CORRECTION.json' if CORRECTION else 'TASK-001-FROZEN-ADMISSION.json'),'handoff':WORK/'migration/scripts/bark_handoff.py'}
 if CORRECTION:paths['current_register']=DOC/'tasks/CURRENT-TASK-EXPORT.json'
 for label,path in paths.items():require(digest(raw(path))==intent['sha256'][label],'Reviewed bytes changed: '+label)
 executable=Path(intent['codex_executable']['path']);require(str(executable)=='/Applications/ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex','Unexpected native executable')
 require(hashlib.sha256(executable.read_bytes()).hexdigest()==intent['codex_executable']['sha256'],'Native executable changed')
 config=tomllib.loads(raw(CONFIG).decode());register=json.loads(raw(paths['register']))
 task=validate(intent,config,register,datetime.datetime.now(datetime.timezone.utc))
 sys.path.insert(0,str(WORK/'migration/scripts'));import bark_handoff
 bark_handoff.check_tasks(register)
 if CORRECTION:
  require(json.loads(raw(paths['current_register']))['tasks']==register['tasks'],'Current task state differs from correction binding')
  require(git_state()['head']==BASE,'Source HEAD changed')
  correction_source(bark_handoff)
 else:require(git_state()=={'head':BASE,'status':''},'Checkout changed; preserve and reconcile')
 require(digest(raw(ROOT/SPEC))==SPEC_HASH,'Tracked specification changed')
 return intent,config,register,task,raw(paths['assignment']).decode()
def toml(value):
 if isinstance(value,dict):return '{'+','.join(json.dumps(k)+'='+toml(v) for k,v in value.items())+'}'
 return json.dumps(value)
def interrupt_owned(process):
 if process.poll() is None:
  try:os.killpg(process.pid,signal.SIGINT)
  except ProcessLookupError:pass
  try:return process.wait(timeout=10)
  except subprocess.TimeoutExpired:return None
 return process.returncode
def process_facts(process,code):
 return {'operation_id':OP,'pid':process.pid if process else None,'exit_code':code,'owned_process_running':process is not None and process.poll() is None,'rerun_prohibited':True,'preserve_all_files':True}
def launch():
 intent,config,register,task,assignment=preflight()
 require(sys.stdin.isatty(),'Owner must run this directly in Terminal for manual dispatch')
 print('Task001'+(' correction' if CORRECTION else '')+': WORKING1 / native Sol Medium / LOW / three approved files. No commits, pushes, PRs, merge or activation.')
 print('Source freshness limit only; no model execution time limit. This command dispatches the reviewed PROMPTS assignment.')
 if input('Type DISPATCH to launch Task001: ').strip()!='DISPATCH':return
 # Repeat all source/one-shot checks after the owner decision and before effects.
 intent,config,register,task,assignment=preflight()
 private_json(STATE/'STARTED.json',{'operation_id':OP,'manual_owner_dispatch':True,'started_utc':datetime.datetime.now(datetime.timezone.utc).isoformat(),'task':'001','base':BASE,'configuration_sha256':intent['sha256']['config'],'original_index_before_sha256':hashlib.sha256((WORK/'bark-core/.git/index').read_bytes()).hexdigest()})
 STAGE.mkdir(mode=0o700,exist_ok=False)
 execution=json.loads(json.dumps(register));execution['tasks'][0]['status']='Implementing';execution['tasks'][0]['manual_owner_dispatch']='OWNER_MANUAL_LAUNCH_OBSERVED'
 execution['authority']='Derived execution snapshot of canonical Reserved Issue16 plus owner manual launch; not a second queue or GitHub status writer'
 (STAGE/'EXECUTION-CONTRACT.json').write_text(json.dumps(execution,indent=2)+'\n')
 envelope=f'''Owner manual dispatch observed for operation{OP}. Execute only Task001 under this finite migration reservation. Canonical Issue16 was admitted and reserved; the owner delivered this assignment by running the reviewed Terminal command. The operator may update GitHub via the approved manual status fallback.
Execution contract: {STAGE}/EXECUTION-CONTRACT.json
Evidence/tests/final self-review/checkpoint: {STAGE}/EVIDENCE.json
Use the reviewed existing handoff helper:
{WORK}/migration/scripts/bark_handoff.py capture {ROOT} {STAGE}/EXECUTION-CONTRACT.json 001 {STAGE}/EVIDENCE.json {STAGE}/snapshot
Invoke with the available Python3 interpreter; then verify the snapshot with the same helper. Record actual test command/result/evidence for every check, self_review_complete:true and acceptance exceptions. Your own report and handoff are not CONTROL acceptance.
Do not write any source outside the three permitted files or CONTROL state. Stop after complete uncommitted handoff. No extra agents, network, credentials, commits, pushes, PRs, merge or activation.
'''
 command=[intent['codex_executable']['path'],'exec','--ignore-user-config','--strict-config','--json','--color','never','-C',str(ROOT)]
 for key,value in config.items():command+=['-c',key+'='+toml(value)]
 command+=['-o',str(STATE/'WORKER-FINAL.txt'),assignment+'\n\n'+envelope]
 process=None;code=None
 try:
  with (STATE/'EVENTS.local.jsonl').open('x') as stdout,(STATE/'STDERR.local.txt').open('x') as stderr:
   process=subprocess.Popen(command,cwd=ROOT,env=ENV,stdin=subprocess.DEVNULL,stdout=stdout,stderr=stderr,start_new_session=True)
   private_json(STATE/'PROCESS.json',{'pid':process.pid,'operation_id':OP,'started_utc':datetime.datetime.now(datetime.timezone.utc).isoformat(),'only_this_process_group_owned':True})
   code=process.wait()
 except KeyboardInterrupt:
  if process:code=interrupt_owned(process)
  facts=process_facts(process,code)
  try:private_json(STATE/'INTERRUPTED.json',facts)
  except Exception:print('Could not save interruption receipt: '+json.dumps(facts),file=sys.stderr)
  raise OwnedProcessStateError('Owner interruption; '+json.dumps(facts))
 except Exception as error:
  if process:
   # A model may have started even if process bookkeeping failed. Stop only
   # the exact group created above, preserve its files and report the outcome.
   try:code=interrupt_owned(process)
   except Exception:code=process.poll()
   facts={**process_facts(process,code),'failure_class':type(error).__name__}
   try:private_json(STATE/'RECOVERY.json',facts)
   except Exception:print('Could not save recovery receipt: '+json.dumps(facts),file=sys.stderr)
   raise OwnedProcessStateError('Owned worker '+('still running or outcome uncertain; ' if facts['owned_process_running'] else 'stopped; ')+json.dumps(facts)) from error
  raise
 finally:
  facts={**process_facts(process,code),'handoff_exists':(STAGE/'snapshot/MANIFEST.json').is_file(),'implementation_acceptance':False,'V2_active':False}
  try:private_json(STATE/'EXIT.json',facts)
  except Exception:
   print('Could not save exit receipt: '+json.dumps(facts),file=sys.stderr)
   raise OwnedProcessStateError('Exit bookkeeping failed; preserve and reconcile; '+json.dumps(facts))
 print(json.dumps({'operation_id':OP,'process_exit':code,'handoff':str(STAGE/'snapshot'),'CONTROL_acceptance':False,'instruction':'Tell the migration operator this finished. Do not rerun or close the worktree.'}))
def main():
 global CORRECTION,OP,STATE,STAGE
 parser=argparse.ArgumentParser(description=__doc__);parser.add_argument('command',choices=['check','launch','check-correction','correct']);args=parser.parse_args()
 if args.command in {'check-correction','correct'}:
  CORRECTION=True;OP='task-001-owner-scorecard-correction-20261101'
  STATE=ORIGINAL_STATE/'correction-001';STAGE=ORIGINAL_STAGE.parent/OP
 try:
  if args.command in {'check','check-correction'}:
   preflight();print(json.dumps({'preflight':'PASS','implementation_launched':False,'manual_owner_dispatch_required':True}))
  else:launch()
 except Exception as error:
  reason=str(error) if isinstance(error,ValueError) else type(error).__name__
  prefix='Task001 needs reconciliation: ' if isinstance(error,OwnedProcessStateError) else 'Task001 dispatch stopped: '
  print(prefix+reason+'. Preserve records and reconcile; do not rerun after STARTED.',file=sys.stderr);raise SystemExit(1)
if __name__=='__main__':main()

