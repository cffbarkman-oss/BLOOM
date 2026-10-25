#!/usr/bin/env python3
"""Finite guard demonstration on an exact-format disposable register copy, never the live register."""
import argparse
import copy
import hashlib
import json
from pathlib import Path
import tempfile
from queue_guard import GuardError, Store, digest, encode, ready, validate
HERE = Path(__file__).resolve().parent
parser = argparse.ArgumentParser()
parser.add_argument('--write', action='store_true')
args = parser.parse_args()
capsule = json.loads((HERE / 'SOURCE-CAPSULE.json').read_text())
raw = (HERE / capsule['register_copy']).read_bytes()
expected = next(row['sha256'] for row in capsule['sources'] if row['path'].endswith('/TASK-REGISTER.json'))
assert digest(raw) == expected
register = json.loads(raw)
source = capsule['implementation_base']
source_capsule = digest((HERE / 'SOURCE-CAPSULE.json').read_bytes())
reviewer = next(row['owner'] for row in register['dag'] if row.get('lease', {}).get('mode') == 'read_only')
register['guard_demonstration'] = 'SIMULATION ONLY: added DEMO tasks and reviewer receipt are not actual task/product approval'
register['dag'].extend([
    {'id': 'DEMO-PALETTE', 'owner': 'owner', 'state': 'blocked_hypothetical_example', 'depends_on': []},
    {'id': 'DEMO-PALETTE-DEPENDENT', 'owner': 'coordinator', 'state': 'waiting', 'depends_on': ['DEMO-PALETTE'], 'lease': {'files': ['phase-a/evaluation/orchestration/demo-visual/']}},
    {'id': 'DEMO-INDEPENDENT', 'owner': 'coordinator', 'state': 'waiting', 'depends_on': [], 'lease': {'base': source, 'files': ['phase-a/evaluation/orchestration/demo-output/']}},
])
receipts, rejected = [], []
with tempfile.TemporaryDirectory(prefix='bark-real-register-guard-demo-') as temporary:
    path = Path(temporary) / 'TASK-REGISTER.json'
    path.write_bytes(encode(register)); store = Store(path)
    initial = ready(register)
    assert 'DEMO-INDEPENDENT' in initial['ready'] and 'DEMO-PALETTE-DEPENDENT' not in initial['ready']
    def apply(action, payload, operation):
        answer = store.operate(action, payload, operation, digest(path.read_bytes())); receipts.append(answer); return answer
    apply('claim', {'task': 'DEMO-INDEPENDENT', 'owner': 'coordinator', 'source_sha': source, 'source_capsule_sha256': source_capsule}, 'demo-claim')
    def context():
        run = json.loads(path.read_text())['queue_guard']['runs']['DEMO-INDEPENDENT']
        return {'task': 'DEMO-INDEPENDENT', 'owner': run['owner'], 'run_id': run['run_id'], 'epoch': run['epoch'], 'source_sha': run['source_sha']}
    old = context()
    apply('checkpoint', {**old, 'step': 'source-capsule', 'evidence_sha256': source_capsule}, 'demo-step')
    apply('interrupt', {**old, 'reason': 'Explicit finite demonstration interruption, no work launched'}, 'demo-interrupt')
    apply('resume', old, 'demo-resume')
    try:
        apply('submit', {**old, 'candidate_sha': source}, 'demo-stale-result')
    except GuardError as error:
        rejected.append(str(error))
    current = context(); assert current['epoch'] == 2
    apply('submit', {**current, 'candidate_sha': source}, 'demo-submit')
    review = {key: value for key, value in current.items() if key != 'owner'}
    apply('review', {**review, 'candidate_sha': source, 'reviewer': reviewer, 'outcome': 'pass', 'evidence_sha256': source_capsule}, 'demo-synthetic-review-record')
    accepted = {**current, 'candidate_sha': source}
    before = digest(path.read_bytes()); apply('accept', accepted, 'demo-accept')
    final = path.read_bytes(); replay = store.operate('accept', accepted, 'demo-accept', before)
    assert replay['status'] == 'already_applied' and path.read_bytes() == final
    document = json.loads(final); validate(document)
    assert len(document['queue_guard']['runs']['DEMO-INDEPENDENT']['steps']) == 1
    fixed = {'status': 'pass', 'source_register_sha256': expected, 'source_capsule_sha256': source_capsule,
             'guard_module_sha256': digest((HERE / 'queue_guard.py').read_bytes()), 'demo_module_sha256': digest(Path(__file__).read_bytes()),
             'initial_ready': initial, 'receipts': receipts, 'rejected_stale_result': rejected,
             'accepted_operation_replay': replay, 'final_register_sha256': digest(final),
             'retained_completed_steps': 1, 'automatic_work_started': 0,
             'review_meaning': 'Simulated matching receipt against configured identity only; not an actual independent review or product approval',
             'scope': 'Exact real register format plus explicitly labelled DEMO nodes in temporary copy; live register and original snapshot unchanged'}
    assert digest((HERE / capsule['register_copy']).read_bytes()) == expected
    target = HERE / 'DEMONSTRATION.json'
    if args.write:
        target.write_bytes(encode(fixed))
        (HERE / 'DEMO-FINAL-REGISTER.json').write_bytes(final)
    else:
        assert json.loads(target.read_text()) == fixed, 'Demonstration evidence drift; inspect before --write'
        assert (HERE / 'DEMO-FINAL-REGISTER.json').read_bytes() == final
print('Real-format disposable demo passed: independent ready despite hypothetical palette block, checkpoint/resume, stale rejection, one acceptance and no repeated operation')
