import pathlib,subprocess,hashlib,json,sys
root=pathlib.Path(sys.argv[1]); prefix='phase-a/launchpad/overnight/interface/';sha=lambda b:hashlib.sha256(b).hexdigest()
def blob(ref,p):return subprocess.check_output(['git','show',ref+':'+p],cwd=root)
counts={}
for commit,name in [('efe13a64d4f1afff5ea9b63721f585a18236b969','COST-BREAKDOWN-EVIDENCE.json'),('f78ce23df10af2226e8859ea626394262b197561','COST-RECORD-DETAILS-EVIDENCE.json')]:
 receipt=json.loads(blob(commit,prefix+name));n=0
 for row in receipt['files']+receipt['preserved']:
  assert sha(blob(commit,row['path']))==row['sha256'],row['path'];n+=1
 counts[name]=n
for path in [prefix+'model.mjs',prefix+'server.mjs','phase-a/src/kernel.ts','phase-a/launchpad/local/contract.mjs','phase-a/launchpad/overnight/journal/index.mjs']:
 assert (root/path).read_bytes()==blob('ff7e3e8',path),path
print(json.dumps({'candidate':subprocess.check_output(['git','rev-parse','HEAD'],cwd=root,text=True).strip(),'receiptInventoryChecks':counts,'financialAndServerSourcesUnchanged':5,'production':False},indent=2))
