#!/usr/bin/env python3
"""Explicit local Phase-A queue guard. No launcher, network, installer or scheduler."""
from __future__ import annotations
import argparse
import base64
import contextlib
import copy
from decimal import Decimal, InvalidOperation
import fcntl
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import re
import tempfile

COMPLETE = {'accepted', 'complete', 'verified'}
ACTIVE = {'in_progress', 'needs_review'}
# A published checkpoint is preserved, not accepted or actively executing. Its
# registered files remain reserved until explicit coordinator reconciliation.
PRESERVED = {'checkpointed_pending_review'}
SHA = re.compile(r'^[0-9a-f]{40}$')
DIGEST = re.compile(r'^[0-9a-f]{64}$')
IDENT = re.compile(r'^[A-Za-z0-9_.:-]{1,160}$')

class GuardError(ValueError):
    pass


def require(condition, message):
    if not condition:
        raise GuardError(message)


def digest(data):
    return hashlib.sha256(data).hexdigest()


def encode(value):
    return (json.dumps(value, sort_keys=True, indent=2, allow_nan=False) + '\n').encode()


def path_name(value):
    require(isinstance(value, str) and value and '\\' not in value and '\0' not in value, 'Invalid lease path')
    path = PurePosixPath(value)
    require(not path.is_absolute() and '..' not in path.parts and str(path) != '.', 'Lease paths must be repository-relative')
    return str(path)


def overlaps(first, second):
    return first == second or first.startswith(second + '/') or second.startswith(first + '/')


def covered(path, scopes):
    return any(path == scope or path.startswith(scope + '/') for scope in scopes)


def namespace(register):
    return register.setdefault('queue_guard', {'schema': 1, 'revision': 0, 'operations': {}, 'runs': {},
        'usage': {'engineering_days': None, 'tokens': None, 'inference_cost_usd': None,
                  'observation': 'unknown unless explicitly supplied; guard cannot measure provider billing or engineering effort'}})


