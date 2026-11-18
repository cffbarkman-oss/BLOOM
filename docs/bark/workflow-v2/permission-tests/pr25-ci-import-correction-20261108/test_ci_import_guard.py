"""Finite named-source import/cache regression; all runtime paths remain trapped."""
import ast
import hashlib
import importlib.machinery
from pathlib import Path
import sys
import types
import unittest
from unittest import mock

HERE=Path(__file__).resolve().parent
REPOSITORY=HERE.parents[4]
HELPER_SHA256='a72755b4a6d52569aec415ac4ec4c91b72bf62af3cea7dcd0878f12727663740'

def load():
    path=REPOSITORY/'docs/bark/workflow-v2/permission-tests/portable_source_views.py'
    raw=path.read_bytes()
    if hashlib.sha256(raw).hexdigest()!=HELPER_SHA256:raise AssertionError('Pinned source-view helper changed')
    m=types.ModuleType('review_ci_source_views');m.__file__=str(path)
    exec(compile(raw,str(path),'exec'),m.__dict__);return m

class NamedImportGuard(unittest.TestCase):
    def setUp(self):self.m=load();self.location=self.m.WORK/'public-synthetic-test.py';self.app=self.m.WORK/'migration/scripts/bark_control_app.py'
    def aliases(self,expected='PUBLIC',import_name='bark_control_app'):
        suite=('import unittest\nimport '+import_name+' as app\nclass Check(unittest.TestCase):\n'
               ' def test_source(self):self.assertEqual(app.MARKER,'+repr(expected)+')\n').encode()
        return {self.location:suite,self.app:('MARKER='+repr(expected)+'\n').encode()}
    def execute(self,aliases):return self.m._execute(aliases,[('fixed',self.location,1)])

    def test_cached_module_cannot_mask_public_bytes_and_is_restored(self):
        poison=types.ModuleType('bark_control_app');poison.MARKER='POISON';before=sys.modules.get('bark_control_app')
        sys.modules['bark_control_app']=poison
        try:self.assertTrue(self.execute(self.aliases())[0]['successful']);self.assertIs(sys.modules['bark_control_app'],poison)
        finally:
            sys.modules.pop('bark_control_app',None)
            if before is not None:sys.modules['bark_control_app']=before

    def test_missing_alias_refuses_before_live_path_finder(self):
        aliases=self.aliases();aliases.pop(self.app)
        with mock.patch.object(importlib.machinery.PathFinder,'find_spec',side_effect=AssertionError('LIVE_LOOKUP')):
            with self.assertRaisesRegex(ValueError,'Missing named public source alias'):self.execute(aliases)

    def test_unknown_bark_module_refused_even_if_previously_cached(self):
        before=sys.modules.get('bark_unlisted');sys.modules['bark_unlisted']=types.ModuleType('bark_unlisted')
        try:
            with self.assertRaisesRegex(ValueError,'Undeclared named public module'):self.execute(self.aliases(import_name='bark_unlisted'))
        finally:
            sys.modules.pop('bark_unlisted',None)
            if before is not None:sys.modules['bark_unlisted']=before

    def test_sys_path_and_finders_restored_on_failure(self):
        path=list(sys.path);finders=list(sys.meta_path);aliases=self.aliases();aliases[self.app]=b'import sys\nsys.path.insert(0,"/NOT_A_REAL_SOURCE")\nraise ValueError("PUBLIC_FAILURE")\n'
        with self.assertRaisesRegex(ValueError,'PUBLIC_FAILURE'):self.execute(aliases)
        self.assertEqual(sys.path,path);self.assertEqual(sys.meta_path,finders)

    def test_successive_views_do_not_share_named_source_cache(self):
        self.assertTrue(self.execute(self.aliases('ONE'))[0]['successful'])
        self.assertTrue(self.execute(self.aliases('TWO'))[0]['successful'])

    def test_runtime_effect_trap_retained_in_named_module(self):
        aliases=self.aliases();aliases[self.app]=b'import socket\nsocket.socket()\n'
        with self.assertRaisesRegex(AssertionError,'REAL_RUNTIME_FORBIDDEN'):self.execute(aliases)

    def test_hash_update_is_only_test_hook_change(self):
        old=(HERE/'before/test_bark_deepseek_preparation.py').read_text();new=(REPOSITORY/'tests/test_bark_deepseek_preparation.py').read_text();pin=HELPER_SHA256
        # Account for the reviewed timestamp parser revision while retaining
        # the exact original import-hook comparison.
        r4_pin='f56ebc2280a0d49f6a8c7b4efd81768207604ca72c9a0674f3e8fc381a1b3040'
        self.assertEqual(new.count(r4_pin),1)
        new=new.replace(r4_pin,'4cc931a992ff1602e478943c69900890aba9a024c81753bbd0155165b1443da9',1)
        self.assertTrue(new.replace(pin,'23c5af0b9a6ac8d0c2dcc0f0ada97e67dc7864f16903b851e6d229e52c800f75').startswith(old))
        classes=[x for x in ast.parse(new).body if isinstance(x,ast.ClassDef)]
        self.assertEqual(len(classes),10)

    def test_packet_and_effect_guards_ast_unchanged(self):
        old=ast.parse((HERE/'before/portable_source_views.py').read_bytes())
        current=(REPOSITORY/'docs/bark/workflow-v2/permission-tests/portable_source_views.py').read_bytes()
        r4_pin=b'350071cdf4300ed67ae9f239d9c23fd3f79b5eaf9e2d5fd7aef389bf8d4ba8c2'
        self.assertEqual(current.count(r4_pin),1)
        new=ast.parse(current.replace(r4_pin,b'20e1d3cfd02ee5eda14e5d21e2211efc11ac2dc69e1c30d7a4355145ea55395f',1))
        for name in ['_read_packet','run_auth','run_driver_pure','run_command_binding','run_ref_fence','run_file_scope','run_ref_fence_r4']:
            a=next((n for n in old.body if isinstance(n,ast.FunctionDef) and n.name==name),None)
            b=next((n for n in new.body if isinstance(n,ast.FunctionDef) and n.name==name),None)
            self.assertIsNotNone(a,name);self.assertEqual(ast.dump(a,include_attributes=False),ast.dump(b,include_attributes=False),name)

if __name__=='__main__':unittest.main(verbosity=2)
