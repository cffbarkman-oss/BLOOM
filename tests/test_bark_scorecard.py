from pathlib import Path
import copy
from decimal import Decimal
import html
import json
import os
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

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

    def mixed_export(self):
        data=self.export()
        statuses=['Merged & Verified','Implementing','Blocked','Ready for CONTROL',
                  'CONTROL Review','Awaiting Owner Decision','Reserved']
        for number,status in enumerate(statuses,1):
            task=self.task()
            task.update(id='%03d'%number,issue_url='https://example.test/issues/%d'%number,status=status)
            data['tasks'].append(task)
        return data

    def test_markdown_mixed_states_evidence_and_missing_data(self):
        data=self.mixed_export()
        data['tasks'][2]['blockers']=['waiting for supplied fixture evidence']
        data['tasks'][5]['decision_description']='choose fixture option'
        data['owner_decisions']=['supplied additional fixture decision']
        out=html.unescape(s.markdown_report(data))
        sections={section.split('\n',1)[0]:section for section in out.split('## ')[1:]}
        expected={'Merged & Verified':'001','Tasks reported as implementing':'002',
                  'Blocked tasks':'003','CONTROL intake and review':'004',
                  'Outstanding owner decisions':'006','Other supplied task states':'007'}
        for heading,task_id in expected.items():
            self.assertIn('Task: '+task_id,sections[heading])
        self.assertIn('Task: 005',sections['CONTROL intake and review'])
        self.assertIn('Post-merge evidence: fixture.log',out)
        self.assertIn('Merge SHA: '+'a'*40,out)
        self.assertIn('waiting for supplied fixture evidence',out)
        self.assertIn('choose fixture option',out)
        self.assertIn('supplied additional fixture decision',out)
        for phrase in ['title: not supplied','Provider tokens: unavailable; usage samples: 0',
                       'Actual account cost (USD): unavailable','samples: 1',
                       'does not prove a process is currently running']:
            self.assertIn(phrase,out)

    def test_missing_decisions_reasons_and_empty_report(self):
        out=s.markdown_report(self.mixed_export())
        for phrase in ['Recorded reasons: not supplied','Decision description: not supplied',
                       'Additional supplied owner decisions: not supplied']:
            self.assertIn(phrase,out)
        empty=s.markdown_report(self.export())
        self.assertIn('No worker measurements supplied',empty)
        self.assertIn('unavailable; samples: 0',empty)
        self.assertIn('fixture data does not establish operational throughput',empty)

    def test_inert_deterministic_report_does_not_mutate_input(self):
        data=self.mixed_export()
        unsafe='[click](https://evil.test) <script>x</script>\r\n## Forged | `code` &lt;b&gt;\x1b\u202e\u2028'
        for task in data['tasks']:
            task.update(title=unsafe,blockers=[unsafe],decision_description=unsafe,
                        acceptance_evidence=[unsafe],post_merge_evidence=unsafe)
        data.update(source=unsafe,scope=unsafe,owner_decisions=[unsafe])
        original=copy.deepcopy(data)
        out=s.markdown_report(data)
        self.assertEqual(data,original)
        data['tasks'].reverse()
        self.assertEqual(s.markdown_report(data),out)
        for raw in ['[click]','<script>','## Forged','|','`','\r','\x1b','\u202e','\u2028']:
            self.assertNotIn(raw,out)
        self.assertIn('[click](https://evil.test) <script>x</script>\\r\\n## Forged',html.unescape(out))
        self.assertIn('&lt;b&gt;',html.unescape(out))

    def test_markdown_reuses_validation_and_actual_charge_arithmetic(self):
        data=self.export();task=self.task();data['tasks']=[task]
        task['costs']=[{'kind':'account-charge','currency':'USD','source':'fixture-receipt','amount':'0.1'},
                       {'kind':'account-charge','currency':'USD','source':'fixture-receipt2','amount':'0.2'}]
        out=html.unescape(s.markdown_report(data))
        self.assertIn('Actual account cost (USD): 0.3; sourced charge samples: 2',out)
        self.assertIn('fixture-receipt2',out)
        task['costs'][0]['kind']='list-price-estimate'
        with self.assertRaisesRegex(ValueError,'actual account'):s.markdown_report(data)
        task['costs']=[]
        for field in ['merged_sha','post_merge_evidence']:
            invalid=copy.deepcopy(data);del invalid['tasks'][0][field]
            with self.assertRaisesRegex(ValueError,'Acceptance'):s.markdown_report(invalid)

    def test_charge_sources_are_deterministic_without_mutation(self):
        data=self.export()
        for number,amount in enumerate(['0.1','0.2'],1):
            task=self.task()
            task.update(id='%03d'%number,issue_url='https://example.test/issues/%d'%number)
            task['costs']=[{'kind':'account-charge','currency':'USD',
                            'source':'receipt-%d'%number,'amount':amount},
                           {'kind':'account-charge','currency':'USD',
                            'source':'receipt-duplicate','amount':'0'}]
            data['tasks'].append(task)
        expected=s.markdown_report(data)
        for reverse_tasks in [False,True]:
            for reverse_first in [False,True]:
                for reverse_second in [False,True]:
                    candidate=copy.deepcopy(data)
                    for task,reverse in zip(candidate['tasks'],[reverse_first,reverse_second]):
                        if reverse:task['costs'].reverse()
                    if reverse_tasks:candidate['tasks'].reverse()
                    original=copy.deepcopy(candidate)
                    metrics=s.measure(candidate)
                    measured=copy.deepcopy(metrics)
                    self.assertEqual(metrics['workers'][0]['actual_account_cost_usd'],'0.3')
                    with patch.object(s,'measure',return_value=metrics):
                        actual=s.markdown_report(candidate)
                    self.assertEqual(actual,expected)
                    self.assertEqual(candidate,original)
                    self.assertEqual(metrics,measured)
                    self.assertEqual(s.measure(candidate),measured)
        displayed=html.unescape(expected)
        self.assertIn('Actual account cost (USD): 0.3; sourced charge samples: 4',displayed)
        self.assertIn('Charge sources: ["receipt-1", "receipt-2", "receipt-duplicate", "receipt-duplicate"]',displayed)

    def test_cli_modes_preserve_input(self):
        data=self.mixed_export()
        data['tasks'][0]['costs']=[{'kind':'account-charge','currency':'USD',
                                  'source':'fixture-receipt','amount':'0'}]
        with tempfile.TemporaryDirectory() as directory:
            path=Path(directory)/'export.json';path.write_text(json.dumps(data))
            before=path.read_bytes()
            script=Path(s.__file__).resolve()
            environment=dict(os.environ,PYTHONDONTWRITEBYTECODE='1')
            for options in [[],['--format','json'],['--format','markdown']]:
                result=subprocess.run([sys.executable,str(script),str(path),*options],
                                      capture_output=True,text=True,env=environment)
                self.assertEqual(result.returncode,0,result.stderr)
                if options==['--format','markdown']:
                    self.assertEqual(result.stdout,s.markdown_report(data))
                else:
                    self.assertEqual(json.loads(result.stdout),s.measure(data))
                self.assertEqual(path.read_bytes(),before)
            self.assertEqual([p.name for p in Path(directory).iterdir()],['export.json'])

    def test_missing_cost_rows_are_json_serializable_without_mutation(self):
        for costs in [None,[]]:
            with self.subTest(costs=costs):
                data=self.export();task=self.task()
                if costs is not None:task['costs']=costs
                data['tasks']=[task];original=copy.deepcopy(data)
                out=s.measure(data);row=out['workers'][0]
                self.assertIsNone(row['actual_account_cost_usd'])
                self.assertEqual(row['cost_sources'],[])
                self.assertNotIn('account_cost',row)
                self.assertEqual(json.loads(json.dumps(out)),out)
                self.assertEqual(data,original)

    def test_json_distinguishes_unknown_zero_and_decimal_actual_costs(self):
        data=self.export()
        for number,(worker,costs) in enumerate([
                ('unknown',[]),
                ('zero',[Decimal('0')]),
                ('observed',[Decimal('0.1'),Decimal('0.2')])],1):
            task=self.task()
            task.update(id='%03d'%number,issue_url='https://example.test/issues/%d'%number,
                        worker=worker,costs=[{'kind':'account-charge','currency':'USD',
                            'source':'receipt-%s-%d'%(worker,index),'amount':amount}
                            for index,amount in enumerate(costs)])
            data['tasks'].append(task)
        original=copy.deepcopy(data)
        measured=s.measure(data);out=json.loads(json.dumps(measured))
        rows={row['worker']:row for row in out['workers']}
        self.assertIsNone(rows['unknown']['actual_account_cost_usd'])
        self.assertEqual(rows['zero']['actual_account_cost_usd'],'0')
        self.assertEqual(rows['observed']['actual_account_cost_usd'],'0.3')
        self.assertEqual([len(rows[name]['cost_sources']) for name in ['unknown','zero','observed']],[0,1,2])
        self.assertTrue(all('account_cost' not in row for row in rows.values()))
        self.assertEqual(out,measured)
        self.assertEqual(data,original)

    def test_cli_missing_costs_supports_default_json_explicit_json_and_markdown(self):
        data=self.mixed_export()
        with tempfile.TemporaryDirectory() as directory:
            path=Path(directory)/'export.json';path.write_text(json.dumps(data))
            before=path.read_bytes()
            command=[sys.executable,str(Path(s.__file__).resolve()),str(path)]
            environment=dict(os.environ,PYTHONDONTWRITEBYTECODE='1')
            for options in [[],['--format','json']]:
                result=subprocess.run(command+options,capture_output=True,text=True,env=environment)
                self.assertEqual(result.returncode,0,result.stderr)
                out=json.loads(result.stdout)
                self.assertEqual(out,s.measure(data))
                self.assertIsNone(out['workers'][0]['actual_account_cost_usd'])
                self.assertNotIn('account_cost',out['workers'][0])
                self.assertEqual(result.stderr,'')
            markdown=subprocess.run(command+['--format','markdown'],capture_output=True,
                                    text=True,env=environment)
            self.assertEqual(markdown.returncode,0,markdown.stderr)
            self.assertIn('Actual account cost (USD): unavailable',markdown.stdout)
            self.assertEqual(path.read_bytes(),before)
            self.assertEqual([p.name for p in Path(directory).iterdir()],['export.json'])

if __name__=='__main__':unittest.main()
