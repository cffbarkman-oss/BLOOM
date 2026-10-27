from pathlib import Path
import json,hashlib,subprocess,sys
r=Path(sys.argv[1]).resolve();d=r/'docs/bark/engineering/2026-10-27-cp-c02/candidate-g2';code='11cc430b065f987d0dbf51335260fee4782b6798';base='c7fcea1a2210b26b8f56c03d08885982f81b7ae9';sha=lambda b:hashlib.sha256(b).hexdigest();git=lambda rev,p:subprocess.check_output(['git','show',rev+':'+p],cwd=r)
changes=subprocess.check_output(['git','diff','--name-only',base,code,'--','phase-a'],cwd=r,text=True).splitlines();assert changes==['phase-a/launchpad/overnight/creator-studio/app.js','phase-a/launchpad/overnight/creator-studio/index.html']
patch=subprocess.check_output(['git','diff','--abbrev=7','--no-ext-diff',base,code,'--',*changes],cwd=r);assert patch==(d/'candidate.patch').read_bytes();assert sha(patch)=='c26a0cf33b32fa860d551813fc958d33d957db16464b7053b9e9d7c18c1aad63'
for p in changes:assert (r/p).read_bytes()==git(code,p)
check=json.loads((d/'browser-01/BROWSER-RESULTS.json').read_text());assert check['status']=='FAIL';assert check['error']['message']=='curve-pending-correction STALE_COUNT_INVALID';assert len(check['checks'])==3
for row in check['source']:
 b=(r/row['path']).read_bytes();assert sha(b)==row['sha256'];assert b==git(code,row['path'])
 if row['role'].startswith('UNCHANGED'):assert b==git(base,row['path'])
stdout=(d/'full-studio.stdout.txt').read_text();assert 'tests 53' in stdout and 'pass 49' in stdout and 'fail 4' in stdout
actual=sha((r/changes[0]).read_bytes());assert stdout.count("actual: '"+actual+"'")==4;assert stdout.count("expected: '0eb3c71ee171aa52109feba0b47d23c561c42083fdda3c02429d01c7c12ef785'")==4
print(json.dumps({'status':'PASS_EXACT_SOURCE_AND_RETAINED_EVIDENCE_AUDIT_NOT_PRODUCT_ACCEPTANCE','code':code,'evidence':'8bf2b8960cd3503489c29e170a4cab5c28fd3fcb','patch_sha256':sha(patch),'runtime':{p:sha((r/p).read_bytes())for p in changes},'browser_pins':len(check['source']),'retained_browser':'3count viewport groups pass then pending correction assertion fails','retained_full_suite':'49/53pass;4active app hash mismatches only; not rerun or rewritten','local_baseline_note':'6927Mac commit object unavailable in cloud; exact base-relative twofile patch reproduces from canonical c7 content. No ancestry claim for6927.','new_model_provider_calls':0},indent=2))
