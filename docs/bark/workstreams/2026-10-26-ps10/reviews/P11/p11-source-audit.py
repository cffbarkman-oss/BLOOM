"""Audit frozen provenance and invoke current default checker against two actual file corruptions."""
import pathlib,json,subprocess,hashlib,sys
root=pathlib.Path(sys.argv[1]).resolve();prefix='docs/bark/workstreams/2026-10-26-ps10/beneficiary-proposal/';candidate='f059e16c2340ac3747b152871e56992d4e4cec2c';sha=lambda b:hashlib.sha256(b).hexdigest();git=lambda rev,p:subprocess.check_output(['git','show',rev+':'+p],cwd=root)
e=json.loads(git(candidate,prefix+'EVIDENCE.json'));assert (root/(prefix+'EVIDENCE.json')).read_bytes()==git(candidate,prefix+'EVIDENCE.json')
for row in e['files']+e['inherited']:
 data=(root/row['path']).read_bytes();assert sha(data)==row['sha256'];assert data==git(row.get('revision',candidate),row['path'])
changed=subprocess.check_output(['git','diff','--name-only',e['base'],candidate],cwd=root,text=True).splitlines();assert all(p.startswith(prefix)or p.startswith('phase-a/launchpad/overnight/beneficiary-study/')for p in changed)
check=['node','phase-a/launchpad/overnight/beneficiary-study/proposal-source-check.mjs'];controls=[]
for path in ['phase-a/launchpad/overnight/beneficiary-study/proposal-form.mjs','phase-a/launchpad/overnight/beneficiary-study/model.mjs']:
 p=root/path;original=p.read_bytes()
 try:
  p.write_bytes(original+b'\n// independent corrupt file\n');result=subprocess.run(check,cwd=root,stdout=subprocess.PIPE,stderr=subprocess.PIPE);assert result.returncode!=0;controls.append({'path':path,'exit':result.returncode})
 finally:p.write_bytes(original)
assert subprocess.run(check,cwd=root,stdout=subprocess.PIPE,stderr=subprocess.PIPE).returncode==0
original=json.loads(git(candidate,e['browserResults']));current=sorted((root/(prefix+'evidence')).glob('browser-*/RESULTS.json'))[-1];fresh=json.loads(current.read_bytes());assert fresh['startedUtc']!=original['startedUtc'];assert fresh['status']==original['status']
assert len(fresh['checks'])==7 and all(c['status']=='PASS'for c in fresh['checks']);assert all(row['method']=='GET'for row in fresh['transport']['audit']);assert not any(fresh['transport'][k]for k in ['blocked','errors','consoleErrors'])
for row in fresh['shots']:
 assert sha((current.parent/row['file']).read_bytes())==row['sha256'];assert row['sha256']==next(s['sha256']for s in original['shots']if s['file']==row['file']);assert row['clientWidth']==row['scrollWidth']
print(json.dumps({'status':'PASS_SOURCE_EVIDENCE_NOT_WHOLE_APP_QUALIFICATION','candidate':candidate,'activeSourceAndEvidenceEntries':len(e['files']),'inheritedPins':len(e['inherited']),'actualDefaultCheckerCorruptionsRejected':controls,'freshBrowserGroups':len(fresh['checks']),'allFreshPngBytesMatchSaved':len(fresh['shots']),'freshBrowserResultPath':str(current.relative_to(root)),'acceptedEntitlementSha256':next(r['sha256']for r in e['inherited']if r['path'].endswith('entitlement/RESULTS.json')),'financialOperationsOrModelCalls':0},indent=2))
