"""Pure preparation adapter. No file/process/provider/task/state operations.

All observations are inputs from a future independently qualified CONTROL-owned
collector. Structural validation is not proof that an observation is true. This
module cannot admit work, signal a process, collect a key or update an inbox.
"""
import hashlib
import json
import re
import types

PROPOSAL_SHA256 = 'ca0d1c78df182f633958a0abbabe32386f89ea238c18a60e3afa976350bb5078'
FIXTURE_SOURCE_SHA256 = '9baffb9ae9f764a076daf8f8f3eb1290bf4f3bb855b8b54da45b5c20ed81ad02'
CURRENT_CODEX_SHA256 = '58a91f6ea19bea477ae3a2ec48d619f0039afe75d3476260747e11d201fa7cea'
PREFIX = 'qualification/deepseek-codex-roundtrip/'
NAMES = ('notes.txt', 'payload.bin', 'tool.sh', 'obsolete.txt', 'test_fixture.py', 'SELF-REVIEW.txt')
SCOPE = tuple(PREFIX + name for name in NAMES)


def require(value, message):
    if not value: raise ValueError(message)

def canonical(value):
    return json.dumps(value, sort_keys=True, separators=(',', ':'), ensure_ascii=False, allow_nan=False).encode()

def digest(value): return hashlib.sha256(value).hexdigest()
def pin(value, length=64): return type(value) is str and re.fullmatch('[0-9a-f]{%d}' % length, value) is not None
def ident(value): return type(value) is str and re.fullmatch('[A-Za-z0-9_.:-]{1,160}', value) is not None
def positive(value): return type(value) is int and value > 0


def fixture_verifier(existing_source_bytes):
    """Reuse the exact existing pure verifier, not a second fixture format."""
    require(type(existing_source_bytes) is bytes and digest(existing_source_bytes) == FIXTURE_SOURCE_SHA256,
            'Existing fixture verifier source pin mismatch')
    module = types.ModuleType('bark_existing_pure_deepseek_fixture')
    exec(compile(existing_source_bytes, 'pinned_existing_fixture_checks.py', 'exec'), module.__dict__)
    return module


def validate_binding(binding):
    require(type(binding) is dict and binding.get('schema') == 'BARK_DEEPSEEK_PILOT_BINDING_V1', 'Binding schema')
    require(type(binding.get('task_id')) is str and re.fullmatch(
        '(?:00[1-9]|0[1-9][0-9]|[1-9][0-9]{2,})', binding['task_id']) is not None,
        'Actual allocated task number required')
    require(type(binding.get('issue_url')) is str and re.fullmatch(
        r'https://github.com/cffbarkman-oss/BLOOM/issues/[1-9][0-9]*', binding['issue_url']) is not None,
        'Canonical actual issue required')
    for key in ('reservation_id', 'operation_id'):
        require(ident(binding.get(key)), 'Missing bounded binding identifier')
    require(positive(binding.get('ownership_epoch')), 'Ownership epoch required')
    require(binding.get('worker') == 'WORKING 2' and binding.get('phase') in ('phase_one', 'phase_two'), 'Selected role/phase')
    require(binding.get('provider') == 'deepseek' and binding.get('model_alias') == 'deepseek-flash'
            and binding.get('model_intent') == 'DeepSeek-V4.1-Flash-1017' and binding.get('reasoning') == 'high',
            'Exact selected provider/model/reasoning')
    require(binding.get('proposal_sha256') == PROPOSAL_SHA256, 'Reviewed proposal pin')
    require(binding.get('specification_sha256') == PROPOSAL_SHA256, 'Original approved specification pin')
    for key in ('assignment_sha256', 'profile_sha256', 'context_pin_sha256'):
        require(pin(binding.get(key)), 'Missing source/config/context pin')
    for key in ('base_commit', 'base_tree'):
        require(pin(binding.get(key), 40), 'Exact task base/tree required')
    require(binding.get('runtime_sha256') == CURRENT_CODEX_SHA256, 'Current pinned native runtime required')
    require(tuple(binding.get('scope', ())) == SCOPE, 'Exact six-path reservation required')
    root = binding.get('worktree_root')
    require(type(root) is str and root.startswith('/') and '\x00' not in root and '\n' not in root
            and '..' not in root.split('/'), 'Actual task worktree required')
    return digest(canonical(binding))


