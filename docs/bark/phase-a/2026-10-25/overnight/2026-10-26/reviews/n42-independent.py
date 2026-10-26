import pathlib,json,math,statistics,hashlib,subprocess,datetime,base64,xml.etree.ElementTree as ET,sys
from urllib.parse import urlparse
root=pathlib.Path(sys.argv[1]);here=root/'phase-a/launchpad/overnight/performance-check';sha=lambda b:hashlib.sha256(b).hexdigest()
read=lambda p:json.loads((here/p).read_text());contract=read('RESUME-CONTRACT.json');initial=read('CONTRACT.json');r=read('RESUMED-RESULTS.json');old=read('RESULTS.json')
def stat(xs):
 xs=sorted(xs);assert all(math.isfinite(x) and x>=0 for x in xs);return {'count':len(xs),'median':statistics.median(xs) if xs else None,'p95':xs[math.ceil(len(xs)*.95)-1] if xs else None,'max':max(xs) if xs else None}
def same(a,b):
 assert a.keys()==b.keys()
 for k in a:assert a[k]==b[k] or abs(a[k]-b[k])<1e-8,(k,a[k],b[k])
assert r['contractSha256']==sha((here/'RESUME-CONTRACT.json').read_bytes())
assert old['contractSha256']==sha((here/'CONTRACT.json').read_bytes())
for p in ['ATTEMPT.json','CONTRACT.json','RESULTS.json','measure.mjs']:assert (here/p).read_bytes()==(here/'original-attempt'/p).read_bytes()
assert old['status']=='STOPPED_WITH_FAILURE' and len(old['scenarios'])==1 and len(old['scenarios'][0]['results'])==20
assert 'every(u=>u.startsWith(h.origin' in (here/'measure.mjs').read_text()
for c,runner in [(initial,'measure.mjs'),(contract,'resume.mjs')]:
 assert sha((here/runner).read_bytes())==c['runnerSha256']
 for pin in c['sources']:
  blob=subprocess.check_output(['git','show',c['base']+':'+pin['path']],cwd=root);assert sha(blob)==pin['sha256'];assert blob==(root/pin['path']).read_bytes()
  assert subprocess.check_output(['git','rev-parse',c['base']+':'+pin['path']],cwd=root,text=True).strip()==pin['gitBlob']
 for pin in c['ownSources']:assert sha((root/pin['path']).read_bytes())==pin['sha256']
for f in read('EVIDENCE.json')['files']:assert sha((root/f['path']).read_bytes())==f['sha256'],f['path']
result=[]
for s,c in zip(r['scenarios'],contract['scenarios']):
 assert s['id']==c['id'] and s['rows']==c['rows'] and s['admittedSha256']==c['sha256']
 assert [x['id'] for x in s['results']]==['zoom-in','fit']*10
 for x in s['results']:
  assert x['changed'] and x['status']=='OBSERVED' and x['rangeBefore']!=x['rangeAfter'] and x['bufferBefore']!=x['bufferAfter']
  assert s['controlPhaseStart']<=x['start']<=x['end']<=s['controlPhaseEnd']
  assert abs(x['durationMs']-(x['end']-x['start']))<1e-8 and abs(x['durationMs']-x['settledMs']-x['postSettleMs'])<1e-8
  assert x['endpointReadMs']<=x['durationMs'] and x['baselineReadMs']>=0
 for k in ['zoom-in','fit']:same(stat([x['durationMs'] for x in s['results'] if x['id']==k]),s['controlSummary'][k])
 f=s['frames'];delta=[b-a for a,b in zip(f['timestamps'],f['timestamps'][1:])];assert delta==f['deltasMs'];same(stat(delta),f['summary']);assert f['intervalCount']==len(delta)==len(f['timestamps'])-1
 assert f['finishedAt']-f['requestedAt']>=3000 and len(f['gestureEvents'])==40
 assert all(f['requestedAt']<=e['timestamp']<=f['finishedAt'] for e in f['gestureEvents'])
 assert s['observedURLs']==[x['url'] for x in s['urlClassification']]
 origins=set()
 for entry in s['urlClassification']:
  u=entry['url'];p=urlparse(u);assert entry['allowed']
  if p.scheme in ['http','https']:
   assert p.scheme=='http' and p.hostname=='127.0.0.1' and p.port and entry['classification']=='same-origin-http';origins.add(p.netloc)
  else:
   assert u.startswith('data:image/svg+xml;base64,') and entry['classification']=='embedded-data-image';svg=ET.fromstring(base64.b64decode(u.split(',',1)[1]));assert all(el.tag.split('}')[-1]!='script' for el in svg.iter());assert all(not value.startswith(('http:','https:','javascript:')) for el in svg.iter() for key,value in el.attrib.items() if key.endswith('href'))
 assert len(origins)==1 and not s['externalRequests'] and not s['browserErrors'] and not s['consoleErrors']
 assert all(x['duration']>=50 for x in s['longTasks'])
 result.append({'id':s['id'],'controls':s['controlSummary'],'rAF':f['summary'],'inWindowGestureEvents':40,'medianEndpointReadMs':statistics.median(x['endpointReadMs'] for x in s['results']),'longTaskCount':len(s['longTasks']),'maxLongTaskMs':max(x['duration'] for x in s['longTasks'])})
date=lambda s:datetime.datetime.fromisoformat(s.replace('Z','+00:00'))
gap=lambda a,b:(date(a)-date(b)).total_seconds()*1000
active=old['aggregateRuntimeMs']+r['currentRunRuntimeMs'];assert abs(active-r['aggregateRuntimeMs'])<1e-8
bound=active+gap(read('ATTEMPT.json')['startedUtc'],initial['preparedAt'])+gap(read('REPEAT-ATTEMPT.json')['startedUtc'],contract['preparedAt']);assert bound<600000
assert r['automaticRepeats']==0 and r['justifiedRepeat']['priorResultSha256']==sha((here/'RESULTS.json').read_bytes())
a=(here/'measure.mjs').read_text();b=(here/'resume.mjs').read_text()
for start,end in [('const probe=`','try{for(const scenario'),('row.controlPhaseStart=','await ev(\'document.getElementById("chart")'),('await ev(\'document.getElementById("chart")','row.externalRequests=')]:assert a[a.index(start):a.index(end)]==b[b.index(start):b.index(end)]
print(json.dumps({'candidate':subprocess.check_output(['git','rev-parse','HEAD'],cwd=root,text=True).strip(),'sourcePins':len(contract['sources']),'evidenceFiles':len(read('EVIDENCE.json')['files']),'currentControlSamples':60,'excludedPriorControlSamples':20,'activeIntervalsMs':active,'conservativeBoundMs':round(bound,6),'recomputed':result,'newBrowserRuns':0,'production':False},indent=2))
