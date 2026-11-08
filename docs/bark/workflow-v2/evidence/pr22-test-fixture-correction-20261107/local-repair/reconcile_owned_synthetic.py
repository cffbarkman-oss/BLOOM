from pathlib import Path
import subprocess,os,signal,time,json,datetime
r=Path(__file__).resolve().parent;prefix='/private/tmp/tmp2z9t_86g/work';exe='/Users/charlesbarkman/.cache/codex-runtimes/codex-primary-runtime/dependencies/python/bin/python3'
expected={85921:{'ppid':'1','start':'Sat Nov 7 14:09:31 2026','command':exe+' -B '+prefix+'/synthetic-native.py'},85922:{'ppid':'85921','start':'Sat Nov 7 14:09:32 2026','command':exe+' -B '+prefix+'/migration/scripts/bark_native_recovery_gate.py --operation task-002-native-recovery-20261103-phase1 --nonce '+'a'*32}}
def rows():
 raw=subprocess.check_output(['/bin/ps','-A','-o','pid=,ppid=,pgid=,lstart=,command='],text=True)
 result=[]
 for line in raw.splitlines():
  p=line.split(None,8)
  if len(p)>=9 and (p[2]=='85921' or p[0] in ['85921','85922']):result.append({'pid':int(p[0]),'ppid':p[1],'pgid':p[2],'start':' '.join(p[3:8]),'command':p[8]})
 return result
def validate():
 found=rows();assert {x['pid'] for x in found}==set(expected)
 for x in found:
  e=expected[x['pid']];assert x['pgid']=='85921' and all(x[k]==e[k] for k in ['ppid','start','command'])
  p=subprocess.run(['/usr/sbin/lsof','-a','-p',str(x['pid']),'-d','cwd,txt','-Fpn'],stdout=subprocess.PIPE,stderr=subprocess.PIPE,text=True)
  assert p.returncode==0 and 'n'+prefix+'/v2-local/task-worktrees/002\n' in p.stdout and 'n'+exe+'.12\n' in p.stdout
  x['metadata_only_lsof']=p.stdout
 return found
before=validate();intent={'utc':datetime.datetime.now(datetime.timezone.utc).isoformat(),'scope':'Exact two owned non-AI test processes only; no original feature/worker process','before':before,'planned_signal':'ONE_SIGINT_TO_EXACT_OWNED_PGID85921','model_or_provider_execution':False,'unrelated_signals':False}
p=r/'SYNTHETIC-CLEANUP-INTENT.json';p.write_text(json.dumps(intent,indent=2)+'\n')
# Re-read all identities immediately before one signal; never signal a reused PID.
assert validate()==before
os.killpg(85921,signal.SIGINT)
remaining=rows()
for _ in range(50):
 if not remaining:break
 time.sleep(.1);remaining=rows()
result={'utc':datetime.datetime.now(datetime.timezone.utc).isoformat(),'owned_group':85921,'signal_attempts':1,'signal':'SIGINT','remaining':remaining,'outcome':'PASS_EXACT_OWNED_SYNTHETIC_GROUP_ABSENT' if not remaining else 'UNRESOLVED_NO_AUTOMATIC_ADDITIONAL_SIGNAL','V2_active':False}
(r/'SYNTHETIC-CLEANUP-RESULT.json').write_text(json.dumps(result,indent=2)+'\n');print(json.dumps(result,indent=2))
