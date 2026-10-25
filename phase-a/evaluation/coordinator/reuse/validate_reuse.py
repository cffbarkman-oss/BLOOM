"""Validate a proportionate reuse receipt; source hashes are evidence, not semantic approval."""
from pathlib import Path
import hashlib
import json
import re
import subprocess

ROOT=Path(__file__).resolve().parents[4]
DIMENSIONS={'completeness','architecture','maintenance_community','performance_scalability','security','dependencies_tests','licenses_terms_redistribution','integration_customization','long_term_visual_fit','total_adaptation_maintenance','ownership'}
# Immutable source first preserved at eaabef17f4cc1403ea541d373c5dbf30c2e493ff.
HISTORICAL_CAPSULE_PATH='phase-a/launchpad/history/CAPSULE.json'
HISTORICAL_CAPSULE_SHA256='eff432bb89278ddcfc01cb616e953e6fca7ffe0c4c5e1106847074dae20f691c'
CURRENT_MARKETPLACE_MEANING='Token discovery, buying and selling; second after initial Solana launchpad'
CURRENT_HISTORY_OVERRIDES={
    'LP02':{'marketplace_kind':'TOKEN_DISCOVERY_BUYING_SELLING','original_vote_context':'HISTORICAL_NOT_CURRENT_TOKEN_REQUIREMENTS','store':'FAR_FUTURE_RESEARCH_TOOLS_STORE'},
    'H13':{'implementation':'NO_MARKETPLACE_IN_LOCAL_SLICE','preserve_approved_trading_permissions':True,'store_split_applies_to_token_trades':False},
    'G05':{'initiative':'FAR_FUTURE_RESEARCH_TOOLS_STORE','current_token_marketplace_requirement':False},
}

def validate_current_policy(root=ROOT):
    """Fail closed on stale active marketplace context; historical bytes stay unchanged."""
    root=Path(root)
    def read_relative(value):
        relative=Path(value)
        assert not relative.is_absolute() and '..' not in relative.parts
        target=(root/relative).resolve()
        assert target.is_relative_to(root.resolve()),'Policy path escapes repository'
        return json.loads(target.read_text())
    pointer=read_relative('docs/bark/CURRENT-PLAN.json')
    current=read_relative(pointer['marketplace_current_record'])
    effective=read_relative(pointer['effective_launchpad_history_policy'])
    assert current['confirmed_meaning']=='Token discovery, buying and selling','Stale active marketplace meaning'
    assert current['research_tools_store']['status']=='FAR_FUTURE_NOT_CURRENT_MILESTONE','Store is not current marketplace scope'
    assert current['store_split_applies_to_token_trades'] is False,'Store split cannot govern trades'
    assert effective['current_marketplace_meaning']==CURRENT_MARKETPLACE_MEANING,'Contradictory effective marketplace meaning'
    assert effective['far_future_initiative']=='far-future research/tools store'
    # Exact structured override semantics, not arbitrary truthy prose or self-supplied hashes.
    assert json.dumps(effective['overrides'],sort_keys=True)==json.dumps(CURRENT_HISTORY_OVERRIDES,sort_keys=True),'Contradictory effective overrides'
    assert effective['governing_marketplace_record']==pointer['marketplace_current_record']
    original=effective['original_launchpad_capsule']
    assert original['path']==HISTORICAL_CAPSULE_PATH and original['sha256']==HISTORICAL_CAPSULE_SHA256,'Historical anchor cannot be rewritten'
    source=(root/HISTORICAL_CAPSULE_PATH).resolve()
    assert source.is_relative_to(root.resolve()),'Historical source escapes repository'
    assert hashlib.sha256(source.read_bytes()).hexdigest()==HISTORICAL_CAPSULE_SHA256,'Historical source changed'
    return {'marketplace':'token discovery/buying/selling','store':'far-future research/tools store','current_record':pointer['marketplace_current_record'],'effective_history':pointer['effective_launchpad_history_policy'],'history_not_current_authority':True}

