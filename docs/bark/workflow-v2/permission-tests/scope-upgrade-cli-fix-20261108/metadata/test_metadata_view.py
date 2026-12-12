"""Fault checks for only the added public updater view; never real updater main."""
from pathlib import Path
import hashlib
import json
import shutil
import tempfile
import types
import unittest
from unittest import mock

HERE=Path(__file__).resolve().parent
PACKET=HERE.parent
HELPER=HERE.parents[1]/'portable_scope_upgrade_cli_fix.py'
HELPER_SHA256='e1c826234503dc47fbc0a8fc732a1c4c00c58a6b6491cc75399d9d5a1ba0bc62'

def loaded():
    p=HELPER;raw=p.read_bytes()
    if hashlib.sha256(raw).hexdigest()!=HELPER_SHA256:raise AssertionError('Pinned metadata view changed')
    m=types.ModuleType('metadata_view_under_test');m.__file__=str(p)
    exec(compile(raw,str(p),'exec'),m.__dict__);return m

def pin(p):return hashlib.sha256((p/'MANIFEST.json').read_bytes()).hexdigest()

class MetadataViewFaults(unittest.TestCase):
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory(prefix='bark-public-upgrade-ci-');self.addCleanup(self.temp.cleanup)
        self.packet=Path(self.temp.name)/'public-copy';shutil.copytree(PACKET,self.packet);self.m=loaded()

    def test_missing_declared_alias_fails_before_executor(self):
        p=self.packet/'MANIFEST.json';v=json.loads(p.read_bytes());del v['files']['retained/common.py'];p.write_text(json.dumps(v))
        with mock.patch.object(self.m,'_execute',side_effect=AssertionError('EXECUTOR_MUST_NOT_RUN')):
            with self.assertRaisesRegex(ValueError,'Undeclared/missing scope updater source'):self.m.run_scope_upgrade_cli_fix(self.packet,pin(self.packet))

    def test_source_drift_fails_before_executor(self):
        p=self.packet/'retained/common.py';p.write_bytes(p.read_bytes()+b'\n# PUBLIC_DRIFT\n')
        with mock.patch.object(self.m,'_execute',side_effect=AssertionError('EXECUTOR_MUST_NOT_RUN')):
            with self.assertRaisesRegex(ValueError,'Frozen source drift'):self.m.run_scope_upgrade_cli_fix(self.packet,pin(self.packet))

    def test_unknown_metadata_has_no_fallback(self):
        checks=[]
        def fake_execute(aliases,suites):
            for operation in [lambda:Path('/UNDECLARED_PUBLIC_TEST').lstat(),lambda:Path('/UNDECLARED_PUBLIC_TEST').is_symlink(),lambda:Path('/UNDECLARED_PUBLIC_TEST').resolve()]:
                with self.assertRaises((AssertionError,ValueError)):operation()
                checks.append(True)
            declared=next(iter(aliases));self.assertEqual(declared.lstat().st_size,len(aliases[declared]))
            self.assertFalse(declared.is_symlink());self.assertEqual(declared.resolve(),declared)
            return [{'successful':True,'tests_run':35}]
        before_lstat=Path.lstat;before_resolve=Path.resolve
        with mock.patch.object(self.m,'_execute',fake_execute):self.m.run_scope_upgrade_cli_fix(self.packet,pin(self.packet))
        self.assertEqual(len(checks),3);self.assertIs(Path.lstat,before_lstat);self.assertIs(Path.resolve,before_resolve)

    def test_mode_drift_fails_before_executor(self):
        (self.packet/'retained/common.py').chmod(0o600)
        with mock.patch.object(self.m,'_execute',side_effect=AssertionError('EXECUTOR_MUST_NOT_RUN')):
            with self.assertRaisesRegex(ValueError,'Public packet source mode drift'):self.m.run_scope_upgrade_cli_fix(self.packet,pin(self.packet))

    def test_mode_drift_after_tests_cannot_return_success(self):
        def fake_execute(aliases,suites):
            (self.packet/'retained/common.py').chmod(0o600)
            return [{'successful':True,'tests_run':35}]
        with mock.patch.object(self.m,'_execute',fake_execute):
            with self.assertRaisesRegex(ValueError,'Public packet source mode drift'):self.m.run_scope_upgrade_cli_fix(self.packet,pin(self.packet))

if __name__=='__main__':unittest.main(verbosity=2)
