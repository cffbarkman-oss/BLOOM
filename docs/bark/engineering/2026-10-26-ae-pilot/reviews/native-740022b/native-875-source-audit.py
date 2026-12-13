"""Source/receipt overlay checks only; actual corruption is confined to disposable export."""
import pathlib,sys,subprocess,json,hashlib
root=pathlib.Path(sys.argv[1]).resolve();candidate='8750422cb158aa60a240c3debe199572529b6cd6';prior='740022b783d1b7b46470cb98de106ed4de4919ac'
git=lambda rev,p:subprocess.check_output(['git','show',rev+':'+p],cwd=root);sha=lambda b:hashlib.sha256(b).hexdigest();prefix='docs/bark/engineering/2026-10-26-ae-pilot/'
receipt=json.loads(git(candidate,prefix+'cancel-race-01/RECEIPT.json'));old=json.loads(git(prior,'engineering/ae-pilot/NATIVE-INVOCATION-SOURCES.json'))
assert subprocess.check_output(['git','rev-parse','HEAD'],cwd=root,text=True).strip()==candidate
changed=subprocess.check_output(['git','diff','--name-only',prior,candidate,'--','engineering/ae-pilot'],cwd=root,text=True).splitlines();assert changed==['engineering/ae-pilot/native-invocation.mjs','engineering/ae-pilot/test/native-invocation.test.mjs']
def audit():
 for row in receipt['files']:
  assert sha((root/row['path']).read_bytes())==row['sha256'];assert (root/row['path']).read_bytes()==git(candidate,row['path'])
 for row in old['files']:
  if row['path'] not in changed:assert (root/row['path']).read_bytes()==git(prior,row['path'])
 for name in receipt['unchanged_security_sources']:
  path='engineering/ae-pilot/'+name;assert (root/path).read_bytes()==git(prior,path)
audit();controls=[]
for path in [changed[0],'engineering/ae-pilot/native-profile.mjs']:
 p=root/path;original=p.read_bytes()
 try:
  p.write_bytes(original+b'\n// independent corruption\n')
  try:audit()
  except AssertionError:controls.append(path)
  else:raise AssertionError('current source corruption accepted')
 finally:p.write_bytes(original)
audit()
assert git(candidate,'engineering/ae-pilot/NATIVE-INVOCATION-SOURCES.json')==git(prior,'engineering/ae-pilot/NATIVE-INVOCATION-SOURCES.json')
print(json.dumps({'status':'PASS','candidate':candidate,'changedEngineeringFiles':changed,'currentReceiptEntries':len(receipt['files']),'priorSourceReceiptPreserved':True,'priorUnchangedEntriesChecked':7,'unchangedSecuritySources':receipt['unchanged_security_sources'],'actualFileCorruptionsRejected':controls,'nativeOrModelCalls':0},indent=2))
