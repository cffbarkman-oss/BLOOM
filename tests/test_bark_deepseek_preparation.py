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


if __name__=='__main__':unittest.main()
