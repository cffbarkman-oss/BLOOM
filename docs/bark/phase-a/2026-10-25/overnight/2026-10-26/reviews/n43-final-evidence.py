import pathlib,subprocess,hashlib,json,sys
root=pathlib.Path(sys.argv[1]);old='23ffeb5d2f0bd0359ecabf7db410edf11f43ef23';candidate='894cf5e1918d7f418f2da3b7dfb076f88640b2a2';prefix='phase-a/launchpad/overnight/creator-studio/legacy-inspection-2026-10-26/';sha=lambda b:hashlib.sha256(b).hexdigest()
def blob(ref,p):return subprocess.check_output(['git','show',ref+':'+p],cwd=root)
s=json.loads(blob(old,prefix+'SOURCE-RECORD.json'));original=json.loads(blob(old,prefix+'INTEGRATION.json'));fix=json.loads(blob(candidate,prefix+'normal-evidence-correction/INTEGRATION.json'));changed={r['path']:r for r in fix['currentRuntime']}
counts={}
for ref,folder in [(old,''),(candidate,'normal-evidence-correction/')]:
 e=json.loads(blob(ref,prefix+folder+'EVIDENCE.json'))
 for row in e['files']:assert sha(blob(ref,prefix+folder+row['path']))==row['sha256'],row['path']
 counts[folder or 'original']=len(e['files'])
for row in original['unchangedDependencies']:
 expected=changed.get(row['path'],row)['sha256'];assert sha((root/row['path']).read_bytes())==expected
for row in fix['currentRuntime']:
 assert sha(blob(old,row['path']))==row['before'];assert sha((root/row['path']).read_bytes())==row['sha256']
for p in ['server.mjs','inspection-receipt.mjs','appearance.mjs','model.mjs','draft-storage.mjs','draft-admission.mjs']:
 path='phase-a/launchpad/overnight/creator-studio/'+p;assert (root/path).read_bytes()==blob(old,path)
assert (root/'phase-a/launchpad/overnight/journal/index.mjs').read_bytes()==blob(old,'phase-a/launchpad/overnight/journal/index.mjs')
print(json.dumps({'candidate':candidate,'evidenceInventoryCounts':counts,'explicitCurrentRuntimeOverlays':len(changed),'serverReceiptCoreModulesUnchanged':7,'exactReproSha256':sha((pathlib.Path(__file__).parent/'n43-stale-metadata-repro.mjs').read_bytes()),'production':False},indent=2))
