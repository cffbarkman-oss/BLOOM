"""One direct changed-browser-branch negative with exact old app bytes in disposable tree."""
import pathlib,subprocess,json,sys,hashlib
root=pathlib.Path(sys.argv[1]).resolve();bundle=pathlib.Path(sys.argv[2]).resolve();output=pathlib.Path(sys.argv[3]).resolve()
assert str(root).startswith('/tmp/bark-i03-'), 'DISPOSABLE_REVIEW_SNAPSHOT_REQUIRED'
rel='phase-a/launchpad/overnight/chart-study/app.js';path=root/rel;current=path.read_bytes()
assert hashlib.sha256(current).hexdigest()=='6aecf1656d5aec6a32d98dedeef56607ce9e7e121bc111e57bb1769480aed3f9'
old=subprocess.check_output(['git','show','753d92a9181a42443f26d285101766c880d17214:'+rel],cwd=root)
assert old!=current
try:
 path.write_bytes(old)
 check=subprocess.run(['node','phase-a/launchpad/overnight/workspace-index/source-check.mjs'],cwd=root,capture_output=True,text=True)
 assert check.returncode!=0 and 'ACTIVE_CHART_SOURCE_CHANGED' in check.stderr
 run=subprocess.run(['node','phase-a/launchpad/overnight/workspace-index/project-integration-browser-check.mjs','--viewport-retention','on','--output',str(output),'--chart-bundle',str(bundle)],cwd=root,capture_output=True,text=True)
 print(json.dumps({'scope':'EXPECTED_OLD_APP_REJECTION','oldAppSha256':hashlib.sha256(old).hexdigest(),'sourceGuardRejected':True,'browserExitCode':run.returncode,'stdout':run.stdout,'stderr':run.stderr},indent=2))
 assert run.returncode!=0
 data=json.loads((output/'BROWSER-RESULTS.json').read_text())
 assert data['status']=='FAIL' and 'MANUAL_DISPLAY_RETAINS_CURRENT_WINDOW' in data['error']['message'],data.get('error')
finally:path.write_bytes(current)
check=subprocess.run(['node','phase-a/launchpad/overnight/workspace-index/source-check.mjs'],cwd=root,capture_output=True,text=True)
assert check.returncode==0,check.stderr
print(json.dumps({'status':'PASS_NEGATIVE_CONTROL','restoredAppSha256':hashlib.sha256(path.read_bytes()).hexdigest(),'restoredSourceGuardPass':True}))
