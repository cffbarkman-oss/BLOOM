import copy
import importlib.util
import io
import json
import os
import shlex
from pathlib import Path
import subprocess
import tarfile
import tempfile
import unittest
from unittest.mock import patch

SPEC=importlib.util.spec_from_file_location('bark_handoff',Path(__file__).resolve().parents[1]/'scripts/bark_handoff.py')
h=importlib.util.module_from_spec(SPEC);SPEC.loader.exec_module(h)

class HandoffTests(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory();self.addCleanup(self.tmp.cleanup)
        self.base=Path(self.tmp.name);self.root=self.base/'worker';self.root.mkdir()
        self.git('init','-q');self.git('config','user.name','Migration Fixture');self.git('config','user.email','fixture@example.invalid')
        (self.root/'spec.txt').write_text('Approved test specification\n')
        (self.root/'module').mkdir();(self.root/'module/old.txt').write_text('before\n')
        (self.root/'module/delete.txt').write_text('delete\n');(self.root/'module/rename.txt').write_text('rename\n')
        (self.root/'.gitignore').write_text('.evidence/\n*.ignored\n')
        self.git('add','.');self.git('commit','-qm','fixture baseline')
        self.head=self.git('rev-parse','HEAD').strip()
        self.task={'id':'MIGRATION-FIXTURE','objective':'Artifact verification fixture; no product feature',
                   'priority':'migration','human_owner':'owner','implementor':'fixture-worker','status':'implementing',
                   'base_commit':self.head,'specification':{'path':'spec.txt','sha256':h.digest((self.root/'spec.txt').read_bytes())},
                   'approval_source':'fixture-only','dependencies':[],'scope':['module/'],'risk':'test-only',
                   'verification':['roundtrip'],'ownership_epoch':1,'integration_status':'not-integrated',
                   'assignment_revision':1,'acceptance_evidence':[],'issue_url':'https://example.invalid/fixture'}
        self.evidence={'self_review_complete':True,'tests':[{'command':'fixture','result':'pass','evidence':'fixture.log'}]}
        self.snapshot=self.base/'snapshots/submission'
    def git(self,*args):
        return subprocess.check_output(['git','-C',str(self.root),*args],stderr=subprocess.DEVNULL).decode()
    def capture(self):return h.capture(self.root,self.task,self.snapshot,self.evidence)
    def test_capture_never_executes_candidate_fsmonitor(self):
        marker=self.base/'outside-worker-marker'
        hook=self.base/'candidate-fsmonitor'
        hook.write_text('#!/bin/sh\nprintf ran > '+shlex.quote(str(marker))+"\nprintf 'token\\000'\n")
        hook.chmod(0o755)
        self.git('config','core.fsmonitor',str(hook))
        # Prove this fixture can trigger the unsafe read-only Git path.
        self.git('ls-files','--stage','-z')
        self.assertTrue(marker.exists())
        marker.unlink()
        self.capture()
        self.assertFalse(marker.exists(),'CONTROL capture executed candidate Git configuration')
    def test_complete_roundtrip(self):
        (self.root/'module/old.txt').write_text('after\n');(self.root/'module/delete.txt').unlink()
        (self.root/'module/rename.txt').rename(self.root/'module/renamed.txt')
        (self.root/'module/new.bin').write_bytes(bytes(range(256)))
        (self.root/'module/new.ignored').write_bytes(b'ignored scoped source')
        (self.root/'module/run.sh').write_text('#!/bin/sh\nexit 0\n');(self.root/'module/run.sh').chmod(0o755)
        os.symlink('new.bin',self.root/'module/link')
        (self.root/'.evidence').mkdir();(self.root/'.evidence/result.log').write_text('preserved ignored evidence')
        self.evidence['extra_paths']=['.evidence'];data=self.capture();target=self.base/'reconstructed'
        h.restore(self.snapshot,target)
        self.assertEqual((target/'module/new.bin').read_bytes(),bytes(range(256)))
        self.assertEqual((target/'module/new.ignored').read_bytes(),b'ignored scoped source')
        self.assertFalse((target/'module/delete.txt').exists());self.assertFalse((target/'module/rename.txt').exists())
        self.assertEqual(os.readlink(target/'module/link'),'new.bin');self.assertEqual((target/'module/run.sh').stat().st_mode&0o777,0o755)
        self.assertEqual((target/'.evidence/result.log').read_text(),'preserved ignored evidence')
        self.assertIn('module/renamed.txt',data['changes']);self.assertEqual(self.git('rev-parse','HEAD').strip(),self.head)
    def test_control_review_pin_does_not_invalidate_worker_assignment(self):
        self.capture();task=copy.deepcopy(self.task);task['status']='control-review';task['last_review_sha256']='a'*64
        expected=h.digest((self.snapshot/'MANIFEST.json').read_bytes())
        h.validate_submission(self.snapshot,task,expected,self.head)
    def test_overwrite_forbidden(self):
        self.capture()
        with self.assertRaisesRegex(ValueError,'overwrite'):self.capture()
    def test_snapshot_inside_worker_forbidden(self):
        with self.assertRaisesRegex(ValueError,'outside'):h.capture(self.root,self.task,self.root/'bad',self.evidence)
    def test_ownership_conflict(self):
        right=copy.deepcopy(self.task);right.update(id='OTHER',implementor='other',scope=['module/nested/'])
        with self.assertRaisesRegex(ValueError,'Conflicting'):h.check_tasks({'version':2,'tasks':[self.task,right]})
    def test_mac_case_alias_scope_conflict(self):
        right=copy.deepcopy(self.task);right.update(id='OTHER',implementor='other',scope=['MODULE/'])
        with self.assertRaisesRegex(ValueError,'Conflicting'):h.check_tasks({'version':2,'tasks':[self.task,right]})
    def test_duplicate_worker_forbidden(self):
        right=copy.deepcopy(self.task);right.update(id='OTHER',scope=['other/'])
        with self.assertRaisesRegex(ValueError,'multiple active'):h.check_tasks({'version':2,'tasks':[self.task,right]})
    def test_dependency_cycle_forbidden(self):
        a=copy.deepcopy(self.task);b=copy.deepcopy(self.task);a.update(status='approved',dependencies=['OTHER']);b.update(id='OTHER',status='approved',dependencies=[a['id']])
        with self.assertRaisesRegex(ValueError,'cycle'):h.check_tasks({'version':2,'tasks':[a,b]})
    def test_unverified_dependency_forbidden(self):
        a=copy.deepcopy(self.task);b=copy.deepcopy(self.task);a['dependencies']=['OTHER'];b.update(id='OTHER',status='approved')
        with self.assertRaisesRegex(ValueError,'not verified'):h.check_tasks({'version':2,'tasks':[a,b]})
    def test_wrong_base_forbidden(self):
        self.task['base_commit']='a'*40
        with self.assertRaisesRegex(ValueError,'base'):self.capture()
    def test_unapproved_specification_change_forbidden(self):
        (self.root/'spec.txt').write_text('unapproved')
        with self.assertRaisesRegex(ValueError,'specification'):self.capture()
    def test_untracked_out_of_scope_forbidden(self):
        (self.root/'outside.txt').write_text('outside')
        with self.assertRaisesRegex(ValueError,'scope'):self.capture()
    def test_assume_unchanged_cannot_hide_out_of_scope_edit(self):
        self.git('update-index','--assume-unchanged','.gitignore');(self.root/'.gitignore').write_text('unassigned edit\n')
        with self.assertRaisesRegex(ValueError,'scope'):self.capture()
    def test_skip_worktree_cannot_hide_out_of_scope_edit(self):
        self.git('update-index','--skip-worktree','.gitignore');(self.root/'.gitignore').write_text('unassigned edit\n')
        with self.assertRaisesRegex(ValueError,'scope'):self.capture()
    def test_replacement_commit_cannot_substitute_approved_tree(self):
        (self.root/'.gitignore').write_text('unassigned edit\n');self.git('add','.gitignore');tree=self.git('write-tree').strip()
        replacement=self.git('commit-tree',tree,'-p',self.head,'-m','replacement fixture').strip()
        self.git('replace',self.head,replacement)
        with self.assertRaisesRegex(ValueError,'scope'):self.capture()
    def test_late_untracked_file_rejects_capture(self):
        original=h.file_record;calls=0
        def racing(root,name):
            nonlocal calls
            calls+=1
            if calls==11:(self.root/'module/late-untracked.txt').write_text('late arrival')
            return original(root,name)
        with patch.object(h,'file_record',side_effect=racing):
            with self.assertRaisesRegex(ValueError,'membership'):self.capture()
    def test_missing_self_review_forbidden(self):
        self.evidence['self_review_complete']=False
        with self.assertRaisesRegex(ValueError,'self-review'):self.capture()
    def test_secret_pattern_forbidden(self):
        (self.root/'module/key.txt').write_text('ghp_'+'a'*40)
        with self.assertRaisesRegex(ValueError,'Credential pattern'):self.capture()
    def test_environment_variants_forbidden(self):
        (self.root/'module/.env.development').write_text('DATABASE_URL=fixture-with-password')
        with self.assertRaisesRegex(ValueError,'Credential file'):self.capture()
    def test_staged_deletion_explicitly_preserved(self):
        self.git('rm','module/delete.txt');data=self.capture()
        self.assertIn({'path':'module/delete.txt','type':'deleted'},data['files'])
    def test_external_symlink_forbidden(self):
        os.symlink('/etc/passwd',self.root/'module/link')
        with self.assertRaisesRegex(ValueError,'External symlink'):self.capture()
    def test_archive_corruption_forbidden(self):
        self.capture();p=self.snapshot/'files.tar.gz';p.write_bytes(p.read_bytes()+b'corruption')
        with self.assertRaisesRegex(ValueError,'Archive integrity'):h.verify(self.snapshot)
    def test_manifest_corruption_forbidden(self):
        self.capture();p=self.snapshot/'MANIFEST.json';p.write_text(p.read_text()+' ')
        with self.assertRaisesRegex(ValueError,'Manifest integrity'):h.verify(self.snapshot)
    def test_missing_handoff_file_forbidden_even_with_resealed_archive(self):
        self.capture();p=self.snapshot/'files.tar.gz'
        with tarfile.open(p,'w:gz'):pass
        manifest=self.snapshot/'MANIFEST.json';d=json.loads(manifest.read_text());d['archive_sha256']=h.digest(p.read_bytes())
        manifest.write_text(json.dumps(d));(self.snapshot/'MANIFEST.sha256').write_text(h.digest(manifest.read_bytes()))
        with self.assertRaisesRegex(ValueError,'Missing handoff'):h.verify(self.snapshot)
    def test_stale_ownership_epoch_forbidden(self):
        self.capture();task=copy.deepcopy(self.task);task.update(status='control-review',ownership_epoch=2)
        pin=(self.snapshot/'MANIFEST.sha256').read_text().strip()
        with self.assertRaisesRegex(ValueError,'ownership_epoch'):h.validate_submission(self.snapshot,task,pin,self.head)
    def test_main_advance_requires_requalification(self):
        self.capture();task=copy.deepcopy(self.task);task['status']='control-review';pin=(self.snapshot/'MANIFEST.sha256').read_text().strip()
        with self.assertRaisesRegex(ValueError,'Main advanced'):h.validate_submission(self.snapshot,task,pin,'b'*40)
    def test_changed_objective_risk_verification_rejected(self):
        self.capture();task=copy.deepcopy(self.task);task.update(status='control-review',objective='Different product objective',risk='high',verification=['new security check'])
        pin=(self.snapshot/'MANIFEST.sha256').read_text().strip()
        with self.assertRaisesRegex(ValueError,'binding'):h.validate_submission(self.snapshot,task,pin,self.head)
    def test_valid_bound_submission(self):
        self.capture();task=copy.deepcopy(self.task);task['status']='control-review';pin=(self.snapshot/'MANIFEST.sha256').read_text().strip()
        self.assertEqual(h.validate_submission(self.snapshot,task,pin,self.head)['task']['id'],task['id'])
    def test_interrupted_incomplete_snapshot_forbidden(self):
        self.snapshot.mkdir(parents=True);(self.snapshot/'files.tar.gz').write_bytes(b'partial')
        with self.assertRaises(FileNotFoundError):h.verify(self.snapshot)

if __name__=='__main__':unittest.main()
