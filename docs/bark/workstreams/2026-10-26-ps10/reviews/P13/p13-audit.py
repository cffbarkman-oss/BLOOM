"""Read-only recomputation of one frozen instrumentation observation; no browser campaign."""
import pathlib,subprocess,json,hashlib,copy,math
repo=pathlib.Path('/workspace/BARK-overnight-review');driver='58b01e44dc2b1f0291f637f1ae72c4af904b3aa9';evidence='71faafb53c87d728cc564afac6150279e2bc582c';runtime='6c5a96a1ba0bbfd8ecfe0b7720a052ee8f480a66';prefix='docs/bark/workstreams/2026-10-26-ps10/saved-view-responsiveness/';git=lambda rev,p:subprocess.check_output(['git','show',rev+':'+p],cwd=repo);sha=lambda b:hashlib.sha256(b).hexdigest();near=lambda a,b:abs(a-b)<1e-6
receipt=json.loads(git(evidence,prefix+'RECEIPT.json'));raw=json.loads(git(evidence,prefix+'observation-01/RESPONSIVENESS.json'));stdout=json.loads(git(evidence,prefix+'RAW.txt'))
assert receipt['runtimeCommit']==raw['runtimeCommit']==runtime;assert receipt['driver']==raw['driver'];assert sha(git(driver,receipt['driver']['path']))==receipt['driver']['sha256'];assert git(evidence,receipt['driver']['path'])==git(driver,receipt['driver']['path'])
assert subprocess.check_output(['git','diff','--name-only',driver+'^',driver],cwd=repo,text=True).splitlines()==[receipt['driver']['path']]
assert not subprocess.check_output(['git','diff','--name-only',driver,evidence,'--','phase-a'],cwd=repo).strip()
assert len(raw['source'])==receipt['sourceCount']==39 and len({r['path']for r in raw['source']})==39
for row in raw['source']:assert sha(git(runtime,row['path']))==row['sha256']
for row in receipt['evidence']:
 b=git(evidence,row['path']);assert len(b)==row['bytes']and sha(b)==row['sha256']
assert raw['cleanup']=={'browserClosed':True,'harnessClosed':True};assert raw['status']==stdout['status']=='OBSERVATIONS_RECORDED_NO_PERFORMANCE_VERDICT'
assert raw['setup'][0]['targetCount']==8 and len(raw['setup'][0]['windows'])==8
def telemetry(r):
 c=r['clockControl'];t=r['telemetry'];root=next(f for f in t['traces']if f['label']=='root');origin=root['timeOrigin'];tol=c['clockToleranceMs'];assert tol==2
 assert c['hostBefore']-tol<=c['browserClock']['dateNow']<=c['hostAfter']+tol and c['hostDateWithinSandwich']is True
 relative=origin+c['control']['eventStamp']-c['controlEpoch'];assert near(relative,c['relativeDelta']);assert abs(relative)<=tol and c['validatedBasis']=='RELATIVE_TO_TIME_ORIGIN'
 assert c['control']['isTrusted']and c['control']['key']=='j'and c['control']['target']=={'tag':'INPUT','id':'views-name'}
 controlDelay=c['control']['listenerEpoch']-(origin+c['control']['eventStamp']);assert near(controlDelay,t['ordinaryControlRawTimestampToListenerMs'])
 p=t['probe'];assert p['isTrusted']and p['key']=='k'and p['target']=={'tag':'BUTTON','id':'views-confirm'}
 stamp=origin+p['eventStamp'];assert abs(stamp-t['probeCommandEpoch'])<=tol and t['timestampMappingValidated']is True
 delay=p['listenerEpoch']-stamp;assert delay>=0 and near(delay,t['timestampToListenerMs'])and near(delay,t['rawTimestampToListenerMs'])
 start=t['restoreStart']['epoch'];end=t['qualifiedAck']['epoch'];assert t['restoreStart']['isTrusted']and start<=t['probeCommandEpoch']<=end and t['probeTimestampInsideObservedRestore']is True
 assert t['actualProbeScheduleMs']==t['probeCommandEpoch']-t['restoreCommandEpoch'];assert near(end-start,t['restoreElapsedMs'])
 entries=[x for x in root['events']if x['name']=='keydown'and abs(x['epochStart']-stamp)<=tol];assert len(entries)==t['eventTiming']['matchingEntries']==1 and entries[0]==t['eventTiming']['entry']
 event=entries[0];edelay=event['processingStart']-event['startTime'];assert edelay>=0 and near(edelay,t['eventTiming']['processingDelayMs'])and event['processingEnd']>=event['processingStart']and event['duration']>=16
 assert len(t['traces'])==9 and all(f['observerStatus']['longtask']=='OBSERVING'and abs(f['clock']['dateNow']-f['clock']['epochNow'])<=tol and not f.get('truncated',False)for f in t['traces'])
 intervals=sorted((max(start,x['epochStart']),min(end,x['epochStart']+x['duration']))for f in t['traces']for x in f['longtasks']);merged=[];positive=[]
 for a,b in intervals:
  if b<=a:continue
  positive.append((a,b))
  if merged and a<=merged[-1][1]:merged[-1][1]=max(merged[-1][1],b)
  else:merged.append([a,b])
 duration=sum(b-a for a,b in merged);assert near(duration,t['longtasks']['union']['durationMs']);assert [(a,b)for a,b in merged]==[(r['start'],r['end'])for r in t['longtasks']['union']['intervals']]
 assert near(end-start-duration,t['longtasks']['elapsedNotCoveredByObservedLongtasksMs'])
 return {'ordinaryDelayMs':controlDelay,'queuedDelayMs':delay,'eventTimingProcessingDelayMs':edelay,'restoreElapsedMs':end-start,'probeScheduleMs':t['actualProbeScheduleMs'],'positiveNormalizedTaskIntervals':len(positive),'naiveDuplicateTaskSumMs':sum(b-a for a,b in positive),'mergedLongtaskUnionMs':duration,'elapsedNotCoveredMs':end-start-duration}
