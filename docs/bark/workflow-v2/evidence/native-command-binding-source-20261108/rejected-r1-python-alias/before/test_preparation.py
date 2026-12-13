"""Synthetic pure tests. No task allocation, native/model/API/process operation."""
from copy import deepcopy
import hashlib
import importlib.util
import json
from pathlib import Path
import sys
import unittest
from unittest import mock

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]
PROPOSAL = ROOT / 'v2-local/control-capture/deepseek-preparation-20261106/unallocated-fixture-preparation/publication-candidate/files/docs/bark/workflow-v2/pilots/DEEPSEEK-CODEX-ROUNDTRIP-PROPOSAL.json'
FIXTURE = ROOT / 'v2-local/control-capture/deepseek-preparation-20261106/pilot-candidate/fixture_checks.py'

def load(name, path):
    spec = importlib.util.spec_from_file_location(name, path); module = importlib.util.module_from_spec(spec)
    sys.modules[name] = module; spec.loader.exec_module(module); return module

adapter = load('synthetic_pilot_adapter', HERE / 'pilot_adapter.py')
events = load('synthetic_public_events', HERE / 'codex_public_events.py')
PROPOSAL_RAW = PROPOSAL.read_bytes()
EXISTING_SOURCE = FIXTURE.read_bytes()
fixture = adapter.fixture_verifier(EXISTING_SOURCE)

def binding():
    return {'schema': 'BARK_DEEPSEEK_PILOT_BINDING_V1', 'task_id': '987',
            'issue_url': 'https://github.com/cffbarkman-oss/BLOOM/issues/987',
            'reservation_id': 'SYNTHETIC-NEVER-ALLOCATED', 'ownership_epoch': 1,
            'worker': 'WORKING 2', 'phase': 'phase_one', 'operation_id': 'SYNTHETIC-PHASE-ONE',
            'base_commit': 'a' * 40, 'base_tree': 'b' * 40,
            'proposal_sha256': adapter.PROPOSAL_SHA256, 'specification_sha256': adapter.PROPOSAL_SHA256,
            'assignment_sha256': 'c' * 64,
            'profile_sha256': 'd' * 64, 'context_pin_sha256': 'e' * 64,
            'runtime_sha256': adapter.CURRENT_CODEX_SHA256, 'provider': 'deepseek',
            'model_alias': 'deepseek-flash', 'model_intent': 'DeepSeek-V4.1-Flash-1017',
            'reasoning': 'high', 'worktree_root': '/SYNTHETIC-NOT-CREATED/pilot', 'scope': list(adapter.SCOPE)}

def observations(stage):
    value = deepcopy(fixture.KNOWN[stage])
    if stage != 'initial': value['test_fixture.py'] = (b'SYNTHETIC TEST VERSION\n', 0o644)
    if stage == 'phase_two': value['SELF-REVIEW.txt'] = (b'SYNTHETIC SELF REVIEW\n', 0o644)
    return value

def manifest(stage):
    if stage == 'phase_two':
        first = fixture.verify('phase_one', observations('phase_one'))
        return fixture.verify(stage, observations(stage), phase_one_observations=observations('phase_one'),
                              trusted_phase_one_manifest_sha256=adapter.digest(adapter.canonical(first)))
    return fixture.verify(stage, observations(stage))

def process():
    return {'owned_pid': 100, 'owned_pgid': 100, 'birth_identity': 'SYNTHETIC-BIRTH-1',
            'command_sha256': '1' * 64, 'session_id': 'SYNTHETIC-SESSION-1',
            'checkpoint_child_pid': 101, 'checkpoint_child_birth_identity': 'SYNTHETIC-BIRTH-2',
            'checkpoint_child_command_sha256': '2' * 64, 'positive_descendant_chain': [101, 100],
            'checkpoint_item_id': 'SYNTHETIC-GATE-1'}

def envelope():
    b, p = binding(), process()
    return adapter.checkpoint_envelope(b, manifest('phase_one'),
        {'session_id': p['session_id'], 'pending_checkpoint_item_id': p['checkpoint_item_id'],
         'successful_command_items': ['SYNTHETIC-TEST-1']}, p, p,
        {'item_id': 'SYNTHETIC-TEST-1', 'exit_code': 0, 'command_sha256': '3' * 64, 'receipt_sha256': '4' * 64},
        {'before_sha256': '5' * 64, 'after_sha256': '5' * 64, 'receipt_sha256': '6' * 64},
        {'binding_sha256': adapter.validate_binding(b), 'native_session_id': p['session_id'],
         'prewrite_gate_qualified': True, 'independently_accepted_evidence_sha256': '7' * 64},
        proposal_raw=PROPOSAL_RAW)