def validate_record(path, root=ROOT):
    current_policy=validate_current_policy(root)
    record=json.loads(Path(path).read_text())
    assert record['schema']==1
    assert record['status']=='reviewed_for_local_synthetic_implementation'
    assert record['reviewed_by'] and record['phase']=='A only'
    assert record['recommendation'] and len(record['rationale'])>=30
    assert record['proportionality'] and record['qualified'] and record['open_conditions']
    assert set(record['assessment_dimensions']) >= DIMENSIONS
    assert all(isinstance(record['assessment_dimensions'][key],str) and len(record['assessment_dimensions'][key])>=12 for key in DIMENSIONS)
    assert record['ownership']['duplicates_shared_intelligence'] is False
    assert record['ownership']['protected_access_authorized'] is False
    assert record['ownership']['live_execution_authorized'] is False
    assert record['implementation_acceptance']['requires_new_checks'] is True
    assert record['implementation_acceptance']['no_prior_pass_transfer'] is True
    assert record['routes'] and record['source_evidence']
    for route in record['routes']:
        assert route['classification'] in {'A','B','C','D','E'}
        assert route['candidate'] and route['decision'] and len(route['evidence'])>=20
    for entry in record['source_evidence']:
        relative=Path(entry['path'])
        assert not relative.is_absolute() and '..' not in relative.parts
        assert re.fullmatch('[0-9a-f]{40}',entry['commit'])
        raw=subprocess.check_output(['git','-C',str(root),'-c','core.hooksPath=/dev/null','show',entry['commit']+':'+relative.as_posix()],stderr=subprocess.PIPE)
        assert hashlib.sha256(raw).hexdigest()==entry['sha256'],entry['path']
    return {'current_policy':current_policy,'record_id':record['task'],'sha256':hashlib.sha256(Path(path).read_bytes()).hexdigest(),'evidence_files':len(record['source_evidence']),'recommendation':record['recommendation'],'limits':'Checks actual pinned evidence and receipt completeness; coordinator/independent review must judge suitability and implementation. Does not prevent direct tool calls.'}
def validate_tools(path,key,root=ROOT,task_id=None,profile=None):
    data=json.loads(Path(path).read_text());assert data['schema']==1
    if task_id is not None:
        assert key in data['task_bindings'][task_id],'Tool capsule not bound to registered task'
    if profile is not None:
        assert key in data['profile_bindings'][profile],'Tool capsule not bound to routing profile'
    task=data['tasks'][key]
    assert task['status']=='reviewed_for_bounded_local_use' and task['phase']=='A only'
    assert task['new_spend_usd']==0 and task['permissions_expanded'] is False
    assert task['discovery'] and task['visibility'] and task['lifecycle']
    assert task['tools'] and task['evidence']
    for tool in task['tools']:
        for field in ['name','expected_benefit','cost','compatibility_permissions_security','isolation','verification','exit_plan']:
            assert isinstance(tool[field],str) and tool[field].strip()
    for entry in task['evidence']:
        relative=Path(entry['path']);assert not relative.is_absolute() and '..' not in relative.parts
        assert re.fullmatch('[0-9a-f]{40}',entry['commit'])
        raw=subprocess.check_output(['git','-C',str(root),'show',entry['commit']+':'+relative.as_posix()],stderr=subprocess.PIPE)
        assert hashlib.sha256(raw).hexdigest()==entry['sha256']
    return {'task':key,'sha256':hashlib.sha256(Path(path).read_bytes()).hexdigest(),'tools':len(task['tools']),'visibility_enforced':False}
if __name__=='__main__':
    import argparse
    parser=argparse.ArgumentParser();parser.add_argument('record',type=Path);args=parser.parse_args()
    print(json.dumps({'status':'passed',**validate_record(args.record)},indent=2))
