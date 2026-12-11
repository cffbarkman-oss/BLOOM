from pathlib import Path
import json,hashlib,subprocess,datetime,os,re
O=Path(__file__).resolve().parent;P=O.parent;C=P/'integration-build/candidate-master-20261101'
NODE='/Users/charlesbarkman/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/bin/node'
TSC=str(P/'integration-build/test-dependencies/typescript/bin/tsc')
def now():return datetime.datetime.now(datetime.timezone.utc).isoformat()
def sha(b):return hashlib.sha256(b).hexdigest()
def save(name,data):
 with (O/name).open('x') as f:json.dump(data,f,indent=2);f.write('\n')
pre=json.loads((O/'integrity-pre-kernel.json').read_bytes());assert pre['status']=='PASS_SOURCE_INTEGRITY_ONLY'
closure=json.loads((O/'closure-verification.json').read_bytes());assert closure['original_pid60976_liveness'] is False
assert closure['closure']['source_records']['EXIT.json']['record']['process_exit']==0
try:os.kill(60976,0)
except ProcessLookupError:pass
else:raise RuntimeError('Original process no longer independently absent; stop')
assert not (C/'phase-a/public/runtime').exists(),'Only NEW generated runtime allowed'
env={'PATH':str(Path(NODE).parent)+':/usr/bin:/bin','LANG':'C','LC_ALL':'C','TMPDIR':str(O/'tmp'),'TMP':str(O/'tmp'),'TEMP':str(O/'tmp'),'OPENSSL_CONF':'/dev/null','PYTHONDONTWRITEBYTECODE':'1','GIT_CONFIG_GLOBAL':'/dev/null','GIT_CONFIG_SYSTEM':'/dev/null','GIT_CONFIG_NOSYSTEM':'1','GIT_NO_REPLACE_OBJECTS':'1','GIT_OPTIONAL_LOCKS':'0','GIT_CONFIG_COUNT':'2','GIT_CONFIG_KEY_0':'core.hooksPath','GIT_CONFIG_VALUE_0':'/dev/null','GIT_CONFIG_KEY_1':'core.fsmonitor','GIT_CONFIG_VALUE_1':'false'}
save('KERNEL-SEQUENCE-STARTED.json',{'utc':now(),'pid':os.getpid(),'qualification':'Single finite missing kernel sequence under current native restricted profile; network disabled, App store denied','exclusive_known_run_chain':'Owner dispatch declares sequential; prior integration EXIT0 and PID60976 absent, non-AI wrapper rejected before Node. No competing writer observed in known finite integration chain. Global process enumeration denied; no global quiescence claim.','source_manifest_sha256':pre['external_manifest_sha256'],'source_tree':pre['source_tree'],'new_generated_outputs_only':['phase-a/public/runtime/kernel.js','phase-a/public/runtime/kernel.d.ts','phase-a/public/runtime/policies.js','phase-a/public/runtime/policies.d.ts'],'publication_excludes_all_generated':True})
def run(name,args,cwd):
 r={'name':name,'command':args,'cwd':str(cwd),'environment':env,'started_utc':now(),'execution_profile':'Current restricted native CONTROL tool session; no escalation, wrapper, network expansion or installation'}
 with (O/'logs'/f'{name}.stdout').open('xb') as out,(O/'logs'/f'{name}.stderr').open('xb') as err:
  child=subprocess.Popen(args,cwd=cwd,env=env,stdout=out,stderr=err)
  r['pid']=child.pid
  save('logs/'+name+'.started.json',r)
  r['exit_code']=child.wait()
 r['ended_utc']=now()
 for k in ['stdout','stderr']:
  path=O/'logs'/f'{name}.{k}';raw=path.read_bytes();r[k]='logs/'+path.name;r[k+'_sha256']=sha(raw);r[k+'_bytes']=len(raw)
 save('logs/'+name+'.command.json',r);return r
build=run('typescript-default-build',[NODE,TSC,'-p','phase-a/tsconfig.json'],C)
runs=[build]
if build['exit_code']==0:
 paths=sorted((C/'phase-a/test').glob('*.test.mjs'));assert len(paths)==3
 tests=run('kernel-policy-tests',[NODE,'--test']+[str(x.relative_to(C/'phase-a')) for x in paths],C/'phase-a');runs.append(tests)
 raw=(O/tests['stdout']).read_text();counts={}
 for k in ['tests','suites','pass','fail','cancelled','skipped','todo']:
  match=re.search(r'^(?:ℹ|#) '+k+r' (\d+)$',raw,re.M);assert match,('missing count',k);counts[k]=int(match.group(1))
 tests['counts']=counts
save('KERNEL-SEQUENCE-RESULT.json',{'ended_utc':now(),'runs':runs,'generated_source_publication_allowed':False,'profile_changed':False,'network_enabled':False,'App_used':False})
print(json.dumps({'commands':[(r['name'],r['exit_code']) for r in runs],'counts':runs[-1].get('counts'),'source_repair':False},indent=2))
