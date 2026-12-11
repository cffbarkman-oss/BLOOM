"""Pure profile/source checks. No native client, provider, file effects or auth."""
import ast
import copy
from pathlib import Path
import tomllib
import types
import unittest

HERE = Path(__file__).resolve().parent
WORK = Path('/Users/charlesbarkman/Documents/Codex/2026-10-28/h/work')
SCOPE = tuple('qualification/deepseek-codex-roundtrip/' + n for n in
              ('notes.txt', 'payload.bin', 'tool.sh', 'obsolete.txt', 'test_fixture.py', 'SELF-REVIEW.txt'))
ROOT = WORK / 'v2-local/worktrees/task-fixture-placeholder'

def require(value, message):
    if not value: raise ValueError(message)

def role(worker):
    require(worker in tuple('working-' + str(n) for n in range(2, 7)), 'Unknown worker')

COMMON = types.SimpleNamespace(WORK=WORK, STATE=WORK/'v2-local/state/deepseek-command-auth',
    PUBLIC=WORK/'migration/scripts/bark_deepseek_auth_v1', MODEL='deepseek-flash',
    ORIGIN='https://api.deepseek.com/', PYTHON='/fixed/public/python', SCOPE=SCOPE,
    require=require, role=role)

class ScopeRefinement(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.module = types.ModuleType('scope_profiles')
        exec(compile((HERE/'candidate/profiles.py').read_bytes(), 'reviewed-candidate-profiles', 'exec'), cls.module.__dict__)
        cls.base = tomllib.loads((HERE/'fixtures/working-2.config.toml').read_text())

    def render(self, scope=SCOPE, root=ROOT, base=None):
        return self.module.render(copy.deepcopy(self.base) if base is None else base,
                                  'working-2', COMMON, root, scope)

    def test_only_six_paths_writable_in_task_root(self):
        fs=self.render()['permissions']['worker']['filesystem']
        self.assertEqual(fs[str(ROOT)], 'read')
        self.assertEqual({p for p,a in fs.items() if p.startswith(str(ROOT)+'/') and a=='write'},
                         {str(ROOT/n) for n in SCOPE})
        self.assertNotIn(str(ROOT/'unrelated-source.py'), fs)

    def test_outside_scope_entries_unchanged(self):
        old=self.base['permissions']['worker']['filesystem'].copy()
        old.pop(str(WORK/'v2-local/worktrees/codex-working-2'))
        got=self.render()['permissions']['worker']['filesystem'].copy()
        for n in [str(ROOT),*[str(ROOT/x) for x in SCOPE]]:got.pop(n)
        self.assertEqual(got,old)
        self.assertFalse(self.render()['permissions']['worker']['network']['enabled'])
        self.assertFalse(self.render()['agents']['enabled'])

    def test_base_not_mutated(self):
        before=copy.deepcopy(self.base);self.render(base=self.base)
        self.assertEqual(self.base,before)

    def test_auth_behavior_retained(self):
        p=self.render()['model_providers']['deepseek']
        self.assertNotIn('env_key',p)
        self.assertEqual(p['auth']['refresh_interval_ms'],0)
        self.assertEqual(p['auth']['args'],['-I','-B',str(COMMON.PUBLIC/'resolver.py'),'working-2'])
        self.assertEqual(self.render()['cli_auth_credentials_store'],'ephemeral')

    def test_missing_scope_rejected(self):
        with self.assertRaises(ValueError):self.render(None)

    def test_inexact_scope_rejected(self):
        for scope in [SCOPE[:-1], SCOPE+('unrelated.py',), SCOPE+(SCOPE[0],), tuple(reversed(SCOPE)),
                      ('../escape',)+SCOPE[1:], ('/absolute',)+SCOPE[1:]]:
            with self.subTest(scope=scope),self.assertRaises(ValueError):self.render(scope)

    def test_invalid_root_rejected(self):
        for root in ['relative/path',WORK/'v2-local/worktrees',WORK/'unrelated',
                     WORK/'v2-local/worktrees/a/../escape']:
            with self.subTest(root=root),self.assertRaises(ValueError):self.render(root=root)

    def test_json_scope_list_supported(self):
        self.assertEqual(self.render(list(SCOPE)),self.render(SCOPE))

    def test_unknown_worker_rejected(self):
        with self.assertRaises(ValueError):self.module.render(self.base,'control',COMMON,ROOT,SCOPE)

    def test_changed_original_grant_rejected(self):
        b=copy.deepcopy(self.base)
        b['permissions']['worker']['filesystem'][str(WORK/'v2-local/worktrees/codex-working-2')]='read'
        with self.assertRaises(ValueError):self.render(base=b)

    def test_unallocated_template_behavior_unchanged(self):
        out=self.module.render(self.base,'working-2',COMMON)
        self.assertEqual(out['permissions'],self.base['permissions'])

    def test_provider_substitution_rejected(self):
        b=copy.deepcopy(self.base);b['model']='unknown'
        with self.assertRaises(ValueError):self.render(base=b)

    def test_entry_supplies_exact_binding_scope(self):
        before=ast.parse((HERE/'before/entry.py').read_bytes())
        after=ast.parse((HERE/'candidate/entry.py').read_bytes())
        calls=[n for n in ast.walk(after) if isinstance(n,ast.Call) and isinstance(n.func,ast.Attribute)
               and isinstance(n.func.value,ast.Name) and n.func.value.id=='profiles' and n.func.attr=='render']
        self.assertEqual(len(calls),1);self.assertEqual(len(calls[0].args),5)
        self.assertEqual(ast.unparse(calls[0].args[-1]),"binding['scope']")
        calls[0].args.pop()
        self.assertEqual(ast.dump(before,include_attributes=False),ast.dump(after,include_attributes=False))

    def test_serialized_policy_preserves_exact_paths(self):
        out=self.render();self.assertEqual(tomllib.loads(self.module.toml(out).decode()),out)

if __name__=='__main__':unittest.main(verbosity=2)
