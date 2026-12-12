"""Read-only provenance audit plus restored actual-file controls in disposable tree."""
import pathlib,sys,json,subprocess,hashlib
root=pathlib.Path(sys.argv[1]).resolve();assert str(root).startswith('/tmp/bark-p08-')
base=root/'docs/bark/workstreams/2026-10-26-ps10/community-context';e=json.loads((base/'EVIDENCE.json').read_text());hash=lambda b:hashlib.sha256(b).hexdigest()
assert len(e['files'])==len({r['path'] for r in e['files']})==25
for r in e['files']:assert hash((root/r['path']).read_bytes())==r['sha256']
for r in e['inherited']:
 assert (root/r['path']).read_bytes()==subprocess.check_output(['git','show',r['revision']+':'+r['path']],cwd=root)
assert len(e['inherited'])==13
entry='phase-a/launchpad/overnight/community-study/context-source-check.mjs'
def verify():return subprocess.run(['node',entry],cwd=root,capture_output=True,text=True)
assert verify().returncode==0
controls=[]
for rel in ['phase-a/launchpad/overnight/community-study/context-gate.mjs','phase-a/launchpad/overnight/community-study/model.mjs']:
 p=root/rel;b=p.read_bytes()
 try:
  p.write_bytes(b+b'\n// independent corruption\n');r=verify();assert r.returncode!=0;controls.append(rel)
 finally:p.write_bytes(b)
assert verify().returncode==0
browser=json.loads(pathlib.Path(sys.argv[2]).read_text());shots=[]
for r in browser['shots']:
 path=pathlib.Path(browser['output'])/r['file'];assert hash(path.read_bytes())==r['sha256'];shots.append(r['file'])
saved=json.loads((root/e['browserResults']).read_text());assert saved['status']=='PASS' and len(saved['checks'])==8
for r in saved['shots']:assert hash((root/e['browserResults']).parent.joinpath(r['file']).read_bytes())==r['sha256']
old=[r for r in e['files'] if r['path'].endswith('/RESULTS.json') and r['path']!=e['browserResults']]
assert any(json.loads((root/r['path']).read_text()).get('status')=='FAIL' for r in old)
print(json.dumps({'status':'PASS','candidate':'716b1945732b48d275b8f4b4d82d619e81dd61c2','selectedFiles':25,'inheritedGitAndCurrentBytes':13,'actualFileControls':controls,'restoredVerifierPass':True,'ownBrowserGroups':len(browser['checks']),'ownShotHashesVerified':shots,'savedBrowserGroups':len(saved['checks']),'originalBrowserFailurePreserved':True},indent=2))
