"""Fixed public-source loader for the two reviewed ref-fence test classes."""
import importlib.util
from pathlib import Path
import sys
import unittest
HERE=Path(__file__).resolve().parent
SCRIPTS=Path('/Users/charlesbarkman/Documents/Codex/2026-10-28/h/work/migration/scripts')
def load(name,path):
    spec=importlib.util.spec_from_file_location(name,path); module=importlib.util.module_from_spec(spec)
    sys.modules[name]=module;spec.loader.exec_module(module);return module
for name in ('bark_handoff','bark_control_app','bark_control_publish','bark_control_merge'):
    load(name,SCRIPTS/(name+'.py'))
adapter_tests=load('fixed_ref_fence_tests',HERE/'test_ref_fence_adapter.py')
entry_tests=load('fixed_ref_fence_entry_tests',HERE/'test_owner_entry.py')
def load_tests(loader,tests,pattern):
    result=unittest.TestSuite()
    result.addTests(unittest.TestLoader().loadTestsFromTestCase(adapter_tests.Tests))
    result.addTests(unittest.TestLoader().loadTestsFromTestCase(entry_tests.Tests))
    return result
