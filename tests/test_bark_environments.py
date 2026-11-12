"""Preparation must check out original objects without executing inherited hooks."""
import json
import os
from pathlib import Path
import shlex
import subprocess
import sys
import tempfile
import unittest
from unittest import mock

sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'scripts'))
import bark_environments as environments


class PreparationIsolationTests(unittest.TestCase):
    def test_replacement_refs_and_post_checkout_hook_cannot_change_preparation(self):
        with tempfile.TemporaryDirectory() as temp:
            root=Path(temp).resolve();repo=root/'repo';repo.mkdir()
            def git(*args):
                return subprocess.check_output(['/usr/bin/git','-C',str(repo),*args],
                    env=environments.git_environment(),stderr=subprocess.PIPE).decode().strip()
            git('init','-q');git('config','user.name','Fixture');git('config','user.email','fixture@example.invalid')
            (repo/'source.txt').write_text('approved original\n')
            git('add','source.txt');git('commit','-qm','original');original=git('rev-parse','HEAD')
            (repo/'source.txt').write_text('replacement must not be adopted\n')
            git('commit','-qam','replacement');replacement=git('rev-parse','HEAD')
            git('replace',original,replacement)
            marker=root/'hook-executed'
            hook=repo/'.git/hooks/post-checkout'
            hook.write_text('#!/bin/sh\nprintf ran > '+shlex.quote(str(marker))+'\n');hook.chmod(0o700)
            # Positive fixture control: ordinary lookup does see the replacement.
            ordinary=subprocess.check_output(['/usr/bin/git','-C',str(repo),'show',original+':source.txt'],
                env={'PATH':'/usr/bin:/bin','GIT_CONFIG_NOSYSTEM':'1','GIT_CONFIG_GLOBAL':'/dev/null'})
            self.assertEqual(ordinary,b'replacement must not be adopted\n')
            docs=root/'context/docs/bark/workflow-v2';docs.mkdir(parents=True)
            (docs/'WORKER-ROSTER.json').write_text(json.dumps({'workers':[
                {'id':'working-1','name':'WORKING 1','model':'gpt-6.1-sol','target_directory':'working-1'}]}))
            with mock.patch.object(environments,'PREPARATION_BASE',original),mock.patch.dict(os.environ,{
                'GIT_INDEX_FILE':str(root/'wrong-index'),
                'GIT_CONFIG_COUNT':'1','GIT_CONFIG_KEY_0':'core.hooksPath','GIT_CONFIG_VALUE_0':str(repo/'.git/hooks')}):
                result=environments.prepare(repo,root/'prepared',docs)
            self.assertFalse(marker.exists(),'Preparation executed a Git hook')
            self.assertFalse((root/'wrong-index').exists(),'Caller index leaked into preparation')
            self.assertTrue(result['original_index_unchanged'])
            for row in result['prepared']:
                self.assertEqual((Path(row['worktree'])/'source.txt').read_text(),'approved original\n')
                self.assertEqual(row['base'],original)
                self.assertTrue(row['clean'])
                if row['model'].startswith('claude'):
                    settings=json.loads((Path(row['configuration'])/'claude.settings.json').read_text())
                    write_root=Path(row['configuration'])/'artifacts' if row['id']=='opus-design' else Path(row['worktree'])
                    # Native Claude checks file-writing tools against Edit(path),
                    # not Write(path). A scoped Write rule silently never matches.
                    self.assertEqual(['Edit(/'+str(write_root)+'/**)'],settings['permissions'].get('allow',[]))
                    self.assertFalse(any(rule.startswith('Write(') for rule in settings['permissions']['allow']))
                    self.assertIn('Edit(/'+str(repo/'.git')+'/**)',settings['permissions']['deny'])
                    self.assertEqual(settings['sandbox']['filesystem']['allowWrite'],[str(write_root)])
                    if row['id']=='opus-design':
                        self.assertIn(row['worktree'],settings['sandbox']['filesystem']['denyWrite'])
                        self.assertIn('Edit(/'+row['worktree']+'/**)',settings['permissions']['deny'])
            # The fixture replacement ref is retained, not silently deleted.
            self.assertEqual(git('rev-parse','refs/replace/'+original),replacement)