def identity_receipt():
    b = binding()
    return {'schema': 'BARK_DEEPSEEK_IDENTITY_RECEIPT_V1',
            **{k: b[k] for k in ['operation_id', 'task_id', 'issue_url', 'worker', 'provider',
                                  'model_intent', 'profile_sha256', 'runtime_sha256']},
            'requested_model': 'deepseek-flash', 'endpoint': 'https://api.deepseek.com/responses',
            'http_status': 200, 'response_id': 'SYNTHETIC-RESPONSE-NOT-CALLED', 'returned_model': 'deepseek-flash',
            'request_sha256': '8' * 64, 'documentary_mapping_sha256': '9' * 64,
            'no_tools_requested': True, 'tool_calls_observed': 0, 'output_used_as_identity': False}

def encode(value): return (json.dumps(value, ensure_ascii=False) + '\n').encode()
TEST_COMMAND, GATE_COMMAND = 'SYNTHETIC-PUBLIC-TEST-COMMAND', 'SYNTHETIC-PUBLIC-GATE-COMMAND'

def parser():
    return events.PublicEventAdapter(expected_test_command_sha256=events.sha(TEST_COMMAND),
        expected_checkpoint_command_sha256=events.sha(GATE_COMMAND), writes_admitted=True)

def begin(p):
    p.feed(encode({'type': 'thread.started', 'thread_id': 'SYNTHETIC-SESSION-1'}))
    p.feed(encode({'type': 'turn.started'}))

def command_event(kind, iid, command, status='in_progress', exit_code=None):
    item = {'id': iid, 'type': 'command_execution', 'command': command, 'status': status}
    if exit_code is not None: item['exit_code'] = exit_code
    return {'type': kind, 'item': item}