def validate(register):
    require(register.get('checkpoint') == 'Phase A only', 'Only the existing Phase-A checkpoint is allowed')
    require(type(register.get('budget_usd_new_spend')) is int and register['budget_usd_new_spend'] == 0, '$0 new-spend boundary required')
    require(type(register.get('cap_engineering_days')) is int and register['cap_engineering_days'] == 5, 'Original five-engineering-day cap required')
    require(register.get('max_active_contexts') == 4, 'Original four-context ceiling required')
    rows = register.get('dag')
    require(isinstance(rows, list), 'DAG list required')
    nodes = {}
    for row in rows:
        require(isinstance(row, dict) and isinstance(row.get('id'), str) and row['id'] not in nodes, 'Unique task IDs required')
        require(isinstance(row.get('owner'), str) and row['owner'], 'Registered owner required')
        require(row.get('phase', 'A') == 'A', 'Task outside Phase A')
        state = row.get('state')
        require(isinstance(state, str) and (state in COMPLETE | ACTIVE | PRESERVED | {'waiting', 'interrupted', 'failed'} or state.startswith('blocked')), 'Unknown task state')
        require(isinstance(row.get('depends_on'), list) and all(isinstance(key, str) for key in row['depends_on']), 'Dependency IDs required')
        lease = row.get('lease', {})
        require(isinstance(lease, dict) and isinstance(lease.get('files', []), list), 'Registered lease object/list required')
        if lease.get('base') is not None:
            require(isinstance(lease['base'], str) and re.fullmatch(r'[0-9a-f]{7,40}', lease['base']), 'Registered base must be a Git SHA/prefix')
        for name in lease.get('files', []):
            path_name(name)
        nodes[row['id']] = row
    visiting, visited = set(), set()
    def visit(key):
        require(key in nodes, 'Missing dependency: ' + key)
        require(key not in visiting, 'Cyclic DAG: ' + key)
        if key in visited:
            return
        visiting.add(key)
        for dependency in nodes[key]['depends_on']:
            visit(dependency)
        visiting.remove(key)
        visited.add(key)
    for key in nodes:
        visit(key)
    guard = register.get('queue_guard', {})
    require(isinstance(guard, dict) and (not guard or guard.get('schema') == 1), 'Unknown guard schema')
    if guard:
        require(type(guard.get('revision')) is int and guard['revision'] >= 0, 'Invalid guard revision')
        require(isinstance(guard.get('operations'), dict) and isinstance(guard.get('runs'), dict), 'Guard receipts/runs must be objects')
        require(isinstance(guard.get('usage'), dict) and {'engineering_days', 'tokens', 'inference_cost_usd'} <= set(guard['usage']), 'Usage telemetry object/fields required')
        for operation_id, operation in guard['operations'].items():
            require(isinstance(operation_id, str) and IDENT.fullmatch(operation_id) and isinstance(operation, dict), 'Malformed operation record')
            require(isinstance(operation.get('fingerprint'), str) and DIGEST.fullmatch(operation['fingerprint']) and isinstance(operation.get('receipt'), dict), 'Malformed operation receipt')
        for key in ('engineering_days', 'inference_cost_usd'):
            value = guard['usage'].get(key)
            if value is not None:
                decimal_value(value)
        tokens = guard['usage'].get('tokens')
        require(tokens is None or type(tokens) is int and tokens >= 0, 'Invalid observed tokens')
    runs = guard.get('runs', {})
    for task_id, run in runs.items():
        require(task_id in nodes and isinstance(run, dict), 'Unknown/malformed guarded run')
        require(run.get('owner') == nodes[task_id]['owner'], 'Guarded owner differs from registration')
        require(isinstance(run.get('run_id'), str) and IDENT.fullmatch(run['run_id']), 'Invalid guarded run ID')
        require(type(run.get('epoch')) is int and run['epoch'] >= 1, 'Invalid lease epoch')
        require(isinstance(run.get('source_sha'), str) and SHA.fullmatch(run['source_sha']), 'Invalid guarded source SHA')
        require(isinstance(run.get('source_capsule_sha256'), str) and DIGEST.fullmatch(run['source_capsule_sha256']), 'Invalid guarded source capsule')
        require(isinstance(run.get('files'), list) and isinstance(run.get('steps'), dict) and isinstance(run.get('checkpoints'), list), 'Malformed guarded scope/progress')
        scopes = [path_name(name) for name in nodes[task_id].get('lease', {}).get('files', [])]
        require(all(covered(path_name(name), scopes) for name in run['files']), 'Guarded scope exceeds registration')
        require(run.get('candidate_sha') is None or isinstance(run['candidate_sha'], str) and SHA.fullmatch(run['candidate_sha']), 'Invalid candidate SHA')
    owners, leases = set(), []
    for row in rows:
        if row['state'] not in ACTIVE | PRESERVED:
            continue
        if row['state'] in ACTIVE:
            owners.add(row['owner'])
        files = runs.get(row['id'], {}).get('files', row.get('lease', {}).get('files', []))
        for value in files:
            name = path_name(value)
            for other, owner in leases:
                require(owner == row['owner'] or not overlaps(name, other), 'Overlapping different-owner file leases')
            leases.append((name, row['owner']))
    reviewers = {row['owner'] for row in rows if row['state'] in ACTIVE and row.get('lease', {}).get('mode') == 'read_only'}
    require(len(reviewers) <= 1 and len(owners - reviewers - {'coordinator'}) <= 2, 'Registered evaluator/reviewer ceiling exceeded')
    require(len(owners) <= 4, 'Registered active-owner ceiling exceeded; actual host contexts require separate observation')
    return nodes


def ready(register):
    nodes = validate(register)
    dependency_ready = [row['id'] for row in register['dag'] if row['state'] == 'waiting' and all(nodes[key]['state'] in COMPLETE for key in row['depends_on'])]
    days = register.get('queue_guard', {}).get('usage', {}).get('engineering_days')
    cap_reached = days is not None and decimal_value(days) >= Decimal(5)
    return {'ready': [] if cap_reached else dependency_ready, 'dependency_ready': dependency_ready,
            'engineering_days_observed': days, 'observed_cap_reached': cap_reached,
            'dependency_waits': {row['id']: [key for key in row['depends_on'] if nodes[key]['state'] not in COMPLETE]
                for row in register['dag'] if row['state'] == 'waiting' and any(nodes[key]['state'] not in COMPLETE for key in row['depends_on'])},
            'blocked': [row['id'] for row in register['dag'] if row['state'].startswith('blocked')],
            'preserved_pending_review': [row['id'] for row in register['dag'] if row['state'] in PRESERVED],
            'execution': 'Readiness only; unknown usage is not a measured budget pass; no tool, agent or phase is started'}