class ManualPilotGuardTests(unittest.TestCase):
    def fixture(self):
        import bark_manual_pilot as pilot
        import datetime
        now=datetime.datetime(2026,11,1,tzinfo=datetime.timezone.utc)
        intent={'operation_id':pilot.OP,'task_id':'001','source_freshness_valid_until':'2026-11-01T02:00:00+00:00'}
        config={'model':'gpt-6.1-sol','model_reasoning_effort':'medium','approval_policy':'never','default_permissions':'worker','permissions':{'worker':{'network':{'enabled':False}}},'features':{'apps':False,'plugins':False,'multi_agent':False}}
        task={'id':'001','issue_url':'https://github.com/cffbarkman-oss/BLOOM/issues/16','implementor':'WORKING 1','status':'Reserved','reservation_status':'ADMITTED_FINITE_MIGRATION_PILOT','manual_owner_dispatch':'OWNER_LAUNCH_PENDING','base_commit':pilot.BASE,'specification':{'path':pilot.SPEC,'sha256':pilot.SPEC_HASH},'scope':list(pilot.SCOPE),'dependencies':[],'risk':'LOW','ownership_epoch':1,'assignment_revision':2,'handoff_reference':None}
        register={'version':3,'tasks':[task,{'id':'002','status':'Blocked','reservation_status':'NOT_ADMITTED'}]}
        return pilot,intent,config,register,now
    def test_only_current_finite_reservation_passes(self):
        pilot,intent,cfg,reg,now=self.fixture()
        self.assertEqual(pilot.validate(intent,cfg,reg,now)['id'],'001')
        reg['tasks'][0]['status']='Blocked'
        with self.assertRaisesRegex(ValueError,'finite reservation'):pilot.validate(intent,cfg,reg,now)
    def test_wrong_owner_or_revision_is_rejected(self):
        for key,value in [('implementor','CLAUDE 2'),('assignment_revision',1)]:
            pilot,intent,cfg,reg,now=self.fixture();reg['tasks'][0][key]=value
            with self.assertRaises(ValueError):pilot.validate(intent,cfg,reg,now)
    def test_no_scope_or_dependency_expansion(self):
        for key,value in [('scope',['scripts/']),('dependencies',['002'])]:
            pilot,intent,cfg,reg,now=self.fixture();reg['tasks'][0][key]=value
            with self.assertRaisesRegex(ValueError,'scope/dependencies'):pilot.validate(intent,cfg,reg,now)
    def test_source_freshness_blocks_launch_without_revoking_ownership(self):
        pilot,intent,cfg,reg,now=self.fixture();intent['source_freshness_valid_until']='2026-10-31T23:00:00+00:00'
        with self.assertRaisesRegex(ValueError,'ownership is not revoked'):pilot.validate(intent,cfg,reg,now)
        self.assertEqual(reg['tasks'][0]['status'],'Reserved')
    def test_model_network_and_capability_substitution_denied(self):
        cases=[lambda c:c.update(model='gpt-6-astra'),lambda c:c['permissions']['worker']['network'].update(enabled=True),lambda c:c['features'].update(apps=True)]
        for change in cases:
            pilot,intent,cfg,reg,now=self.fixture();change(cfg)
            with self.assertRaises(ValueError):pilot.validate(intent,cfg,reg,now)
    def test_existing_start_blocks_before_any_model_process(self):
        pilot,_,_,_,_=self.fixture()
        with tempfile.TemporaryDirectory() as temp:
            root=Path(temp).resolve();(root/'INTENT.json').write_text('{}');(root/'STARTED.json').write_text('preserved')
            with mock.patch.object(pilot,'STATE',root),mock.patch.object(pilot.subprocess,'Popen') as process:
                with self.assertRaisesRegex(ValueError,'already started'):pilot.preflight()
                process.assert_not_called()
            self.assertEqual((root/'STARTED.json').read_text(),'preserved')
    def test_agent_pipe_cannot_supply_manual_owner_dispatch(self):
        pilot,_,_,_,_=self.fixture()
        with mock.patch.object(pilot,'preflight',return_value=({}, {}, {}, {}, 'assignment')),mock.patch.object(pilot.sys.stdin,'isatty',return_value=False),mock.patch.object(pilot.subprocess,'Popen') as process:
            with self.assertRaisesRegex(ValueError,'Owner must run'):pilot.launch()
            process.assert_not_called()
    def test_state_is_exclusive_and_owner_only(self):
        pilot,_,_,_,_=self.fixture()
        with tempfile.TemporaryDirectory() as temp:
            p=Path(temp).resolve()/'STARTED.json';pilot.private_json(p,{'op':'first'})
            self.assertEqual(p.stat().st_mode&0o777,0o600)
            with self.assertRaises(FileExistsError):pilot.private_json(p,{'op':'replay'})
            self.assertEqual(json.loads(p.read_text()),{'op':'first'})
    def postspawn_failure(self,timeout):
        pilot,_,cfg,reg,_=self.fixture()
        class Child:
            pid=424242
            returncode=None
            def poll(self):return self.returncode
            def wait(self,timeout=None):
                if timeout is None:raise AssertionError('Normal wait must not follow failed process receipt')
                if blocked:raise subprocess.TimeoutExpired('owned-fixture',timeout)
                self.returncode=130;return self.returncode
        blocked=timeout;child=Child()
        with tempfile.TemporaryDirectory() as temp:
            root=Path(temp).resolve();state=root/'records';state.mkdir();stage=root/'submissions/snapshot-source';stage.parent.mkdir()
            index=root/'work/bark-core/.git/index';index.parent.mkdir(parents=True);index.write_bytes(b'fixture-index')
            intent={'codex_executable':{'path':'/fixture/codex'},'sha256':{'config':'fixture-pin'}}
            original_private=pilot.private_json
            def receipt(path,value):
                if path.name=='PROCESS.json':raise OSError('fixture process receipt failure')
                return original_private(path,value)
            with mock.patch.object(pilot,'STATE',state),mock.patch.object(pilot,'STAGE',stage),mock.patch.object(pilot,'WORK',root/'work'),mock.patch.object(pilot,'preflight',return_value=(intent,cfg,reg,reg['tasks'][0],'assignment')),mock.patch.object(pilot.sys.stdin,'isatty',return_value=True),mock.patch('builtins.input',return_value='DISPATCH'),mock.patch.object(pilot.subprocess,'Popen',return_value=child) as spawn,mock.patch.object(pilot.os,'killpg') as stop,mock.patch.object(pilot,'private_json',side_effect=receipt):
                with self.assertRaisesRegex(pilot.OwnedProcessStateError,'still running' if timeout else 'stopped'):pilot.launch()
                spawn.assert_called_once();stop.assert_called_once_with(child.pid,pilot.signal.SIGINT)
            recovery=json.loads((state/'RECOVERY.json').read_text());exit_state=json.loads((state/'EXIT.json').read_text())
            self.assertTrue((state/'STARTED.json').exists())
            self.assertEqual(recovery['pid'],424242);self.assertEqual(recovery['owned_process_running'],timeout)
            self.assertEqual(exit_state['owned_process_running'],timeout)
            self.assertTrue(exit_state['rerun_prohibited']);self.assertFalse(exit_state['implementation_acceptance'])
    def test_postspawn_receipt_failure_interrupts_only_owned_worker(self):
        self.postspawn_failure(timeout=False)
    def test_postspawn_unstopped_child_is_recorded_as_running(self):
        self.postspawn_failure(timeout=True)
    def test_metadata_symlinks_refused_before_read(self):
        pilot,_,_,_,_=self.fixture()
        with tempfile.TemporaryDirectory() as temp:
            root=Path(temp).resolve();target=root/'target';target.write_text('fixture');link=root/'link';link.symlink_to(target)
            with self.assertRaisesRegex(ValueError,'Symlink'):pilot.raw(link)


