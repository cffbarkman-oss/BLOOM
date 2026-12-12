"""Corruption controls for the declared-window checker; no task execution."""
import copy
from datetime import datetime, timezone
import unittest
from check_window import validate, WindowError

REF = 'a' * 40
NOW = datetime(2026, 10, 26, 5, tzinfo=timezone.utc)


def sample():
    return {'schema': 1, 'window': 'NEW_OFFLINE_9H_2026_10_26', 'start_utc': '2026-10-26T02:43:19Z',
            'deadline_utc': '2026-10-26T11:43:19Z', 'new_spend_usd_limit': 0,
            'prior_phase_A_unchanged': True, 'Q1_Q6_activated': False, 'tasks': [
                {'id': 'A', 'owner': 'done', 'state': 'accepted', 'depends_on': [], 'files': ['a/'],
                 'candidate': REF, 'independent_review': {'commit': REF, 'candidate': REF, 'material_findings_open': 0}},
                {'id': 'B', 'owner': 'builder', 'state': 'in_progress', 'depends_on': ['A'], 'files': ['b/']},
                {'id': 'C', 'owner': 'next', 'state': 'ready_after_owner_release', 'depends_on': ['A'], 'files': ['c/']}]}


class CheckTests(unittest.TestCase):
    def run_check(self, data, exists=lambda ref: True, now=NOW):
        before = copy.deepcopy(data)
        try:
            return validate(data, exists, now)
        finally:
            self.assertEqual(data, before)

    def reject(self, change, message):
        data = sample()
        change(data)
        with self.assertRaisesRegex(WindowError, message):
            self.run_check(data)

    def test_valid_receipt_is_read_only_and_candidates_are_not_dispatch(self):
        result = self.run_check(sample())
        self.assertEqual(result['dependency_ready_only'], ['C'])
        self.assertTrue(result['manual_admission_required'])

    def test_duplicate_unknown_and_cycle_rejected(self):
        self.reject(lambda d: d['tasks'].append(copy.deepcopy(d['tasks'][0])), 'Duplicate')
        self.reject(lambda d: d['tasks'][1].update(depends_on=['missing']), 'Unknown')
        self.reject(lambda d: d['tasks'][0].update(depends_on=['B']), 'cycle')

    def test_acceptance_requires_clean_pinned_review(self):
        self.reject(lambda d: d['tasks'][0].pop('independent_review'), 'clean review')
        self.reject(lambda d: d['tasks'][0]['independent_review'].update(material_findings_open=1), 'clean review')
        self.reject(lambda d: d['tasks'][0]['independent_review'].update(candidate='b' * 40), 'mismatch')
        with self.assertRaisesRegex(WindowError, 'Missing accepted commit'):
            self.run_check(sample(), lambda ref: False)

    def test_conflicting_owners_leases_and_paths_rejected(self):
        self.reject(lambda d: d['tasks'][2].update(state='in_progress', owner='builder'), 'multiple active')
        self.reject(lambda d: d['tasks'][2].update(state='in_progress', files=['b/child.mjs']), 'Overlapping')
        self.reject(lambda d: d['tasks'][1].update(files=['../escape']), 'Unsafe lease')

    def test_present_source_bindings_cannot_be_falsy_or_malformed(self):
        for binding in ('candidate', 'source_candidate'):
            for value in (None, '', False, 0, [], {}, 'not-a-ref', 'a' * 41):
                with self.subTest(binding=binding, value=value):
                    self.reject(lambda d: d['tasks'][0]['independent_review'].update({binding: value}),
                                'Invalid review source binding')

    def test_alias_binding_and_dual_bindings_match_without_conflating_assembly(self):
        data = sample()
        review = data['tasks'][0]['independent_review']
        review['source_candidate'] = review.pop('candidate')
        review['assembly'] = 'b' * 40
        self.assertEqual(self.run_check(data)['status'], 'PASS')
        review['candidate'] = REF
        self.assertEqual(self.run_check(data)['status'], 'PASS')
        review['source_candidate'] = 'b' * 40
        with self.assertRaisesRegex(WindowError, 'Review/candidate mismatch'):
            self.run_check(data)
        del review['source_candidate']
        del review['candidate']
        self.assertEqual(self.run_check(data)['status'], 'PASS')

    def test_window_and_financial_boundaries_cannot_change(self):
        self.reject(lambda d: d.update(new_spend_usd_limit=1), 'Spending')
        self.reject(lambda d: d.update(Q1_Q6_activated=True), 'boundary')
        self.reject(lambda d: d.update(deadline_utc='2026-10-27T11:43:19Z'), 'clock')

    def test_expiry_removes_candidates_without_mutating_history(self):
        result = self.run_check(sample(), now=datetime(2026, 10, 26, 12, tzinfo=timezone.utc))
        self.assertFalse(result['window_open'])
        self.assertEqual(result['dependency_ready_only'], [])

    def test_context_and_implementer_bounds(self):
        data = sample()
        for n in range(3):
            data['tasks'].append({'id': 'extra' + str(n), 'owner': 'worker' + str(n),
                                  'state': 'in_progress', 'depends_on': [], 'files': ['extra' + str(n)]})
        with self.assertRaisesRegex(WindowError, 'implementer ceiling'):
            self.run_check(data)
        data['tasks'].append({'id': 'last', 'owner': 'coordinator', 'state': 'in_progress', 'files': ['last']})
        with self.assertRaisesRegex(WindowError, 'context ceiling'):
            self.run_check(data)

    def test_incomplete_dependency_cannot_be_active_or_accepted(self):
        self.reject(lambda d: d['tasks'][0].update(state='needs_review'), 'Active task lacks')


if __name__ == '__main__':
    unittest.main()
