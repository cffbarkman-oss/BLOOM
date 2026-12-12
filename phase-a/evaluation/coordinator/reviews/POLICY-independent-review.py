import sys,tempfile,pathlib,json,hashlib,subprocess,copy
sys.path.insert(0,'phase-a/evaluation/coordinator/reuse')
from validate_reuse import ROOT,validate_current_policy,HISTORICAL_CAPSULE_PATH,HISTORICAL_CAPSULE_SHA256
p=json.loads((ROOT/'docs/bark/CURRENT-PLAN.json').read_text());e=json.loads((ROOT/p['effective_launchpad_history_policy']).read_text());files=['docs/bark/CURRENT-PLAN.json',p['marketplace_current_record'],p['effective_launchpad_history_policy'],HISTORICAL_CAPSULE_PATH]
assert hashlib.sha256(subprocess.check_output(['git','show','eaabef17f4cc1403ea541d373c5dbf30c2e493ff:'+HISTORICAL_CAPSULE_PATH])).hexdigest()==HISTORICAL_CAPSULE_SHA256
rejected=[]
with tempfile.TemporaryDirectory(prefix='bark-policy-independent-') as name:
 root=pathlib.Path(name)
 def reset():
  for f in files:
   dst=root/f;dst.parent.mkdir(parents=True,exist_ok=True)
   if dst.is_symlink():dst.unlink()
   dst.write_bytes((ROOT/f).read_bytes())
 def mutate(file,fn):
  target=root/file;v=json.loads(target.read_text());fn(v);target.write_text(json.dumps(v))
 def denies(label,change):
  reset();change()
  try:validate_current_policy(root)
  except (AssertionError,KeyError,FileNotFoundError):rejected.append(label)
  else:raise AssertionError('ACCEPTED '+label)
 reset();assert validate_current_policy(root)['history_not_current_authority']
 def contradictory(v):
  v['current_marketplace_meaning']='Curated research and tools marketplace FIRST';v['overrides']={key:'Original seller-commerce requirements apply now; fifteen percent token-trade fee' for key in ['LP02','H13','G05']}
 denies('original contradictory-effective exploit',lambda:mutate(p['effective_launchpad_history_policy'],contradictory))
 def reseal():
  h=root/HISTORICAL_CAPSULE_PATH;h.write_text('{}');mutate(p['effective_launchpad_history_policy'],lambda v:v['original_launchpad_capsule'].update(sha256=hashlib.sha256(h.read_bytes()).hexdigest()))
 denies('original rewritten-history+digest exploit',reseal)
 for override,field,value in [('LP02','marketplace_kind','RESEARCH_TOOLS_COMMERCE'),('H13','store_split_applies_to_token_trades',True),('G05','current_token_marketplace_requirement',True),('H13','preserve_approved_trading_permissions',1)]:
  denies(override+'/'+field,lambda o=override,f=field,x=value:mutate(p['effective_launchpad_history_policy'],lambda v:v['overrides'][o].update({f:x})))
 denies('effective/source pointer mismatch',lambda:mutate(p['effective_launchpad_history_policy'],lambda v:v.update(governing_marketplace_record='docs/bark/CURRENT-PLAN.json')))
 denies('relative parent current pointer',lambda:mutate('docs/bark/CURRENT-PLAN.json',lambda v:v.update(marketplace_current_record='../outside.json')))
 denies('absolute effective pointer',lambda:mutate('docs/bark/CURRENT-PLAN.json',lambda v:v.update(effective_launchpad_history_policy='/tmp/outside.json')))
 denies('redirected historical source',lambda:mutate(p['effective_launchpad_history_policy'],lambda v:v['original_launchpad_capsule'].update(path='docs/bark/CURRENT-PLAN.json')))
 def symlink():
  target=root/HISTORICAL_CAPSULE_PATH;target.unlink();target.symlink_to(ROOT/HISTORICAL_CAPSULE_PATH)
 denies('matching-byte historical symlink escape',symlink)
print(json.dumps({'independent_rejections':rejected,'anchored_original_Git_hash':HISTORICAL_CAPSULE_SHA256,'status':'PASS'},indent=2))
