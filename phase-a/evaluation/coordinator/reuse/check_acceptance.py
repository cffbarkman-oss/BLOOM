"""Coordinator acceptance gate for registered significant tasks; not universal tool mediation."""
from pathlib import Path
import hashlib
import json
import argparse
import re
from validate_reuse import validate_record,validate_tools,ROOT
parser=argparse.ArgumentParser();parser.add_argument('--register',type=Path,default=ROOT/'docs/bark/phase-a/2026-10-25/TASK-REGISTER.json');args=parser.parse_args()
register=json.loads(args.register.read_text());checked=[]
for task in register['dag']:
    if not task.get('significant_implementation'):continue
    assert task.get('reuse_record'),task['id']+' missing reuse record'
    receipt=validate_record(ROOT/task['reuse_record'])
    assert task.get('tool_capsules') and task.get('tool_task'),task['id']+' missing tool capsule'
    tools=validate_tools(ROOT/task['tool_capsules'],task['tool_task'],task_id=task['id'])
    if task['state']=='accepted':
        assert re.fullmatch('[0-9a-f]{40}',task['review_candidate'])
        receipt_path=Path(task['review_receipt'])
        assert not receipt_path.is_absolute() and '..' not in receipt_path.parts
        reviews=json.loads((ROOT/receipt_path).read_text())['reviews']
        assert any(r['candidate']==task['review_candidate'] and r['result'].startswith('accepted') and task['id'] in r.get('task_ids',[]) for r in reviews),task['id']+' lacks matching accepted independent receipt'
        assert task['acceptance_evidence']
        for evidence in task['acceptance_evidence']:
            relative=Path(evidence['path']);assert not relative.is_absolute() and '..' not in relative.parts
            assert hashlib.sha256((ROOT/relative).read_bytes()).hexdigest()==evidence['sha256']
    checked.append({'id':task['id'],'state':task['state'],'reuse_record_sha256':receipt['sha256'],'acceptance':'review+evidence required before accepted' if task['state']!='accepted' else 'pinned review/evidence present'})
assert checked,'No significant tasks registered; coordinator must classify scope honestly'
print(json.dumps({'status':'passed','tasks':checked,'limits':'Checks registered task receipts and source/evidence integrity. Cannot classify all possible code or prevent direct tool calls; coordinator and independent review enforce semantic scope.'},indent=2))
