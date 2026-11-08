"""Read-only 13-slot setup and local admission-snapshot checks; never a launcher.

Reuses the existing Codex setup checker and bark_handoff.check_tasks. Reads only
known non-secret source/profile metadata, fixed Git metadata and a staged
admissions/*.json file. Writes JSON to stdout only. No credentials or model calls.
"""
import argparse
from datetime import datetime, timezone
import hashlib
import json
from pathlib import Path
import re
import sys
import types

sys.dont_write_bytecode = True
HERE = Path(__file__).resolve().parent
ROOT = Path('/Users/charlesbarkman/Documents/Codex/2026-10-28/h')
SLOTS = {**{f'working-{n}': f'WORKING {n}' for n in range(1, 7)},
         **{f'claude-{n}': f'CLAUDE {n}' for n in range(1, 7)},
         'astra-specialist': 'ASTRA SPECIALIST'}


def raw(path):
    path = Path(path).absolute()
    if path.resolve() != path or not path.is_file():
        raise ValueError('Missing or symlinked known source; preserve and reconcile')
    return path.read_bytes()


def digest(data):
    return hashlib.sha256(data).hexdigest()


def module(name, path, expected):
    source = raw(path)
    if digest(source) != expected:
        raise ValueError('Reviewed helper bytes changed; review before rerunning')
    # Execute exactly the bytes just verified, not a second loader read.
    result = types.ModuleType(name)
    result.__file__ = str(path)
    exec(compile(source, str(path), 'exec'), result.__dict__)
    return result


def validate_admission(data, handoff, now):
    """Checks a LOCAL snapshot only; never proves live GitHub state or permission."""
    errors = []
    try:
        if data.get('format') != 'BARK_LOCAL_ADMISSION_CANDIDATE_V1':
            raise ValueError('Wrong local admission format')
        slot = data.get('worker_slot')
        if slot not in SLOTS:
            raise ValueError('Unknown implementor slot')
        register = data.get('task_register')
        if not isinstance(register, dict) or register.get('version') != 3:
            raise ValueError('Current V3 task-register snapshot required')
        tasks = handoff.check_tasks(register)
        task = tasks.get(data.get('task_id'))
        if not task or task['implementor'] != SLOTS[slot]:
            raise ValueError('Task and sole implementor binding mismatch')
        if task['status'] not in {'Reserved', 'Needs Correction'}:
            raise ValueError('Task is not reserved or an approved correction')
        if data.get('observed_worktree_head') != task['base_commit']:
            raise ValueError('Observed task checkout differs from exact task base')
        if data.get('observed_ownership_epoch') != task['ownership_epoch']:
            raise ValueError('Reservation epoch changed')
        if data.get('observed_assignment_revision') != task['assignment_revision']:
            raise ValueError('Assignment revision changed')
        if not re.fullmatch(r'[0-9a-f]{64}', str(data.get('issue_readback_sha256', ''))):
            raise ValueError('Missing immutable canonical Issue readback pin')
        expiry = datetime.fromisoformat(data.get('source_freshness_valid_until', ''))
        if expiry.tzinfo is None or now > expiry:
            raise ValueError('Source snapshot expired; ownership is not revoked')
        if data.get('prior_attempt_started') is not False:
            raise ValueError('Existing or uncertain attempt; reconcile without replay')
        if data.get('access_change_pending') is not False:
            raise ValueError('Owner access decision remains required')
        if data.get('manual_dispatch_state') != 'OWNER_MANUAL_DISPATCH_PENDING':
            raise ValueError('Owner manual dispatch binding missing')
    except (KeyError, TypeError, ValueError) as error:
        errors.append(str(error))
    return {'local_snapshot_check': 'FAILED' if errors else 'CONSISTENT_LOCAL_SNAPSHOT_ONLY',
            'errors': errors, 'live_GitHub_state_verified': False,
            'profile_permissions_or_authentication_verified': False,
            'one_shot_marker_independently_observed': False,
            'owner_dispatch_observed': False, 'dispatch_allowed': False,
            'limit': 'A matching local snapshot is preparation only. The reviewed one-shot '
                     'task-specific launcher must independently refresh GitHub, source/profile '
                     'hashes, reservation, checkout, marker and owner dispatch immediately before effects.'}


