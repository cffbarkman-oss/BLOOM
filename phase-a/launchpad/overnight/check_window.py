"""Read-only structural receipt check. Never admits, schedules or starts work."""
from __future__ import annotations

import argparse
from datetime import datetime, timezone
import json
from pathlib import Path, PurePosixPath
import re
import subprocess

ROOT = Path(__file__).resolve().parents[3]
REGISTER = ROOT / 'docs/bark/phase-a/2026-10-25/overnight/2026-10-26/TASK-REGISTER.json'
ACTIVE = {'in_progress', 'paused_for_owner_review_fix'}
STATES = ACTIVE | {'accepted', 'needs_review', 'changes_requested', 'ready_after_owner_release',
                   'blocked_dependency', 'blocked_permission', 'deferred_for_time', 'stopped', 'complete'}


class WindowError(ValueError):
    pass


def require(condition, message):
    if not condition:
        raise WindowError(message)


def overlaps(left, right):
    return left == right or left.startswith(right + '/') or right.startswith(left + '/')


def validate(data, commit_exists, now):
    require(isinstance(data, dict), 'Window must be a record')
    require(type(data.get('schema')) is int and data['schema'] == 1 and data.get('window') == 'NEW_OFFLINE_9H_2026_10_26', 'Wrong window/schema')
    require(data.get('start_utc') == '2026-10-26T02:43:19Z' and data.get('deadline_utc') == '2026-10-26T11:43:19Z', 'Window clock changed')
    require(type(data.get('new_spend_usd_limit')) is int and data['new_spend_usd_limit'] == 0, 'Spending boundary changed')
    require(data.get('prior_phase_A_unchanged') is True and data.get('Q1_Q6_activated') is False, 'Historical/financial boundary changed')
    require(now.tzinfo is not None, 'Observation time requires timezone')
    rows = data.get('tasks')
    require(isinstance(rows, list) and rows, 'Missing task rows')
    nodes = {}
    leases = []
    owners = []
    for row in rows:
        require(isinstance(row, dict) and isinstance(row.get('id'), str) and row['id'], 'Invalid task identity')
        key = row['id']
        require(key not in nodes, 'Duplicate task: ' + key)
        require(row.get('state') in STATES and isinstance(row.get('owner'), str) and row['owner'], 'Invalid state/owner: ' + key)
        for field in ('depends_on', 'integration_dependencies', 'files'):
            require(isinstance(row.get(field, []), list), 'Invalid list: ' + key + '/' + field)
        for path in row.get('files', []):
            require(isinstance(path, str) and path and not PurePosixPath(path).is_absolute()
                    and '..' not in PurePosixPath(path).parts and PurePosixPath(path).as_posix() != '.', 'Unsafe lease path: ' + key)
            if row['state'] in ACTIVE:
                leases.append((PurePosixPath(path).as_posix(), key, row['owner']))
        if row['state'] in ACTIVE:
            owners.append(row['owner'])
        if row['state'] == 'accepted':
            review = row.get('independent_review')
            require(isinstance(review, dict) and type(review.get('material_findings_open')) is int
                    and review['material_findings_open'] == 0, 'Acceptance lacks clean review: ' + key)
            refs = [row.get('candidate'), review.get('commit', review.get('review_commit'))]
            # Legacy receipts can omit a source binding. A present binding is
            # evidence data, including falsy values; never silently skip it.
            for binding in ('candidate', 'source_candidate'):
                if binding in review:
                    value = review[binding]
                    require(isinstance(value, str) and re.fullmatch(r'[0-9a-f]{7,40}', value),
                            'Invalid review source binding: ' + key + '/' + binding)
                    require(value == row.get('candidate'), 'Review/candidate mismatch: ' + key)
            for ref in refs:
                require(isinstance(ref, str) and re.fullmatch(r'[0-9a-f]{7,40}', ref) and commit_exists(ref), 'Missing accepted commit: ' + key)
        nodes[key] = row
    require(len(owners) == len(set(owners)), 'Owner has multiple active tasks')
    require(len(owners) <= 4, 'Registered context ceiling exceeded')
    require(len(set(owners) - {'coordinator', 'phase_a_routed_review'}) <= 2, 'Registered implementer ceiling exceeded')
    for index, (path, key, owner) in enumerate(leases):
        for other, other_key, other_owner in leases[:index]:
            require(owner == other_owner or not overlaps(path, other), 'Overlapping active files: ' + key + '/' + other_key)
    visiting, visited = set(), set()

    def visit(key):
        require(key in nodes, 'Unknown dependency: ' + str(key))
        require(key not in visiting, 'Dependency cycle: ' + key)
        if key in visited:
            return
        visiting.add(key)
        row = nodes[key]
        for dep in row.get('depends_on', []) + row.get('integration_dependencies', []):
            require(isinstance(dep, str), 'Invalid dependency value: ' + key)
            visit(dep)
            if row['state'] == 'accepted':
                require(nodes[dep]['state'] == 'accepted', 'Accepted task has incomplete dependency: ' + key)
        visiting.remove(key)
        visited.add(key)

    for key in nodes:
        visit(key)
        if nodes[key]['state'] in ACTIVE:
            require(all(nodes[dep]['state'] == 'accepted' for dep in nodes[key].get('depends_on', [])), 'Active task lacks accepted build dependency: ' + key)
    start = datetime.fromisoformat(data['start_utc'].replace('Z', '+00:00'))
    deadline = datetime.fromisoformat(data['deadline_utc'].replace('Z', '+00:00'))
    window_open = start <= now < deadline
    dependency_ready = [key for key, row in nodes.items() if window_open and row['state'] == 'ready_after_owner_release'
                        and row['owner'] not in owners and all(nodes[dep]['state'] == 'accepted' for dep in row.get('depends_on', []))]
    return {'status': 'PASS', 'tasks': len(nodes), 'accepted': sum(r['state'] == 'accepted' for r in rows),
            'registered_active_owners': sorted(owners), 'window_open': window_open,
            'dependency_ready_only': dependency_ready, 'manual_admission_required': True,
            'limits': 'Checks declared structure/receipts only; not actual agents, code scope, authorization, security or production readiness. Never dispatches work.'}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--register', type=Path, default=REGISTER)
    args = parser.parse_args()

    def commit_exists(ref):
        return subprocess.run(['git', 'cat-file', '-e', ref + '^{commit}'], cwd=ROOT,
                              stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, check=False).returncode == 0
    try:
        result = validate(json.loads(args.register.read_text()), commit_exists, datetime.now(timezone.utc))
    except (WindowError, ValueError, KeyError, TypeError, OSError) as error:
        print(json.dumps({'status': 'FAIL', 'error': str(error), 'no_action_taken': True}))
        return 1
    print(json.dumps(result, indent=2))
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
