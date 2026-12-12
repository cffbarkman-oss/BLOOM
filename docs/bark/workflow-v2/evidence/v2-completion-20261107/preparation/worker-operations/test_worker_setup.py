"""Tests for unsafe admission cases and source binding, never worker execution."""
import copy
from datetime import datetime, timedelta, timezone
import importlib.util
import json
from pathlib import Path
import tempfile
import unittest

HERE = Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location('setup_checker', HERE / 'check_worker_setup.py')
checker = importlib.util.module_from_spec(spec)
spec.loader.exec_module(checker)
bindings = json.loads((HERE / 'CHECKER-BINDINGS.json').read_text())
handoff = checker.module('existing_handoff_for_tests', checker.ROOT / 'work/migration/scripts/bark_handoff.py',
                         bindings['handoff_sha256'])


def fixture():
    task = {'id': '999999', 'title': 'TEST ONLY — no allocated task',
            'objective': 'Local validator fixture, not dispatch authority', 'priority': 'test',
            'human_owner': 'test owner', 'implementor': 'CLAUDE 1', 'status': 'Reserved',
            'base_commit': 'a' * 40, 'specification': {'path': 'fixture/SPEC.md', 'sha256': 'b' * 64},
            'approval_source': 'TEST ONLY', 'dependencies': [], 'scope': ['fixture/'], 'risk': 'LOW',
            'verification': [], 'ownership_epoch': 1, 'assignment_revision': 2,
            'integration_status': 'Not integrated', 'acceptance_evidence': [],
            'issue_url': 'https://github.com/cffbarkman-oss/BLOOM/issues/999999',
            'acceptance_criteria': ['Local fixture only'], 'review_path': 'test only',
            'production_release': 'Not authorized', 'handoff_reference': None}
    return {'format': 'BARK_LOCAL_ADMISSION_CANDIDATE_V1', 'worker_slot': 'claude-1',
            'task_id': '999999', 'task_register': {'version': 3, 'tasks': [task]},
            'observed_worktree_head': 'a' * 40, 'observed_ownership_epoch': 1,
            'observed_assignment_revision': 2, 'issue_readback_sha256': 'c' * 64,
            'source_freshness_valid_until': (datetime.now(timezone.utc) + timedelta(hours=1)).isoformat(),
            'prior_attempt_started': False, 'access_change_pending': False,
            'manual_dispatch_state': 'OWNER_MANUAL_DISPATCH_PENDING'}


class AdmissionTests(unittest.TestCase):
    def check(self, value):
        return checker.validate_admission(value, handoff, datetime.now(timezone.utc))

    def test_consistent_local_snapshot_never_authorizes(self):
        result = self.check(fixture())
        self.assertEqual(result['errors'], [])
        self.assertFalse(result['dispatch_allowed'])
        self.assertFalse(result['live_GitHub_state_verified'])

    def test_wrong_slot_or_task_owner(self):
        value = fixture(); value['worker_slot'] = 'claude-2'
        self.assertTrue(self.check(value)['errors'])

    def test_changed_base(self):
        value = fixture(); value['observed_worktree_head'] = 'd' * 40
        self.assertTrue(self.check(value)['errors'])

    def test_epoch_and_revision_drift(self):
        for key in ['observed_ownership_epoch', 'observed_assignment_revision']:
            value = fixture(); value[key] += 1
            self.assertTrue(self.check(value)['errors'])

    def test_stale_or_unzoned_source(self):
        for expiry in ['2000-01-01T00:00:00+00:00', '2099-01-01T00:00:00']:
            value = fixture(); value['source_freshness_valid_until'] = expiry
            self.assertTrue(self.check(value)['errors'])

    def test_completed_task_cannot_replay(self):
        value = fixture(); value['task_register']['tasks'][0]['status'] = 'Blocked'
        self.assertTrue(self.check(value)['errors'])

    def test_started_or_uncertain_attempt(self):
        for prior in [True, None]:
            value = fixture(); value['prior_attempt_started'] = prior
            self.assertTrue(self.check(value)['errors'])

    def test_access_change_blocks(self):
        value = fixture(); value['access_change_pending'] = True
        self.assertTrue(self.check(value)['errors'])

    def test_duplicate_worker_or_overlapping_scope_rejected_by_existing_validator(self):
        for worker, scope in [('CLAUDE 1', ['different/']), ('CLAUDE 2', ['fixture/nested/'])]:
            value = fixture(); other = copy.deepcopy(value['task_register']['tasks'][0])
            other.update(id='999998', issue_url='https://github.com/cffbarkman-oss/BLOOM/issues/999998',
                         implementor=worker, scope=scope)
            value['task_register']['tasks'].append(other)
            self.assertTrue(self.check(value)['errors'])

    def test_unverified_dependency_rejected_by_existing_validator(self):
        value = fixture(); value['task_register']['tasks'][0]['dependencies'] = ['999998']
        self.assertTrue(self.check(value)['errors'])

    def test_changed_upstream_helper_refused_before_execution(self):
        with tempfile.TemporaryDirectory() as temp:
            path = Path(temp).resolve() / 'helper.py'; path.write_text('raise RuntimeError("must not execute")')
            with self.assertRaisesRegex(ValueError, 'Reviewed helper bytes changed'):
                checker.module('should_not_run', path, '0' * 64)

    def test_symlink_source_refused(self):
        with tempfile.TemporaryDirectory() as temp:
            path = Path(temp).resolve() / 'source.json'; path.write_text('{}')
            link = Path(temp).resolve() / 'link.json'; link.symlink_to(path)
            with self.assertRaises(ValueError):
                checker.raw(link)

    def test_claude_current_settings_drift_is_not_hidden(self):
        snapshot = json.loads((HERE.parent / 'claude-workers/STATIC-READINESS.json').read_text())
        snapshot['workers'][0]['settings']['sha256'] = '0' * 64
        rows = checker.check_claude(snapshot)
        self.assertTrue(rows[0]['defects'])


if __name__ == '__main__':
    unittest.main()
