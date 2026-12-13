from pathlib import Path
import subprocess,json,os,datetime,hashlib,sys
P=Path('/Users/charlesbarkman/Documents/Codex/2026-10-28/h/work/v2-local/control-capture/pilot-001');O=P/'integration-review-master-20261101';C=P/'integration-build/candidate-master-20261101'
PY='/Users/charlesbarkman/.cache/codex-runtimes/codex-primary-runtime/dependencies/python/bin/python3';NODE='/Users/charlesbarkman/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/bin/node'
ENV={'PATH':str(Path(PY).parent)+':'+str(Path(NODE).parent)+':/usr/bin:/bin','LANG':'C','LC_ALL':'C','TMPDIR':str(O/'tmp'),'PYTHONDONTWRITEBYTECODE':'1','GIT_CONFIG_GLOBAL':'/dev/null','GIT_CONFIG_SYSTEM':'/dev/null','GIT_CONFIG_NOSYSTEM':'1','GIT_NO_REPLACE_OBJECTS':'1','GIT_OPTIONAL_LOCKS':'0','GIT_CONFIG_COUNT':'2','GIT_CONFIG_KEY_0':'core.hooksPath','GIT_CONFIG_VALUE_0':'/dev/null','GIT_CONFIG_KEY_1':'core.fsmonitor','GIT_CONFIG_VALUE_1':'false'}
(O/'logs').mkdir(exist_ok=True)
def run(name,args,cwd=C,extra=None):
 env=ENV| (extra or {});start=datetime.datetime.now(datetime.timezone.utc).isoformat()
 with (O/'logs'/f'{name}.stdout').open('xb') as stdout,(O/'logs'/f'{name}.stderr').open('xb') as stderr:
  p=subprocess.run(args,cwd=cwd,env=env,stdout=stdout,stderr=stderr)
 r={'name':name,'command':args,'cwd':str(cwd),'environment':env,'started_utc':start,'ended_utc':datetime.datetime.now(datetime.timezone.utc).isoformat(),'exit_code':p.returncode,'stdout':f'logs/{name}.stdout','stderr':f'logs/{name}.stderr'}
 for k in ['stdout','stderr']:
  raw=(O/r[k]).read_bytes();r[k+'_sha256']=hashlib.sha256(raw).hexdigest();r[k+'_bytes']=len(raw)
 (O/'logs'/f'{name}.command.json').write_text(json.dumps(r,indent=2)+'\n');print(name,'exit',p.returncode,flush=True);return r
if __name__=='__main__':
 mode=sys.argv[1]
 if mode=='python':
  run('workflow-check',[PY,'-B','scripts/check_bark_workflow.py'])
  run('static-check',[PY,'-B','scripts/check-static.py'])
  run('python-complete-suite',[PY,'-B','-m','unittest','discover','-s','tests','-p','test_bark_*.py','-v'])
 elif mode=='restore':run('source-history-restore',[PY,'-B','scripts/restore_bark_source_objects.py','--destination',str(O/'source-history.git')])
 elif mode=='workspace':run('workspace-contract',[NODE,'--test','phase-a/launchpad/overnight/workspace-index/index.test.mjs'],extra={'GIT_DIR':'/Users/charlesbarkman/Documents/Codex/2026-10-28/h/work/bark-core/.git','GIT_WORK_TREE':str(C),'GIT_ALTERNATE_OBJECT_DIRECTORIES':str(O/'source-history.git/objects')})
 elif mode=='base-commit':run('approved-base-commit',['/usr/bin/git','--no-replace-objects','--no-optional-locks','-c','core.fsmonitor=false','-c','core.hooksPath=/dev/null','--git-dir=/Users/charlesbarkman/Documents/Codex/2026-10-28/h/work/bark-core/.git','cat-file','-p','cbcd89ae81b7a005be14597c9176480e18cfa838'])