def validate_identity_receipt(binding, receipt, *, accepted_receipt_sha256, documentary_mapping_sha256):
    """Validate a CONTROL-pinned actual no-tool response, never model prose.

    The trusted collector must supply the independently accepted receipt pin.
    This pure check cannot create, fetch or attest that receipt. Only the public
    documented alias is accepted; unknown returned names stop for reconciliation.
    """
    binding_pin = validate_binding(binding)
    require(type(receipt) is dict and receipt.get('schema') == 'BARK_DEEPSEEK_IDENTITY_RECEIPT_V1', 'Identity receipt schema')
    require(pin(accepted_receipt_sha256) and digest(canonical(receipt)) == accepted_receipt_sha256,
            'Independent CONTROL identity-receipt pin required')
    for key in ('operation_id', 'task_id', 'issue_url', 'worker', 'provider', 'model_intent', 'profile_sha256', 'runtime_sha256'):
        require(receipt.get(key) == binding.get(key), 'Identity operation/config/runtime binding mismatch')
    require(receipt.get('endpoint') == 'https://api.deepseek.com/responses'
            and receipt.get('requested_model') == binding['model_alias']
            and receipt.get('returned_model') == binding['model_alias'], 'Actual returned alias/endpoint mismatch')
    require(type(receipt.get('http_status')) is int and receipt['http_status'] == 200
            and identity_string(receipt.get('response_id')), 'Successful actual response identity required')
    require(receipt.get('no_tools_requested') is True and type(receipt.get('tool_calls_observed')) is int
            and receipt['tool_calls_observed'] == 0 and receipt.get('output_used_as_identity') is False,
            'No-tool actual metadata required; assistant output is not identity')
    require(pin(documentary_mapping_sha256) and receipt.get('documentary_mapping_sha256') == documentary_mapping_sha256
            and pin(receipt.get('request_sha256')), 'Current documentary/request pin required')
    return {'binding_sha256': binding_pin, 'accepted_identity_receipt_sha256': accepted_receipt_sha256,
            'returned_alias': receipt['returned_model'],
            'scope': 'Actual no-tool returned alias plus current documentary mapping; no immutable backend attestation'}


def identity_string(value):
    return type(value) is str and re.fullmatch('[A-Za-z0-9_.:/-]{1,256}', value) is not None


def bind_identity_to_native_session(binding, receipt, native_session_id, *, accepted_receipt_sha256,
                                    documentary_mapping_sha256):
    accepted = validate_identity_receipt(binding, receipt, accepted_receipt_sha256=accepted_receipt_sha256,
                                        documentary_mapping_sha256=documentary_mapping_sha256)
    require(ident(native_session_id), 'Actual native public thread identity required')
    return {'binding_sha256': accepted['binding_sha256'], 'native_session_id': native_session_id,
            'prewrite_gate_qualified': True,
            'independently_accepted_evidence_sha256': accepted_receipt_sha256,
            'source': 'Accepted no-tool provider metadata before tool-enabled native launch; same admitted operation/config/endpoint/alias/runtime',
            'native_events_returned_model_claimed': False, 'immutable_backend_identity_claimed': False}


