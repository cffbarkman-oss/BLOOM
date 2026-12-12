"""Frozen I06 source/history/raw artifact audit, no application/browser execution."""
import pathlib,sys,json,subprocess,hashlib,re
root=pathlib.Path(sys.argv[1]).resolve();fresh=pathlib.Path(sys.argv[2]).resolve();code='6c5a96a1ba0bbfd8ecfe0b7720a052ee8f480a66';evidence='ac2d633b167f360c7a4e40f55dd3c24df9b87abd';prefix='docs/bark/workstreams/2026-10-26-ps10/integration/views-proposals-01/';manifestPath='phase-a/launchpad/overnight/workspace-index/RUNTIME-ASSEMBLY-PS10-VIEWS-PROPOSALS.json';sha=lambda b:hashlib.sha256(b).hexdigest();git=lambda rev,p:subprocess.check_output(['git','show',rev+':'+p],cwd=root)
m=json.loads(git(code,manifestPath));old=json.loads(git(evidence,prefix+'CHECKS.json'));new=json.loads((fresh/'CHECKS.json').read_bytes());assert m['dependencies']['PS10-P10']=='e8b66e7bd83d9893eeacc2bf1f1daed49e2eeaa1';assert m['dependencies']['PS10-P11']=='f059e16c2340ac3747b152871e56992d4e4cec2c';assert old['integratedCodeCommit']==new['integratedCodeCommit']==code;assert old['observedHead']==new['observedHead']==code
assert old['sourcePins']==new['sourcePins'];assert len(old['sourcePins'])==94
for row in old['sourcePins']:assert sha(git(code,row['path']))==row['sha256'] and sha((root/row['path']).read_bytes())==row['sha256']
assert not subprocess.check_output(['git','diff','--name-only',code,evidence,'--','phase-a'],cwd=root).strip()
assert git(code,'phase-a/launchpad/overnight/launcher.mjs')==git('c1c226cb6039bab45cba4637b506745a76576826','phase-a/launchpad/overnight/launcher.mjs')
previous=0;pointer=m['previousManifest']
while pointer:
 raw=git(code,pointer['path']);assert sha(raw)==pointer['sha256'];assert raw==git(pointer['commit'],pointer['path']);previous+=1;pointer=json.loads(raw).get('previousManifest')
assert previous==15
for key in ['runtime','chartSources','responseSources','contextSources','companionSources']:
 for row in m[key]:assert git(code,row['path'])==git(row['sourceCommit'],row['path']) and sha(git(code,row['path']))==row['sha256']
parser='phase-a/launchpad/overnight/chart-study/presentation.mjs';assert sha(git(code,parser))=='a20b1c8c68e9517c9b95ffa1a10a815673ac62791e344b337e52bc63214b6fca'
held='1e664a1943ddacf699d96035988b86c26bc47386';assert json.loads(git(held,manifestPath))['dependencies']['PS10-P10']=='714e1e0426f4db1c1e43c198b924a14b61977bfa'
pngs=[];groups=0
for report in [old,new]:
 assert report['status']=='PASS_LOCAL_INTEGRATION_NOT_INDEPENDENT_ACCEPTANCE' and len(report['stages'])==3
 for stage in report['stages']:
  assert stage['exitCode']==0
  for stream in ['stdout','stderr']:
   path=stage['name']+'-'+stream+'.txt';b=git(evidence,prefix+path)if report is old else(fresh/path).read_bytes();assert sha(b)==stage[stream+'Sha256']
   if stage['name']=='node'and stream=='stdout':assert re.search(r'(?:ℹ|#) tests 24\b',b.decode())and re.search(r'(?:ℹ|#) fail 0\b',b.decode())
for name,count in [('saved-view',3),('beneficiary-proposal',5)]:
 oldResult=json.loads(git(evidence,prefix+name+'/BROWSER-RESULTS.json'));result=json.loads((fresh/name/'BROWSER-RESULTS.json').read_bytes());assert len(result['checks'])==len(oldResult['checks'])==count and all(c['status']=='PASS'for c in result['checks']);groups+=count
 for shot in result['screenshots']:
  oldShot=next(x for x in oldResult['screenshots']if x['path']==shot['path']);a=(fresh/name/shot['path']).read_bytes();b=git(evidence,prefix+name+'/'+shot['path']);assert sha(a)==shot['sha256']and sha(b)==oldShot['sha256'];pngs.append({'path':name+'/'+shot['path'],'freshSha256':sha(a),'savedSha256':sha(b),'byteIdentical':a==b})
print(json.dumps({'status':'PASS_EXACT_I06_HISTORY_SOURCE_AND_RAW_EVIDENCE','code':code,'evidence':evidence,'sourcePins':94,'nodeGroupsActual':24,'actualBrowserGroups':groups,'priorManifestsBytePreserved':previous,'held714ManifestStillAvailable':held,'acceptedI05LauncherUnchanged':True,'currentParserIsV4':True,'rootCompositionMatchesComponentSourcePins':True,'pngs':pngs,'transitiveClosureOrPerformanceSecurityQualification':False},indent=2))
