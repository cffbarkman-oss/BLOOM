"""Exact public source tests; all real effects are trapped by the caller."""
from pathlib import Path
import importlib.util
from copy import deepcopy
import datetime
import json
import types
import unittest
from unittest import mock
HERE=Path(__file__).resolve().parent
def load(name):
    path=HERE/name;spec=importlib.util.spec_from_file_location('combined_'+name,path)
    value=importlib.util.module_from_spec(spec);spec.loader.exec_module(value);return value
adapter_tests=load('test_ref_fence_adapter.py')
entry_tests=load('test_owner_entry.py')
timestamp_tests=load('test_timestamp_repair.py')
recovery_tests=load('test_recovery_entry.py')
AdapterTests=adapter_tests.Tests
EntryTests=entry_tests.Tests
TimestampTests=timestamp_tests.Tests
RecoveryTests=recovery_tests.Tests

class ComposedNegatives(unittest.TestCase):
    def run_case(self,case):
        t=recovery_tests;r=t.r;h=adapter_tests;a=h.a;b=h.b
        context=t.Tests('test_exact_originals_and_original_validation_calls_retained');context.setUp()
        try:
            f=context.fixture();c=h.Client();c.spec=deepcopy(f.spec);c.path=b.paths(c.spec)
            c.override={'pr':h.old.pr(c.spec)};c.override['pr']['mergeable_state']='blocked'
            c.last_phase='NOT_AUTHENTICATED';c.last_http_status=None;c.token='PUBLIC_DUMMY'
            c.authenticate=lambda *args:f.calls.append('auth')
            f.base.MergeClient=lambda s:c;f.base.BOT=b.BOT;f.base.PREFIX=b.PREFIX
            f.base.app.REPO_ID=b.app.REPO_ID;f.base.pr_identity=b.pr_identity
            f.base.payload=b.payload;f.base.writer_hold=b.writer_hold
            hold=h.old.hold(f.spec);hold['owner_phrase']='MERGE PR24';proof=h.proof(f.spec)
            if case=='expired_hold':hold['admission_expires']=(datetime.datetime.now(datetime.timezone.utc)-datetime.timedelta(seconds=1)).isoformat()
            if case=='expired_proof':proof['observed_at']=(datetime.datetime.now(datetime.timezone.utc)-datetime.timedelta(hours=1)).isoformat()
            hr=t.encode(hold);f.data[str(f.state/'merge-holds'/(r.NEW+'.json'))]=hr
            f.q['writer_hold_sha256']=r.digest(hr);qr=t.encode(f.q)
            f.data[str(f.state/'merge-qualifications'/(r.NEW+'.json'))]=qr
            pr=t.encode(proof);f.data[str(f.state/'merge-requests'/(r.NEW+'.ref-fence-proof.json'))]=pr
            extra=deepcopy(f.extra);extra['base_qualification_sha256']=r.digest(qr);extra['proof_sha256']=r.digest(pr)
            f.data[str(f.state/'merge-qualifications'/(r.NEW+'.ref-fence.json'))]=t.encode(extra)
            if case=='first_version_changed':c.branch['updated_at']='2026-11-07T19:47:00.296001Z'
            if case=='final_version_changed':
                original=c.call
                def call(method,path,body=None):
                    if path==a.policy_paths(b)['rulesets'] and c.policy_calls==4:c.branch['updated_at']='2026-11-07T19:47:00.296001Z'
                    return original(method,path,body)
                c.call=call
            with mock.patch.object(r.sys,'stdin',types.SimpleNamespace(isatty=lambda:True)),mock.patch.object(r.sys,'stdout',types.SimpleNamespace(isatty=lambda:True)),mock.patch('builtins.input',return_value='MERGE PR24'),mock.patch('builtins.print'):
                with self.assertRaises(ValueError):r.execute(f.entry,f.base,a,r.NEW)
            self.assertFalse(any(method=='PUT' for method,path in c.calls))
            self.assertTrue(all(f.data[str(f.state/k)]==v for k,v in f.originals.items()))
            if case.startswith('expired'):
                self.assertFalse(f.writes);self.assertNotIn('hidden',f.calls)
            else:
                self.assertEqual([Path(x).name for x,_ in f.writes],[r.NEW+'.ADMITTED.json',r.NEW+'.FAILURE.json'])
                fail=json.loads(f.writes[-1][1]);self.assertFalse(fail['merge_put_attempted'])
                self.assertEqual(fail['reason_class'],'OWNER_APP_VERSION_OR_CONTENT')
                self.assertEqual(fail['last_phase'],'POLICY_'+('FIRST' if case.startswith('first') else 'FINAL')+'_IMMUTABLE_RULE')
        finally:context.doCleanups()
    def test_expired_hold_before_key(self):self.run_case('expired_hold')
    def test_expired_proof_before_key(self):self.run_case('expired_proof')
    def test_first_version_change_before_put(self):self.run_case('first_version_changed')
    def test_final_version_change_before_put(self):self.run_case('final_version_changed')
