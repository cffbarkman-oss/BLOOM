"""Exact observed timestamp-representation repair; no live operations."""
import ast
import copy
import datetime
import json
from pathlib import Path
import types
import unittest
from unittest.mock import patch

HERE=Path(__file__).resolve().parent
def load(name,path):
    m=types.ModuleType(name);m.__file__=str(path);exec(compile(path.read_bytes(),str(path),'exec'),m.__dict__);return m
a=load('timestamp_R4',HERE/'ref_fence_adapter.py')
old=load('timestamp_R3',HERE/'before/ref_fence_adapter.py')
fixture=load('existing_R4_tests',HERE/'test_ref_fence_adapter.py')
diagnostic=json.loads((HERE/'ACTUAL-POLICY-DIAGNOSTIC.json').read_bytes())

class Tests(unittest.TestCase):
    def setUp(self):
        for name in ['socket.socket','socket.create_connection','urllib.request.OpenerDirector.open','subprocess.Popen','subprocess.run','subprocess.check_output','builtins.input','getpass.getpass','os.open','os.kill','sqlite3.connect','ctypes.CDLL']:
            guard=patch(name,side_effect=AssertionError('LIVE_EFFECT_FORBIDDEN'));guard.start();self.addCleanup(guard.stop)
    def test_observed_both_samples_reject_old_and_accept_equal_instants(self):
        for phase in ['first','final']:
            with self.subTest(phase=phase):
                c=fixture.Client();proof=fixture.proof(c.spec);sample=diagnostic['phases'][phase]['policy']
                for key in ['branch_rule','immutable_rule']:
                    row=sample[key]
                    self.assertTrue(all(v['equals_expected'] for k,v in row['field_comparisons'].items() if k!='updated_at'))
                    target=c.branch if key=='branch_rule' else c.immutable
                    target['updated_at']=row['updated_at'];target.pop('bypass_actors')
                c.tag.pop('bypass_actors')
                with self.assertRaisesRegex(ValueError,'Owner/App rule-version'):
                    old.fresh_ref_fence(fixture.b,c,proof)
                result=a.fresh_ref_fence(fixture.b,c,proof,stage=phase.upper())
                self.assertEqual(result['app_id'],5541072);self.assertFalse(result['classic_bypass_permitted'])
                self.assertEqual(c.last_phase,'POLICY_'+phase.upper()+'_IMMUTABLE_RULE')
                self.assertFalse(c.write_attempted)
    def test_equivalent_precision_and_offsets_are_exact(self):
        pairs=[('2026-11-07T20:47:00.296+01:00','2026-11-07T19:47:00.296Z'),
               ('2026-11-08T01:42:12.455+01:00','2026-11-08T00:42:12.455000+00:00'),
               ('2026-11-08T00:00:00Z','2026-11-07T19:00:00-05:00')]
        for left,right in pairs:self.assertTrue(a.same_rule_instant(left,right))
    def test_missing_naive_malformed_or_excess_precision_rejects(self):
        invalid=[None,True,0,{},'', '2026-11-08','2026-11-08T00:00:00',
                 '2026-11-08 00:00:00Z','2026-11-08T00:00:00.1234567Z',
                 '2026-11-08T00:00:00+00:60','2026-11-08T00:00:00-00:00',
                 '2026-13-08T00:00:00Z','2026-11-08T24:00:00Z',
                 '2026-11-08T00:00:60Z','2026-11-08T00:00:00+24:00',
                 '2026-11-08T00:00:00Z\n','0001-01-01T00:00:00+23:00']
        for value in invalid:
            with self.subTest(value=value),self.assertRaises(ValueError):a.rule_instant(value)
    def test_changed_microsecond_and_instant_rejected(self):
        for target in ['branch','immutable']:
            c=fixture.Client();p=fixture.proof(c.spec)
            getattr(c,target)['updated_at']='2026-11-07T19:47:00.296001Z' if target=='branch' else '2026-11-08T00:42:12.455001Z'
            with self.subTest(target=target),self.assertRaises(ValueError):a.fresh_ref_fence(fixture.b,c,p)
            self.assertFalse(c.write_attempted)
    def test_invalid_owner_timestamp_rejected_before_read(self):
        c=fixture.Client();p=fixture.proof(c.spec);p['owner_branch_rule']['updated_at']='2026-11-07T19:47:00'
        raw=a.canonical(p)
        with self.assertRaises(ValueError):a.proof(raw,a.sha(raw),c.spec)
        self.assertEqual(c.calls,[])
    def test_policy_phase_preserved_on_transport_failure(self):
        c=fixture.Client();p=fixture.proof(c.spec)
        def fail(*args,**kwargs):c.last_phase='MERGED_COMMIT';raise ValueError('PUBLIC_TRANSPORT_FAILURE')
        c.call=fail
        for phase in ['FIRST','FINAL']:
            with self.assertRaises(ValueError):a.fresh_ref_fence(fixture.b,c,p,stage=phase)
            self.assertEqual(c.last_phase,'POLICY_'+phase+'_RULESETS')
        self.assertFalse(c.write_attempted)
    def test_reason_metadata_is_fixed_and_does_not_echo(self):
        self.assertEqual(a.failure_details(ValueError('Owner/App rule-version or content differs')),{'reason_class':'OWNER_APP_VERSION_OR_CONTENT'})
        self.assertEqual(a.failure_details(ValueError('PRIVATE_CANARY')),{'reason_class':'UNCLASSIFIED_GUARD_OR_TRANSPORT'})
        self.assertNotIn('PRIVATE_CANARY',str(a.failure_details(ValueError('PRIVATE_CANARY'))))
    def test_original_merge_mutation_and_identity_guards_unchanged(self):
        def named(path):
            return {n.name:ast.dump(n,include_attributes=False) for n in ast.parse(path.read_bytes()).body if isinstance(n,ast.FunctionDef)}
        before=named(HERE/'before/ref_fence_adapter.py');after=named(HERE/'ref_fence_adapter.py')
        for name in ['policy_paths','pr_identity','merge_once']:
            self.assertEqual(before[name],after[name],name)

if __name__=='__main__':unittest.main(verbosity=2)
