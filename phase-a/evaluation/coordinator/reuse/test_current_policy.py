"""Actual current-policy rejection controls; only disposable JSON copies are mutated."""
from pathlib import Path
import tempfile,json,shutil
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
assert len(rejected)==4
print(json.dumps({'status':'passed','rejected':rejected,'scope':'Current cooperating dispatch/acceptance policy gate; no universal control over direct tool calls, historical permission or live execution','original_history_mutated':False},indent=2))
