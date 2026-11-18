"""Pure current-policy parity checks; never creates actual environments."""
import ast
import contextlib
import copy
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import subprocess
import sys
import tomllib
import types
import unittest
from unittest import mock

ROOT = Path(__file__).resolve().parents[1]
DOCS = ROOT / 'docs/bark/workflow-v2'
BEFORE = DOCS / 'permission-tests/implementor-generator-parity-20261108/bark_environments.before.py'
BEFORE_PIN = '01529fcc01a9f8474b0c77493f0730e9ad71b9f6191fb1d049c4331470d5f43a'
RENDERER_PIN = 'ffb789de085f6cbd6a38a2e382f3884d93da3a7d689122d6fad2896ecedca65e'
FIXTURE = json.loads((ROOT / 'tests/fixtures/bark-codex-goals-source.json').read_text())
ROSTER = json.loads((DOCS / 'WORKER-ROSTER.json').read_text())
CATALOG = (DOCS / 'config-templates/working-2.models.json').read_bytes()
BASELINE = 'd9d282f871a105c2c7944383d1fc9d46ab89f05c'


def sha(raw):
    return hashlib.sha256(raw).hexdigest()


def load(name, path, pin=None):
    raw = path.read_bytes()
    if pin is not None:
        assert sha(raw) == pin
    module = types.ModuleType(name)
    module.__file__ = str(path)
    exec(compile(raw, str(path), 'exec'), module.__dict__)
    return module


def generated(module):
    """Execute actual prepare() against memory objects, never host Path/Git."""
    values = {
        '/PUBLIC_CONTEXT/docs/bark/workflow-v2/WORKER-ROSTER.json': json.dumps(ROSTER).encode(),
        '/PUBLIC_CONTEXT/docs/bark/workflow-v2/config-templates/working-2.models.json': CATALOG,
        '/PUBLIC_REPO/.git/index': b'UNCHANGED_PUBLIC_SYNTHETIC_INDEX',
    }
    writes, modes, directories, git_calls = {}, {}, set(), []
    class MemoryPath:
        def __init__(self, value):
            self.path = PurePosixPath(str(value))
            if not self.path.is_absolute():
                raise AssertionError('Fixture paths must be explicit public constants.')
        def __str__(self): return str(self.path)
        def __fspath__(self): return str(self.path)
        def __truediv__(self, part): return MemoryPath(self.path / str(part))
        def __eq__(self, other): return isinstance(other, MemoryPath) and self.path == other.path
        def __hash__(self): return hash(self.path)
        @property
        def name(self): return self.path.name
        @property
        def parent(self): return MemoryPath(self.path.parent)
        @property
        def parents(self): return [MemoryPath(p) for p in self.path.parents]
        def resolve(self): return self
        def exists(self): return True  # Existing synthetic dormant worktrees/index.
        def mkdir(self, *args, **kwargs): directories.add(str(self))
        def chmod(self, mode): modes[str(self)] = mode
        def read_bytes(self): return writes[str(self)] if str(self) in writes else values[str(self)]
        def read_text(self): return self.read_bytes().decode()
        def write_bytes(self, raw):
            assert str(self).startswith('/PUBLIC_DESTINATION/')
            writes[str(self)] = bytes(raw)
            return len(raw)
        def write_text(self, text): return self.write_bytes(text.encode())
        @classmethod
        def home(cls): return cls('/PUBLIC_HOME_NOT_READ')
    role_by_target = {r['target_directory']: r['id'] for r in ROSTER['workers']}
    role_by_target.update({'control':'control', 'opus-code':'opus-code', 'opus-design':'opus-design'})
    def git(path, *args):
        git_calls.append((str(path), args))
        if args == ('rev-parse', BASELINE): return BASELINE
        if args == ('rev-parse','--path-format=absolute','--git-common-dir'): return '/PUBLIC_REPO/.git'
        if args == ('rev-parse','HEAD'): return BASELINE
        if args == ('branch','--show-current'): return 'v2/prepared/' + role_by_target[path.name]
        if args == ('status','--porcelain'): return ''
        raise AssertionError('No other Git API belongs to this pure fixture.')
    def blocked(*args, **kwargs):
        raise AssertionError('ACTUAL_EXTERNAL_EFFECT_FORBIDDEN')
    with contextlib.ExitStack() as stack:
        stack.enter_context(mock.patch.object(module, 'Path', MemoryPath))
        stack.enter_context(mock.patch.object(module, 'git', git))
        stack.enter_context(mock.patch.object(os, 'environ', {'PUBLIC_TEST_ONLY':'NO_OWNER_ENV'}))
        for target in ('subprocess.Popen','subprocess.run','subprocess.check_output','socket.socket',
                       'socket.create_connection','urllib.request.urlopen','urllib.request.OpenerDirector.open',
                       'sqlite3.connect','ctypes.CDLL','getpass.getpass','builtins.input','os.open','os.read','os.write',
                       'os.mkdir','os.makedirs','os.chmod','os.unlink','os.rename','os.replace','os.link','os.symlink',
                       'os.execve','os.fork','os.kill','os.killpg','os.system'):
            stack.enter_context(mock.patch(target, side_effect=blocked))
        result = module.prepare('/PUBLIC_REPO','/PUBLIC_DESTINATION','/PUBLIC_CONTEXT/docs/bark/workflow-v2')
    assert values['/PUBLIC_REPO/.git/index'] == b'UNCHANGED_PUBLIC_SYNTHETIC_INDEX'
    return {'files':writes,'modes':modes,'directories':directories,'result':result,'git_calls':git_calls}


class OrdinaryGeneratorParityTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.before = load('original_dormant_generator_source', BEFORE, BEFORE_PIN)
        cls.after = load('candidate_dormant_generator_source', ROOT/'scripts/bark_environments.py')
        cls.old = generated(cls.before)
        cls.new = generated(cls.after)

    def test_same_existing_thirteen_role_names_and_no_new_allocations(self):
        expected = {'working-'+str(i) for i in range(1,7)} | {'claude-'+str(i) for i in range(1,7)} | {'astra-specialist'}
        self.assertEqual({r['id'] for r in ROSTER['workers']}, expected)
        self.assertEqual(len(ROSTER['workers']),13)
        self.assertEqual(self.new['result'],self.old['result'])
        self.assertTrue(all(not r['active'] and not r['individually_verified'] for r in self.new['result']['prepared']))
        self.assertEqual(set(self.new['files']),set(self.old['files']))

    def test_all_seven_actual_generated_ordinary_Codex_outputs_disable_goals_and_agents_only(self):
        ordinary = {'working-'+str(i) for i in range(1,7)} | {'astra-specialist'}
        for role in ordinary:
            with self.subTest(role=role):
                name='/PUBLIC_DESTINATION/state/'+role+'/config.toml'
                before=tomllib.loads(self.old['files'][name].decode())
                after=tomllib.loads(self.new['files'][name].decode())
                self.assertNotIn('goals',before['features']);self.assertNotIn('agents',before)
                self.assertIs(after['features'].pop('goals'),False)
                self.assertEqual(after.pop('agents'),{'enabled':False})
                self.assertEqual(after,before)

    def test_CONTROL_config_context_receipt_and_both_Claude_Opus_branches_byte_exact(self):
        ordinary = {'working-'+str(i) for i in range(1,7)} | {'astra-specialist'}
        changed={name for name in self.old['files'] if self.old['files'][name] != self.new['files'][name]}
        self.assertEqual(changed,{'/PUBLIC_DESTINATION/state/'+r+'/config.toml' for r in ordinary})
        self.assertEqual(self.new['files']['/PUBLIC_DESTINATION/state/control/config.toml'],
                         self.old['files']['/PUBLIC_DESTINATION/state/control/config.toml'])
        self.assertEqual(self.new['modes'],self.old['modes'])
        self.assertEqual(self.new['directories'],self.old['directories'])
        self.assertEqual(self.new['git_calls'],self.old['git_calls'])

    def test_generator_AST_changes_only_one_ordinary_Codex_conditional(self):
        old=ast.parse(BEFORE.read_bytes());new=ast.parse((ROOT/'scripts/bark_environments.py').read_bytes())
        nodes=[n for n in ast.walk(new) if isinstance(n,ast.If) and ast.unparse(n.test)=="role['id'] != 'control'"]
        self.assertEqual(len(nodes),1)
        self.assertEqual([ast.unparse(n) for n in nodes[0].body],[
            "text = text.replace('[features]\\n', '[features]\\ngoals = false\\n', 1)",
            "text += '\\n[agents]\\nenabled = false\\n'"])
        class Remove(ast.NodeTransformer):
            def visit_If(self,node):
                if ast.unparse(node.test)=="role['id'] != 'control'":return None
                return self.generic_visit(node)
        self.assertEqual(ast.dump(Remove().visit(new),include_attributes=False),ast.dump(old,include_attributes=False))

    def test_existing_CI_environment_discovery_adds_only_this_pure_suite(self):
        source=(ROOT/'tests/test_bark_environments.py').read_bytes()
        tree=ast.parse(source)
        hook=next(n for n in tree.body if isinstance(n,ast.FunctionDef) and n.name=='load_tests')
        target=next(n for n in ast.walk(hook) if isinstance(n,ast.For))
        self.assertIsInstance(target.iter,ast.List)
        self.assertEqual([n.value for n in target.iter.elts],['test_bark_native_recovery_gate','test_bark_native_recovery','test_bark_checkpoint_continuation','test_bark_generator_parity'])
        # ast.dump formatting changes across Python versions. Preserve the
        # stronger original byte pin after removing exactly the allowed token.
        addition=b",'test_bark_generator_parity'"
        self.assertEqual(source.count(addition),1)
        self.assertEqual(sha(source.replace(addition,b'',1)),FIXTURE['ci_hook_before_sha256'])

    def test_CI_discovery_rejects_missing_extra_or_unrelated_source_changes(self):
        path=ROOT/'tests/test_bark_environments.py'
        original=path.read_bytes()
        mutations=[original.replace(b",'test_bark_generator_parity'",b'',1),
                   original.replace(b",'test_bark_generator_parity'",b",'unexpected_suite'",1),
                   original+b'\n# Unrelated change is outside the approved hook delta.\n']
        for changed in mutations:
            with self.subTest(source_sha256=sha(changed)):
                with mock.patch.object(Path,'read_bytes',return_value=changed):
                    with self.assertRaises(AssertionError):
                        self.test_existing_CI_environment_discovery_adds_only_this_pure_suite()

    def test_existing_seven_goal_candidate_profiles_match_without_recreating_live_profiles(self):
        self.assertEqual(len(FIXTURE['roles']),7)
        for row in FIXTURE['roles']:
            raw=(ROOT/row['before_repository_path']).read_bytes()
            self.assertEqual(sha(raw),row['before_sha256'])
            self.assertEqual(raw.count(b'multi_agent = false\n'),1)
            candidate=raw.replace(b'multi_agent = false\n',b'multi_agent = false\ngoals = false\n',1)
            self.assertEqual(sha(candidate),row['goals_candidate_sha256'])
            cfg=tomllib.loads(candidate.decode())
            self.assertIs(cfg['features']['goals'],False);self.assertIs(cfg['agents']['enabled'],False)

    def test_target_six_leaf_renderer_inherits_both_denials_for_five_DeepSeek_bases(self):
        renderer=load('unchanged_target_six_leaf_renderer',ROOT/'scripts/bark_deepseek_auth_v1/profiles.py',RENDERER_PIN)
        def require(ok,reason):
            if not ok:raise ValueError(reason)
        work=Path('/Users/charlesbarkman/Documents/Codex/2026-10-28/h/work')
        roles={'working-'+str(i) for i in range(2,7)}
        common=types.SimpleNamespace(require=require,role=lambda r:require(r in roles,'Exact existing role'),
            WORK=work,STATE=work/'v2-local/state/deepseek-command-auth',PUBLIC=work/'migration/scripts/bark_deepseek_auth_v1',
            PYTHON='/PUBLIC_NOT_EXECUTED',MODEL='deepseek-flash',ORIGIN='https://api.deepseek.com/',
            SCOPE=tuple('qualification/deepseek-codex-roundtrip/'+n for n in ('notes.txt','payload.bin','tool.sh','obsolete.txt','test_fixture.py','SELF-REVIEW.txt')))
        task=work/'v2-local/worktrees/PUBLIC_NOT_CREATED'
        for row in FIXTURE['roles']:
            if row['id'] not in roles:continue
            base=tomllib.loads((ROOT/row['before_repository_path']).read_text())
            candidate=copy.deepcopy(base);candidate['features']['goals']=False
            before=renderer.render(base,row['id'],common,task,common.SCOPE)
            after=renderer.render(candidate,row['id'],common,task,common.SCOPE)
            expected=copy.deepcopy(before);expected['features']['goals']=False
            self.assertEqual(after,expected);self.assertIs(after['agents']['enabled'],False)
            fs=after['permissions']['worker']['filesystem'];self.assertEqual(fs[str(task)],'read')
            self.assertEqual({str(task/n) for n in common.SCOPE}, {p for p,v in fs.items() if v=='write' and p.startswith(str(task)+'/')})
            for bad_scope in (None,(),common.SCOPE[:-1],common.SCOPE+('outside',)):
                with self.assertRaises(ValueError):renderer.render(candidate,row['id'],common,task,bad_scope)


if __name__=='__main__':unittest.main(verbosity=2)
