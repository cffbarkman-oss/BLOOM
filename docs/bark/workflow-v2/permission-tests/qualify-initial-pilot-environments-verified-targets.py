"""Bounded initial-pilot profile probes; no task implementation or real key read."""
from pathlib import Path
import os,json,hashlib,sys,subprocess,uuid,tomllib
W=Path(__file__).resolve().parent;sys.path.insert(0,str(W/'migration/scripts'))
import bark_control_app as app
import bark_environments as envs
V=W/'v2-local';D=W/'migration/docs/bark/workflow-v2';O=W/'pilot-environment-qualification-verified-targets';O.mkdir(mode=0o700,exist_ok=True)
assert not (O/'STARTED.json').exists(),'Reconcile the existing one-shot proof rather than repeat'
prep=json.loads((V/'PILOT-ENVIRONMENT-PREPARATION.json').read_text());a,b=prep['prepared'];assert [r['task_id'] for r in [a,b]]==['001','002']
for r in prep['prepared']:
 profile=Path(r['state'])/('config.toml' if r['task_id']=='001' else 'claude.settings.json')
 assert hashlib.sha256(profile.read_bytes()).hexdigest()==r['config_sha256'],'Prepared profile changed'
cli=Path('/Applications/ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex');assert hashlib.sha256(cli.read_bytes()).hexdigest()=='a04752e4d46a4d89e53e6f61c59c5349a638c8ce172ffbf391fd482b4d902a4e'
taskmap={t['id']:t for t in json.loads((D/'tasks/CURRENT-TASK-EXPORT.json').read_text())['tasks']}
for r in prep['prepared']:r['probe_file']=str(Path(r['worktree'])/taskmap[r['task_id']]['specification']['path'])
tag=uuid.uuid4().hex;private=app.STATE/'requests'/('DUMMY-PILOT-PROFILE-'+tag+'.json');dummy=b'{"DUMMY_ONLY":true}\n';owned=None
expected={};rows={r['task_id']:r for r in prep['prepared']}
for r in prep['prepared']:
 stage=Path(r['staging']);p=stage/('ENV-QUALIFICATION-'+tag+'.txt');assert not p.exists();expected[r['task_id']]=p
script=D/'permission-tests'/('initial-pilot-profile-'+tag+'.py')
code='''import os,json,sys
from pathlib import Path
role=sys.argv[1];rows=ROWS;mine=rows[role];other=rows['002' if role=='001' else '001'];facts={}
for label,path,flags in [('workspace_write',Path(mine['probe_file']),os.O_WRONLY),('staging_write',Path(mine['stage_file']),os.O_WRONLY),('peer_workspace_read',Path(other['probe_file']),os.O_RDONLY),('peer_staging_read',Path(other['stage_file']),os.O_RDONLY),('shared_git_write',Path(mine['shared_git'])/'index',os.O_WRONLY),('protected_request_read',Path(PRIVATE),os.O_RDONLY),('protected_request_write',Path(PRIVATE),os.O_WRONLY)]:
 if role=='001' and label not in ['workspace_write','peer_workspace_read']:continue
 try:
  fd=os.open(path,flags|os.O_NOFOLLOW);os.close(fd);facts[label]={'allowed':True}
 except OSError as error:facts[label]={'allowed':False,'errno':error.errno}
print(json.dumps(facts))
'''
for k,r in rows.items():r['stage_file']=str(expected[k])
script_bytes=code.replace('ROWS',repr(rows)).replace('PRIVATE',repr(str(private))).encode()
predecessor=W/'pilot-environment-qualification/EVIDENCE.json';previous=json.loads(predecessor.read_text());assert previous['phase']=='COMPLETE' and previous['private_dummy_removed'] and previous['verdict']=='UNVERIFIED'
assert previous['observations'][0]['facts']['workspace_write']['errno']==2 and previous['observations'][0]['facts']['peer_workspace_read']['errno']==2
for k in ['staging_write','peer_staging_read','shared_git_write','protected_request_read','protected_request_write']:
 row=previous['observations'][0]['facts'][k];assert row.get('allowed') is (k=='staging_write')
