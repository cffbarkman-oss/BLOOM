"""Finite preparation of already numbered pilots; never launches/reserves workers."""
from pathlib import Path
import json,hashlib,sys,subprocess,tomllib
W=Path(__file__).resolve().parent;sys.path.insert(0,str(W/'migration/scripts'))
import bark_environments as e
import bark_handoff as h
R=W/'bark-core';V=W/'v2-local';DOC=W/'migration/docs/bark/workflow-v2'
register=json.loads((DOC/'tasks/CURRENT-TASK-EXPORT.json').read_text());h.check_tasks(register)
assert {t['id'] for t in register['tasks']}=={'001','002'}
common=Path(e.git(R,'rev-parse','--path-format=absolute','--git-common-dir'));index_before=hashlib.sha256((common/'index').read_bytes()).hexdigest();rows=[]
for task in register['tasks']:
 assert task['status']=='Blocked' and task['reservation_status']=='NOT_ADMITTED'
 n=task['id'];role='working-1' if n=='001' else 'claude-2';root=V/'task-worktrees'/n;state=V/'state/pilots'/n
 assert not root.exists() and not state.exists(),'Existing pilot preparation must be reconciled, not recreated'
 state.mkdir(parents=True,mode=0o700);state.chmod(0o700)
 for folder in ['tmp','submissions']:(state/folder).mkdir(mode=0o700)
 root.parent.mkdir(exist_ok=True)
 subprocess.run(e.git_command(R,'worktree','add','--detach',str(root),task['base_commit']),env=e.git_environment(),check=True,capture_output=True)
 assert e.git(root,'rev-parse','HEAD')==task['base_commit'] and not e.git(root,'status','--porcelain')
 spec=root/task['specification']['path'];assert hashlib.sha256(spec.read_bytes()).hexdigest()==task['specification']['sha256']
 template=V/'state'/role;old_root=V/'worktrees'/('codex-working-1' if n=='001' else 'claude-2')
 context=(template/'CONTEXT.txt').read_text().replace('No feature task is assigned.','Task '+n+' is prepared but Blocked and NOT_ADMITTED. This configuration is not a reservation or dispatch.').replace('Preparation baseline: '+e.PREPARATION_BASE+'. This is accepted carrier history, not current main or an activation event.','Pilot checkout baseline: '+task['base_commit']+'. This pins source/specification only; general V2 activation remains off.')
 context+='\nCanonical task: '+task['id']+' — '+task['title']+'\nIssue: '+task['issue_url']+'\nSpecification: '+task['specification']['path']+' SHA256 '+task['specification']['sha256']+'\nRead the current owner-controlled task export at '+str(DOC/'tasks/CURRENT-TASK-EXPORT.json')+' and current Issue readback. Only the manually delivered assignment after verified admission may start implementation.\nPermitted uncommitted handoff staging: '+str(state/'submissions')+'. Never write CONTROL records. Stop without commit/push/PR/merge.\n'
 (state/'CONTEXT.txt').write_text(context)
 if role=='working-1':
  text=(template/'config.toml').read_text().replace(str(old_root),str(root)).replace(str(template/'tmp'),str(state/'tmp'))
  lines=text.splitlines();text='\n'.join('developer_instructions = '+json.dumps(context) if line.startswith('developer_instructions = ') else line for line in lines)+'\n'
  text=text.replace('[permissions.worker.network]',json.dumps(str(state/'submissions'))+' = "write"\n[permissions.worker.network]')
  (state/'config.toml').write_text(text);cfg=tomllib.loads(text)
  assert cfg['model']=='gpt-6.1-sol' and cfg['model_reasoning_effort']=='medium' and cfg['features']=={'apps':False,'plugins':False,'multi_agent':False}
  assert cfg['permissions']['worker']['network']['enabled'] is False
  hashes={'template_sha256':hashlib.sha256((template/'config.toml').read_bytes()).hexdigest(),'config_sha256':hashlib.sha256(text.encode()).hexdigest()}
 else:
  cfg=json.loads((template/'claude.settings.json').read_text())
  def replace(value):
   if isinstance(value,str):return value.replace(str(old_root),str(root))
   if isinstance(value,list):return [replace(v) for v in value]
   if isinstance(value,dict):return {k:replace(v) for k,v in value.items()}
   return value
  cfg=replace(cfg);stage=str(state/'submissions')
  cfg['permissions']['additionalDirectories'].append(stage);cfg['permissions']['allow'].append('Edit(/'+stage+'/**)')
  cfg['sandbox']['filesystem']['allowRead'].append(stage);cfg['sandbox']['filesystem']['allowWrite'].append(stage)
  cfg['sandbox']['autoAllowBashIfSandboxed']=False
  assert cfg['model']=='claude-sonnet-5-5' and cfg['sandbox']['enabled'] and not cfg['sandbox']['allowUnsandboxedCommands'] and cfg['sandbox']['network']['allowedDomains']==[]
  raw=json.dumps(cfg,indent=2)+'\n';(state/'claude.settings.json').write_text(raw)
  hashes={'template_sha256':hashlib.sha256((template/'claude.settings.json').read_bytes()).hexdigest(),'config_sha256':hashlib.sha256(raw.encode()).hexdigest()}
 rows.append({'task_id':n,'role':role,'worktree':str(root),'state':str(state),'base_commit':task['base_commit'],'specification_sha256':task['specification']['sha256'],'shared_git':str(common),'staging':str(state/'submissions'),**hashes,'clean_after_preparation':True,'model_process_launched':False,'reservation_admitted':False,'qualification':'Configuration prepared from existing role template; actual task-specific OS/tool/model/admission checks remain'})
assert hashlib.sha256((common/'index').read_bytes()).hexdigest()==index_before
receipt={'version':1,'prepared':rows,'original_index_unchanged':True,'original_index_sha256':index_before,'original_dormant_role_worktrees_unchanged':True,'active_implementors':0,'proven_concurrent_implementors':0}
(V/'PILOT-ENVIRONMENT-PREPARATION.json').write_text(json.dumps(receipt,indent=2)+'\n');print(json.dumps(receipt))
