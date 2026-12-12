import pathlib,subprocess,hashlib,json,sys
root=pathlib.Path(sys.argv[1]);prefix='phase-a/launchpad/overnight/creator-studio/';sha=lambda b:hashlib.sha256(b).hexdigest();candidate='58305bb1b95e96dc27607063de4e3e7568514120'
def blob(ref,p):return subprocess.check_output(['git','show',ref+':'+p],cwd=root)
e=json.loads(blob(candidate,prefix+'assistance-integration-2026-10-26/EVIDENCE.json'));s=json.loads(blob(candidate,prefix+'assistance-integration-2026-10-26/SOURCE-RECORD.json'));i=json.loads(blob(candidate,prefix+'assistance-integration-2026-10-26/INTEGRATION.json'))
for row in e['files']:assert sha(blob(candidate,prefix+'assistance-integration-2026-10-26/'+row['path']))==row['sha256'],row['path']
for row in s['sources']:assert sha(blob(s['base'],row['path']))==row['sha256'],row['path']
for row in i['unchangedDependencies']:assert (root/row['path']).read_bytes()==blob(s['base'],row['path'])
for row in i['unchangedDependencies']:
 p=root/row['path'];original=p.read_bytes()
 try:
  p.write_bytes(original+b'\n// independent startup corruption control\n')
  code="import {startStudioHarness} from './phase-a/launchpad/overnight/creator-studio/server.mjs';try{const h=await startStudioHarness();await h.close();process.exitCode=2}catch(e){if(e.message!=='ACCEPTED_STUDIO_ASSISTANCE_SOURCE_CHANGED')throw e}"
  r=subprocess.run(['node','--input-type=module','-e',code],cwd=root,capture_output=True);assert r.returncode==0,r.stderr.decode()
 finally:p.write_bytes(original)
print(json.dumps({'candidate':candidate,'evidenceFiles':len(e['files']),'sourcePins':len(s['sources']),'unchangedDependencies':len(i['unchangedDependencies']),'actualStartupCorruptionsRejected':len(i['unchangedDependencies']),'runtimeFiles':len(i['currentRuntime']),'production':False},indent=2))
