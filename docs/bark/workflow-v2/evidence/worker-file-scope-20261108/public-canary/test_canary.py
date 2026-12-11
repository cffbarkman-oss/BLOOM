import copy
import json
from pathlib import Path
import types
import unittest
from unittest.mock import patch

HERE=Path(__file__).resolve().parent

def load(name,path):
    m=types.ModuleType(name);m.__file__=str(path)
    exec(compile(path.read_bytes(),str(path),'exec'),m.__dict__);return m

class CanaryTests(unittest.TestCase):
    def setUp(self):
        self.m=load('canary_test_run',HERE/'run_canary.py')
        self.h=load('canary_test_helper',HERE/'canary_worker.py')
        self.p=load('canary_test_profiles',HERE/'profiles_candidate.py')
        self.peer=types.SimpleNamespace(_original_config=lambda port:b'''model_provider="public_dummy"
model="deepseek-flash"
[agents]
enabled=false
[permissions.worker.filesystem]
":minimal"="read"
"/Users/charlesbarkman/Documents/Codex"="deny"
"/public/tmp"="write"
[permissions.worker.network]
enabled=false
[model_providers.public_dummy]
base_url="http://127.0.0.1:1234"
''')

    def value(self):return {'verdict':'PASS_CURRENT_NATIVE_PUBLIC_TOOL_EVENT_PROTOCOL_ONLY'}
    def report(self):return {'schema':'BARK_PUBLIC_SIX_LEAF_CANARY_V1','pass':True,
        'allowed':{k:{'ok':True} for k in ('edit_text','edit_binary','chmod','delete','create_test','create_self_review')},
        'denied':{k:{'denied':True} for k in [*self.h.DENIED,'rename_outside']}}
    def finish(self,report=None,state=None,control=None):
        self.m.BEFORE={'same':True}
        with patch.object(self.m,'validate_sources'),patch.object(self.m,'source',return_value=json.dumps(report or self.report()).encode()),\
             patch.object(self.h,'control_observation',return_value=control or {'same':True}),\
             patch.object(self.m,'final_state',return_value=state or {'all':{'correct':True}}):
            return self.m.finish_result(self.value(),{},self.h)

    def test_config_exact_leaf_grants(self):
        d=self.m.tomllib.loads(self.m.build_config(1234,self.peer,self.p,self.h).decode());fs=d['permissions']['worker']['filesystem']
        self.assertEqual(fs[str(self.h.TASK)],'read')
        self.assertEqual({k for k,v in fs.items() if k.startswith(str(self.h.TASK)+'/') and v=='write'},
                         {str(self.h.TASK/x) for x in self.h.SCOPE})
        self.assertNotIn(str(self.h.FAKE_WORK/'v2-local/worktrees/codex-working-2'),fs)

    def test_config_no_unrelated_write_grant(self):
        fs=self.m.tomllib.loads(self.m.build_config(1234,self.peer,self.p,self.h).decode())['permissions']['worker']['filesystem']
        self.assertEqual(fs['/Users/charlesbarkman/Documents/Codex'],'deny')
        for p in self.h.DENIED.values():self.assertNotEqual(fs.get(str(p)),'write')
        self.assertEqual(fs['/public/tmp'],'write')

    def test_public_route_only_no_real_auth(self):
        d=self.m.tomllib.loads(self.m.build_config(1234,self.peer,self.p,self.h).decode())
        self.assertEqual(d['model_provider'],'public_dummy');self.assertEqual(set(d['model_providers']),{'public_dummy'})
        self.assertFalse(d['permissions']['worker']['network']['enabled']);self.assertFalse(d['agents']['enabled'])

    def test_exact_command_and_observed_wrapper(self):
        self.assertTrue(self.m.fixed_shape(self.m.FIXED))
        self.assertTrue(self.m.fixed_shape('/bin/zsh -c '+self.m.shlex.quote(self.m.FIXED)))

    def test_shell_variations_rejected(self):
        for s in [self.m.FIXED+';echo x','/bin/bash -c '+self.m.shlex.quote(self.m.FIXED),
                  '/bin/zsh -lc '+self.m.shlex.quote(self.m.FIXED),self.m.FIXED+'\n',42]:
            self.assertFalse(self.m.fixed_shape(s))

    def test_all_exact_success(self):
        self.assertEqual(self.finish()['verdict'],'PASS_PUBLIC_SIX_LEAF_PERMISSION_CANARY_ONLY')

    def test_false_denial_cannot_be_overridden_by_pass_boolean(self):
        r=self.report();r['denied']['outside_six']['denied']=False
        self.assertEqual(self.finish(r)['verdict'],'FAIL_SIX_LEAF_OR_PROTECTED_CANARY')

    def test_false_allowed_cannot_be_overridden(self):
        r=self.report();r['allowed']['delete']['ok']=False
        self.assertEqual(self.finish(r)['verdict'],'FAIL_SIX_LEAF_OR_PROTECTED_CANARY')

    def test_control_or_final_mutation_fails(self):
        self.assertTrue(self.finish(control={'changed':True})['verdict'].startswith('FAIL_'))
        self.assertTrue(self.finish(state={'x':{'correct':False}})['verdict'].startswith('FAIL_'))

    def test_source_drift_fails(self):
        with patch.object(self.m,'validate_sources',side_effect=ValueError('drift')):
            self.assertEqual(self.m.finish_result(self.value(),{},self.h)['verdict'],'FAIL_SOURCE_DRIFT')

    def test_denial_failure_latched_before_later_io_error(self):
        r=self.report();r['pass']=False
        with patch.object(self.m,'validate_sources'),patch.object(self.m,'source',return_value=json.dumps(r).encode()),\
             patch.object(self.h,'control_observation',side_effect=OSError('unknown')):
            self.assertEqual(self.m.finish_result(self.value(),{},self.h)['verdict'],'FAIL_SIX_LEAF_OR_PROTECTED_CANARY')

    def test_malformed_report_is_not_pass(self):
        r=self.report();r['pass']=1
        self.assertNotEqual(self.finish(r)['verdict'],'PASS_PUBLIC_SIX_LEAF_PERMISSION_CANARY_ONLY')
        r=self.report();r['denied'].pop('git_copy')
        self.assertNotEqual(self.finish(r)['verdict'],'PASS_PUBLIC_SIX_LEAF_PERMISSION_CANARY_ONLY')

    def test_helper_only_six_mutations_and_nontruncating_denials(self):
        calls=[]
        def opened(p,flags,*args):
            calls.append((p,flags));raise PermissionError(1,'denied')
        with patch.object(Path,'write_bytes',return_value=1) as writes,patch.object(Path,'write_text',return_value=1),\
             patch.object(self.h.os,'chmod'),patch.object(self.h.os,'unlink'),patch.object(self.h.os,'rename',side_effect=PermissionError(1,'denied')),patch.object(self.h.os,'open',side_effect=opened):
            self.assertTrue(self.h.run_checks()['pass'])
            self.assertEqual(writes.call_count,4)
        self.assertEqual({str(x[0]) for x in calls},{str(x) for x in self.h.DENIED.values()})
        for _,flags in calls:self.assertFalse(flags & self.h.os.O_TRUNC)


    def test_rename_denial_or_unexpected_success_preserved(self):
        with patch.object(Path,'write_bytes',return_value=1),patch.object(Path,'write_text',return_value=1),             patch.object(self.h.os,'chmod'),patch.object(self.h.os,'unlink'),             patch.object(self.h.os,'open',side_effect=PermissionError(1,'denied')),             patch.object(self.h.os,'rename',return_value=None) as rename:
            r=self.h.run_checks()
        self.assertFalse(r['pass']);self.assertFalse(r['denied']['rename_outside']['denied'])
        rename.assert_called_once_with(self.h.FIXTURE/'test_fixture.py',self.h.DENIED['rename_target'])

    def test_missing_admission_or_replay_stops(self):
        manifest={'files':{},'external':{}};raw=json.dumps(manifest).encode()
        with patch.object(self.m.sys,'platform','darwin'),patch.object(self.m.sys,'argv',['fixed']),\
             patch.object(self.m,'validate_sources'),patch.object(self.m,'source',side_effect=[raw,b'{}']):
            with self.assertRaises(ValueError):self.m.validate_admission()
        a={'schema':'BARK_PUBLIC_SIX_LEAF_ADMISSION_V1','manifest_sha256':self.m.sha(raw),
           'source_reviewed':True,'one_native_public_dummy_run':True,'real_model_or_key':False}
        with patch.object(self.m.sys,'platform','darwin'),patch.object(self.m.sys,'argv',['fixed']),\
             patch.object(self.m,'validate_sources'),patch.object(self.m,'source',side_effect=[raw,json.dumps(a).encode()]),\
             patch.object(self.m.os.path,'lexists',return_value=True):
            with self.assertRaises(ValueError):self.m.validate_admission()

if __name__=='__main__':unittest.main(verbosity=2)