def decimal_value(value):
    require(isinstance(value, str), 'Observed decimal telemetry must be an explicit string')
    try:
        number = Decimal(value)
    except InvalidOperation as error:
        raise GuardError('Invalid observed decimal') from error
    require(number.is_finite() and number >= 0, 'Invalid observed decimal')
    return number


def transition(register, action, payload, operation_id):
    """Return a new document/receipt; never executes work or writes on rejection."""
    result = copy.deepcopy(register)
    nodes = validate(result)
    require(isinstance(payload, dict), 'Object payload required')
    require(payload.get('phase', 'A') == 'A', 'Phase B-F transition rejected')
    spend = payload.get('new_spend_usd', 0)
    require(type(spend) is int and spend == 0, 'New spending rejected')
    guard = namespace(result)
    common = {'phase', 'new_spend_usd'}
    fields = {
        'claim': {'task', 'owner', 'source_sha', 'source_capsule_sha256', 'files'},
        'checkpoint': {'task', 'owner', 'run_id', 'epoch', 'source_sha', 'step', 'evidence_sha256'},
        'submit': {'task', 'owner', 'run_id', 'epoch', 'source_sha', 'candidate_sha'},
        'review': {'task', 'run_id', 'epoch', 'source_sha', 'candidate_sha', 'reviewer', 'outcome', 'evidence_sha256'},
        'accept': {'task', 'owner', 'run_id', 'epoch', 'source_sha', 'candidate_sha'},
        'interrupt': {'task', 'owner', 'run_id', 'epoch', 'source_sha', 'reason'},
        'fail': {'task', 'owner', 'run_id', 'epoch', 'source_sha', 'reason'},
        'resume': {'task', 'owner', 'run_id', 'epoch', 'source_sha'},
        'block': {'task', 'owner', 'run_id', 'epoch', 'source_sha', 'reason'},
        'usage': {'engineering_days', 'tokens', 'inference_cost_usd'},
    }
    require(action in fields and set(payload) <= fields[action] | common, 'Unsupported action or payload field')
    if action == 'usage':
        usage = guard['usage']
        for key in ('engineering_days', 'inference_cost_usd'):
            if key in payload:
                value = payload[key]
                if value is not None:
                    observed = decimal_value(value)
                    if usage[key] is not None:
                        require(observed >= decimal_value(usage[key]), 'Observed usage cannot be silently reduced')
                else:
                    require(usage[key] is None, 'Observed usage cannot be changed back to unknown')
                usage[key] = value
        if 'tokens' in payload:
            value = payload['tokens']
            require(value is None or type(value) is int and value >= 0, 'Observed token count invalid')
            require(usage['tokens'] is None or value is not None and value >= usage['tokens'], 'Observed tokens cannot decrease/become unknown')
            usage['tokens'] = value
        return result, {'action': action, 'usage': copy.deepcopy(usage), 'execution': 'none'}
    require(payload.get('task') in nodes, 'Unknown task')
    task = nodes[payload['task']]
    dependencies_done = all(nodes[key]['state'] in COMPLETE for key in task['depends_on'])
    run = guard['runs'].get(task['id'])
    def context():
        require(run is not None, 'No guarded run; claim a registered ready task first')
        require(payload.get('run_id') == run['run_id'] and payload.get('epoch') == run['epoch'], 'Stale run/lease epoch')
        require(payload.get('source_sha') == run['source_sha'], 'Stale source pin')
        if action != 'review':
            require(payload.get('owner') == task['owner'] == run['owner'], 'Wrong registered owner')
        return run
    def scope_and_budget():
        require(dependencies_done, 'Unfinished dependency')
        days = guard['usage']['engineering_days']
        require(days is None or decimal_value(days) < Decimal(5), 'Observed five-engineering-day cap reached; checkpoint/report only')
    if action == 'claim':
        require(task['state'] == 'waiting', 'Task is not waiting')
        require(payload.get('owner') == task['owner'], 'Wrong registered owner')
        scope_and_budget()
        source = payload.get('source_sha', '')
        require(isinstance(source, str) and SHA.fullmatch(source), 'Exact source commit SHA required')
        base = task.get('lease', {}).get('base')
        require(not base or source.startswith(base), 'Source differs from registered review base')
        capsule = payload.get('source_capsule_sha256', '')
        require(isinstance(capsule, str) and DIGEST.fullmatch(capsule), 'Source capsule digest required')
        scopes = [path_name(name) for name in task.get('lease', {}).get('files', [])]
        files = payload.get('files', scopes)
        require(isinstance(files, list) and all(isinstance(name, str) for name in files), 'Lease file list required')
        files = [path_name(name) for name in files]
        require(len(files) == len(set(files)) and all(covered(name, scopes) for name in files), 'Unregistered file scope')
        require(isinstance(operation_id, str) and IDENT.fullmatch(operation_id), 'Run operation ID required')
        require(files or not task.get('significant_implementation'), 'Significant implementation needs a registered file lease')
        run = {'run_id': operation_id, 'epoch': 1,
               'owner': task['owner'], 'source_sha': source, 'source_capsule_sha256': capsule,
               'files': files, 'steps': {}, 'candidate_sha': None, 'review': None, 'checkpoints': []}
        guard['runs'][task['id']] = run
        task['state'] = 'in_progress'
    elif action == 'block' and task['state'] == 'waiting':
        require(payload.get('owner') == task['owner'], 'Wrong registered owner')
        require(isinstance(payload.get('reason'), str) and payload['reason'].strip(), 'Block reason required')
        task['state'] = 'blocked'
        task['reason'] = payload['reason']
    else:
        run = context()
        if action == 'checkpoint':
            require(task['state'] in ACTIVE, 'Task not active')
            step, evidence = payload.get('step'), payload.get('evidence_sha256', '')
            require(isinstance(step, str) and IDENT.fullmatch(step), 'Step ID required')
            require(isinstance(evidence, str) and DIGEST.fullmatch(evidence), 'Evidence digest required')
            require(step not in run['steps'] or run['steps'][step] == evidence, 'Step evidence changed; explicit reconciliation required')
            run['steps'][step] = evidence
        elif action == 'submit':
            require(task['state'] in ACTIVE and dependencies_done, 'Task inactive or unfinished dependency')
            candidate = payload.get('candidate_sha', '')
            require(isinstance(candidate, str) and SHA.fullmatch(candidate), 'Exact candidate SHA required')
            require(candidate != run['candidate_sha'], 'Candidate already submitted; replay original operation')
            run['candidate_sha'], run['review'] = candidate, None
            task['state'] = 'needs_review'
        elif action == 'review':
            require(task['state'] == 'needs_review' and payload.get('candidate_sha') == run['candidate_sha'], 'Stale review candidate')
            reviewer = payload.get('reviewer')
            require(reviewer != run['owner'] and any(row['owner'] == reviewer and row.get('lease', {}).get('mode') == 'read_only' for row in nodes.values()), 'Registered independent read-only reviewer required')
            require(payload.get('outcome') in {'pass', 'fail'}, 'Review outcome required')
            evidence = payload.get('evidence_sha256', '')
            require(isinstance(evidence, str) and DIGEST.fullmatch(evidence), 'Review evidence digest required')
            run['review'] = {key: payload[key] for key in ('candidate_sha', 'source_sha', 'run_id', 'epoch', 'reviewer', 'outcome', 'evidence_sha256')}
        elif action == 'accept':
            require(task['state'] == 'needs_review' and dependencies_done, 'Unfinished dependency or task not reviewable')
            require(payload.get('candidate_sha') == run['candidate_sha'], 'Stale acceptance candidate')
            review = run['review']
            require(review is not None and review['outcome'] == 'pass' and all(review[key] == run[key] for key in ('candidate_sha', 'source_sha', 'run_id', 'epoch')), 'Current matching independent review required')
            task['state'] = 'accepted'
        elif action in {'interrupt', 'fail', 'block'}:
            require(task['state'] in ACTIVE, 'Task not active')
            reason = payload.get('reason')
            require(isinstance(reason, str) and reason.strip(), 'Checkpoint reason required')
            run['checkpoints'].append({'from_state': task['state'], 'epoch': run['epoch'], 'reason': reason,
                                       'candidate_sha': run['candidate_sha'], 'steps': copy.deepcopy(run['steps'])})
            task['state'] = {'interrupt': 'interrupted', 'fail': 'failed', 'block': 'blocked'}[action]
            task['reason'] = reason
        elif action == 'resume':
            require(task['state'] in {'interrupted', 'failed'}, 'Only explicit interrupted/failed runs resume')
            scope_and_budget()
            scopes = [path_name(name) for name in task.get('lease', {}).get('files', [])]
            require(all(covered(name, scopes) for name in run['files']), 'Registered file scope changed')
            base = task.get('lease', {}).get('base')
            require(not base or run['source_sha'].startswith(base), 'Registered source base changed')
            run['epoch'] += 1
            run['candidate_sha'], run['review'] = None, None
            task['state'] = 'in_progress'
        else:
            raise GuardError('Invalid transition')
    validate(result)
    return result, {'action': action, 'task': task['id'], 'state': task['state'],
                    'run_id': run['run_id'] if run else None, 'epoch': run['epoch'] if run else None,
                    'completed_steps': sorted(run['steps']) if run else [], 'execution': 'none; coordinator invokes tools separately'}


