import pathlib,json,hashlib,subprocess,sys
r=pathlib.Path(sys.argv[1]);p='docs/bark/workstreams/2026-10-26-ps04/product/';sha=lambda b:hashlib.sha256(b).hexdigest()
def blob(ref,path):return subprocess.check_output(['git','show',ref+':'+path],cwd=r)
m=json.loads((r/(p+'save-confirmation-fix/SOURCE-SAVE-CONFIRMATION.json')).read_text());old=(r/m['predecessor']['path']).read_bytes();assert sha(old)==m['predecessor']['sha256'];assert old==blob(m['predecessor']['canonicalCommit'],m['predecessor']['path'])
for row in json.loads(old)['runtime']:assert sha(blob(m['predecessor']['canonicalCommit'],row['path']))==row['sha256']
for row in m['runtime']+m['unchangedReuse']:assert sha((r/row['path']).read_bytes())==row['sha256']
for row in m['unchangedReuse']+m['historicalModifiedSources']:assert sha(blob(row['sourceCommit'],row['path']))==row['sha256']
e=json.loads((r/(p+'IMPLEMENTATION-EVIDENCE.json')).read_text());assert (r/(p+'IMPLEMENTATION-EVIDENCE.json')).read_bytes()==blob('e324031',p+'IMPLEMENTATION-EVIDENCE.json');superseded=[]
for row in e['artifacts']:
 assert sha(blob('e324031',row['path']))==row['sha256']
 if sha((r/row['path']).read_bytes())!=row['sha256']:superseded.append(row['path'])
assert sorted(superseded)==['phase-a/launchpad/overnight/chart-study/device-source.test.mjs','phase-a/launchpad/overnight/chart-study/device-workspace.js']
f=json.loads((r/(p+'save-confirmation-fix/EVIDENCE.json')).read_text())
for row in f['artifacts']:
 data=(r/row['path']).read_bytes();assert sha(data)==row['sha256'];assert len(data)==row['bytes']
assert (r/(p+'save-confirmation-fix/SOURCE-SAVE-CONFIRMATION.json')).read_bytes()==blob('a7656796ce704c4919551dc43a4d02eebfdecd20',p+'save-confirmation-fix/SOURCE-SAVE-CONFIRMATION.json')
print(json.dumps({'candidate':subprocess.check_output(['git','rev-parse','HEAD'],cwd=r,text=True).strip(),'status':'PASS','runtime':len(m['runtime']),'unchangedReuse':len(m['unchangedReuse']),'historicalModifiedSources':len(m['historicalModifiedSources']),'originalArtifactsAtFrozenGit':len(e['artifacts']),'originalArtifactsStillCurrent':len(e['artifacts'])-len(superseded),'explicitSupersededSources':superseded,'newCorrectionArtifacts':len(f['artifacts'])},indent=2))
