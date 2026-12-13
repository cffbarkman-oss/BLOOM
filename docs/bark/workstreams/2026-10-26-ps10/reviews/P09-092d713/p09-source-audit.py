"""Exact candidate/unchanged dependency and artifact audit; no runtime/model calls."""
import pathlib,sys,json,hashlib,subprocess
root=pathlib.Path(sys.argv[1]).resolve();base=root/'docs/bark/workstreams/2026-10-26-ps10/creator-studio-entry';e=json.loads((base/'SOURCE-INTEGRATION.json').read_text());receipt=json.loads((base/'RECEIPT.json').read_text());hash=lambda b:hashlib.sha256(b).hexdigest()
def audit():
 for r in e['runtime']+e['tests']+e['unchangedN32N41P08ModelsContractsAndStyles']:assert hash((root/r['path']).read_bytes())==r['sha256'],r['path']
 for r in e['unchangedN32N41P08ModelsContractsAndStyles']+e['historicalModifiedSources']:assert hash(subprocess.check_output(['git','show',r['sourceCommit']+':'+r['path']],cwd=root))==r['sha256']
audit();assert hash((base/'SOURCE-INTEGRATION.json').read_bytes())==receipt['sourceInventorySha256']
for r in receipt['evidence']:assert hash((root/r['path']).read_bytes())==r['sha256'],r['path']
b=json.loads((base/'evidence/BROWSER-RESULTS.json').read_text());assert len(b['checks'])==8 and all(r['status']=='PASS' for r in b['checks']);assert b['rootLauncherInjected'] is False
assert e['financialOrJournalSchemaChanges'] is False and e['newOriginValidator'] is False and e['newAiEngine'] is False
controls=[]
for path in ['phase-a/launchpad/overnight/interface/creation-entry.mjs','phase-a/launchpad/overnight/creator-studio/model.mjs']:
 p=root/path;original=p.read_bytes()
 try:
  p.write_bytes(original+b'\n// independent corruption\n')
  try:audit()
  except AssertionError:controls.append(path)
  else:raise AssertionError('corruption accepted')
 finally:p.write_bytes(original)
audit();print(json.dumps({'status':'PASS','candidate':'092d7130b4d7f85bff19539df7b6d1f0046e173e','runtimeFiles':len(e['runtime']),'testFiles':len(e['tests']),'unchangedSourceGitAndCurrentPins':len(e['unchangedN32N41P08ModelsContractsAndStyles']),'historicalModifiedSourceGitPins':len(e['historicalModifiedSources']),'receiptArtifacts':len(receipt['evidence']),'freshBrowserResultsAndPngBytesMatchSavedReceipt':True,'browserGroups':len(b['checks']),'actualFileControls':controls,'sourceRestored':True,'scope':'P09_COMPONENT_SOURCE_AND_ARTIFACTS_ONLY'},indent=2))
