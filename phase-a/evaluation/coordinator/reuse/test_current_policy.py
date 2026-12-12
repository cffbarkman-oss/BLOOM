"""Actual current-policy rejection controls; only disposable JSON copies are mutated."""
from pathlib import Path
import tempfile,json,shutil,hashlib
from validate_reuse import ROOT,validate_current_policy
pointer=json.loads((ROOT/'docs/bark/CURRENT-PLAN.json').read_text())
effective=json.loads((ROOT/pointer['effective_launchpad_history_policy']).read_text())
files=['docs/bark/CURRENT-PLAN.json',pointer['marketplace_current_record'],pointer['effective_launchpad_history_policy'],effective['original_launchpad_capsule']['path']]
rejected=[]
with tempfile.TemporaryDirectory(prefix='bark-current-policy-') as d:
    root=Path(d)
    def reset():
        for f in files:
            out=root/f;out.parent.mkdir(parents=True,exist_ok=True);out.write_bytes((ROOT/f).read_bytes())
    reset();assert validate_current_policy(root)['history_not_current_authority']
    for name,field,value in [('stale_marketplace','confirmed_meaning','Curated research and tools'),('store_near_term','research_tools_store',{'status':'CURRENT_RELEASE'}),('trade_split','store_split_applies_to_token_trades',True)]:
        reset();p=root/pointer['marketplace_current_record'];r=json.loads(p.read_text());r[field]=value;p.write_text(json.dumps(r))
        try:validate_current_policy(root)
        except AssertionError:rejected.append(name)
        else:raise AssertionError(name)
    reset();(root/effective['original_launchpad_capsule']['path']).write_text('{}')
    try:validate_current_policy(root)
    except AssertionError:rejected.append('historical_capsule_tamper')
    else:raise AssertionError('historical_capsule_tamper')
    for name,field,value in [('effective_purpose','current_marketplace_meaning','Curated research and tools marketplace FIRST'),('effective_LP02','overrides',{'LP02':'seller commerce applies now','H13':'15percent token fee','G05':'current store'})]:
        reset();p=root/pointer['effective_launchpad_history_policy'];r=json.loads(p.read_text());r[field]=value;p.write_text(json.dumps(r))
        try:validate_current_policy(root)
        except AssertionError:rejected.append(name)
        else:raise AssertionError(name)
    reset();historical=root/effective['original_launchpad_capsule']['path'];historical.write_text('{}');p=root/pointer['effective_launchpad_history_policy'];r=json.loads(p.read_text());r['original_launchpad_capsule']['sha256']=hashlib.sha256(historical.read_bytes()).hexdigest();p.write_text(json.dumps(r))
    try:validate_current_policy(root)
    except AssertionError:rejected.append('coordinated_history_and_digest_rewrite')
    else:raise AssertionError('coordinated_history_and_digest_rewrite')
    reset();p=root/pointer['effective_launchpad_history_policy'];r=json.loads(p.read_text());r['original_launchpad_capsule']['path']='docs/bark/CURRENT-PLAN.json';p.write_text(json.dumps(r))
    try:validate_current_policy(root)
    except AssertionError:rejected.append('history_path_redirect')
    else:raise AssertionError('history_path_redirect')
    reset();target=root/pointer['marketplace_current_record'];raw=target.read_bytes();outside=root.parent/(root.name+'-external-policy.json');outside.write_bytes(raw);target.unlink();target.symlink_to(outside)
    try:validate_current_policy(root)
    except AssertionError:rejected.append('policy_symlink_escape')
    else:raise AssertionError('policy_symlink_escape')
    finally:target.unlink();outside.unlink()
assert len(rejected)==9
print(json.dumps({'status':'passed','rejected':rejected,'scope':'Current cooperating dispatch/acceptance policy gate; no universal control over direct tool calls, historical permission or live execution','original_history_mutated':False},indent=2))
