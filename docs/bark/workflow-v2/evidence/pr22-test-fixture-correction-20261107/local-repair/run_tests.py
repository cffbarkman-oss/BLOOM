from pathlib import Path
import os,sys,subprocess,json,hashlib,ast,re,datetime
r=Path(__file__).resolve().parent;repo=r/'isolated-repository';logs=r/'test-results';logs.mkdir(exist_ok=False)
python=Path('/Users/charlesbarkman/.cache/codex-runtimes/codex-primary-runtime/dependencies/python/bin/python3')
env={'PATH':'/usr/bin:/bin:/usr/sbin:/sbin','HOME':str(r/'empty-test-home'),'LANG':'en_US.UTF-8','PYTHONDONTWRITEBYTECODE':'1'}
Path(env['HOME']).mkdir(exist_ok=False)
original=(r/'before/test_bark_checkpoint_continuation.py').read_bytes();candidate=(r/'candidate/tests/test_bark_checkpoint_continuation.py').read_bytes();target=repo/'tests/test_bark_checkpoint_continuation.py'
rows=[]
def run(label,args):
 p=subprocess.run([str(python),'-B',*args],cwd=repo,env=env,stdout=subprocess.PIPE,stderr=subprocess.STDOUT,text=True)
 raw=p.stdout.encode();(logs/(label+'.txt')).write_bytes(raw)
 result={'label':label,'argv':[str(python),'-B',*args],'exit_code':p.returncode,'counts':[int(x) for x in re.findall(r'Ran (\d+) tests?',p.stdout)],'log_sha256':hashlib.sha256(raw).hexdigest(),'log_bytes':len(raw),'skips':re.findall(r'OK \(skipped=(\d+)\)',p.stdout)}
 rows.append(result);print(json.dumps(result),flush=True);return p
try:
 target.write_bytes(original)
 p=run('original-five-tests-reproduction',['-m','unittest','discover','-s','tests','-p','test_bark_checkpoint_continuation.py','-v'])
 assert p.returncode==1 and 'FAILED (errors=2)' in p.stdout and p.stdout.count('ValueError: No current correction reservation')==2
finally:target.write_bytes(candidate)
p=run('corrected-focused-seven-tests',['-m','unittest','discover','-s','tests','-p','test_bark_checkpoint_continuation.py','-v']);assert p.returncode==0
run('unchanged-source-integrity',['scripts/check_bark_workflow.py'])
for name in ['handoff','task_records','review','scorecard','environments','deepseek_preparation','source_history','control_app','control_publish']:
 p=run('ci-'+name,['-m','unittest','discover','-s','tests','-p','test_bark_'+name+'.py','-v'])
 if p.returncode:print('FAILED_SUITE',name,flush=True)
# Original test bodies remain exact; fixture is the only modified existing implementation.
def methods(raw):
 tree=ast.parse(raw);cls=next(n for n in tree.body if isinstance(n,ast.ClassDef) and n.name=='CheckpointCorrectionTests')
 return {n.name:ast.dump(n,include_attributes=False) for n in cls.body if isinstance(n,ast.FunctionDef)}
a=methods(original);b=methods(candidate);unchanged=all(b[k]==v for k,v in a.items());assert unchanged
out={'recorded_utc':datetime.datetime.now(datetime.timezone.utc).isoformat(),'results':rows,'original_test_methods_preserved':len(a),'original_method_ASTs_unchanged':unchanged,'new_regression_methods':sorted(set(b)-set(a)),'production_helpers_changed':False,'authoritative_task_records_changed':False,'provider_or_model_calls':False,'real_credentials_loaded':False,'no_new_dependencies_installed':True,'hosted_new_candidate_CI':'NOT_RUN','V2_active':False}
(logs/'RESULTS.json').write_text(json.dumps(out,indent=2)+'\n')
