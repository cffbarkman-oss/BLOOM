import ast
import copy
import hashlib
import html
import importlib.util
import itertools
import json
from pathlib import Path
import re
import sys
import unittest
from unittest.mock import patch

OUT=Path(__file__).resolve().parents[1]
CANDIDATE=Path('/Users/charlesbarkman/Documents/Codex/2026-10-28/h/work/v2-local/control-capture/pilot-001/integration-build/candidate-master-20261101')
BASE=Path('/Users/charlesbarkman/Documents/Codex/2026-10-28/h/work/v2-local/control-capture/pilot-001/review-2484c04ebea5/base')
REVISION2=Path('/Users/charlesbarkman/Documents/Codex/2026-10-28/h/work/v2-local/control-capture/pilot-001/review-2484c04ebea5/revision2')

def load(label):
    path={'reconstructed':CANDIDATE,'base':BASE,'revision2':REVISION2}[label]/'scripts/bark_scorecard.py'
    spec=importlib.util.spec_from_file_location('scorecard_'+label,path)
    module=importlib.util.module_from_spec(spec);spec.loader.exec_module(module)
    return module

s=load('reconstructed');base=load('base');old=load('revision2')

def export():
    return {'source':'CONTROL synthetic supplied export','scope':'synthetic, no operational throughput',
            'retrieved_at':'2026-11-01T19:00:00Z','tasks':[]}

def task(number=1,status='Implementing'):
    return {'id':'%03d'%number,'issue_url':'https://example.test/'+str(number),
            'worker':'worker','model':'model','status':status}

def cost(source,amount):
    return {'kind':'account-charge','currency':'USD','source':source,'amount':amount}