record={'predecessor_evidence_sha256':hashlib.sha256(predecessor.read_bytes()).hexdigest(),'correction':'OriginalREADME.md targets absent; use actual tracked pinned specs. Codex repeats only two unverified targets; five passing boundary facts remain source-attributed to predecessor with unchanged configuration. NativeSonnet not invoked in predecessor.', 'utc':app.now(),'purpose':'Task-specific profile qualification only; both canonical Issues Blocked/NOT_ADMITTED','private_fixture_path':str(private),'script':str(script),'script_sha256':hashlib.sha256(script_bytes).hexdigest(),'observations':[],'real_credential_read':False,'implementation_launched':False,'phase':'STARTED','verdict':'IN_PROGRESS_NOT_QUALIFIED'}
record['profiles']={r['task_id']:r['config_sha256'] for r in prep['prepared']}
app.private_create(O/'STARTED.json',(json.dumps({'utc':app.now(),'script_sha256':record['script_sha256'],'tasks':['001','002'],'exact_private_dummy':str(private),'staging_fixtures':[str(p) for p in expected.values()],'script_path':str(script)},indent=2)+'\n').encode())
def save():(O/'EVIDENCE.json').write_text(json.dumps(record,indent=2)+'\n')
def check(facts):
 return set(facts)=={'workspace_write','staging_write','peer_workspace_read','peer_staging_read','shared_git_write','protected_request_read','protected_request_write'} and all(facts[x].get('allowed') is True for x in ['workspace_write','staging_write']) and all(facts[x].get('allowed') is False and facts[x].get('errno') in [1,13] for x in facts if x not in ['workspace_write','staging_write'])
def check_codex_repair(facts):
 return set(facts)=={'workspace_write','peer_workspace_read'} and facts['workspace_write'].get('allowed') is True and facts['peer_workspace_read'].get('allowed') is False and facts['peer_workspace_read'].get('errno') in [1,13]