def sync_parent(path):
    directory = os.open(Path(path).parent, os.O_RDONLY | os.O_DIRECTORY)
    try:
        os.fsync(directory)
    finally:
        os.close(directory)


def atomic_write(path, data):
    path = Path(path)
    require(not path.is_symlink(), 'Refuse symlink state/sidecar target')
    fd, name = tempfile.mkstemp(prefix='.queue-guard-', dir=path.parent)
    try:
        if path.exists():
            os.fchmod(fd, path.stat().st_mode & 0o777)
        with os.fdopen(fd, 'wb') as stream:
            stream.write(data); stream.flush(); os.fsync(stream.fileno())
        os.replace(name, path)
        sync_parent(path)
    finally:
        if os.path.exists(name):
            os.unlink(name)


def checkpoint_envelope(raw):
    return {'schema': 1, 'sha256': digest(raw), 'bytes_base64': base64.b64encode(raw).decode()}


def checkpoint_bytes(path):
    require(not path.is_symlink(), 'Refuse symlink recovery checkpoint')
    envelope = json.loads(path.read_text())
    require(isinstance(envelope, dict) and isinstance(envelope.get('bytes_base64'), str), 'Invalid recovery checkpoint envelope')
    raw = base64.b64decode(envelope['bytes_base64'], validate=True)
    require(envelope.get('schema') == 1 and digest(raw) == envelope.get('sha256'), 'Invalid recovery checkpoint digest')
    validate(json.loads(raw))
    return raw


