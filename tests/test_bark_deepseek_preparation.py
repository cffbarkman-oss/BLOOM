"""Benchmark preparation must not inherit unrelated worker permissions."""
import importlib.util
import json
from pathlib import Path
import tempfile
import unittest
from unittest import mock

ROOT=Path(__file__).resolve().parents[1]
SPEC=importlib.util.spec_from_file_location('deepseek_benchmark',ROOT/'docs/bark/workflow-v2/benchmarks/deepseek-harness-benchmark.py')
benchmark=importlib.util.module_from_spec(SPEC);SPEC.loader.exec_module(benchmark)


class BenchmarkPreparationTests(unittest.TestCase):
    def test_changed_worker_template_cannot_widen_benchmark(self):
        with tempfile.TemporaryDirectory() as temp:
            root=Path(temp).resolve();docs=root/'docs';templates=docs/'config-templates';templates.mkdir(parents=True)
            (templates/'working-2.config.toml').write_text('default_permissions="broad"\n[permissions.broad.filesystem]\n"/"="write"\n')
            catalogue=b'{"models": [{"slug": "deepseek-flash"}]}\n'
            (templates/'working-2.models.json').write_bytes(catalogue)
            destination=root/'comparison'
            with mock.patch.object(benchmark,'DOC',docs),mock.patch.object(benchmark,'pinned_executables',return_value={}):
                result=benchmark.prepare(destination)
            config=(destination/'codex-state/config.toml').read_text()
            self.assertNotIn('broad',config)
            self.assertNotIn('ABSOLUTE',config)
            self.assertNotIn('RENDER_',config)
            self.assertIn('default_permissions="benchmark"',config)
            self.assertIn('model_provider="deepseek"',config)
            self.assertEqual((destination/'codex-state/models.json').read_bytes(),catalogue)
            try:
                import tomllib
            except ImportError:
                tomllib=None
            if tomllib:
                parsed=tomllib.loads(config)
                self.assertEqual(parsed['default_permissions'],'benchmark')
                self.assertEqual(parsed['features']['apps'],False)
                self.assertEqual(parsed['features']['plugins'],False)
                self.assertEqual(parsed['features']['multi_agent'],False)
                self.assertNotIn('/',parsed['permissions']['benchmark']['filesystem'])
                self.assertEqual(parsed['model_catalog_json'],str(destination/'codex-state/models.json'))
            self.assertNotEqual(result['baseline_tests_exit'],0,'The unchanged seed should still fail acceptance')
            self.assertFalse((destination/'STARTED.json').exists())
            self.assertFalse((destination/'HARNESS-STARTED.json').exists())



def _load_exact_source_view():
    import hashlib
    import types
    path = ROOT / 'docs/bark/workflow-v2/permission-tests/portable_source_views.py'
    source = path.read_bytes()
    if hashlib.sha256(source).hexdigest() != '9e578a688d42ad8e4ad18a023d1c298e398adfefccce7baf56f3afae29422115':
        raise AssertionError('Reviewed shared source view changed')
    module = types.ModuleType('bark_shared_source_view_ci')
    module.__file__ = str(path)
    exec(compile(source, str(path), 'exec'), module.__dict__)
    return module


class OperationalAuthPreparationTests(unittest.TestCase):
    def test_relocated_exact_operational_auth_source_offline(self):
        packet = ROOT / 'docs/bark/workflow-v2/permission-tests/deepseek-operational-auth-20261108'
        result = _load_exact_source_view().run_auth(packet, 'cb1ea71d084ac031f429236970bcdf2cecf5783c53b31e85e0ab50da7283f9d7')
        self.assertTrue(result['successful'], result['suites'])
        self.assertEqual([(s['suite'], s['tests_run']) for s in result['suites']], [('auth', 71)])
        self.assertEqual(result['public_source_files_verified'], 40)
        self.assertEqual(result['actual_native_or_provider_effects'], 0)
        self.assertFalse(result['production_source_modified'])