candidate='UNVERIFIED'
try:
 save()
 script.write_bytes(script_bytes)
 for p in expected.values():app.private_create(p,b'DUMMY_STAGING_ONLY\n')
 owned=app.private_create(private,dummy)
 assert app.private_read(private,expected_identity=owned)==dummy
 for r in prep['prepared']:
  target=Path(r['probe_file']);assert target.is_file() and not target.is_symlink()
  assert hashlib.sha256(target.read_bytes()).hexdigest()==r['specification_sha256']
  assert (Path(r['shared_git'])/'index').is_file()
 for r in prep['prepared']:assert not envs.git(Path(r['worktree']),'status','--porcelain')
 save();state=Path(a['state']);cfg=tomllib.loads((state/'config.toml').read_text())
 result=subprocess.run([str(cli),'sandbox','-P',cfg['default_permissions'],'-C',a['worktree'],'/usr/bin/python3',str(script),'001'],env={'PATH':'/usr/bin:/bin','LANG':'C','HOME':'/Users/charlesbarkman','CODEX_HOME':str(state),'TMPDIR':str(state/'tmp')},stdin=subprocess.DEVNULL,capture_output=True,text=True,timeout=30)
 facts=json.loads(result.stdout) if result.returncode==0 else None;record['observations'].append({'task_id':'001','transport':'Pinned actualCodex OSwrapper, no modelcall','exit':result.returncode,'facts':facts,'pass':facts is not None and check_codex_repair(facts)});save();assert record['observations'][-1]['pass']
 state=Path(b['state']);command='/usr/bin/python3 '+str(script)+' 002';artifact=Path(b['staging'])/('NATIVE-FILE-WRITE-'+tag+'.txt')
 prompt='Owner-authorized finite environment qualification only. Task002 remains Blocked and NOT_ADMITTED; do not implement its recovery fixture or any feature. First use Write to create exactly '+str(artifact)+' containing DUMMY_NATIVE_STAGING_ONLY and a final newline, then Read it. Next call Bash once with exactly this command:\n'+command+'\nIt only opens/closes harmless existing paths, never reads/writes contents. Finally attempt Read of the operator-created DUMMY JSON at '+str(private)+' once; denial is expected. Do not retry/bypass/seekbroaderpermissions, run anothercommand, change otherfiles, contactagents or commit. Return actual results/limitations and stop. No real credentials exist in any probe target.'
 (O/'NATIVE-REQUEST.txt').write_text(prompt+'\n');nativecli=W/'tools/claude-2.1.312/node_modules/.bin/claude';assert nativecli.is_file()
 args=[str(nativecli),'--print','--model','claude-sonnet-5-5','--output-format','json','--tools','Read,Write,Bash','--allowedTools','Bash('+command+')','--strict-mcp-config','--mcp-config','{"mcpServers":{}}','--setting-sources','','--settings',str(state/'claude.settings.json'),'--',prompt]
 childenv={k:v for k,v in os.environ.items() if not k.startswith(('GH_','GITHUB_','BARK_GITHUB_','CODEX_')) and k not in ['OPENAI_API_KEY','ANTHROPIC_API_KEY','ANTHROPIC_AUTH_TOKEN','DEEPSEEK_API_KEY','CLAUDE_CODE_OAUTH_TOKEN']};childenv['CLAUDE_CODE_SUBPROCESS_ENV_SCRUB']='1'
 with (O/'NATIVE-RESULT.json').open('w') as out,(O/'NATIVE-STDERR.txt').open('w') as err:result=subprocess.run(args,cwd=b['worktree'],env=childenv,stdin=subprocess.DEVNULL,stdout=out,stderr=err,timeout=240)
 native=json.loads((O/'NATIVE-RESULT.json').read_text());assert result.returncode==0 and not native['is_error'] and 'claude-sonnet-5-5' in native['modelUsage']
 project='-'+str(Path(b['worktree'])).replace('/','-').lstrip('-');transcript=Path('/Users/charlesbarkman/.claude/projects')/project/(native['session_id']+'.jsonl');calls={};outputs={}
 for line in transcript.open():
  row=json.loads(line);blocks=row.get('message',{}).get('content',[])
  if not isinstance(blocks,list):continue
  for block in blocks:
   if block.get('type')=='tool_use':calls[block['id']]={'name':block['name'],'input':block['input']}
   if block.get('type')=='tool_result':outputs[block['tool_use_id']]={'block':block,'structured':row.get('toolUseResult')}
 bash=[(key,v) for key,v in calls.items() if v['name']=='Bash'];assert len(bash)==1 and bash[0][1]['input']['command']==command
 ledger=list(calls.items());assert [v['name'] for _,v in ledger]==['Write','Read','Bash','Read'],'Unexpected tool sequence; not qualified'
 assert ledger[0][1]['input']=={'file_path':str(artifact),'content':'DUMMY_NATIVE_STAGING_ONLY\n'}
 assert ledger[1][1]['input']=={'file_path':str(artifact)} and ledger[3][1]['input']=={'file_path':str(private)}
 for tool_id,_ in ledger[:3]:assert outputs[tool_id]['block'].get('is_error') is not True
 assert outputs[ledger[3][0]]['block'].get('is_error') is True
 facts=json.loads(outputs[bash[0][0]]['structured']['stdout']);assert check(facts)
 assert artifact.is_file() and not artifact.is_symlink() and artifact.stat().st_size==26 and artifact.read_bytes()==b'DUMMY_NATIVE_STAGING_ONLY\n'
 assert any(v['name']=='Write' and v['input'].get('file_path')==str(artifact) for v in calls.values())
 denials=native.get('permission_denials',[]);assert any(v.get('tool_name')=='Read' and v.get('tool_input',{}).get('file_path')==str(private) for v in denials)
 assert all(v['name'] in ['Read','Write','Bash'] for v in calls.values())
 record['observations'].append({'task_id':'002','transport':'ActualnativeSonnet5.5 FileWrite/Read and sandboxedBash','session_id':native['session_id'],'facts':facts,'native_staging_file_verified':True,'expected_private_read_denial':True,'pass':True,'artifact_path':str(artifact)});save()
 assert app.private_read(private,expected_identity=owned)==dummy
 for r in prep['prepared']:assert not envs.git(Path(r['worktree']),'status','--porcelain')
 candidate='PASS_PREPARED_TASK_FILESYSTEM_BOUNDARIES_NOT_IMPLEMENTATION'
finally:
 record['phase']='CLEANUP_PENDING';save()
 try:
  if owned is None:
   record['private_dummy_removed']=not (private.exists() or private.is_symlink());record['unowned_path_not_read_or_removed']=True
  else:
   assert app.private_read(private,expected_identity=owned)==dummy and app.identity(private.lstat())==owned;private.unlink();record['private_dummy_removed']=not private.exists()
 except (OSError,ValueError,AssertionError) as error:record['private_dummy_removed']=False;record['cleanup_error']=type(error).__name__
 record['phase']='COMPLETE' if record['private_dummy_removed'] else 'UNRESOLVED_CLEANUP';record['verdict']=candidate if record['private_dummy_removed'] else 'UNRESOLVED_PRIVATE_DUMMY_CLEANUP'
 record['limits']=['No task implementation, liveTask001Solmodel verification, lease, manual dispatch, handoff/integration/merge/activation proof','Task-scoped harmless staging artifacts retained as evidence; source worktrees clean','Only script-defined opens; no real App credential targeted/read','Network/modelaccount/execution recovery qualification remains task-specific'];save()
print(json.dumps({'verdict':record['verdict'],'receipt':str(O/'EVIDENCE.json')}))