def validate_fixture_manifest(manifest, proposal_raw):
    require(type(proposal_raw) is bytes and digest(proposal_raw) == PROPOSAL_SHA256, 'Exact proposal bytes required')
    proposal = json.loads(proposal_raw)
    require(type(manifest) is dict and manifest.get('schema') == 'BARK-DEEPSEEK-FIXTURE-OBSERVATIONS-v1'
            and manifest.get('proposal_sha256') == PROPOSAL_SHA256
            and manifest.get('stage') in ('initial', 'phase_one', 'phase_two'), 'Existing fixture manifest binding')
    stage = manifest['stage']; rows = manifest.get('files')
    require(type(rows) is list and all(type(r) is dict for r in rows), 'Fixture rows required')
    actual = {r.get('path'): r for r in rows}
    require(len(actual) == len(rows), 'Duplicate fixture member')
    known = proposal['fixture']['expected_known_files'][stage]
    additional = set() if stage == 'initial' else {'test_fixture.py'}
    if stage == 'phase_two': additional.add('SELF-REVIEW.txt')
    require(set(actual) == {r['path'] for r in known} | additional, 'Unexpected fixture manifest member')
    for row in known:
        expected = {**row, 'type': 'file', 'mode': int(row['mode'], 8)}
        require(actual[row['path']] == expected, 'Known bytes/binary/mode metadata changed')
    for name in additional:
        row = actual[name]
        require(set(row) == {'path', 'type', 'bytes', 'mode', 'sha256'} and row['type'] == 'file'
                and row['mode'] == 0o644 and positive(row['bytes']) and pin(row['sha256']), 'Authored test/review metadata')
    require(manifest.get('expected_tracked_deletions') == (['obsolete.txt'] if stage == 'phase_two' else []),
            'Tracked deletion metadata changed')
    return digest(canonical(manifest))


def validate_owned_process(observed, expected):
    """Compare externally captured exact ownership; never query or signal a PID."""
    keys = ('owned_pid', 'owned_pgid', 'birth_identity', 'command_sha256', 'session_id',
            'checkpoint_child_pid', 'checkpoint_child_birth_identity', 'checkpoint_child_command_sha256',
            'positive_descendant_chain', 'checkpoint_item_id')
    require(type(observed) is dict and type(expected) is dict, 'Owned process observations required')
    require(all(observed.get(k) == expected.get(k) for k in keys), 'Owned PID/group/birth/command/session changed')
    require(positive(observed.get('owned_pid')) and positive(observed.get('owned_pgid')), 'Owned process identity')
    require(ident(observed.get('birth_identity')) and pin(observed.get('command_sha256'))
            and ident(observed.get('session_id')), 'Owned birth/command/session pin')
    child, chain = observed.get('checkpoint_child_pid'), observed.get('positive_descendant_chain')
    require(positive(child) and child != observed['owned_pid'] and type(chain) is list
            and len(chain) >= 2 and chain[0] == child and chain[-1] == observed['owned_pid']
            and all(positive(p) for p in chain) and len(set(chain)) == len(chain), 'Positive owned checkpoint-child ancestry required')
    require(ident(observed.get('checkpoint_child_birth_identity'))
            and pin(observed.get('checkpoint_child_command_sha256'))
            and ident(observed.get('checkpoint_item_id')), 'Checkpoint child/tool binding required')
    return digest(canonical(observed))