class IndependentChecks(unittest.TestCase):
    def test_original_F001_reproduces_only_in_revision2(self):
        fixtures=OUT/'tests/original-ordering'
        a=json.loads((fixtures/'ordering-forward.json').read_text())
        b=json.loads((fixtures/'ordering-reverse.json').read_text())
        before=(old.markdown_report(a),old.markdown_report(b))
        after=(s.markdown_report(a),s.markdown_report(b))
        self.assertNotEqual(*before);self.assertEqual(*after)
        for label,reports in [('revision2',before),('corrected',after)]:
            for direction,report in zip(['forward','reverse'],reports):
                (OUT/'logs'/(label+'-ordering-'+direction+'.md')).write_text(report)
        self.assertEqual(s.measure(a),base.measure(a))
        self.assertEqual(s.measure(b),base.measure(b))
        self.assertEqual(s.measure(a)['workers'][0]['actual_account_cost_usd'],'0.3')

    def test_1296_task_AND_sample_permutations_preserve_measure_and_multiplicity(self):
        data=export()
        for i in range(3):
            t=task(i+1,['Merged & Verified','Implementing','Blocked'][i])
            t.update(merged_sha='a'*40,post_merge_evidence='synthetic-proof')
            t['costs']=[cost('receipt-'+str(i),str((i+1)/10)),cost('duplicate','0'),cost('duplicate','0')]
            data['tasks'].append(t)
        expected=s.markdown_report(data);runs=0
        for task_order in itertools.permutations(range(3)):
            for sample_orders in itertools.product(list(itertools.permutations(range(3))),repeat=3):
                candidate=copy.deepcopy(data)
                for i,t in enumerate(candidate['tasks']):
                    t['costs']=[t['costs'][j] for j in sample_orders[i]]
                candidate['tasks']=[candidate['tasks'][j] for j in task_order]
                saved=copy.deepcopy(candidate);metrics=s.measure(candidate);metrics_saved=copy.deepcopy(metrics)
                self.assertEqual(metrics,base.measure(candidate));self.assertEqual(metrics,old.measure(candidate))
                self.assertEqual(metrics['workers'][0]['actual_account_cost_usd'],'0.6')
                self.assertEqual(metrics['workers'][0]['cost_sources'].count('duplicate'),6)
                with patch.object(s,'measure',return_value=metrics):
                    self.assertEqual(s.markdown_report(candidate),expected)
                self.assertEqual(metrics,metrics_saved);self.assertEqual(candidate,saved)
                runs+=1
        self.assertEqual(runs,1296)
        visible=html.unescape(expected)
        self.assertIn('sourced charge samples: 9',visible)
        self.assertEqual(visible.count('"duplicate"'),6)
        (OUT/'logs/strong-ordering.md').write_text(expected)
        (OUT/'logs/strong-ordering-summary.json').write_text(json.dumps({'task_AND_sample_permutations':runs,'samples':9,'duplicate_source_multiplicity':6,'actual_cost':'0.6','measure_and_input_unchanged':True},indent=2)+'\n')

    def test_structured_sources_are_canonical_inert_and_not_deduplicated(self):
        data=export();t=task();data['tasks']=[t]
        sources=['x',{'b':'<script>','a':1},['nested','[link](x)'],{'a':1,'b':'<script>'}]
        t['costs']=[cost(src,'0.1') for src in sources]
        expected=s.markdown_report(data)
        for order in itertools.permutations(t['costs']):
            candidate=copy.deepcopy(data);candidate['tasks'][0]['costs']=list(order)
            self.assertEqual(s.markdown_report(candidate),expected)
            self.assertEqual(s.measure(candidate),base.measure(candidate))
        self.assertIn('sourced charge samples: 4',expected)
        self.assertNotIn('<script>',expected)
        self.assertEqual(html.unescape(expected).count('"b": "<script>"'),2)

    def test_inert_payload_all_presented_fields_and_no_forged_sections(self):
        payload='\n# forged\r\n[click](javascript:alert(1)) ![x](https://x) <script>x</script> <a href=x>x</a> &lt;img&gt; | * _ ` \\ \x00\x1b\u202e\u2028\u2029'
        data=export();data.update(source=payload,scope=payload,owner_decisions=[payload])
        for i,status in enumerate(['Merged & Verified','Implementing','Blocked','Ready for CONTROL','CONTROL Review','Awaiting Owner Decision',payload],1):
            t=task(i,status);t.update(title=payload,issue_url=payload+str(i),worker=payload,model=payload,
                acceptance_evidence=[payload],blockers=[payload],decision_description=payload,
                merged_sha='a'*40,post_merge_evidence=payload,costs=[cost(payload,'0')])
            data['tasks'].append(t)
        saved=copy.deepcopy(data);out=s.markdown_report(data)
        self.assertEqual(data,saved)
        self.assertEqual(len(re.findall(r'^# ',out,re.M)),1)
        self.assertEqual(len(re.findall(r'^## ',out,re.M)),8)
        self.assertEqual(len(re.findall(r'^### ',out,re.M)),1)
        for raw in ['<script>','<a ','[click]','javascript:','|','\r','\x00','\x1b','\u202e','\u2028','\u2029','# forged']:
            self.assertNotIn(raw,out)
        self.assertIn('\\n# forged\\r\\n',html.unescape(out))
        self.assertIn('&lt;img&gt;',html.unescape(out))
        encoded=s.inert(payload)
        self.assertIsNone(re.search(r'&(?!#[0-9]+;)',encoded))
        self.assertEqual(html.unescape(encoded),payload.replace('\n','\\n').replace('\r','\\r').replace('\x00','\\x00').replace('\x1b','\\x1b').replace('\u202e','\\u202e').replace('\u2028','\\u2028').replace('\u2029','\\u2029'))
        (OUT/'logs/adversarial-inert.md').write_text(out)

    def test_base_validation_equivalence_representative_invalid_exports(self):
        valid=export();t=task(1,'Merged & Verified');t.update(merged_sha='a'*40,post_merge_evidence='proof',costs=[cost('receipt','0.3')]);valid['tasks']=[t]
        cases=[]
        for field in ['source','scope','retrieved_at']:
            x=copy.deepcopy(valid);del x[field];cases.append(x)
        for field in ['merged_sha','post_merge_evidence']:
            x=copy.deepcopy(valid);del x['tasks'][0][field];cases.append(x)
        x=copy.deepcopy(valid);x['tasks'].append(copy.deepcopy(t));cases.append(x)
        for key,value in [('kind','list-price-estimate'),('source',''),('currency','EUR'),('amount','NaN'),('amount','-0.01'),('amount','Infinity')]:
            x=copy.deepcopy(valid);x['tasks'][0]['costs'][0][key]=value;cases.append(x)
        for usage in [{'tokens':1},{'source':'receipt','tokens':True},{'source':'receipt','tokens':-1}]:
            x=copy.deepcopy(valid);x['tasks'][0]['provider_usage']=[usage];cases.append(x)
        x=copy.deepcopy(valid);x['tasks'][0]['reviews']=[{'verdict':'maybe'}];cases.append(x)
        x=copy.deepcopy(valid);x['retrieved_at']='2026-11-01T19:00:00';cases.append(x)
        x=copy.deepcopy(valid);x['tasks'][0].update(assigned_at='2026-11-01T20:00:00Z',merged_verified_at='2026-11-01T19:00:00Z');cases.append(x)
        x=copy.deepcopy(valid);x['tasks'][0].update(status='CONTROL Review',submitted_at='2026-11-01T20:00:00Z');cases.append(x)
        for x in cases:
            outcomes=[]
            for f in [base.measure,old.measure,s.measure,s.markdown_report]:
                try:f(copy.deepcopy(x));outcomes.append(('unexpected success',))
                except Exception as exc:outcomes.append((type(exc).__name__,str(exc)))
            self.assertEqual(outcomes,[outcomes[0]]*4);self.assertNotEqual(outcomes[0][0],'unexpected success')
        (OUT/'logs/validation-summary.json').write_text(json.dumps({'invalid_cases':len(cases),'equivalent_base_revision2_corrected_measure_markdown':True})+'\n')

    def test_missing_and_sourced_zero_cost_usage_remain_distinct(self):
        data=export();data['tasks']=[task()]
        self.assertEqual(s.measure(data),base.measure(data))
        self.assertIsNone(s.measure(data)['workers'][0]['actual_account_cost_usd'])
        self.assertIn('Actual account cost (USD): unavailable; sourced charge samples: 0',html.unescape(s.markdown_report(data)))
        data['tasks'][0].update(costs=[cost('receipt-zero','0')],provider_usage=[{'source':'provider','tokens':0}])
        out=s.measure(data);self.assertEqual(out,base.measure(data))
        self.assertEqual(out['workers'][0]['actual_account_cost_usd'],'0');self.assertEqual(out['workers'][0]['provider_tokens'],0)
        self.assertEqual(out['workers'][0]['usage_samples'],1)

    def test_timing_queue_review_arithmetic_unchanged(self):
        data=export();t=task(1,'Merged & Verified')
        t.update(merged_sha='a'*40,post_merge_evidence='proof',assigned_at='2026-11-01T18:00:00Z',merged_verified_at='2026-11-01T18:30:00Z',reviews=[{'verdict':'accepted','started_at':'2026-11-01T18:10:00Z','finished_at':'2026-11-01T18:12:00Z'}],costs=[cost('a','0.1'),cost('b','0.2')])
        q=task(2,'CONTROL Review');q.update(submitted_at='2026-11-01T18:50:00Z',costs=[cost('c','0')]);data['tasks']=[t,q]
        out=s.measure(data);self.assertEqual(out,base.measure(data));self.assertEqual(out,old.measure(data))
        self.assertEqual([out[k] for k in ['mean_assignment_to_verified_seconds','mean_review_seconds','first_pass_acceptance','max_queue_age_seconds']],[1800,120,1,600])
        self.assertEqual(out['workers'][0]['actual_account_cost_usd'],'0.3')

    def test_no_io_or_network_calls_during_report(self):
        data=export();data['tasks']=[task()];before=copy.deepcopy(data)
        with patch('builtins.open',side_effect=AssertionError('unexpected open')),patch.object(Path,'open',side_effect=AssertionError('unexpected Path.open')):
            output=s.markdown_report(data)
        self.assertEqual(data,before);self.assertIn('does not prove a process is currently running',output)
        tree=ast.parse(Path(s.__file__).read_text())
        imports={n.names[0].name for n in tree.body if isinstance(n,ast.Import)}
        self.assertFalse(imports & {'socket','requests','urllib','subprocess','os','http'})

if __name__=='__main__':unittest.main(verbosity=2)
