import copy
import json
import hashlib
from pathlib import Path
import sys
import unittest

sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'scripts'))
import bark_review as review


class ReviewTests(unittest.TestCase):
    def ready(self,data):
        return review.integration_ready(data,{'id':'001','issue_url':'https://github.com/cffbarkman-oss/BLOOM/issues/20','base_commit':'a'*40,'risk':'LOW','ownership_epoch':1,'assignment_revision':1},'b'*64)
    def record(self):
        return {'version':1,'task_id':'001','issue_url':'https://github.com/cffbarkman-oss/BLOOM/issues/20',
                'base_commit':'a'*40,'handoff_sha256':'b'*64,'risk':'LOW','ownership_epoch':1,'assignment_revision':1,
                'risk_rationale':'Fixture-only behavior','control_reviewer':'fixture-control',
                'deterministic_evidence':['fixture-test.log'],'specialists':[],
                'findings':[{'id':'001-F01','fingerprint':'fixture-line-order',
                    'file':'fixture.txt','code':'line 1','description':'Minor optional order',
                    'evidence':'Observed fixture text','frequency':1,'severity':2,'score':2,
                    'confidence':'direct observation','mandatory_invariant':False,'critical':False,
                    'disposition':'Deferred to backlog','decision':'No source rewrite',
                    'backlog_reference':'https://github.com/cffbarkman-oss/BLOOM/issues/20#fixture'}]}

    def test_low_noncritical_finding_deferred_without_rewrite(self):
        data=self.record();before=copy.deepcopy(data)
        self.assertTrue(self.ready(data));self.assertEqual(data,before)

    def test_deferred_finding_requires_backlog_reference(self):
        data=self.record();del data['findings'][0]['backlog_reference']
        with self.assertRaisesRegex(ValueError,'Deferred finding needs durable backlog reference'):
            review.validate(data)
        data['findings'][0]['backlog_reference']=''
        with self.assertRaisesRegex(ValueError,'Deferred finding needs durable backlog reference'):
            review.validate(data)

    def test_financial_invariant_overrides_low_score(self):
        data=self.record();data['findings'][0].update(mandatory_invariant=True,critical=True)
        with self.assertRaisesRegex(ValueError,'Safety invariant'):
            review.validate(data)

    def test_serious_open_findings_block_acceptance(self):
        data=self.record();data['findings'][0].update(critical=True,disposition='Fix required before integration')
        self.assertFalse(self.ready(data))

    def test_duplicate_findings_rejected(self):
        data=self.record();duplicate=copy.deepcopy(data['findings'][0]);duplicate['id']='001-F02';data['findings'].append(duplicate)
        with self.assertRaisesRegex(ValueError,'Duplicate material'):
            review.validate(data)

    def test_reopen_requires_new_evidence(self):
        data=self.record();data['findings'][0]['history']=[{'status':'Not reproducible'},{'status':'Needs investigation'}]
        with self.assertRaisesRegex(ValueError,'reopened'):
            review.validate(data)
        data['findings'][0]['history'][-1]['new_evidence']='new reproducible failing input'
        data['findings'][0]['disposition']='Needs investigation'
        review.validate(data)

    def test_unrelated_review_cannot_qualify_current_task(self):
        data=self.record();data['task_id']='002'
        with self.assertRaisesRegex(ValueError,'current task'):self.ready(data)

    def test_risk_downgrade_rejected(self):
        data=self.record()
        with self.assertRaisesRegex(ValueError,'current task'):
            review.integration_ready(data,{'id':'001','issue_url':data['issue_url'],'base_commit':data['base_commit'],'risk':'HIGH'},'b'*64)

    def test_reopen_directly_to_fix_also_requires_evidence(self):
        data=self.record();data['findings'][0].update(disposition='Fix required before integration',frequency=5,score=10,
            history=[{'status':'Fix accepted and verified'},{'status':'Fix required before integration'}])
        with self.assertRaisesRegex(ValueError,'reopened'):review.validate(data)

    def test_current_disposition_must_match_history(self):
        data=self.record();data['findings'][0]['history']=[{'status':'Needs investigation'}]
        with self.assertRaisesRegex(ValueError,'contradicts'):review.validate(data)

    def test_durable_adjudication_cannot_be_removed_or_reopened(self):
        old=self.record();raw=json.dumps(old).encode()
        task={'id':'001','issue_url':old['issue_url'],'base_commit':'a'*40,'risk':'LOW','ownership_epoch':1,'assignment_revision':1,
              'last_review_sha256':hashlib.sha256(raw).hexdigest()}
        new=self.record();new['findings']=[]
        with self.assertRaisesRegex(ValueError,'disappeared'):
            review.integration_ready(new,task,'b'*64,raw)
        new=self.record();new['findings'][0].update(disposition='Needs investigation')
        with self.assertRaisesRegex(ValueError,'Durable adjudication reopened'):
            review.integration_ready(new,task,'b'*64,raw)
        new['findings'][0]['history']=[{'status':'Needs investigation','new_evidence':'new failing input captured'}]
        self.assertFalse(review.integration_ready(new,task,'b'*64,raw))
        with self.assertRaisesRegex(ValueError,'pin missing'):
            review.integration_ready(old,task,'b'*64)

    def test_scores_cannot_hide_incorrect_product(self):
        data=self.record();data['findings'][0]['score']=1
        with self.assertRaisesRegex(ValueError,'product'):review.validate(data)

    def test_high_risk_needs_specialist_and_human(self):
        data=self.record();data['risk']='HIGH'
        with self.assertRaisesRegex(ValueError,'independent security'):review.validate(data)
        data['specialists']=[{'independent':True,'specialty':'security-financial','evidence':'specialist.log'}]
        with self.assertRaisesRegex(ValueError,'human approval'):review.validate(data)
        data['human_approval']='owner reviewed fixture';review.validate(data)

    def test_fix_needs_verification(self):
        data=self.record();data['findings'][0]['disposition']='Fix accepted and verified'
        with self.assertRaisesRegex(ValueError,'verification'):review.validate(data)

if __name__=='__main__':unittest.main()
