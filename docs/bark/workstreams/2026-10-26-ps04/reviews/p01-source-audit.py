import json,hashlib,pathlib,subprocess,sys
r=pathlib.Path(sys.argv[1]);p='docs/bark/workstreams/2026-10-26-ps04/product/'
sha=lambda b:hashlib.sha256(b).hexdigest()
def blob(ref,path):return subprocess.check_output(['git','show',ref+':'+path],cwd=r)
m=json.loads((r/(p+'SOURCE-INTEGRATION.json')).read_text());e=json.loads((r/(p+'IMPLEMENTATION-EVIDENCE.json')).read_text())
for row in m['runtime']+m['unchangedReuse']:assert sha((r/row['path']).read_bytes())==row['sha256'],row['path']
for row in m['unchangedReuse']+m['historicalModifiedSources']:assert sha(blob(row['sourceCommit'],row['path']))==row['sha256'],row['path']
for row in e['artifacts']:
 data=(r/row['path']).read_bytes();assert sha(data)==row['sha256'],row['path']
 if 'bytes' in row:assert len(data)==row['bytes'],row['path']
assert sha((r/(p+'SOURCE-INTEGRATION.json')).read_bytes())=='3419a8866d173581aed59130d048bb536421389eed2d259e80babb2b020d42f3'
assert m['bundleSha256']=='e21cc5caa0226ef30bd8549c50b9ef926615f2a4ee6b4e486353477a55f598cf'
print(json.dumps({'candidate':subprocess.check_output(['git','rev-parse','HEAD'],cwd=r,text=True).strip(),'status':'PASS','runtime':len(m['runtime']),'unchangedReuse':len(m['unchangedReuse']),'historicalModifiedSources':len(m['historicalModifiedSources']),'artifacts':len(e['artifacts']),'scope':'Initial frozen P01 evidence/source only; a successor requires an explicit new overlay.'},indent=2))
