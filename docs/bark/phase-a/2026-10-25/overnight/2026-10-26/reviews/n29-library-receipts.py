import hashlib,json,pathlib,subprocess,sys
root=pathlib.Path(sys.argv[1]);base=root/'phase-a/launchpad/overnight/workspace-index';sha=lambda b:hashlib.sha256(b).hexdigest()
def blob(ref,path):return subprocess.check_output(['git','show',ref+':'+path],cwd=root)
v=json.loads((base/'assembly-library/VERIFICATION.json').read_text());r=json.loads((base/'assembly-library/receipt-fix/RECEIPT.json').read_text());b=json.loads((base/'assembly-library/receipt-fix/BROWSER-RESULTS.json').read_text())
assert sha((base/v['manifest']).read_bytes())==v['manifest_sha256']
for row in v['old_artifacts']:
 data=(root/row['path']).read_bytes();assert sha(data)==row['sha256'];assert data==blob(row['source_commit'],row['path'])
assert b['nodeChecks']==17 and b['assembly']=='RUNTIME-ASSEMBLY-LIBRARY.json'
assert b['nodeCheckReceipt']=='assembly-library/NODE-RESULTS.txt'
assert sha((root/r['node_transcript']['path']).read_bytes())==r['node_transcript']['sha256']
assert '\u2139 pass 17' in (root/r['node_transcript']['path']).read_text()
assert sha((base/'assembly-library/BROWSER-RESULTS.json').read_bytes())==r['original_browser_sha256']
assert sha((root/r['corrected_browser_report']).read_bytes())==r['corrected_browser_sha256']
for shot in b['shots']:assert sha((base/'assembly-library/receipt-fix'/shot['file']).read_bytes())==shot['sha256']
for p in ['launcher.mjs','workspace-index/app.js','workspace-index/index.html','workspace-index/server.mjs','workspace-index/style.css','chart-study/server.mjs']:
 path='phase-a/launchpad/overnight/'+p;assert (root/path).read_bytes()==blob('ca3d51cd13108f0c5f427282c20278efcb40c3eb',path)
print(json.dumps({'candidate':subprocess.check_output(['git','rev-parse','HEAD'],cwd=root,text=True).strip(),'originalArtifacts':len(v['old_artifacts']),'correctedShots':len(b['shots']),'nodeCount':17,'rawMislabelledReportPreserved':True,'runtimeUnchangedInAddendum':True,'production':False},indent=2))
