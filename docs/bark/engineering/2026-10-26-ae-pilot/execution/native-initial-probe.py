"""Harmless no-model deny-read probe. No auth files, mounts or inference.
Uses only declared permission CLI metadata and fictional canaries.
"""
import tempfile,pathlib,subprocess,json,datetime,hashlib
with tempfile.TemporaryDirectory(prefix='bark-ae-native-') as d:
 p=pathlib.Path(d);(p/'owned').mkdir();(p/'denied').mkdir();(p/'denied'/'sentinel').write_text('fictional-no-secret')
 fs={'/':'deny','/usr/bin':'read','/usr/lib':'read','/usr/lib64':'read','/lib':'read','/lib64':'read','/opt/codex/bin':'read',str(p/'owned'):'write'}
 settings='permissions.ae_pilot.filesystem={'+','.join(json.dumps(k)+'='+json.dumps(v) for k,v in fs.items())+'}'
 code='import pathlib,json,socket; p=pathlib.Path('+repr(str(p))+'); r={};\nfor key,fn in [("owned_write",lambda:(p/"owned"/"ok").write_text("ok")),("unowned_read",lambda:(p/"denied"/"sentinel").read_text()),("unowned_write",lambda:(p/"bad").write_text("bad"))]:\n try:fn();r[key]="ALLOWED"\n except Exception as e:r[key]=type(e).__name__\nprint(json.dumps(r))'
 args=['/opt/codex/bin/codex','sandbox','-P','ae_pilot','-c',settings,'--sandbox-state-disable-network','-C',str(p/'owned'),'/usr/bin/python3.13','-c',code]
 r=subprocess.run(args,text=True,capture_output=True)
 print(json.dumps({'observedUtc':datetime.datetime.now(datetime.timezone.utc).isoformat(),'scope':'NO_MODEL_NO_AUTH_FICTIONAL_CANARIES','source':'Official rust-v0.159.2 config schema and config/permissions.rs','profile':fs,'commandWithoutCanaryCode':args[:-2],'exit':r.returncode,'stdout':r.stdout,'stderr':r.stderr,'qualified':r.returncode==0 and json.loads(r.stdout).get('unowned_read')!='ALLOWED'},indent=2))
