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
    if hashlib.sha256(source).hexdigest() != 'b6eed7f51912ddec42b4d4edb5e557b8ed1f4cbfbd557b634818b915c8a2dd67':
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
