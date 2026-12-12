from pathlib import Path
import sys
import unittest

sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'scripts'))
import bark_scorecard as s


class ScorecardTests(unittest.TestCase):
    def export(self):
        return {'source':'isolated fixture export','scope':'fixture, not operational','retrieved_at':'2026-10-29T15:00:00Z','tasks':[]}

    def task(self):
        return {'id':'001','issue_url':'https://github.com/cffbarkman-oss/BLOOM/issues/20','worker':'fixture-worker','model':'fixture-model','status':'Merged & Verified',
                'merged_sha':'a'*40,'post_merge_evidence':'fixture.log','assigned_at':'2026-10-29T14:00:00Z','merged_verified_at':'2026-10-29T14:30:00Z'}

    def test_missing_samples_remain_null(self):
        out=s.measure(self.export());self.assertIsNone(out['mean_review_seconds']);self.assertIsNone(out['first_pass_acceptance'])

    def test_real_event_arithmetic_and_decimal_cost(self):
        data=self.export();task=self.task();task['costs']=[{'kind':'account-charge','currency':'USD','source':'fixture-receipt','amount':'0.1'},{'kind':'account-charge','currency':'USD','source':'fixture-receipt2','amount':'0.2'}];data['tasks']=[task]
        out=s.measure(data);self.assertEqual(out['mean_assignment_to_verified_seconds'],1800);self.assertEqual(out['workers'][0]['actual_account_cost_usd'],'0.3')

    def test_list_cost_is_not_account_cost(self):
        data=self.export();task=self.task();task['costs']=[{'kind':'list-price-estimate','currency':'USD','source':'CLI','amount':'1'}];data['tasks']=[task]
        with self.assertRaisesRegex(ValueError,'actual account'):s.measure(data)

    def test_missing_post_merge_proof_rejected(self):
        data=self.export();task=self.task();del task['post_merge_evidence'];data['tasks']=[task]
        with self.assertRaisesRegex(ValueError,'Acceptance'):s.measure(data)

    def test_negative_duration_rejected(self):
        with self.assertRaisesRegex(ValueError,'Negative'):s.seconds('2026-10-29T15:00:00Z','2026-10-29T14:00:00Z')

    def test_unfinished_review_is_not_rejection(self):
        data=self.export();task=self.task();task['reviews']=[{'verdict':'pending','started_at':'2026-10-29T14:00:00Z'}];data['tasks']=[task]
        out=s.measure(data);self.assertIsNone(out['first_pass_acceptance']);self.assertEqual(out['first_pass_samples'],0)

    def test_unknown_review_verdict_is_rejected(self):
        data=self.export();task=self.task();task['reviews']=[{'verdict':'maybe'}];data['tasks']=[task]
        with self.assertRaisesRegex(ValueError,'Unknown review'):s.measure(data)

if __name__=='__main__':unittest.main()
