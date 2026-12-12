#!/usr/bin/env python3
"""Finite adversarial tests for real local state guards; no agents/providers/tools launched."""
import copy
import fcntl
import hashlib
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from queue_guard import GuardError, Store, digest, encode, ready, validate

HERE = Path(__file__).resolve().parent
SOURCE = 'e597d6ae0a4f124ebb6089f06490921881d13325'
CAPSULE = hashlib.sha256((HERE / 'SOURCE-CAPSULE.json').read_bytes()).hexdigest()
CANDIDATE = 'd' * 40
NEXT_CANDIDATE = 'f' * 40
EVIDENCE = 'e' * 64


def example():
    source = json.loads((HERE / 'fixtures/TASK-REGISTER.json').read_text())
    source['dag'] = [
        {'id': 'DEP', 'owner': 'coordinator', 'state': 'complete', 'depends_on': []},
        {'id': 'WORK', 'owner': 'alice', 'state': 'waiting', 'depends_on': ['DEP'], 'significant_implementation': True,
         'lease': {'base': SOURCE, 'files': ['phase-a/evaluation/orchestration/work/']}},
        {'id': 'OTHER', 'owner': 'bob', 'state': 'waiting', 'depends_on': [],
         'lease': {'base': SOURCE, 'files': ['phase-a/evaluation/orchestration/other/']}},
        {'id': 'PALETTE', 'owner': 'owner', 'state': 'blocked_owner_decision', 'depends_on': []},
        {'id': 'VISUAL', 'owner': 'alice', 'state': 'waiting', 'depends_on': ['PALETTE'], 'lease': {'files': ['phase-a/evaluation/orchestration/visual/']}},
        {'id': 'AFTER', 'owner': 'alice', 'state': 'waiting', 'depends_on': ['WORK'], 'lease': {'files': ['phase-a/evaluation/orchestration/after/']}},
        {'id': 'REVIEWER', 'owner': 'independent', 'state': 'in_progress', 'depends_on': [], 'lease': {'mode': 'read_only', 'files': []}},
    ]
    source.pop('queue_guard', None)
    return source