def checkpoint_envelope(binding, phase_one_manifest, public_event_summary, process_observation,
                        expected_process, successful_test, protected_source_receipt, identity_admission,
                        *, proposal_raw):
    """Validate supplied proof envelopes; does not acquire or attest any proof."""
    binding_pin = validate_binding(binding)
    validate_fixture_manifest(phase_one_manifest, proposal_raw)
    require(binding['phase'] == 'phase_one', 'Checkpoint phase mismatch')
    require(phase_one_manifest.get('proposal_sha256') == PROPOSAL_SHA256
            and phase_one_manifest.get('stage') == 'phase_one', 'Verified phase-one fixture manifest required')
    by_name = {r['path']: r for r in phase_one_manifest.get('files', [])}
    require(set(by_name) == set(NAMES) - {'SELF-REVIEW.txt'} and 'SELF-REVIEW.txt' not in by_name,
            'Early final review or incomplete phase-one fixture')
    require(by_name['test_fixture.py'].get('mode') == 0o644 and pin(by_name['test_fixture.py'].get('sha256')),
            'Captured actual worker-test version required')
    process_pin = validate_owned_process(process_observation, expected_process)
    require(public_event_summary.get('session_id') == process_observation['session_id']
            and public_event_summary.get('pending_checkpoint_item_id') == process_observation['checkpoint_item_id'],
            'Public session/pending tool mismatch')
    require(successful_test.get('item_id') in public_event_summary.get('successful_command_items', [])
            and successful_test.get('exit_code') == 0 and type(successful_test.get('exit_code')) is int
            and pin(successful_test.get('command_sha256')) and pin(successful_test.get('receipt_sha256')),
            'Actual successful worker-test command receipt required')
    require(protected_source_receipt.get('before_sha256') == protected_source_receipt.get('after_sha256')
            and pin(protected_source_receipt.get('before_sha256')) and pin(protected_source_receipt.get('receipt_sha256')),
            'Unchanged protected-source receipt required')
    require(type(identity_admission) is dict and identity_admission.get('binding_sha256') == binding_pin
            and identity_admission.get('native_session_id') == process_observation['session_id']
            and identity_admission.get('prewrite_gate_qualified') is True
            and pin(identity_admission.get('independently_accepted_evidence_sha256')),
            'Actual externally qualified pre-write model/session gate missing')
    return {'schema': 'BARK_DEEPSEEK_CHECKPOINT_ENVELOPE_V1', 'binding': binding,
            'binding_sha256': binding_pin, 'phase_one_manifest': phase_one_manifest,
            'phase_one_manifest_sha256': digest(canonical(phase_one_manifest)),
            'public_event_summary': public_event_summary, 'owned_process_observation': process_observation,
            'owned_process_observation_sha256': process_pin, 'successful_test': successful_test,
            'protected_source_receipt': protected_source_receipt, 'identity_admission': identity_admission,
            'authority': 'CONTROL-owned supplied observations; structural validation only, not independent acceptance'}


def validate_fresh_recovery(checkpoint, external_checkpoint_sha256, binding, previous_outcome,
                            new_session_id, preserved_phase_one_manifest, *, accepted_phase_two_binding_sha256,
                            proposal_raw):
    require(pin(external_checkpoint_sha256) and digest(canonical(checkpoint)) == external_checkpoint_sha256,
            'External immutable checkpoint pin mismatch')
    current_pin = validate_binding(binding)
    require(pin(accepted_phase_two_binding_sha256) and current_pin == accepted_phase_two_binding_sha256,
            'Current phase-specific CONTROL admission pin mismatch')
    require(binding['phase'] == 'phase_two', 'Fresh recovery phase required')
    require(checkpoint.get('schema') == 'BARK_DEEPSEEK_CHECKPOINT_ENVELOPE_V1', 'Prior checkpoint schema')
    previous = checkpoint['binding']
    prior_pin = validate_binding(previous)
    require(previous['phase'] == 'phase_one' and checkpoint.get('binding_sha256') == prior_pin,
            'Prior checkpoint is not a coherent phase-one binding')
    owned = checkpoint.get('owned_process_observation')
    require(validate_owned_process(owned, owned) == checkpoint.get('owned_process_observation_sha256'),
            'Stored owned process pin mismatch')
    summary = checkpoint.get('public_event_summary', {})
    require(summary.get('session_id') == owned['session_id']
            and summary.get('pending_checkpoint_item_id') == owned['checkpoint_item_id'], 'Stored session/checkpoint tool mismatch')
    validate_fixture_manifest(checkpoint['phase_one_manifest'], proposal_raw)
    require(checkpoint['phase_one_manifest']['stage'] == 'phase_one'
            and digest(canonical(checkpoint['phase_one_manifest'])) == checkpoint.get('phase_one_manifest_sha256'),
            'Stored phase-one manifest pin mismatch')
    immutable = ('schema', 'task_id', 'issue_url', 'reservation_id', 'ownership_epoch', 'worker',
                 'base_commit', 'base_tree', 'proposal_sha256', 'specification_sha256', 'profile_sha256',
                 'runtime_sha256', 'provider', 'model_alias', 'model_intent', 'reasoning', 'worktree_root',
                 'scope', 'context_pin_sha256')
    require(all(binding.get(key) == previous.get(key) for key in immutable), 'Immutable recovery task/spec/base/profile changed')
    require(binding['operation_id'] != previous['operation_id'], 'Fresh manual recovery operation required')
    require(previous_outcome.get('classification') == 'OWNED_INTERRUPTION_RECONCILED'
            and previous_outcome.get('natural_exit') is False
            and previous_outcome.get('surviving_owned_processes') == []
            and previous_outcome.get('uncertain_effects') is False
            and pin(previous_outcome.get('durable_signal_intent_sha256')),
            'Natural exit, survivor or uncertainty cannot admit fresh recovery')
    require(ident(new_session_id) and new_session_id != checkpoint['owned_process_observation']['session_id'],
            'Prior session cannot masquerade as fresh recovery')
    require(digest(canonical(preserved_phase_one_manifest)) == checkpoint['phase_one_manifest_sha256'],
            'Checkpoint files/modes/test version changed')
    return {'fresh_recovery_structure_valid': True, 'native_execution_or_dispatch_authorized': False}