class CorrectionPilotGuardTests(unittest.TestCase):
    fixture=ManualPilotGuardTests.fixture
    def correction_fixture(self):
        pilot,intent,cfg,reg,now=self.fixture()
        task=reg['tasks'][0]
        task.update(status='Needs Correction',assignment_revision=3,handoff_reference={'manifest_sha256':pilot.ORIGINAL_MANIFEST},last_review_sha256='38ca71b387f486e941b6f9f1a259bb3f0bc2a3f5b080428132d69e0de400c403')
        return pilot,intent,cfg,reg,now
    def test_correction_keeps_task_owner_epoch_scope_and_predecessor(self):
        pilot,intent,cfg,reg,now=self.correction_fixture()
        with mock.patch.object(pilot,'CORRECTION',True):
            self.assertEqual(pilot.validate(intent,cfg,reg,now)['assignment_revision'],3)
            for key,value in [('assignment_revision',2),('ownership_epoch',2),('status','Reserved'),('handoff_reference',{'manifest_sha256':'0'*64}),('last_review_sha256','0'*64)]:
                original=reg['tasks'][0][key];reg['tasks'][0][key]=value
                with self.assertRaises(ValueError):pilot.validate(intent,cfg,reg,now)
                reg['tasks'][0][key]=original
    def test_unresolved_original_cannot_be_corrected(self):
        pilot,*_=self.correction_fixture()
        with mock.patch.object(pilot,'raw',return_value=b'{"owned_process_running":true}'),mock.patch.object(pilot.subprocess,'Popen') as spawn:
            with self.assertRaisesRegex(ValueError,'outcome unresolved'):pilot.correction_source(mock.Mock())
            spawn.assert_not_called()
    def test_new_operation_cannot_reuse_original_runtime_records(self):
        pilot,*_=self.correction_fixture()
        with tempfile.TemporaryDirectory() as temp:
            root=Path(temp).resolve();(root/'INTENT.json').write_text('{}');(root/'STARTED.json').write_text('correction-started')
            with mock.patch.object(pilot,'CORRECTION',True),mock.patch.object(pilot,'STATE',root),mock.patch.object(pilot.subprocess,'Popen') as spawn:
                with self.assertRaisesRegex(ValueError,'already started'):pilot.preflight()
                spawn.assert_not_called()
            self.assertEqual((root/'STARTED.json').read_text(),'correction-started')
    def test_correction_source_tampering_is_fenced_before_launch(self):
        import hashlib
        import bark_handoff as handoff
        pilot,*_=self.correction_fixture()
        for tamper in ['none','bytes','mode','membership','worker-index','shared-index']:
            with self.subTest(tamper=tamper),tempfile.TemporaryDirectory() as temp:
                root=Path(temp).resolve();work=root/'work';source=work/'source';source.mkdir(parents=True)
                member=source/'source.txt';member.write_bytes(b'preserved source');member.chmod(0o644)
                record=handoff.file_record(source,'source.txt')[0]
                state=root/'state';state.mkdir();stage=root/'stage';(stage/'snapshot').mkdir(parents=True)
                (state/'EXIT.json').write_text(json.dumps({'owned_process_running':False,'exit_code':0}))
                index=work/'bark-core/.git/index';index.parent.mkdir(parents=True);index.write_bytes(b'shared-index')
                (state/'STARTED.json').write_text(json.dumps({'original_index_before_sha256':pilot.digest(index.read_bytes())}))
                (stage/'snapshot/MANIFEST.json').write_bytes(b'pinned-manifest')
                def git(_root,*args):
                    if '--stage' in args:return b'changed-index' if tamper=='worker-index' else b'pinned-index'
                    if '--others' in args:return b'extra.txt\0' if tamper=='membership' and '--ignored' not in args else b''
                    return b'source.txt\0'
                def digest(raw):
                    return {b'pinned-index':'9ab46bcbbaadbef6fcce85f9121bc18e7f8e70aa975e57258542cd3c33a02d58',b'pinned-manifest':pilot.ORIGINAL_MANIFEST}.get(raw,hashlib.sha256(raw).hexdigest())
                helper=mock.Mock();helper.git.side_effect=git;helper.verify.return_value={'task':{'assignment_revision':2,'ownership_epoch':1},'files':[record]};helper.file_record.side_effect=handoff.file_record;helper.covered.side_effect=handoff.covered
                if tamper=='bytes':member.write_bytes(b'changed source')
                if tamper=='mode':member.chmod(0o600)
                if tamper=='shared-index':index.write_bytes(b'changed shared index')
                with mock.patch.object(pilot,'WORK',work),mock.patch.object(pilot,'ROOT',source),mock.patch.object(pilot,'ORIGINAL_STATE',state),mock.patch.object(pilot,'ORIGINAL_STAGE',stage),mock.patch.object(pilot,'digest',side_effect=digest),mock.patch.object(pilot.subprocess,'Popen') as spawn:
                    if tamper=='none':pilot.correction_source(helper)
                    else:
                        with self.assertRaises(ValueError):pilot.correction_source(helper)
                    spawn.assert_not_called()


def load_tests(loader,suite,pattern):
    # The existing CI job selects this environment module explicitly. Include
    # its native recovery boundary suites without changing workflow grants.
    # Broad discovery already finds those modules, so avoid duplicate execution.
    if pattern in (None,'test_bark_environments.py'):
        for module in ['test_bark_native_recovery_gate','test_bark_native_recovery','test_bark_checkpoint_continuation','test_bark_generator_parity']:
            suite.addTests(loader.loadTestsFromName(module))
    return suite

if __name__=='__main__':unittest.main()
