"""Run after the two finite browser probes; use only disposable trees."""
import hashlib,json,subprocess,sys
from pathlib import Path
r,p=map(Path,sys.argv[1:3]); here=r/'phase-a/launchpad/overnight/contrast-check'
digest=lambda b:hashlib.sha256(b).hexdigest()
git=lambda ref,path:subprocess.check_output(['git','show',ref+':'+path],cwd=r)
before=json.loads((here/'evidence/before/RESULTS.json').read_text());after=json.loads(Path('/tmp/n33-independent-after/RESULTS.json').read_text())
samples=0
def lum(c):
 v=[x/255 for x in c];v=[x/12.92 if x<=.04045 else ((x+.055)/1.055)**2.4 for x in v]
 return sum(x*y for x,y in zip(v,[.2126,.7152,.0722]))
def contrast(c,b):
 a,z=sorted([lum(c),lum(b)]);return (z+.05)/(a+.05)
for b,a in zip(before['results'],after['results']):
 assert b['folder']==a['folder'] and b['stateAndJournalUnchanged'] and a['stateAndJournalUnchanged']
 for x,y in zip(b['measurements'],a['measurements']):
  assert x['width']==y['width'] and x['height']==y['height'] and x['skipped']==y['skipped']
  assert len(x['samples'])==len(y['samples']);assert not y['failures']
  for old,new in zip(x['samples'],y['samples']):
   samples+=1
   for k in ['text','element','class','background','fontSize','fontWeight','threshold']:assert old[k]==new[k],(b['folder'],k)
   if old['foreground']=='rgb(133, 129, 139)':assert new['foreground']=='rgb(150, 145, 155)'
   else:assert old['foreground']==new['foreground']
   rgb=[float(i.strip()) for i in new['foreground'].removeprefix('rgb(').removesuffix(')').split(',')]
   assert abs(contrast(rgb,new['background'])-new['ratio'])<.0001
 assert sum(len(x['failures']) for x in b['measurements'])=={'beneficiary-study':21,'creator-studio':33,'community-study':6}[b['folder']]
receipt=json.loads((here/'REUSE-RECORD.json').read_text())
for row in receipt['sources']:
 old=git(receipt['base'],row['path']);assert digest(old)==row['sha256']
 current=git('HEAD',row['path']);expected=old.replace(b'--faint:#85818b',b'--faint:#96919b') if row['path'].endswith('/style.css') else old
 assert current==expected
for row in receipt['preEvidence']:
 assert digest(git(row['commit'],row['path']))==row['sha256']==digest((here/row['saved']).read_bytes())
# Restore the corrected CSS, then prove unrelated CSS and runtime edits fail the actual gate before browser start.
for row in receipt['sources']:
 if row['path'].endswith('/style.css'):(r/row['path']).write_bytes(git('HEAD',row['path']))
controls=[]
for relative in ['phase-a/launchpad/overnight/beneficiary-study/style.css','phase-a/launchpad/overnight/creator-studio/app.js']:
 f=r/relative;original=f.read_bytes()
 try:
  f.write_bytes(original+b'\n/* independent corruption */\n')
  run=subprocess.run(['node',str(here/'check.mjs'),'--phase','after'],cwd=r,capture_output=True,text=True)
  assert run.returncode and 'ONLY_DECLARED_STYLE_DELTA_OR_UNCHANGED_SOURCE' in run.stderr
  controls.append(relative)
 finally:f.write_bytes(original)
# N17: the old pattern hash remains enforced at the recorded Git base, while a current borrowed style is not runtime.
n17=p/'phase-a/launchpad/overnight/progression-study';rr=n17/'REUSE-RECORD.json';orig=rr.read_bytes();records=json.loads(orig)
row=next(x for x in records['sources'] if x['path']=='phase-a/launchpad/overnight/beneficiary-study/style.css')
assert digest(subprocess.check_output(['git','show',records['base']+':'+row['path']],cwd=p))==row['sha256']
def run_n17():return subprocess.run(['node','--test',str(n17/'model.test.mjs')],cwd=p,capture_output=True,text=True)
try:
 row['sha256']='0'*64;rr.write_text(json.dumps(records));bad=run_n17();assert bad.returncode and 'at recorded base Git blob' in bad.stdout
finally:rr.write_bytes(orig)
runtime=p/'phase-a/launchpad/ui/browser.mjs';orig=runtime.read_bytes()
try:
 runtime.write_bytes(orig+b'\n// independent current-byte corruption\n');bad=run_n17();assert bad.returncode and 'current immutable/runtime source' in bad.stdout
finally:runtime.write_bytes(orig)
print(json.dumps({'candidate':'9918b294c8c3e4b7b58d9adcadca6a83c4577503','patternCandidate':'1d98e1d9c0354c1d9fcbc9c1b613a27fd95afdd7','comparedSamples':samples,'failedBefore':60,'failedAfter':0,'contrastMath':'independently recomputed from recorded RGB/background','onlyColorChange':True,'sourceControlsRejected':controls,'patternWrongHashRejected':True,'currentRuntimeCorruptionRejected':True},indent=2))
