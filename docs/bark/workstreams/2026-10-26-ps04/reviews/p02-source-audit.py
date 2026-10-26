import pathlib,json,hashlib,subprocess,sys
r=pathlib.Path(sys.argv[1]);p='docs/bark/workstreams/2026-10-26-ps04/product/p02/';sha=lambda b:hashlib.sha256(b).hexdigest()
def blob(ref,path):return subprocess.check_output(['git','show',ref+':'+path],cwd=r)
m=json.loads((r/(p+'SOURCE-INTEGRATION.json')).read_text());e=json.loads((r/(p+'EVIDENCE.json')).read_text())
for row in m['runtime']+m['unchangedReuse']:assert sha((r/row['path']).read_bytes())==row['sha256']
for row in m['unchangedReuse']+m['historicalModifiedSources']:assert sha(blob(row['sourceCommit'],row['path']))==row['sha256']
old=m;history=0
while old.get('predecessor'):
 ref=old['predecessor'];data=(r/ref['path']).read_bytes();assert data==blob(ref['canonicalCommit'],ref['path']);assert sha(data)==ref['sha256'];old=json.loads(data)
 for row in old['runtime']:assert sha(blob(ref['canonicalCommit'],row['path']))==row['sha256']
 history+=1
assert history==2
for row in e['artifacts']:
 data=(r/row['path']).read_bytes();assert sha(data)==row['sha256'];assert len(data)==row['bytes']
assert e['checks']=={'focusedBrowserGroups':7,'existingP01BoundaryGroups':12,'sourceIntegrity':1}
print(json.dumps({'candidate':subprocess.check_output(['git','rev-parse','HEAD'],cwd=r,text=True).strip(),'status':'PASS','runtime':len(m['runtime']),'unchangedReuse':len(m['unchangedReuse']),'historicalModifiedSources':len(m['historicalModifiedSources']),'layeredPredecessors':history,'currentArtifacts':len(e['artifacts'])},indent=2))