values=telemetry(raw)
for key in ['restoreElapsedMs','timestampToListenerMs','eventTiming','longtasks']:assert raw['telemetry'][key]==stdout['telemetry'][key]
controls=[]
for name,mutate in [('wrong probe timestamp',lambda r:r['telemetry']['probe'].__setitem__('eventStamp',r['telemetry']['probe']['eventStamp']+10)),('ambiguous event matching',lambda r:r['telemetry']['traces'][0]['events'].append(copy.deepcopy(r['telemetry']['eventTiming']['entry']))),('naive duplicated task sum',lambda r:r['telemetry']['longtasks']['union'].__setitem__('durationMs',values['naiveDuplicateTaskSumMs']))]:
 altered=copy.deepcopy(raw);mutate(altered)
 try:telemetry(altered)
 except AssertionError:controls.append(name)
 else:raise AssertionError('tampering control accepted')
cache=pathlib.Path('/workspace/BARK-a02-evaluation/phase-a/evaluation/a02/.package-review/lightweight-charts/package/dist');cacheHashes={'lightweight-charts.standalone.development.js':'d7b74180a63bde3d282e78f8b0bee5a648a85777c21dfa8a5090593a6db8d84a','typings.d.ts':'e3d7cd2e718e92c4f61413f1b15aebb39f20c9e987a138b30e575c7843cc8c71','lightweight-charts.standalone.production.js':'e21cc5caa0226ef30bd8549c50b9ef926615f2a4ee6b4e486353477a55f598cf'}
for name,expected in cacheHashes.items():assert sha((cache/name).read_bytes())==expected
native=(cache/'lightweight-charts.standalone.development.js').read_text();resize=native[native.index('_internal_resize(width, height, forceRepaint = false)'):];assert resize.index('return;')<resize.index('if (forceRepaint)');assert 'if (this.autoSizeActive())'in native[native.index('resize(width, height, forceRepaint)'):];assert 'const screenshotCanvas = document.createElement' in native[native.index('_internal_takeScreenshot(addTopLayer = false)'):]
print(json.dumps({'status':'PASS_ONE_FROZEN_OBSERVATION_ONLY','driverCommit':driver,'evidenceCommit':evidence,'runtimeCommit':runtime,'driverSha256':receipt['driver']['sha256'],'runtimeSourcePins':39,'evidenceArtifacts':len(receipt['evidence']),'recomputed':values,'tamperingControlsRejected':controls,'cachedNativeSourceHashesVerified':cacheHashes,'vendorCodeExecuted':False,'browserModelOrNetworkCampaigns':0,'p95FpsNativeOrProductionPerformanceQualified':False},indent=2))
