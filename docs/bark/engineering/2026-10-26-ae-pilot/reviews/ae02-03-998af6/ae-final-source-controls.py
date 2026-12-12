"""Exact changed-byte/reuse controls in a disposable review snapshot only."""
import pathlib,sys,json,hashlib,subprocess
root=pathlib.Path(sys.argv[1]).resolve();assert str(root).startswith('/tmp/bark-ae-final-')
candidate='998af6b96fec3109c7fb8fd276836a6f02bda4b8';previous='eab2710cb7796dd6915eff7cd4bcd163e0c728fb';prefix='docs/bark/engineering/2026-10-26-ae-pilot/execution/'
blob=lambda rev,p:subprocess.check_output(['git','show',rev+':'+p],cwd=root)
changed=subprocess.check_output(['git','diff','--name-only',previous,candidate,'--','engineering/ae-pilot'],cwd=root,text=True).splitlines()
assert changed==['engineering/ae-pilot/sdk-adapter.mjs','engineering/ae-pilot/test/sdk.test.mjs']
unchanged=['store.py','model-control.mjs','journal.mjs','journal-rpc.py','isolation.mjs','native-profile.mjs','model-runner.mjs','package.json','package-lock.json','LICENSE.codex-sdk','test/control.test.mjs','test/store_test.py','tasks/route-closure/closure.mjs','tasks/route-closure/closure.test.mjs']
for name in unchanged:
 p='engineering/ae-pilot/'+name;assert (root/p).read_bytes()==blob(previous,p)
expected={}
for rev,p in [('187b73ab2c3a5a128bf2e8e76abdbfa0135b381e',prefix+'EVIDENCE.json'),(previous,prefix+'review-correction-01/EVIDENCE.json'),(candidate,prefix+'review-correction-02/EVIDENCE.json')]:
 d=json.loads(blob(rev,p));assert len(d['files'])==len({x['path'] for x in d['files']})
 expected.update({x['path']:x['sha256'] for x in d['files']})
for path,h in expected.items():assert hashlib.sha256((root/path).read_bytes()).hexdigest()==h
entry=prefix+'review-correction-02/verify.mjs'
def verify():return subprocess.run(['node',entry],cwd=root,capture_output=True,text=True)
assert verify().returncode==0
controls=[]
for p in ['engineering/ae-pilot/sdk-adapter.mjs','engineering/ae-pilot/model-control.mjs']:
 path=root/p;original=path.read_bytes()
 try:
  path.write_bytes(original+b'\n// independent corruption\n');result=verify();assert result.returncode!=0
  controls.append({'path':p,'rejected':True})
 finally:path.write_bytes(original)
assert verify().returncode==0
print(json.dumps({'status':'PASS','candidate':candidate,'changedEngineeringFiles':changed,'unchangedSourcesVerified':len(unchanged),'layeredBoundFiles':len(expected),'actualFileControls':controls,'restoredVerifierPass':True,'newModelHostRequests':0},indent=2))
