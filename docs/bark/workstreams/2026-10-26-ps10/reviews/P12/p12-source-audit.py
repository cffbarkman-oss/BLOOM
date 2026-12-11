"""Frozen codec-only scope and source corruption controls; no runtime integration."""
import pathlib,sys,json,subprocess,hashlib
root=pathlib.Path(sys.argv[1]).resolve();prefix='docs/bark/workstreams/2026-10-26-ps10/chart-price-view-codec/';candidate='8b22222dee875870f2ac085494ec0b254ad33152';sha=lambda b:hashlib.sha256(b).hexdigest();git=lambda rev,p:subprocess.check_output(['git','show',rev+':'+p],cwd=root)
e=json.loads(git(candidate,prefix+'EVIDENCE.json'))
def audit():
 for row in e['files']:
  b=(root/row['path']).read_bytes();assert sha(b)==row['sha256'];assert b==git(candidate,row['path'])
 for key in ['predecessor','unchanged']:
  for row in e[key]:
   b=git(row['revision'],row['path']);assert sha(b)==row['sha256']
   if key=='unchanged':assert (root/row['path']).read_bytes()==b
audit();modified=subprocess.check_output(['git','diff','--name-only',e['base'],candidate,'--','phase-a'],cwd=root,text=True).splitlines();assert sorted(modified)==sorted([r['path']for r in e['files']if r['path'].startswith('phase-a/')]) and len(modified)==3
controls=[]
for rel in ['phase-a/launchpad/overnight/chart-study/presentation.mjs','phase-a/launchpad/overnight/chart-study/data.mjs']:
 p=root/rel;b=p.read_bytes()
 try:
  p.write_bytes(b+b'\n// independent source corruption\n')
  try:audit()
  except AssertionError:controls.append(rel)
  else:raise AssertionError('source corruption accepted')
 finally:p.write_bytes(b)
audit();print(json.dumps({'status':'PASS_CODEC_SOURCE_ONLY','candidate':candidate,'changedProductFiles':modified,'sourceAndEvidenceEntries':len(e['files']),'unchangedRuntimePins':len(e['unchanged']),'predecessorSourcePins':len(e['predecessor']),'actualCorruptionsRejected':controls,'currentParserSha256':sha((root/modified[[p.endswith('/presentation.mjs')for p in modified].index(True)]).read_bytes()),'consumerIntegration':'NOT_RUN_NOT_ACCEPTED'},indent=2))
