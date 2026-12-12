"""Exact e8 correction chain, actual current-selector mutations, retained timing aggregation."""
import pathlib,sys,json,subprocess,hashlib,statistics
root=pathlib.Path(sys.argv[1]).resolve();candidate='e8b66e7bd83d9893eeacc2bf1f1daed49e2eeaa1';base='714e1e0426f4db1c1e43c198b924a14b61977bfa';prefix='docs/bark/workstreams/2026-10-26-ps10/saved-chart-view/';sha=lambda b:hashlib.sha256(b).hexdigest();git=lambda rev,p:subprocess.check_output(['git','show',rev+':'+p],cwd=root)
fix=json.loads(git(candidate,prefix+'natural-width-fix/SOURCE-INTEGRATION.json'));old=json.loads(git(base,prefix+'current/SOURCE-INTEGRATION.json'));e=json.loads(git(candidate,prefix+'natural-width-fix/EVIDENCE.json'))
assert subprocess.check_output(['git','rev-parse','HEAD'],cwd=root,text=True).strip()==candidate
expected={'phase-a/launchpad/overnight/chart-study/'+p for p in ['app.js','workspace-v2.js','current-view-source.test.mjs','current-view-rejection-check.mjs']};assert {r['path']for r in fix['currentRuntime']}==expected
assert set(subprocess.check_output(['git','diff','--name-only',base,candidate,'--','phase-a'],cwd=root,text=True).splitlines())==expected
assert (root/fix['predecessor']['path']).read_bytes()==git(base,fix['predecessor']['path']);assert sha(git(base,fix['predecessor']['path']))==fix['predecessor']['sha256']
replacement={r['path']:r for r in fix['currentRuntime']}
for r in fix['currentRuntime']:
 assert sha((root/r['path']).read_bytes())==r['sha256'];assert (root/r['path']).read_bytes()==git(candidate,r['path'])
 if r.get('before'):assert sha(git(base,r['path']))==r['before']
for k in ['currentRuntime','checks','unchangedReuse']:
 for r in old[k]:
  assert sha(git(base,r['path']))==r['sha256'];assert (root/r['path']).read_bytes()==git(candidate if r['path']in replacement else base,r['path'])
for r in old['historicalReceipts']:assert (root/r['path']).read_bytes()==git(r['commit'],r['path'])and sha((root/r['path']).read_bytes())==r['sha256']
for r in e['evidence']:
 b=(root/r['path']).read_bytes();assert sha(b)==r['sha256'];assert b==git(candidate,r['path'])
assert not subprocess.check_output(['git','diff','--name-only',base,candidate,'--',prefix+'current',prefix+'original'],cwd=root).strip()
controls=[];check=['node','--test','phase-a/launchpad/overnight/chart-study/current-view-source.test.mjs']
for name in ['app.js','workspace-v2.js']:
 p=root/'phase-a/launchpad/overnight/chart-study'/name;b=p.read_bytes()
 try:
  p.write_bytes(b+b'\n// independent source corruption\n');r=subprocess.run(check,cwd=root,stdout=subprocess.PIPE,stderr=subprocess.PIPE);assert r.returncode!=0;controls.append({'file':name,'sourceSelectorExit':r.returncode})
 finally:p.write_bytes(b)
assert subprocess.run(check,cwd=root,stdout=subprocess.PIPE,stderr=subprocess.PIPE).returncode==0
summaries={}
for version in ['current','natural-width-fix']:
 resource=json.loads(git(candidate,prefix+version+'/resource/RESOURCE.json'));rows=resource['samples'];assert len(rows)==12
 for r in resource['sources']:
  rel='phase-a/launchpad/overnight/chart-study/'+r['file'];assert sha(git(base if version=='current' else candidate,rel))==r['sha256']
 summary={}
 for kind,count in sorted({(r['kind'],r.get('count',0))for r in rows}):
  a=[r for r in rows if r['kind']==kind and r.get('count',0)==count];assert sorted(r['repetition']for r in a)==[1,2,3];summary[kind+(':'+str(count)if count else '')]={k:statistics.median(r['timing'][k]for r in a)for k in ['synchronousMs','settledMs']}
 summaries[version]=summary
print(json.dumps({'status':'PASS_EXACT_CORRECTION_SOURCE_AND_RETAINED_STATS','candidate':candidate,'currentChangedSourceEntries':4,'unchangedOriginalRuntimeAndChecks':len(old['currentRuntime'])+len(old['checks'])-3,'unchangedReuse':len(old['unchangedReuse']),'historicalReceipts':len(old['historicalReceipts']),'correctedEvidenceArtifacts':len(e['evidence']),'originalCurrentAndProofFoldersUnchanged':True,'v4ParserUnchanged':sha((root/'phase-a/launchpad/overnight/chart-study/presentation.mjs').read_bytes()),'serverUnchanged':sha((root/'phase-a/launchpad/overnight/chart-study/server.mjs').read_bytes()),'actualSelectorCorruptionsRejected':controls,'retainedTimingSamplesNotRerun':24,'recomputedDescriptiveMedians':summaries,'p95OrCh22PerformanceAcceptance':False,'nativeModelFinancialCalls':0},indent=2))
