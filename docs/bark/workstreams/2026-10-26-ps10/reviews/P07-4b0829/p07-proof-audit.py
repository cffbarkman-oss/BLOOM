"""Read-only proof/source audit, no new browser/model/runtime campaign."""
import pathlib,json,hashlib,subprocess,sys,copy,math
root=pathlib.Path(sys.argv[1]).resolve();base=root/'docs/bark/workstreams/2026-10-26-ps10/chart-touch'
sha=lambda b:hashlib.sha256(b).hexdigest();read=lambda p:(root/p).read_bytes()
receipt=json.loads((base/'RECEIPT.json').read_text());source=json.loads((base/'SOURCE-INTEGRATION.json').read_text())
for f in receipt['evidence']:assert sha(read(f['path']))==f['sha256'],f['path']
assert sha((base/'SOURCE-INTEGRATION.json').read_bytes())==receipt['sourceInventorySha256']
driver=source['driver'];assert sha(read(driver['path']))==driver['sha256']==receipt['sameDriverSha256']
for f in source['runtimeSourcesUnchangedByP07']:
 assert sha(read(f['path']))==f['sha256'];assert subprocess.check_output(['git','show',f['sourceCommit']+':'+f['path']],cwd=root)==read(f['path'])
for key in ['browserHelper','reusedButtonTouchPattern']:assert sha(read(source[key]['path']))==source[key]['sha256']
assert source['currentRuntimeAppSha256']=='6aecf1656d5aec6a32d98dedeef56607ce9e7e121bc111e57bb1769480aed3f9'
early='5b2638a467bf7bf836fd95b8189828c1304dcaca'
assert subprocess.check_output(['git','show',early+':'+driver['path']],cwd=root)==read(driver['path'])
for rel in ['EARLY-RAW.txt','early/RESULTS.json','early/standalone-390.png','early/selected-project-390.png','early/selected-project-320.png']:
 path=str((base/rel).relative_to(root));assert subprocess.check_output(['git','show',early+':'+path],cwd=root)==read(path)
expected={(r['path'].split('/')[-1],r['sha256']) for r in source['runtimeSourcesUnchangedByP07']}
def valid(d):
 assert d['status']=='PASS_SUPPORTED_EARLY_TOUCH_EMULATION_NOT_NATIVE_ACCEPTANCE' and d['activation']=='early'
 assert d['driverSha256']==driver['sha256'];assert {(x['file'],x['sha256']) for x in d['sourcePins']}==expected
 assert d['bundleSha256']==source['bundleSha256']=='e21cc5caa0226ef30bd8549c50b9ef926615f2a4ee6b4e486353477a55f598cf'
 assert [(s['kind'],s['width']) for s in d['scenarios']]==[('standalone',390),('selected-project',390),('selected-project',320)]
 for s in d['scenarios']:
  assert s['startup']['maxTouchPoints']==s['currentCapability']['maxTouchPoints']==1
  assert s['startup']['touchEventProperty'] is True and s['currentCapability']['touchEventProperty'] is True
  assert s['hit']['innerTag']=='CANVAS';assert s['hit']['outerTag']==('CANVAS' if s['kind']=='standalone' else 'IFRAME')
  if s['kind']=='selected-project':assert s['hit']['outerId']=='project-chart'
  assert all(math.isfinite(v) for r in ['rangeBefore','rangeAfter'] for v in s[r].values())
  before,after=s['rangeBefore'],s['rangeAfter'];assert before['to']>before['from'];assert abs(after['from']-before['from'])>.1
  delta=(after['to']-after['from'])-(before['to']-before['from']);assert abs(delta)<1e-6 and abs(delta-s['horizontalSpanDelta'])<1e-10
  events=s['events'];assert events and all(e['trusted'] is True for e in events)
  assert any(e['type']=='pointerdown' and e['pointerType']=='touch' for e in events)
  for kind in ['touchstart','touchmove']:assert any(e['type']==kind and e['touchCount']==1 for e in events)
  assert any(e['type']=='touchend' and e['touchCount']==0 for e in events)
  assert s['dataAndDrawingStateUnchanged'] is True and s['profileUnchanged'] is True
 assert d['transport']=={'methods':['GET'],'errors':[],'consoleErrors':[],'blocked':[]}
 assert d['cleanup']=={'closed':True,'errors':[]}
 assert d['physicalDevice'] is False and d['nativeApp'] is False and d['fullWcag'] is False
d=json.loads((base/'corrected-app/RESULTS.json').read_text());valid(d)
mutations=[('untrusted-event',lambda x:x['scenarios'][0]['events'][0].update(trusted=False)),('late-capability',lambda x:x['scenarios'][0]['startup'].update(maxTouchPoints=0)),('no-pan',lambda x:x['scenarios'][0].update(rangeAfter=copy.deepcopy(x['scenarios'][0]['rangeBefore']))),('pinch-instead-of-pan',lambda x:x['scenarios'][0]['rangeAfter'].update(to=x['scenarios'][0]['rangeAfter']['to']+1)),('old-app',lambda x:x['sourcePins'][0].update(sha256='0'*64)),('missing-scenario',lambda x:x['scenarios'].pop()),('stateful-request',lambda x:x['transport']['methods'].append('POST')),('failed-cleanup',lambda x:x['cleanup'].update(closed=False))]
controls=[]
for name,mutate in mutations:
 bad=copy.deepcopy(d);mutate(bad)
 try:valid(bad)
 except AssertionError:controls.append(name)
 else:raise AssertionError('bad proof accepted: '+name)
print(json.dumps({'status':'PASS_RETAINED_PROOF_AUDIT','candidate':'4b0829aa28445c925b639d2af7199f3ae00f7c22','sourceFiles':len(source['runtimeSourcesUnchangedByP07']),'receiptArtifacts':len(receipt['evidence']),'sameDriverAndEarlyArtifactsPreserved':True,'newBrowserRuns':0,'negativeControls':controls,'scenarios':[{'kind':s['kind'],'width':s['width'],'panBars':s['rangeAfter']['from']-s['rangeBefore']['from'],'spanDelta':s['horizontalSpanDelta'],'trustedEvents':len(s['events'])} for s in d['scenarios']],'limits':'finite retained early single-touch emulation proof, not new runtime/native/production qualification'},indent=2))
