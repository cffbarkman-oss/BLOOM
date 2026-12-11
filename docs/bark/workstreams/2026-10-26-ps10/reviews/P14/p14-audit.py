from pathlib import Path
import sys,json,hashlib,subprocess,copy
r=Path(sys.argv[1]).resolve();d="docs/bark/workstreams/2026-10-26-ps10/workspace-yield";sha=lambda b:hashlib.sha256(b).hexdigest();near=lambda a,b:abs(a-b)<1e-6;git=lambda rev,p:subprocess.check_output(["git","show",rev+":"+p],cwd=r)
# Exact telemetry recomputation reused from the accepted P13 audit; no browser execution.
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
e=json.loads((r/d/"OVERLAY.json").read_text());comp=json.loads((r/d/"COMPARISON.json").read_text());values={}
for section in ["runtime","checks","artifacts"]:
 for f in e[section]:assert sha((r/f["path"]).read_bytes())==f["sha256"],f["path"]
changed=[]
for f in e["runtime"]:
 assert sha(git(e["candidateCode"],f["path"]))==f["sha256"]
 if sha(git(e["predecessor"],f["path"]))!=f["sha256"]:changed.append(f["path"])
assert changed==["phase-a/launchpad/overnight/chart-study/workspace-v2.js"]
for f in e["originalObservation"]:assert (r/f["path"]).read_bytes()==git(e["p13Evidence"],f["path"])
for name,code in [("baseline-31d",e["predecessor"]),("after-0af",e["candidateCode"])]:
 raw=json.loads((r/d/name/"RESPONSIVENESS.json").read_text());assert raw["runtimeCommit"]==code
 assert raw["driver"]["sha256"]==sha(git(e["p13Driver"],raw["driver"]["path"]))
 for f in raw["source"]:assert sha(git(code,f["path"]))==f["sha256"]
 values[name]=telemetry(raw)
 observed=comp["runs"][name]
 for key,actual in [("ordinaryTrustedTypingControlMs",values[name]["ordinaryDelayMs"]),("probeTimestampToListenerMs",values[name]["queuedDelayMs"]),("matchingEventTimingProcessingDelayMs",values[name]["eventTimingProcessingDelayMs"]),("restoreAckMs",values[name]["restoreElapsedMs"]),("longTaskUnionMs",values[name]["mergedLongtaskUnionMs"])]:assert near(observed[key],actual),(name,key)
 assert raw["cleanup"]=={"browserClosed":True,"harnessClosed":True}
 assert raw["setup"][0]["targetCount"]==8 and len(raw["setup"][0]["windows"])==8
neg=[]
for rel in ["phase-a/launchpad/overnight/chart-study/workspace-v2.js","phase-a/launchpad/overnight/workspace-index/saved-view-responsiveness-check.mjs"]:
 p=r/rel;before=p.read_bytes()
 try:
  p.write_bytes(before+b"\n// independent corruption\n");run=subprocess.run(["node","phase-a/launchpad/overnight/chart-study/workspace-yield-source-check.mjs"],cwd=r,capture_output=True,text=True);assert run.returncode!=0;assert rel in run.stderr;neg.append({"path":rel,"exit":run.returncode})
 finally:p.write_bytes(before)
print(json.dumps({"status":"PASS","code":e["candidateCode"],"runtime_pins":len(e["runtime"]),"check_pins":len(e["checks"]),"artifact_pins":len(e["artifacts"]),"originalP13artifacts":len(e["originalObservation"]),"changed_runtime":changed,"recomputed_one_pair":values,"actual_corruption_controls":neg,"new_browser_measurements":0,"performance_qualification":False},indent=2))