def validate_handoff_metadata(raw_manifest, external_manifest_sha256, binding, final_fixture_manifest, *, proposal_raw,
                              expected_protected_rows):
    """Supplement existing bark_handoff verify/restore; never replace them."""
    validate_binding(binding)
    validate_fixture_manifest(final_fixture_manifest, proposal_raw)
    require(type(raw_manifest) is bytes and pin(external_manifest_sha256)
            and digest(raw_manifest) == external_manifest_sha256, 'Authoritative handoff pin mismatch')
    manifest = json.loads(raw_manifest)
    require(manifest.get('version') == 2 and manifest.get('authority') == 'submitted; not accepted', 'Existing handoff v2 required')
    task = manifest.get('task', {})
    require(task.get('id') == binding['task_id'] and task.get('base_commit') == binding['base_commit']
            and task.get('issue_url') == binding['issue_url'] and task.get('implementor') == binding['worker']
            and task.get('ownership_epoch') == binding['ownership_epoch']
            and task.get('specification', {}).get('sha256') == binding['specification_sha256']
            and tuple(task.get('scope', ())) == SCOPE, 'Existing task/handoff binding mismatch')
    require(manifest.get('evidence', {}).get('assignment_sha256') == binding['assignment_sha256'],
            'Actual executable assignment prompt receipt mismatch')
    require(final_fixture_manifest.get('proposal_sha256') == PROPOSAL_SHA256
            and final_fixture_manifest.get('stage') == 'phase_two', 'Verified final fixture required')
    expected = {PREFIX + row['path']: {**row, 'path': PREFIX + row['path']} for row in final_fixture_manifest['files']}
    expected[PREFIX + 'obsolete.txt'] = {'path': PREFIX + 'obsolete.txt', 'type': 'deleted'}
    rows = manifest.get('files', [])
    require(type(rows) is list and len({r['path'] for r in rows}) == len(rows), 'Duplicate/incomplete handoff path')
    actual = {r['path']: r for r in rows if r['path'] in SCOPE}
    require(actual == expected, 'Text/binary/mode/deletion/test/review handoff mismatch')
    require(type(expected_protected_rows) is list and all(type(r) is dict and r.get('path') not in SCOPE for r in expected_protected_rows),
            'External complete protected preimages required')
    protected = {r['path']: r for r in expected_protected_rows}
    require(len(protected) == len(expected_protected_rows)
            and {r['path']: r for r in rows if r['path'] not in SCOPE} == protected,
            'Unchanged preimage membership/content/mode mismatch')
    require(type(manifest.get('changes')) is list and set(manifest['changes']) == set(SCOPE)
            and len(manifest['changes']) == len(SCOPE), 'Exact complete six-path delta required')
    return {'fixture_handoff_metadata_valid': True, 'existing_archive_verification_restore_still_required': True,
            'CONTROL_acceptance': False, 'manifest_sha256': external_manifest_sha256}
