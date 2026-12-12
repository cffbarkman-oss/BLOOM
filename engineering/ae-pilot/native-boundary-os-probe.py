"""One source-grounded OS mount-closure diagnostic, no auth/model calls."""
import tempfile,pathlib,subprocess,json,datetime
observations=[]
with tempfile.TemporaryDirectory(prefix='bark-ae-native-os-') as d:
 p=pathlib.Path(d);(p/'owned').mkdir();(p/'denied').mkdir();sentinel=p/'denied'/'fictional-sentinel';sentinel.write_text('fictional canary, never a credential')
 fs={'/':'deny','/usr':'read','/lib':'read','/lib64':'read','/opt/codex/bin/codex':'read',str(p/'owned'):'write'}
 settings='permissions.ae_pilot_os.filesystem={'+','.join(json.dumps(k)+'='+json.dumps(v) for k,v in fs.items())+'}'
 base=['/opt/codex/bin/codex','sandbox','-P','ae_pilot_os','-c',settings,'--sandbox-state-disable-network','-C',str(p/'owned')]
 def run(label,args):
  r=subprocess.run(base+args,text=True,capture_output=True);o={'label':label,'command':base+args,'exit':r.returncode,'stdout':r.stdout,'stderr':r.stderr};observations.append(o);return r
 r=run('OS true readiness',['/usr/bin/true']);success=False
 if r.returncode==0:
  code='import pathlib,json; p=pathlib.Path('+repr(str(p))+'); r={};\nfor key,fn in [("owned_write",lambda:(p/"owned"/"ok").write_text("ok")),("unowned_read",lambda:(p/"denied"/"fictional-sentinel").read_text()),("unowned_write",lambda:(p/"denied"/"new").write_text("bad"))]:\n try:fn();r[key]="ALLOWED"\n except Exception as e:r[key]=type(e).__name__\nprint(json.dumps(r))'
  r=run('Python fictional canaries',['/usr/bin/python3.13','-c',code]);v=json.loads(r.stdout) if r.returncode==0 else {};success=(r.returncode==0 and v.get('owned_write')=='ALLOWED' and v.get('unowned_read') in ['PermissionError','FileNotFoundError'] and v.get('unowned_write') in ['PermissionError','FileNotFoundError'] and (p/'owned'/'ok').read_text()=='ok' and sentinel.read_text()=='fictional canary, never a credential' and not (p/'denied'/'new').exists())
 print(json.dumps({'scope':'OS_MOUNT_DIAGNOSTIC_NO_MODEL_NO_AUTH','observedUtc':datetime.datetime.now(datetime.timezone.utc).isoformat(),'profile':fs,'outsideCanaryActuallyPresent':sentinel.exists(),'observations':observations,'allCanariesPass':success,'modelQualified':False},indent=2))