class GuardTests(unittest.TestCase):
    def setUp(self):
        self.directory = tempfile.TemporaryDirectory(prefix='bark-queue-test-')
        self.addCleanup(self.directory.cleanup)
        self.path = Path(self.directory.name) / 'TASK-REGISTER.json'
        self.path.write_bytes(encode(example()))
        self.store = Store(self.path)
        self.sequence = 0
    def apply(self, action, payload, operation=None, expected=None):
        self.sequence += 1
        return self.store.operate(action, payload, operation or f'op-{self.sequence}', expected or digest(self.path.read_bytes()))
    def claim(self, task='WORK', owner='alice', operation=None):
        return self.apply('claim', {'task': task, 'owner': owner, 'source_sha': SOURCE, 'source_capsule_sha256': CAPSULE}, operation)
    def context(self, task='WORK'):
        run = json.loads(self.path.read_text())['queue_guard']['runs'][task]
        return {'task': task, 'owner': run['owner'], 'run_id': run['run_id'], 'epoch': run['epoch'], 'source_sha': run['source_sha']}
    def review(self, candidate=CANDIDATE, outcome='pass'):
        payload = self.context(); payload.pop('owner')
        return self.apply('review', {**payload, 'candidate_sha': candidate, 'reviewer': 'independent', 'outcome': outcome, 'evidence_sha256': EVIDENCE})
    def crash_process(self, action, payload, operation, point):
        code = """import json,os,sys
sys.path.insert(0,sys.argv[1])
from queue_guard import Store
payload=json.loads(sys.argv[3])
def fault(point):
 if point==sys.argv[6]:os._exit(75)
Store(sys.argv[2],fault=fault).operate(sys.argv[4],payload,sys.argv[5],sys.argv[7])
"""
        result = subprocess.run([sys.executable, '-c', code, str(HERE), str(self.path), json.dumps(payload), action, operation, point, digest(self.path.read_bytes())], capture_output=True, text=True, timeout=20)
        self.assertEqual(result.returncode, 75, result.stderr)
    def test_actual_register_shape_is_read_without_mutation(self):
        data = (HERE / 'fixtures/TASK-REGISTER.json').read_bytes()
        register = json.loads(data)
        self.assertGreater(len(validate(register)), 5)
        self.assertNotIn('PUBLISH', ready(register)['ready'])
        self.assertEqual(digest((HERE / 'fixtures/TASK-REGISTER.json').read_bytes()), digest(data))
    def test_published_current_register_compatibility_and_independent_readiness(self):
        capsule = json.loads((HERE / 'CURRENT-REGISTER-CAPSULE.json').read_text())
        raw = (HERE / capsule['snapshot']).read_bytes()
        self.assertEqual(digest(raw), capsule['source_sha256'])
        register = json.loads(raw)
        actual = ready(register)
        self.assertEqual(actual['preserved_pending_review'], ['UI-WORKSPACE-STUDY'])
        self.assertNotIn('UI-WORKSPACE-STUDY', actual['dependency_ready'])
        preserved = copy.deepcopy(next(row for row in register['dag'] if row['id'] == 'UI-WORKSPACE-STUDY'))
        register['dag'].extend([
            {'id': 'DEMO-AFTER-PENDING', 'owner': 'coordinator', 'state': 'waiting', 'depends_on': ['UI-WORKSPACE-STUDY']},
            {'id': 'DEMO-INDEPENDENT', 'owner': 'coordinator', 'state': 'waiting', 'depends_on': []},
        ])
        self.path.write_bytes(encode(register))
        before = self.path.read_bytes()
        report = subprocess.run([sys.executable, str(HERE / 'queue_guard.py'), 'ready', '--register', str(self.path)], capture_output=True, text=True, timeout=20)
        self.assertEqual(report.returncode, 0, report.stdout + report.stderr)
        result = json.loads(report.stdout)
        self.assertIn('DEMO-INDEPENDENT', result['ready'])
        self.assertEqual(result['dependency_waits']['DEMO-AFTER-PENDING'], ['UI-WORKSPACE-STUDY'])
        self.assertNotIn('DEMO-AFTER-PENDING', result['ready'])
        self.assertEqual(self.path.read_bytes(), before)
        self.assertEqual(next(row for row in json.loads(before)['dag'] if row['id'] == preserved['id']), preserved)
        self.assertEqual((HERE / capsule['snapshot']).read_bytes(), raw)
    def test_unknown_state_still_rejected(self):
        for state in ['checkpointed', 'checkpointed_accepted', 'reviewed_pending_magic', 'arbitrary']:
            register = example(); register['dag'][1]['state'] = state
            with self.assertRaisesRegex(GuardError, 'Unknown task state'):
                validate(register)
    def test_pending_checkpoint_holds_lease_without_granting_candidate_authority(self):
        self.claim(); context = self.context()
        self.apply('checkpoint', {**context, 'step': 'preserved', 'evidence_sha256': EVIDENCE})
        self.apply('submit', {**context, 'candidate_sha': CANDIDATE})
        register = json.loads(self.path.read_text()); register['dag'][1]['state'] = 'checkpointed_pending_review'
        register['dag'][2]['lease']['files'] = ['phase-a/evaluation/orchestration/work/nested.txt']
        self.path.write_bytes(encode(register)); before = self.path.read_bytes()
        for action, payload in [
            ('accept', {**context, 'candidate_sha': CANDIDATE}),
            ('review', {**{key: value for key, value in context.items() if key != 'owner'}, 'candidate_sha': CANDIDATE, 'reviewer': 'independent', 'outcome': 'pass', 'evidence_sha256': EVIDENCE}),
            ('submit', {**context, 'candidate_sha': NEXT_CANDIDATE}),
            ('resume', context),
        ]:
            with self.assertRaises(GuardError): self.apply(action, payload)
            self.assertEqual(self.path.read_bytes(), before)
        with self.assertRaisesRegex(GuardError, 'Overlapping different-owner'):
            self.claim('OTHER', 'bob')
        run = json.loads(self.path.read_text())['queue_guard']['runs']['WORK']
        self.assertEqual(run['candidate_sha'], CANDIDATE)
        self.assertEqual(run['steps'], {'preserved': EVIDENCE})
        self.assertIsNone(run['review'])
        self.assertNotIn('AFTER', ready(json.loads(before))['ready'])
    def test_dependency_ready_selection_is_local_and_deterministic(self):
        register = example()
        self.assertEqual(ready(register)['ready'], ['WORK', 'OTHER'])
        self.assertEqual(ready(copy.deepcopy(register)), ready(register))
        self.assertEqual(ready(register)['dependency_waits']['VISUAL'], ['PALETTE'])
    def test_cycle_and_missing_dependency_rejected_before_commit(self):
        for dependency in ('WORK', 'MISSING'):
            register = example(); register['dag'][0]['depends_on'] = [dependency]
            self.path.write_bytes(encode(register)); before = self.path.read_bytes()
            with self.assertRaises(GuardError): self.claim()
            self.assertEqual(self.path.read_bytes(), before)
            self.assertFalse(self.store.pending.exists())
    def test_registered_owner_and_file_scope_required(self):
        with self.assertRaises(GuardError): self.claim(owner='bob')
        with self.assertRaises(GuardError): self.apply('claim', {'task': 'WORK', 'owner': 'alice', 'source_sha': SOURCE, 'source_capsule_sha256': CAPSULE, 'files': ['unregistered/file.py']})
        with self.assertRaises(GuardError): self.apply('claim', {'task': 'WORK', 'owner': 'alice', 'source_sha': SOURCE, 'source_capsule_sha256': CAPSULE, 'files': []})
    def test_overlapping_different_owner_leases_rejected(self):
        register = example(); register['dag'][2]['lease']['files'] = ['phase-a/evaluation/orchestration/work/nested.txt']
        self.path.write_bytes(encode(register)); self.claim(); before = self.path.read_bytes()
        with self.assertRaises(GuardError): self.claim('OTHER', 'bob')
        self.assertEqual(self.path.read_bytes(), before)
    def test_existing_same_coordinator_nested_leases_are_legal(self):
        actual = json.loads((HERE / 'fixtures/TASK-REGISTER.json').read_text())
        self.assertIn('ROUTING', validate(actual))
    def test_idempotent_operation_and_payload_reuse_rejection(self):
        before = digest(self.path.read_bytes()); first = self.claim(operation='claim-once'); saved = self.path.read_bytes()
        replay = self.store.operate('claim', {'task': 'WORK', 'owner': 'alice', 'source_sha': SOURCE, 'source_capsule_sha256': CAPSULE}, 'claim-once', before)
        self.assertEqual(replay['status'], 'already_applied'); self.assertEqual(self.path.read_bytes(), saved)
        self.assertEqual(replay['receipt'], first['receipt'])
        with self.assertRaises(GuardError): self.store.operate('claim', {'task': 'OTHER', 'owner': 'bob', 'source_sha': SOURCE, 'source_capsule_sha256': CAPSULE}, 'claim-once', digest(saved))
    def test_compare_and_swap_rejects_stale_coordinator_read(self):
        before = digest(self.path.read_bytes()); self.claim()
        with self.assertRaises(GuardError): self.apply('claim', {'task': 'OTHER', 'owner': 'bob', 'source_sha': SOURCE, 'source_capsule_sha256': CAPSULE}, expected=before)
        self.claim('OTHER', 'bob')
    def test_source_epoch_candidate_and_review_guards(self):
        self.claim(); context = self.context()
        with self.assertRaises(GuardError): self.apply('submit', {**context, 'source_sha': 'a' * 40, 'candidate_sha': CANDIDATE})
        with self.assertRaises(GuardError): self.apply('submit', {**context, 'epoch': 999, 'candidate_sha': CANDIDATE})
        self.apply('submit', {**context, 'candidate_sha': CANDIDATE})
        with self.assertRaises(GuardError): self.review(NEXT_CANDIDATE)
        with self.assertRaises(GuardError): self.apply('accept', {**context, 'candidate_sha': CANDIDATE})
        review = {key: value for key, value in context.items() if key != 'owner'}
        for person in ('alice', 'unregistered-reviewer'):
            with self.assertRaises(GuardError): self.apply('review', {**review, 'candidate_sha': CANDIDATE, 'reviewer': person, 'outcome': 'pass', 'evidence_sha256': EVIDENCE})
        self.review(); self.apply('submit', {**context, 'candidate_sha': NEXT_CANDIDATE})
        with self.assertRaises(GuardError): self.apply('accept', {**context, 'candidate_sha': NEXT_CANDIDATE})
        with self.assertRaises(GuardError): self.review(CANDIDATE)
        self.review(NEXT_CANDIDATE); self.apply('accept', {**context, 'candidate_sha': NEXT_CANDIDATE})
        self.assertIn('AFTER', ready(json.loads(self.path.read_text()))['ready'])
    def test_failed_review_does_not_accept_or_repeat_terminal_transition(self):
        self.claim(); context = self.context(); self.apply('submit', {**context, 'candidate_sha': CANDIDATE}); self.review(outcome='fail')
        with self.assertRaises(GuardError): self.apply('accept', {**context, 'candidate_sha': CANDIDATE})
        self.review(); before = digest(self.path.read_bytes())
        payload = {**context, 'candidate_sha': CANDIDATE}
        self.apply('accept', payload, operation='accept-once')
        saved = self.path.read_bytes(); replay = self.store.operate('accept', payload, 'accept-once', before)
        self.assertEqual(replay['status'], 'already_applied'); self.assertEqual(self.path.read_bytes(), saved)
        with self.assertRaises(GuardError): self.apply('accept', payload)
    def test_acceptance_rechecks_dependency_after_source_amendment(self):
        self.claim(); context = self.context(); self.apply('submit', {**context, 'candidate_sha': CANDIDATE}); self.review()
        for state in ['blocked_dependency_reopened', 'checkpointed_pending_review']:
            register = json.loads(self.path.read_text()); register['dag'][0]['state'] = state; self.path.write_bytes(encode(register))
            with self.assertRaises(GuardError): self.apply('accept', {**context, 'candidate_sha': CANDIDATE})
    def test_interruption_resume_preserves_steps_and_invalidates_old_results(self):
        self.claim(); old = self.context(); self.apply('checkpoint', {**old, 'step': 'source-screen', 'evidence_sha256': EVIDENCE})
        self.apply('interrupt', {**old, 'reason': 'explicit bounded interruption'})
        self.apply('resume', old); new = self.context(); self.assertEqual(new['epoch'], 2)
        with self.assertRaises(GuardError): self.apply('submit', {**old, 'candidate_sha': CANDIDATE})
        self.apply('checkpoint', {**new, 'step': 'source-screen', 'evidence_sha256': EVIDENCE})
        self.assertEqual(len(json.loads(self.path.read_text())['queue_guard']['runs']['WORK']['steps']), 1)
        with self.assertRaises(GuardError): self.apply('checkpoint', {**new, 'step': 'source-screen', 'evidence_sha256': 'a' * 64})
    def test_failure_checkpoint_releases_lease_but_resume_reacquires_it(self):
        register = example(); register['dag'][2]['lease']['files'] = ['phase-a/evaluation/orchestration/work/nested.txt']; self.path.write_bytes(encode(register))
        self.claim(); context = self.context(); self.apply('checkpoint', {**context, 'step': 'kept', 'evidence_sha256': EVIDENCE})
        self.apply('fail', {**context, 'reason': 'finite negative fixture failed'})
        self.claim('OTHER', 'bob')
        with self.assertRaises(GuardError): self.apply('resume', context)
        run = json.loads(self.path.read_text())['queue_guard']['runs']['WORK']
        self.assertEqual(run['checkpoints'][0]['steps'], {'kept': EVIDENCE})
    def test_phase_spend_and_original_cap_are_not_expanded(self):
        for phase in 'BCDEF':
            with self.assertRaises(GuardError): self.apply('claim', {'task': 'WORK', 'owner': 'alice', 'source_sha': SOURCE, 'source_capsule_sha256': CAPSULE, 'phase': phase})
        with self.assertRaises(GuardError): self.apply('usage', {'new_spend_usd': 1})
        for field, value in [('budget_usd_new_spend', 1), ('cap_engineering_days', 6)]:
            register = example(); register[field] = value
            with self.assertRaises(GuardError): validate(register)
    def test_usage_unknown_is_not_zero_and_observed_cap_stops_new_work(self):
        self.claim(); register = json.loads(self.path.read_text())
        self.assertIsNone(register['queue_guard']['usage']['engineering_days']); self.assertIsNone(register['queue_guard']['usage']['tokens'])
        self.apply('usage', {'engineering_days': '5'})
        self.assertEqual(ready(json.loads(self.path.read_text()))['ready'], [])
        self.assertTrue(ready(json.loads(self.path.read_text()))['observed_cap_reached'])
        with self.assertRaises(GuardError): self.claim('OTHER', 'bob')
        self.apply('checkpoint', {**self.context(), 'step': 'preserve-at-cap', 'evidence_sha256': EVIDENCE})
        with self.assertRaises(GuardError): self.apply('usage', {'engineering_days': None})
    def test_nonblocking_lock_has_no_hidden_second_writer(self):
        with self.store.lock.open('a+b') as stream:
            fcntl.flock(stream, fcntl.LOCK_EX | fcntl.LOCK_NB)
            before = self.path.read_bytes()
            with self.assertRaises(GuardError): self.claim()
            self.assertEqual(self.path.read_bytes(), before)
    def test_real_process_crash_and_partial_main_write_restore_no_pending_step(self):
        self.claim(); context = self.context(); before = self.path.read_bytes()
        payload = {**context, 'step': 'post-interruption', 'evidence_sha256': EVIDENCE}
        self.crash_process('checkpoint', payload, 'step-after-crash', 'journal_durable')
        with self.assertRaises(GuardError): self.store.inspect()
        self.path.write_bytes(before[:19])
        answer = self.store.recover('rollback')
        self.assertEqual(answer['status'], 'restored_checkpoint_without_pending_progress'); self.assertEqual(self.path.read_bytes(), before)
        self.apply('checkpoint', payload, operation='step-after-crash')
        self.assertEqual(len(json.loads(self.path.read_text())['queue_guard']['runs']['WORK']['steps']), 1)
    def test_crash_after_commit_is_preserved_not_reexecuted_or_rolled_back(self):
        self.claim(); payload = {**self.context(), 'candidate_sha': CANDIDATE}; before = digest(self.path.read_bytes())
        self.crash_process('submit', payload, 'submit-at-crash', 'state_committed')
        with self.assertRaises(GuardError): self.store.recover('rollback')
        self.store.recover('preserve-committed'); saved = self.path.read_bytes()
        replay = self.store.operate('submit', payload, 'submit-at-crash', before)
        self.assertEqual(replay['status'], 'already_applied'); self.assertEqual(self.path.read_bytes(), saved)
        self.assertEqual(json.loads(saved)['dag'][1]['state'], 'needs_review')
    def test_corrupt_main_recovers_checkpoint_but_valid_external_edit_is_preserved(self):
        self.claim(); saved = self.path.read_bytes(); self.path.write_bytes(b'{')
        self.store.recover('rollback'); self.assertEqual(self.path.read_bytes(), saved)
        register = json.loads(saved); register['unrelated_coordinator_note'] = 'preserve me'; self.path.write_bytes(encode(register)); edited = self.path.read_bytes()
        with self.assertRaises(GuardError): self.store.recover('rollback')
        self.assertEqual(self.path.read_bytes(), edited)
    def test_cli_ready_apply_and_replay_are_explicit(self):
        command = [sys.executable, str(HERE / 'queue_guard.py')]
        report = subprocess.run(command + ['ready', '--register', str(self.path)], capture_output=True, text=True, timeout=20)
        self.assertEqual(report.returncode, 0, report.stderr)
        self.assertEqual(json.loads(report.stdout)['ready'], ['WORK', 'OTHER'])
        before = digest(self.path.read_bytes())
        payload = Path(self.directory.name) / 'claim.json'
        payload.write_bytes(encode({'task': 'WORK', 'owner': 'alice', 'source_sha': SOURCE, 'source_capsule_sha256': CAPSULE}))
        arguments = ['apply', '--register', str(self.path), '--action', 'claim', '--payload-file', str(payload), '--operation-id', 'cli-once', '--expected-sha', before]
        first = subprocess.run(command + arguments, capture_output=True, text=True, timeout=20)
        self.assertEqual(first.returncode, 0, first.stderr); self.assertEqual(json.loads(first.stdout)['status'], 'applied')
        saved = self.path.read_bytes()
        replay = subprocess.run(command + arguments, capture_output=True, text=True, timeout=20)
        self.assertEqual(replay.returncode, 0, replay.stderr); self.assertEqual(json.loads(replay.stdout)['status'], 'already_applied')
        self.assertEqual(self.path.read_bytes(), saved)
    def test_symlink_state_is_rejected_without_target_write(self):
        other = Path(self.directory.name) / 'other.json'; other.write_bytes(self.path.read_bytes()); self.path.unlink(); self.path.symlink_to(other)
        before = other.read_bytes()
        with self.assertRaises(GuardError): self.store.inspect()
        self.assertEqual(other.read_bytes(), before)

if __name__ == '__main__':
    unittest.main(verbosity=2)