class PreparationTests(unittest.TestCase):
    def setUp(self):
        self.traps = [mock.patch(name, side_effect=AssertionError('ACTUAL_RUNTIME_FORBIDDEN')) for name in
            ['subprocess.Popen', 'subprocess.run', 'socket.socket', 'socket.create_connection', 'ctypes.CDLL',
             'os.open', 'os.mkfifo', 'os.unlink', 'os.read', 'os.write', 'os.pipe', 'os.kill', 'os.system', 'os.fork']]
        for trap in self.traps: trap.start(); self.addCleanup(trap.stop)

    def test_reuses_exact_existing_fixture_and_all11_known_vectors(self):
        self.assertEqual(fixture.verify_proposal(PROPOSAL_RAW)['known_vectors'], 11)
        for stage in ['initial', 'phase_one', 'phase_two']:
            self.assertEqual(len(adapter.validate_fixture_manifest(manifest(stage), PROPOSAL_RAW)), 64)
        with self.assertRaises(ValueError): adapter.fixture_verifier(EXISTING_SOURCE + b'\n')

    def test_known_binary_mode_and_tracked_deletion_cannot_drift(self):
        for stage, name, field, value in [('phase_one', 'payload.bin', 'sha256', '0' * 64),
                                         ('phase_one', 'tool.sh', 'mode', 0o644)]:
            m = manifest(stage); next(x for x in m['files'] if x['path'] == name)[field] = value
            with self.assertRaises(ValueError): adapter.validate_fixture_manifest(m, PROPOSAL_RAW)
        m = manifest('phase_two'); m['expected_tracked_deletions'] = []
        with self.assertRaises(ValueError): adapter.validate_fixture_manifest(m, PROPOSAL_RAW)

    def test_binding_rejects_null_allocation_wrong_runtime_extra_path(self):
        for key, value in [('task_id', None), ('issue_url', None), ('runtime_sha256', '0' * 64),
                           ('scope', [*adapter.SCOPE, 'unrelated.txt']), ('ownership_epoch', True)]:
            b = binding(); b[key] = value
            with self.assertRaises(ValueError): adapter.validate_binding(b)

    def test_checkpoint_structure_preserves_actual_test_hash_without_early_review(self):
        e = envelope(); self.assertEqual(e['phase_one_manifest']['stage'], 'phase_one')
        self.assertNotIn('SELF-REVIEW.txt', {x['path'] for x in e['phase_one_manifest']['files']})

    def test_declared_no_tool_identity_metadata_before_native_session_has_limited_binding(self):
        b, receipt = binding(), identity_receipt(); external = adapter.digest(adapter.canonical(receipt))
        value = adapter.bind_identity_to_native_session(b, receipt, 'SYNTHETIC-NATIVE-THREAD',
            accepted_receipt_sha256=external, documentary_mapping_sha256='9' * 64)
        self.assertTrue(value['prewrite_gate_qualified'])
        self.assertFalse(value['native_events_returned_model_claimed'])
        self.assertFalse(value['immutable_backend_identity_claimed'])

    def test_identity_rejects_unaccepted_model_prose_tools_config_and_operation_drift(self):
        for key, value in [('returned_model', 'SYNTHETIC-OTHER-MODEL'), ('output_used_as_identity', True),
                           ('tool_calls_observed', 1), ('profile_sha256', '0' * 64),
                           ('operation_id', 'SYNTHETIC-OTHER-OP'), ('no_tools_requested', False)]:
            receipt = identity_receipt(); receipt[key] = value
            with self.assertRaises(ValueError): adapter.validate_identity_receipt(binding(), receipt,
                accepted_receipt_sha256=adapter.digest(adapter.canonical(receipt)), documentary_mapping_sha256='9' * 64)
        with self.assertRaises(ValueError): adapter.validate_identity_receipt(binding(), identity_receipt(),
            accepted_receipt_sha256='0' * 64, documentary_mapping_sha256='9' * 64)

    def test_pid_reuse_changed_child_ancestry_or_command_rejected(self):
        for key, value in [('birth_identity', 'SYNTHETIC-NEW-BIRTH'), ('command_sha256', '0' * 64),
                           ('checkpoint_child_birth_identity', 'SYNTHETIC-CHANGED'),
                           ('positive_descendant_chain', [101, 999])]:
            p = process(); p[key] = value
            with self.assertRaises(ValueError): adapter.validate_owned_process(p, process())

    def test_natural_exit_survivor_or_uncertainty_cannot_be_recovery(self):
        e = envelope(); b = binding(); b.update(phase='phase_two', operation_id='SYNTHETIC-RECOVERY')
        outcome = {'classification': 'OWNED_INTERRUPTION_RECONCILED', 'natural_exit': False,
                   'surviving_owned_processes': [], 'uncertain_effects': False, 'durable_signal_intent_sha256': '8' * 64}
        for key, value in [('natural_exit', True), ('surviving_owned_processes', [101]),
                           ('uncertain_effects', True), ('classification', 'NATURAL_EXIT')]:
            changed = dict(outcome); changed[key] = value
            with self.assertRaises(ValueError): adapter.validate_fresh_recovery(e, adapter.digest(adapter.canonical(e)), b,
                changed, 'SYNTHETIC-FRESH-SESSION', manifest('phase_one'),
                accepted_phase_two_binding_sha256=adapter.validate_binding(b), proposal_raw=PROPOSAL_RAW)
        result = adapter.validate_fresh_recovery(e, adapter.digest(adapter.canonical(e)), b, outcome,
            'SYNTHETIC-FRESH-SESSION', manifest('phase_one'),
            accepted_phase_two_binding_sha256=adapter.validate_binding(b), proposal_raw=PROPOSAL_RAW)
        self.assertFalse(result['native_execution_or_dispatch_authorized'])

    def test_recovery_rejects_changed_checkpoint_prior_session_or_test_version(self):
        e = envelope(); b = binding(); b.update(phase='phase_two', operation_id='SYNTHETIC-RECOVERY')
        outcome = {'classification': 'OWNED_INTERRUPTION_RECONCILED', 'natural_exit': False,
                   'surviving_owned_processes': [], 'uncertain_effects': False, 'durable_signal_intent_sha256': '8' * 64}
        for external_pin, session, m in [('0' * 64, 'SYNTHETIC-FRESH', manifest('phase_one')),
                                       (adapter.digest(adapter.canonical(e)), process()['session_id'], manifest('phase_one')),
                                       (adapter.digest(adapter.canonical(e)), 'SYNTHETIC-FRESH', {'changed': True})]:
            with self.assertRaises(ValueError): adapter.validate_fresh_recovery(e, external_pin, b, outcome, session, m,
                accepted_phase_two_binding_sha256=adapter.validate_binding(b), proposal_raw=PROPOSAL_RAW)

    def test_legitimate_fresh_prompt_plan_and_operation_are_separately_pinned(self):
        e = envelope(); b = binding(); b.update(phase='phase_two', operation_id='SYNTHETIC-RECOVERY',
            assignment_sha256='f' * 64, driver_plan={'checkpoint': 'SYNTHETIC-PROTECTED-PHASE-ONE-PIN'})
        admitted = adapter.validate_binding(b)
        outcome = {'classification': 'OWNED_INTERRUPTION_RECONCILED', 'natural_exit': False,
                   'surviving_owned_processes': [], 'uncertain_effects': False, 'durable_signal_intent_sha256': '8' * 64}
        self.assertTrue(adapter.validate_fresh_recovery(e, adapter.digest(adapter.canonical(e)), b, outcome,
            'SYNTHETIC-FRESH-SESSION', manifest('phase_one'), accepted_phase_two_binding_sha256=admitted,
            proposal_raw=PROPOSAL_RAW)['fresh_recovery_structure_valid'])
        for key, value in [('assignment_sha256', '0' * 64), ('driver_plan', {'changed': True}),
                           ('operation_id', 'UNADMITTED-NEW-OP')]:
            changed = deepcopy(b); changed[key] = value
            with self.assertRaises(ValueError): adapter.validate_fresh_recovery(e, adapter.digest(adapter.canonical(e)),
                changed, outcome, 'SYNTHETIC-FRESH-SESSION', manifest('phase_one'),
                accepted_phase_two_binding_sha256=admitted, proposal_raw=PROPOSAL_RAW)
        for key, value in [('base_commit', '0' * 40), ('reservation_id', 'OTHER-RESERVATION'),
                           ('profile_sha256', '0' * 64), ('context_pin_sha256', '0' * 64)]:
            changed = deepcopy(b); changed[key] = value
            with self.assertRaises(ValueError): adapter.validate_fresh_recovery(e, adapter.digest(adapter.canonical(e)),
                changed, outcome, 'SYNTHETIC-FRESH-SESSION', manifest('phase_one'),
                accepted_phase_two_binding_sha256=adapter.validate_binding(changed), proposal_raw=PROPOSAL_RAW)

    def test_external_checkpoint_hash_cannot_make_malformed_phase_two_checkpoint_valid(self):
        original = envelope(); b = binding(); b.update(phase='phase_two', operation_id='SYNTHETIC-RECOVERY')
        outcome = {'classification': 'OWNED_INTERRUPTION_RECONCILED', 'natural_exit': False,
                   'surviving_owned_processes': [], 'uncertain_effects': False, 'durable_signal_intent_sha256': '8' * 64}
        for mutation in ['schema', 'phase', 'binding_pin', 'fixture_pin', 'fixture_schema', 'owned_pin', 'session']:
            e = deepcopy(original)
            if mutation == 'schema': e['schema'] = 'OTHER'
            elif mutation == 'phase': e['binding']['phase'] = 'phase_two'; e['binding_sha256'] = adapter.validate_binding(e['binding'])
            elif mutation == 'binding_pin': e['binding_sha256'] = '0' * 64
            elif mutation == 'fixture_pin': e['phase_one_manifest_sha256'] = '0' * 64
            elif mutation == 'fixture_schema': e['phase_one_manifest']['schema'] = 'OTHER'
            elif mutation == 'owned_pin': e['owned_process_observation_sha256'] = '0' * 64
            else: e['public_event_summary']['session_id'] = 'OTHER-SESSION'
            with self.assertRaises(ValueError): adapter.validate_fresh_recovery(e, adapter.digest(adapter.canonical(e)), b,
                outcome, 'SYNTHETIC-FRESH-SESSION', manifest('phase_one'),
                accepted_phase_two_binding_sha256=adapter.validate_binding(b), proposal_raw=PROPOSAL_RAW)

    def test_existing_handoff_preserves_six_delta_rows_binary_mode_deletion(self):
        b, m = binding(), manifest('phase_two'); b['phase'] = 'phase_two'
        rows = [{**r, 'path': adapter.PREFIX + r['path']} for r in m['files']]
        rows.append({'path': adapter.PREFIX + 'obsolete.txt', 'type': 'deleted'})
        raw = adapter.canonical({'version': 2, 'authority': 'submitted; not accepted',
            'task': {'id': b['task_id'], 'base_commit': b['base_commit'], 'issue_url': b['issue_url'],
                     'implementor': b['worker'], 'ownership_epoch': b['ownership_epoch'],
                     'specification': {'sha256': b['specification_sha256']}, 'scope': list(adapter.SCOPE)},
            'evidence': {'assignment_sha256': b['assignment_sha256']}, 'files': rows, 'changes': list(adapter.SCOPE)})
        value = adapter.validate_handoff_metadata(raw, adapter.digest(raw), b, m, proposal_raw=PROPOSAL_RAW, expected_protected_rows=[])
        self.assertTrue(value['existing_archive_verification_restore_still_required']); self.assertFalse(value['CONTROL_acceptance'])
        changed = json.loads(raw); changed['files'] = [r for r in rows if r['type'] != 'deleted']; bad = adapter.canonical(changed)
        with self.assertRaises(ValueError): adapter.validate_handoff_metadata(bad, adapter.digest(bad), b, m, proposal_raw=PROPOSAL_RAW, expected_protected_rows=[])
        for group, key, wrong in [('task', 'specification', {'sha256': b['assignment_sha256']}),
                                  ('task', 'specification', {'sha256': '0' * 64}),
                                  ('evidence', 'assignment_sha256', b['specification_sha256']),
                                  ('evidence', 'assignment_sha256', '0' * 64)]:
            crossed = json.loads(raw); crossed[group][key] = wrong; bad = adapter.canonical(crossed)
            with self.assertRaises(ValueError): adapter.validate_handoff_metadata(bad, adapter.digest(bad), b, m, proposal_raw=PROPOSAL_RAW, expected_protected_rows=[])
        stale_binding = deepcopy(b); stale_binding['specification_sha256'] = '0' * 64
        with self.assertRaises(ValueError): adapter.validate_binding(stale_binding)
        protected = {'path': 'docs/SYNTHETIC-UNCHANGED.txt', 'type': 'file', 'mode': 0o644, 'bytes': 1, 'sha256': '9' * 64}
        with_extra = json.loads(raw); with_extra['files'].append(protected); extra_raw = adapter.canonical(with_extra)
        with self.assertRaises(ValueError): adapter.validate_handoff_metadata(extra_raw, adapter.digest(extra_raw), b, m,
            proposal_raw=PROPOSAL_RAW, expected_protected_rows=[])
        adapter.validate_handoff_metadata(extra_raw, adapter.digest(extra_raw), b, m,
            proposal_raw=PROPOSAL_RAW, expected_protected_rows=[protected])
        with_extra['files'][-1] = {**protected, 'sha256': '0' * 64}; changed = adapter.canonical(with_extra)
        with self.assertRaises(ValueError): adapter.validate_handoff_metadata(changed, adapter.digest(changed), b, m,
            proposal_raw=PROPOSAL_RAW, expected_protected_rows=[protected])

    def test_public_command_metadata_correlates_test_and_pending_gate(self):
        p = parser(); begin(p)
        p.feed(encode(command_event('item.started', 'test1', TEST_COMMAND)))
        p.feed(encode(command_event('item.completed', 'test1', TEST_COMMAND, 'completed', 0)))
        p.feed(encode(command_event('item.started', 'gate1', GATE_COMMAND)))
        self.assertEqual(p.summary()['successful_command_items'], ['test1'])
        self.assertEqual(p.summary()['pending_checkpoint_item_id'], 'gate1')
        self.assertFalse(p.summary()['prewrite_barrier_enforced_by_this_parser'])
        self.assertFalse(p.summary()['provider_returned_model_observed_by_this_parser'])

    def test_partial_utf8_or_json_waits_but_corrupt_completed_frame_closes_gate(self):
        p = parser(); begin(p)
        raw = encode({'type': 'item.completed', 'item': {'id': 'msg1', 'type': 'agent_message', 'text': 'SYNTHETIC å'}})
        at = raw.index('å'.encode()) + 1; p.feed(raw[:at]); self.assertTrue(p.buffer)
        p.feed(raw[at:]); self.assertFalse(p.buffer)
        with self.assertRaises(ValueError): p.feed(b'{invalid}\n')
        self.assertTrue(p.failed)

    def test_reasoning_message_and_command_output_never_leave_metadata_adapter(self):
        p = parser(); begin(p)
        for itype in ['agent_message', 'reasoning']:
            p.feed(encode({'type': 'item.completed', 'item': {'id': itype, 'type': itype,
                                                          'text': 'SYNTHETIC_PRIVATE_CONTENT_DO_NOT_COPY'}}))
        p.feed(encode(command_event('item.started', 'test1', TEST_COMMAND)))
        event = command_event('item.completed', 'test1', TEST_COMMAND, 'completed', 0)
        event['item']['aggregated_output'] = 'SYNTHETIC_PRIVATE_CONTENT_DO_NOT_COPY'; p.feed(encode(event))
        self.assertNotIn('SYNTHETIC_PRIVATE_CONTENT_DO_NOT_COPY', json.dumps(p.summary()))
        self.assertNotIn(TEST_COMMAND, json.dumps(p.summary()))

    def test_duplicate_out_of_order_changed_command_or_unmatched_completion_rejected(self):
        for bad in ['duplicate_thread', 'unmatched_completion', 'changed_command', 'checkpoint_before_test']:
            p = parser(); begin(p)
            if bad == 'duplicate_thread': event = {'type': 'thread.started', 'thread_id': 'OTHER'}
            elif bad == 'unmatched_completion': event = command_event('item.completed', 'test1', TEST_COMMAND, 'completed', 0)
            elif bad == 'checkpoint_before_test': event = command_event('item.started', 'gate1', GATE_COMMAND)
            else:
                p.feed(encode(command_event('item.started', 'test1', TEST_COMMAND)))
                event = command_event('item.completed', 'test1', 'SYNTHETIC-CHANGED-COMMAND', 'completed', 0)
            with self.assertRaises(ValueError): p.feed(encode(event))

    def test_early_write_failed_or_boolean_test_and_incomplete_eof_rejected(self):
        p = events.PublicEventAdapter(expected_test_command_sha256=events.sha(TEST_COMMAND),
            expected_checkpoint_command_sha256=events.sha(GATE_COMMAND)); begin(p)
        with self.assertRaises(ValueError): p.feed(encode({'type': 'item.started', 'item': {'id': 'write1', 'type': 'file_change'}}))
        p = parser(); begin(p); p.feed(encode(command_event('item.started', 'test1', TEST_COMMAND)))
        with self.assertRaises(ValueError): p.feed(encode(command_event('item.completed', 'test1', TEST_COMMAND, 'completed', False)))
        p = parser(); begin(p); p.feed(b'{"type":')
        with self.assertRaises(ValueError): p.feed(b'', final=True)

    def test_reported_usage_is_bounded_and_missing_usage_remains_unknown(self):
        p = parser(); begin(p); p.feed(encode({'type': 'turn.completed', 'usage': {
            'input_tokens': 12, 'cached_input_tokens': 0, 'output_tokens': 3, 'reasoning_output_tokens': 1,
            'untrusted_extra': 'SYNTHETIC_PRIVATE_DO_NOT_COPY'}}))
        self.assertEqual(p.summary()['native_reported_usage'], {'input_tokens': 12, 'cached_input_tokens': 0,
                                                               'output_tokens': 3, 'reasoning_output_tokens': 1})
        self.assertNotIn('SYNTHETIC_PRIVATE', json.dumps(p.summary()))
        p = parser(); begin(p); p.feed(encode({'type': 'turn.completed'}))
        self.assertEqual(p.summary()['native_reported_usage'], 'UNKNOWN_NOT_IN_PUBLIC_METADATA')
        self.assertIn('UNKNOWN', p.summary()['actual_provider_charge'])

    def test_negative_boolean_or_unbounded_usage_counter_cannot_qualify(self):
        for value in [-1, True, 2**64]:
            p = parser(); begin(p)
            with self.assertRaises(ValueError): p.feed(encode({'type': 'turn.completed', 'usage': {'input_tokens': value}}))


if __name__ == '__main__': unittest.main(verbosity=2)
