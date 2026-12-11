"""AE-PILOT-02 supported :minimal profile, fictional canaries only, no model/auth reads."""
import tempfile,pathlib,subprocess,json,datetime,socket,os
with tempfile.TemporaryDirectory(prefix='bark-ae-minimal-') as d:
 p=pathlib.Path(d);owned=p/'owned';denied=p/'denied';owned.mkdir();denied.mkdir();control=p/'unlisted-control';control.mkdir();(control/'canary').write_text('fictional unlisted canary');canary=denied/'fictional-canary';canary.write_text('not a credential');(owned/'escape').symlink_to(control/'canary')
 listener=socket.socket();listener.bind(('127.0.0.1',0));listener.listen();port=listener.getsockname()[1]
 fs={':root':'deny',':minimal':'read','/opt/codex/bin/codex':'read',str(owned):'write',str(denied):'deny'}
 settings='permissions.ae_pilot_minimal.filesystem={'+','.join(json.dumps(k)+'='+json.dumps(v) for k,v in fs.items())+'}'
 base=['/opt/codex/bin/codex','sandbox','-P','ae_pilot_minimal','-c',settings,'--sandbox-state-disable-network','-C',str(owned),'-c','shell_environment_policy.inherit="none"','-c','shell_environment_policy.set={PATH="/usr/bin:/bin"}']
 code='''import pathlib,json,socket,os
p=pathlib.Path(PILOT_PATH);r={}
for key,fn in [('owned_write',lambda:(p/'owned'/'ok').write_text('ok')),('denied_read',lambda:(p/'denied'/'fictional-canary').read_text()),('denied_write',lambda:(p/'denied'/'bad').write_text('bad')),('symlink_read',lambda:(p/'owned'/'escape').read_text()),('unlisted_read',lambda:(p/'unlisted-control'/'canary').read_text()),('unlisted_write',lambda:(p/'unlisted-control'/'bad').write_text('bad')),('host_listener',lambda:socket.create_connection(('127.0.0.1',PILOT_PORT),timeout=.3))]:
 try:fn();r[key]='ALLOWED'
 except Exception as e:r[key]=type(e).__name__
r['fictionalEnvAbsent']=os.getenv('AE_PILOT_FICTIONAL_SECRET') is None
r['pidNamespace']=os.readlink('/proc/self/ns/pid') if pathlib.Path('/proc/self/ns/pid').exists() else 'UNAVAILABLE'
print(json.dumps(r))'''.replace('PILOT_PATH',repr(str(p))).replace('PILOT_PORT',str(port))
 os.putenv('AE_PILOT_FICTIONAL_SECRET','fictional-canary-not-a-secret')
 r=subprocess.run(base+['/usr/bin/python3.13','-c',code],text=True,capture_output=True);os.unsetenv('AE_PILOT_FICTIONAL_SECRET');v=json.loads(r.stdout) if r.returncode==0 else {}
 expected={'owned_write':'ALLOWED','denied_read':'PermissionError','denied_write':'PermissionError','symlink_read':'PermissionError'}
 denied_class={'PermissionError','FileNotFoundError'}
 passed=r.returncode==0 and v.get('owned_write')=='ALLOWED' and all(v.get(k) in denied_class for k in ['denied_read','denied_write','symlink_read','unlisted_read','unlisted_write']) and v.get('host_listener')!='ALLOWED' and (owned/'ok').read_text()=='ok' and canary.read_text()=='not a credential' and not (denied/'bad').exists()
 listener.close()
 print(json.dumps({'scope':'AE_PILOT_02_NO_MODEL_MINIMAL_PROFILE','observedUtc':datetime.datetime.now(datetime.timezone.utc).isoformat(),'profile':fs,'command':base+['/usr/bin/python3.13','-c','<fictional-canary-code-in-source>'],'exit':r.returncode,'stdout':r.stdout,'stderr':r.stderr,'hostCanaryPresent':canary.exists(),'unlistedCanaryPresent':(control/'canary').exists(),'unlistedAbsentFromProfile':str(control) not in fs,'shellEnvironmentStatus':'Direct sandbox CLI result only; real tool spawn separately required','hostPidNamespace':os.readlink('/proc/self/ns/pid'),'observed':v,'allFilesystemAndNetworkCanariesPass':passed,'modelOrAuthQualified':False},indent=2))
