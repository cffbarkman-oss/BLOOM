"""Frozen P10 source/evidence and actual disposable corruption controls; no browser/measurement."""
import pathlib,sys,json,subprocess,hashlib,statistics
root=pathlib.Path(sys.argv[1]).resolve();prefix='docs/bark/workstreams/2026-10-26-ps10/saved-chart-view/current/';sha=lambda b:hashlib.sha256(b).hexdigest()
git=lambda rev,p:subprocess.check_output(['git','show',rev+':'+p],cwd=root)
m=json.loads((root/(prefix+'SOURCE-INTEGRATION.json')).read_bytes());e=json.loads((root/(prefix+'EVIDENCE.json')).read_bytes());candidate='714e1e0426f4db1c1e43c198b924a14b61977bfa'
assert subprocess.check_output(['git','rev-parse','HEAD'],cwd=root,text=True).strip()==candidate
def source_audit():
 for k in ['currentRuntime','checks','unchangedReuse']:
  for row in m[k]:
   b=(root/row['path']).read_bytes();assert sha(b)==row['sha256'];assert b==git(candidate,row['path'])
   if row.get('before'):assert sha(git(m['base'],row['path']))==row['before']
   if k=='unchangedReuse':assert b==git(m['base'],row['path'])
 for row in m['historicalReceipts']:
  b=(root/row['path']).read_bytes();assert sha(b)==row['sha256'];assert b==git(row['commit'],row['path'])
source_audit()
for row in e['evidence']:
 b=(root/row['path']).read_bytes();assert len(b)==row['bytes'] and sha(b)==row['sha256'];assert b==git(candidate,row['path'])
assert not subprocess.check_output(['git','diff','--name-only',e['proofCommit'],candidate,'--','docs/bark/workstreams/2026-10-26-ps10/saved-chart-view/original'],cwd=root).strip()
controls=[]
for rel in ['phase-a/launchpad/overnight/chart-study/current-view.mjs','phase-a/launchpad/overnight/chart-study/workspace-v2.js']:
 p=root/rel;b=p.read_bytes()
 try:
  p.write_bytes(b+b'\n// independent corrupt source\n')
  try:source_audit()
  except AssertionError:controls.append(rel)
  else:raise AssertionError('corruption accepted')
 finally:p.write_bytes(b)
source_audit();resources=json.loads((root/(prefix+'resource/RESOURCE.json')).read_bytes());samples=resources['samples'];assert len(samples)==12
medians={}
for kind,count in sorted({(s['kind'],s.get('count',0))for s in samples}):
 rows=[s for s in samples if s['kind']==kind and s.get('count',0)==count];assert sorted(s['repetition']for s in rows)==[1,2,3]
 label=kind+(':'+str(count) if count else '');medians[label]={field:statistics.median(s['timing'][field]for s in rows)for field in ['synchronousMs','settledMs']};medians[label]['lastObservedHeap']=rows[-1]['after']['JSHeapUsedSize']
for row in resources['sources']:
 rel='phase-a/launchpad/overnight/chart-study/'+row['file'];assert sha((root/rel).read_bytes())==row['sha256']
print(json.dumps({'status':'PASS_SOURCE_AND_EVIDENCE_NOT_CANDIDATE_ACCEPTANCE','candidate':candidate,'currentRuntime':len(m['currentRuntime']),'checks':len(m['checks']),'unchangedReuse':len(m['unchangedReuse']),'historicalReceipts':len(m['historicalReceipts']),'evidenceArtifacts':len(e['evidence']),'originalProofEvidenceUnchanged':True,'actualSourceCorruptionsRejected':controls,'resourceSamplesNotRerun':len(samples),'recomputedDescriptiveMedians':medians,'productionPerformanceQualification':False},indent=2))