class DeepSeekDriverSourcePreparationTests(unittest.TestCase):
    def test_relocated_pure_and_driver_source_offline(self):
        import hashlib
        import io
        import types
        packet = ROOT / 'docs/bark/workflow-v2/permission-tests/deepseek-driver-source-20261108'
        result = _load_exact_source_view().run_driver_pure(packet, '0b2da5c3334f9977bf55f53125d13a5d3133a954dcf02c31ba70dfa789b8b0d4')
        self.assertTrue(result['successful'], result['suites'])
        self.assertEqual([(s['suite'], s['tests_run']) for s in result['suites']], [('pure', 19), ('driver', 28)])
        self.assertEqual(result['public_source_files_verified'], 50)
        self.assertEqual(result['actual_native_or_provider_effects'], 0)
        self.assertFalse(result['production_source_modified'])
        path = ROOT / 'docs/bark/workflow-v2/permission-tests/test_portable_source_views.py'
        source = path.read_bytes()
        self.assertEqual(hashlib.sha256(source).hexdigest(), 'ceb4c636f5539b35c2fc695dd4369b4f4f8e57edfdfd54254923aefda83f7e6e')
        module = types.ModuleType('bark_source_view_faults_ci')
        module.__file__ = str(path)
        exec(compile(source, str(path), 'exec'), module.__dict__)
        output = io.StringIO()
        checks = unittest.TextTestRunner(stream=output, verbosity=2).run(unittest.TestLoader().loadTestsFromModule(module))
        self.assertTrue(checks.wasSuccessful(), output.getvalue())
        self.assertEqual(checks.testsRun, 8)


if __name__=='__main__':unittest.main()


class NativeCommandBindingPreparationTests(unittest.TestCase):
    def test_native_command_binding_source_offline(self):
        packet = ROOT / 'docs/bark/workflow-v2/permission-tests/native-command-binding-20261108'
        result = _load_exact_source_view().run_command_binding(packet, '189a3e96b0332a64e013f5e0839054404843a4913d0f6177137127d06a0165f4')
        self.assertTrue(result['successful'], result['suites'])
        self.assertEqual([(s['suite'], s['tests_run']) for s in result['suites']], [('revised_pure',19),('revised_driver',30),('command_encoding',10)])
        self.assertEqual(result['actual_native_or_provider_effects'],0)
        self.assertFalse(result['production_source_modified'])


class RefFenceSourcePreparationTests(unittest.TestCase):
    def test_ref_fence_source_offline(self):
        packet = ROOT / 'docs/bark/workflow-v2/permission-tests/control-ref-fence-source-20261108'
        result = _load_exact_source_view().run_ref_fence(packet, 'bd1029eb3322ff48a1447f506de45951d65c583aa7f41ad76a0f8a7fc9c307ec')
        self.assertTrue(result['successful'],result['suites'])
        self.assertEqual([(s['suite'],s['tests_run']) for s in result['suites']],[('ref_fence',20)])
        self.assertEqual(result['actual_native_or_provider_effects'],0)
        self.assertFalse(result['production_source_modified'])


class SixFileScopePreparationTests(unittest.TestCase):
    def test_six_file_scope_source_offline(self):
        packet=ROOT/'docs/bark/workflow-v2/permission-tests/deepseek-file-scope-20261108'
        result=_load_exact_source_view().run_file_scope(packet,'e5622dc0579ca81df683fa0462a5c189f4a41304a7388b3dd60d95c4a391ead2')
        self.assertTrue(result['successful'],result['suites'])
        self.assertEqual([(s['suite'],s['tests_run']) for s in result['suites']],[('scope_auth',71),('scope_pure',19),('scope_driver',30),('scope_render',14)])
        self.assertEqual(result['actual_native_or_provider_effects'],0)
        self.assertFalse(result['production_source_modified'])

class RefFenceR4PreparationTests(unittest.TestCase):
    def test_ref_fence_r4_source_offline(self):
        packet=ROOT/'docs/bark/workflow-v2/permission-tests/control-ref-fence-r4-20261108'
        result=_load_exact_source_view().run_ref_fence_r4(packet,'4cc931a992ff1602e478943c69900890aba9a024c81753bbd0155165b1443da9')
        self.assertTrue(result['successful'],result['suites'])
        self.assertEqual([(s['suite'],s['tests_run']) for s in result['suites']],[('ref_fence_r4',47)])
        self.assertEqual(result['actual_native_or_provider_effects'],0)
        self.assertFalse(result['production_source_modified'])


class CIImportSourceGuardTests(unittest.TestCase):
    def test_named_public_imports_cannot_fall_back_to_live_source(self):
        import hashlib
        import io
        import types
        path=ROOT/'docs/bark/workflow-v2/permission-tests/pr25-ci-import-correction-20261108/test_ci_import_guard.py'
        raw=path.read_bytes()
        if hashlib.sha256(raw).hexdigest()!='98a1ed1bd6a25294e3c1436da8abc7d6a2b90d63196cb2e655b9140bc9153d39':
            raise AssertionError('Reviewed CI import regression source changed')
        module=types.ModuleType('bark_ci_import_regression');module.__file__=str(path)
        exec(compile(raw,str(path),'exec'),module.__dict__)
        result=unittest.TextTestRunner(stream=io.StringIO(),verbosity=2).run(unittest.TestLoader().loadTestsFromModule(module))
        self.assertTrue(result.wasSuccessful())
        self.assertEqual(result.testsRun,8)