def check_claude(snapshot):
    rows = []
    for old in snapshot['workers']:
        slug = old['slug']
        if slug not in SLOTS or not slug.startswith('claude-'):
            raise ValueError('Unexpected Claude snapshot role')
        defects = []
        for key, filename in [('settings', 'claude.settings.json'), ('context', 'CONTEXT.txt')]:
            path = ROOT / 'work/v2-local/state' / slug / filename
            if old[key]['path'] != str(path) or digest(raw(path)) != old[key]['sha256']:
                defects.append(key + ' differs from the reviewed static profile')
        if not all(old['declaration_checks'].values()):
            defects.append('reviewed static declarations contain a failure')
        rows.append({'slot': slug, 'label': SLOTS[slug],
                     'static_configuration': 'FAILED' if defects else 'VERIFIED_STATIC_ONLY',
                     'defects': defects, 'source_files': {k: old[k] for k in ['settings', 'context']},
                     'historical_boundary_evidence': old['historical_boundary'],
                     'current_model_auth_handoff_recovery': 'NOT_EXECUTED_BY_THIS_CHECK',
                     'complete_environment_verified': False})
    if len(rows) != 6 or len({r['slot'] for r in rows}) != 6:
        raise ValueError('Six distinct Claude roles required')
    return rows


def run(admission=None):
    bindings = json.loads(raw(HERE / 'CHECKER-BINDINGS.json'))
    codex_path = HERE.parent / 'codex-workers/check_codex_worker_setup.py'
    handoff_path = ROOT / 'work/migration/scripts/bark_handoff.py'
    claude_path = HERE.parent / 'claude-workers/STATIC-READINESS.json'
    codex = module('bark_existing_codex_static_checker', codex_path, bindings['codex_checker_sha256'])
    handoff = module('bark_existing_handoff_validator', handoff_path, bindings['handoff_sha256'])
    if digest(raw(claude_path)) != bindings['claude_static_manifest_sha256']:
        raise ValueError('Reviewed Claude static manifest changed; refresh source binding')
    c = codex.run(ROOT)
    claude = check_claude(json.loads(raw(claude_path)))
    rows = c['slots'] + claude
    if set(r['slot'] for r in rows) != set(SLOTS) or len(rows) != 13:
        raise ValueError('Exactly 13 unique approved implementor slots required')
    for row in claude:
        row['git_metadata'] = codex.git_metadata(ROOT / 'work/v2-local/worktrees' / row['slot'])
    runtime = []
    for item in bindings['runtimes']:
        path = Path(item['path'])
        if str(path) not in {
                '/Applications/ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex',
                str(ROOT / 'work/tools/claude-2.1.312/node_modules/@anthropic-ai/claude-code/bin/claude.exe')}:
            raise ValueError('Unexpected runtime path in reviewed binding')
        runtime.append({**item, 'current_hash_matches': digest(raw(path)) == item['sha256'],
                        'native_executable_invoked': False})
    result = {'utc': datetime.now(timezone.utc).isoformat(),
              'kind': 'OFFLINE_READ_ONLY_SETUP_AND_ADMISSION_PREPARATION',
              'slots': rows, 'configured_slots': 13,
              'static_passes': sum(not x['defects'] for x in rows),
              'runtimes': runtime, 'admission': None,
              'complete_current_environment_qualifications_claimed': 0,
              'concurrent_capacity_claimed': 0, 'dispatch_allowed': False,
              'provider_calls': 0, 'credential_values_accessed': False,
              'access_changes': False, 'V2_active': False,
              'limits': ['Static settings are not observed OS enforcement or authenticated model execution.',
                         'Recorded historical proof remains finite and is not erased.',
                         'Prepared d9d282f8 worktrees are dormant history, not current task bases.',
                         'No process quiescence or current global ownership is certified by this checker.']}
    if admission:
        path = Path(admission).absolute()
        allowed = HERE / 'admissions'
        if path.parent != allowed or path.suffix != '.json':
            raise ValueError('Stage non-secret local admission JSON directly in worker-operations/admissions')
        data = raw(path)
        handoff.validate_file_bytes(path.name, data)
        result['admission'] = validate_admission(json.loads(data), handoff, datetime.now(timezone.utc))
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--admission', type=Path)
    args = parser.parse_args()
    result = run(args.admission)
    print(json.dumps(result, indent=2))
    okay = result['static_passes'] == 13 and all(x['current_hash_matches'] for x in result['runtimes'])
    if result['admission']:
        okay = okay and not result['admission']['errors']
    return 0 if okay else 1


if __name__ == '__main__':
    raise SystemExit(main())
