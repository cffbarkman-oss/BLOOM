"""Exercise actual receipt/acceptance controls on disposable records; no source changes."""
from pathlib import Path
import tempfile
import subprocess
import json
import sys
HERE=Path(__file__).resolve().parent;ROOT=HERE.parents[3]
register=json.loads((ROOT/'docs/bark/phase-a/2026-10-25/TASK-REGISTER.json').read_text())
checks=[]
def premature_accept(task):
    # This fixture must be invalid even when the live task already has acceptance.
    # A state-only update becomes a no-op as the coordinator completes real work.
    task['state']='accepted'
    for field in ['review_candidate','review_receipt','acceptance_evidence']:
        task.pop(field,None)
with tempfile.TemporaryDirectory(prefix='bark-acceptance-negative-') as directory:
    directory=Path(directory)
    def run(value):
        target=directory/'register.json';target.write_text(json.dumps(value))
        return subprocess.run([sys.executable,str(HERE/'check_acceptance.py'),'--register',str(target)],capture_output=True,text=True)
    assert run(register).returncode==0
    for name,mutation in [
        ('missing_reuse',lambda t:t.pop('reuse_record')),
        ('missing_tools',lambda t:t.pop('tool_capsules')),
        ('wrong_task_tool_key',lambda t:t.update(tool_task='coordinator')),
        ('premature_accept',premature_accept),
        ('stale_review',lambda t:t.update(state='accepted',review_candidate='0'*40,review_receipt='docs/bark/phase-a/2026-10-25/CONTINUATION-REVIEW.json',acceptance_evidence=[])),
    ]:
        value=json.loads(json.dumps(register));task=next(t for t in value['dag'] if t.get('significant_implementation'));mutation(task)
        assert run(value).returncode!=0,name;checks.append(name)
    from validate_reuse import validate_tools
    original=json.loads((HERE/'TOOL-CAPSULES.json').read_text())
    for name,mutation in [
        ('permission_expansion',lambda t:t.update(permissions_expanded=True)),
        ('new_spend',lambda t:t.update(new_spend_usd=1)),
        ('no_exit_plan',lambda t:t['tools'][0].update(exit_plan='')),
        ('smoke_hash_drift',lambda t:t['evidence'][0].update(sha256='0'*64))]:
        value=json.loads(json.dumps(original));mutation(value['tasks']['UI']);target=directory/(name+'.json');target.write_text(json.dumps(value))
        try:validate_tools(target,'UI')
        except (AssertionError,KeyError):checks.append(name)
        else:raise AssertionError(name)
print(json.dumps({'status':'passed','valid_registered_preflight':'Current registered states pass only their actual reuse/tools and accepted-candidate evidence requirements','rejected':checks,'global_or_product_changes':0,'provider_calls':0,'limits':'Declared records and registered coordinator acceptance only, no universal tool mediation'},indent=2))