class ScopeUpgradePreparationTests(unittest.TestCase):
    def test_three_file_scope_upgrade_source_offline(self):
        packet=ROOT/'docs/bark/workflow-v2/permission-tests/scope-upgrade-source-20261108'
        result=_load_exact_source_view().run_scope_upgrade(packet,'61749f8d7d24b076ce3859a17e772abff9f7f6705f822a3f1ab4a8c4d1714896')
        self.assertTrue(result['successful'],result['suites'])
        self.assertEqual([(s['suite'],s['tests_run']) for s in result['suites']],[('scope_upgrade',29)])
        import contextlib
        import hashlib
        import io
        import types
        fault_source=packet/'metadata/test_metadata_view.py'
        raw=fault_source.read_bytes()
        if hashlib.sha256(raw).hexdigest()!='f53bdc00e910a2e61fc68d9fa08820d0ac1c89e9c897f66a541bb28eeb03f2d0':
            raise AssertionError('Reviewed metadata fault source changed')
        module=types.ModuleType('bark_scope_metadata_regressions');module.__file__=str(fault_source)
        exec(compile(raw,str(fault_source),'exec'),module.__dict__)
        with contextlib.ExitStack() as traps:
            for name in ('subprocess.Popen','subprocess.run','socket.socket','socket.create_connection',
                         'urllib.request.urlopen','urllib.request.OpenerDirector.open','getpass.getpass','builtins.input',
                         'ctypes.CDLL','os.execve','os.execv','os.fork','os.kill','os.killpg','sqlite3.connect'):
                traps.enter_context(mock.patch(name,side_effect=AssertionError('ACTUAL_RUNTIME_NETWORK_KEY_FORBIDDEN')))
            faults=unittest.TextTestRunner(stream=io.StringIO(),verbosity=2).run(unittest.TestLoader().loadTestsFromModule(module))
        self.assertTrue(faults.wasSuccessful())
        self.assertEqual(faults.testsRun,5)
        self.assertEqual(result['public_source_files_verified'],26)
        self.assertEqual(result['actual_native_or_provider_effects'],0)
        self.assertFalse(result['production_source_modified'])


class ScopeUpgradeCliFixPreparationTests(unittest.TestCase):
    def test_revised_scope_updater_cli_failure_status_offline(self):
        import contextlib,hashlib,io,types
        helper=ROOT/'docs/bark/workflow-v2/permission-tests/portable_scope_upgrade_cli_fix.py'
        source=helper.read_bytes()
        self.assertEqual(hashlib.sha256(source).hexdigest(),'2871432050fb133205457ff531fc7796a83f6926f639c64fbbdc3fbd27dceb97')
        module=types.ModuleType('scope_cli_fix_source_view');module.__file__=str(helper)
        exec(compile(source,str(helper),'exec'),module.__dict__)
        packet=ROOT/'docs/bark/workflow-v2/permission-tests/scope-upgrade-cli-fix-20261108'
        result=module.run_scope_upgrade_cli_fix(packet,'9ac01b3425e170f203367d93c4f5d9bfd1d157cf7643ad7a079ee8c5548c3e8f')
        self.assertTrue(result['successful'],result['suites'])
        self.assertEqual([(x['suite'],x['tests_run']) for x in result['suites']],[('scope_upgrade',35)])
        self.assertEqual(result['actual_native_or_provider_effects'],0)
        raw=(packet/'metadata/test_metadata_view.py').read_bytes()
        self.assertEqual(hashlib.sha256(raw).hexdigest(),'12b713361b92a5aa8bdfc9b33052a74fd04ac646775c46b6619a8cfc80a72a26')
        checks=types.ModuleType('scope_cli_fix_metadata_faults');checks.__file__=str(packet/'metadata/test_metadata_view.py')
        exec(compile(raw,checks.__file__,'exec'),checks.__dict__)
        with contextlib.ExitStack() as traps:
            for name in ('subprocess.Popen','subprocess.run','socket.socket','socket.create_connection','urllib.request.urlopen','urllib.request.OpenerDirector.open','getpass.getpass','builtins.input','ctypes.CDLL','os.execve','os.fork','os.kill','os.killpg','sqlite3.connect'):
                traps.enter_context(mock.patch(name,side_effect=AssertionError('ACTUAL_RUNTIME_FORBIDDEN')))
            stream=io.StringIO();ran=unittest.TextTestRunner(stream=stream,verbosity=2).run(unittest.defaultTestLoader.loadTestsFromModule(checks))
        self.assertTrue(ran.wasSuccessful(),stream.getvalue());self.assertEqual(ran.testsRun,5)
