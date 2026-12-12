import pathlib,json,hashlib,subprocess,sys
root=pathlib.Path(sys.argv[1]);prefix='phase-a/launchpad/overnight/wallet-response-evaluation/';proof='195a8db55131cc067977cf63f421c7e0f42b12c4';sha=lambda b:hashlib.sha256(b).hexdigest()
def blob(ref,p):return subprocess.check_output(['git','show',ref+':'+p],cwd=root)
r=json.loads((root/prefix/'fix/EVIDENCE.json').read_text());old=json.loads(blob(proof,prefix+'EVIDENCE.json'))
for f in r['files']:
 data=(root/f['path']).read_bytes();assert sha(data)==f['sha256'];assert len(data)==f['bytes']
for f in old['files']:assert sha(blob(proof,f['path']))==f['sha256']
for p in r['unchangedRuntime']:assert (root/p).read_bytes()==blob(proof,p)
result=json.loads((root/prefix/'fix/RESULTS.json').read_text());assert result['status']=='PASS' and len(result['checks'])==11
assert result['originalProofClosure']['afterSubstitution']['uncertainty'] and result['originalProofClosure']['actualUserProjection']['session']['revoked']
print(json.dumps({'candidate':subprocess.check_output(['git','rev-parse','HEAD'],cwd=root,text=True).strip(),'currentPinnedArtifacts':len(r['files']),'originalProofArtifacts':len(old['files']),'unchangedPolicyProjectionJournalSharedModule':len(r['unchangedRuntime']),'verifiedFixBrowserChecks':11,'production':False},indent=2))
