"""Actual-file controls in an owned disposable snapshot; exact bytes restored."""
import pathlib,subprocess,json,sys,hashlib
root=pathlib.Path(sys.argv[1]).resolve();candidate='187b73ab2c3a5a128bf2e8e76abdbfa0135b381e'
def blob(path):return subprocess.check_output(['git','show',candidate+':'+path],cwd=root)
def verify():return subprocess.run(['node','engineering/ae-pilot/verify.mjs'],cwd=root,capture_output=True,text=True)
# The separately reproduced manual check writes this report in the disposable tree.
manual='engineering/ae-pilot/tasks/route-closure/evidence/RESULTS.json'
(root/manual).write_bytes(blob(manual))
assert verify().returncode==0
paths=['engineering/ae-pilot/model-control.mjs','docs/bark/engineering/2026-10-26-ae-pilot/execution/ACTUAL-START-RESULT.json']
out=[]
for name in paths:
 p=root/name;original=blob(name);assert p.read_bytes()==original
 try:
  if name.endswith('.mjs'):p.write_bytes(original+b'\n// independent corruption\n')
  else:
   obj=json.loads(original);obj['status']='SUCCESS';p.write_text(json.dumps(obj))
  result=verify();assert result.returncode!=0,name
  out.append({'path':name,'rejected':True,'exitCode':result.returncode,'originalSha256':hashlib.sha256(original).hexdigest()})
 finally:p.write_bytes(original)
assert verify().returncode==0
print(json.dumps({'scope':'ACTUAL_FILE_INTEGRITY_CONTROLS','candidate':candidate,'controls':out,'restoredVerifierPass':True},indent=2))