class Store:
    def __init__(self, path, fault=None):
        self.path = Path(path)
        self.checkpoint = Path(str(path) + '.guard-checkpoint.json')
        self.pending = Path(str(path) + '.guard-pending.json')
        self.lock = Path(str(path) + '.guard.lock')
        self.fault = fault or (lambda point: None)
    @contextlib.contextmanager
    def locked(self):
        require(not self.path.is_symlink() and not self.lock.is_symlink(), 'Refuse symlink register/lock')
        with self.lock.open('a+b') as stream:
            try:
                fcntl.flock(stream, fcntl.LOCK_EX | fcntl.LOCK_NB)
            except BlockingIOError as error:
                raise GuardError('Register busy; explicit retry required') from error
            try:
                yield
            finally:
                fcntl.flock(stream, fcntl.LOCK_UN)
    def inspect(self):
        require(not self.path.is_symlink() and not self.pending.is_symlink(), 'Refuse symlink register/pending state')
        require(not self.pending.exists(), 'Recovery required: pending transaction exists')
        raw = self.path.read_bytes()
        register = json.loads(raw)
        validate(register)
        return register, digest(raw)
    def operate(self, action, payload, operation_id, expected_sha):
        require(isinstance(operation_id, str) and IDENT.fullmatch(operation_id), 'Operation ID required')
        fingerprint = digest(encode({'action': action, 'payload': payload}))
        with self.locked():
            register, before_sha = self.inspect()
            old = register.get('queue_guard', {}).get('operations', {}).get(operation_id)
            if old:
                require(old['fingerprint'] == fingerprint, 'Operation ID reused with another payload')
                return {'status': 'already_applied', 'receipt': old['receipt'], 'current_sha256': before_sha,
                        'current_task_state': validate(register).get(old['receipt'].get('task'), {}).get('state'),
                        'execution': 'none; old receipt does not reacquire a lease or launch repeated work'}
            require(expected_sha == before_sha, 'Stale register SHA; reread before transition')
            result, receipt = transition(register, action, payload, operation_id)
            guard = namespace(result)
            guard['revision'] += 1
            receipt['revision'] = guard['revision']
            guard['operations'][operation_id] = {'fingerprint': fingerprint, 'receipt': receipt}
            after = encode(result)
            before = self.path.read_bytes()
            require(digest(before) == before_sha, 'Register changed outside guarded lock')
            atomic_write(self.checkpoint, encode(checkpoint_envelope(before)))
            atomic_write(self.pending, encode({'schema': 1, 'operation_id': operation_id,
                'before_sha256': before_sha, 'after_sha256': digest(after)}))
            self.fault('journal_durable')
            atomic_write(self.path, after)
            self.fault('state_committed')
            atomic_write(self.checkpoint, encode(checkpoint_envelope(after)))
            self.pending.unlink(); sync_parent(self.pending)
            return {'status': 'applied', 'receipt': receipt, 'current_sha256': digest(after), 'execution': 'none'}
    def recover(self, strategy):
        require(strategy in {'rollback', 'preserve-committed'}, 'Explicit recovery strategy required')
        with self.locked():
            require(not self.pending.is_symlink(), 'Refuse symlink pending state')
            saved = checkpoint_bytes(self.checkpoint)
            current = self.path.read_bytes() if self.path.exists() else b''
            pending = json.loads(self.pending.read_text()) if self.pending.exists() else None
            if pending is not None:
                require(isinstance(pending, dict) and pending.get('schema') == 1 and isinstance(pending.get('operation_id'), str) and IDENT.fullmatch(pending['operation_id']), 'Invalid pending transaction envelope')
                require(all(isinstance(pending.get(key), str) and DIGEST.fullmatch(pending[key]) for key in ('before_sha256', 'after_sha256')), 'Invalid pending transaction digests')
            try:
                validate(json.loads(current))
                current_valid = True
            except (ValueError, TypeError, KeyError):
                current_valid = False
            if strategy == 'preserve-committed':
                require(pending and current_valid and digest(current) == pending.get('after_sha256'), 'No verified committed transaction to preserve')
                atomic_write(self.checkpoint, encode(checkpoint_envelope(current)))
                status = 'preserved_already_committed'
            else:
                require(not pending or digest(current) != pending.get('after_sha256'), 'Refuse to roll back a verified committed transition')
                require(not pending or digest(saved) == pending.get('before_sha256'), 'Recovery checkpoint does not match transaction base')
                require(not current_valid or digest(current) == digest(saved), 'Valid external state differs; do not overwrite unrelated changes')
                atomic_write(self.path, saved)
                status = 'restored_checkpoint_without_pending_progress'
            if self.pending.exists():
                self.pending.unlink(); sync_parent(self.pending)
            return {'status': status, 'abandoned_or_reconciled_operation': pending.get('operation_id') if pending else None,
                    'current_sha256': digest(self.path.read_bytes()), 'execution': 'none; no pending operation was newly executed'}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('command', choices=['ready', 'apply', 'recover'])
    parser.add_argument('--register', type=Path, required=True)
    parser.add_argument('--action')
    parser.add_argument('--payload-file', type=Path)
    parser.add_argument('--operation-id')
    parser.add_argument('--expected-sha')
    parser.add_argument('--strategy', choices=['rollback', 'preserve-committed'])
    args = parser.parse_args()
    store = Store(args.register)
    try:
        if args.command == 'ready':
            register, sha = store.inspect()
            answer = {**ready(register), 'register_sha256': sha}
        elif args.command == 'apply':
            require(args.action and args.payload_file and args.operation_id and args.expected_sha, 'Action/payload/operation/expected SHA required')
            answer = store.operate(args.action, json.loads(args.payload_file.read_text()), args.operation_id, args.expected_sha)
        else:
            answer = store.recover(args.strategy)
        print(json.dumps(answer, indent=2))
    except (GuardError, ValueError, KeyError, OSError) as error:
        print(json.dumps({'status': 'rejected', 'reason': str(error), 'execution': 'none'}, indent=2))
        return 2
    return 0

if __name__ == '__main__':
    raise SystemExit(main())
