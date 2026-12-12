"""Offline tests of the seven proposed ordinary-worker configuration deltas."""
import hashlib
import json
from pathlib import Path
import types
import tomllib
import unittest

ROOT = Path(__file__).resolve().parent
AUTH = ROOT / 'REVIEWED-PROFILES.py'
ROLES = ['working-1', 'working-2', 'working-3', 'working-4', 'working-5', 'working-6', 'astra-specialist']


class OrdinaryWorkerToggleTests(unittest.TestCase):
    def test_exact_seven_roles_and_byte_append(self):
        proposal = json.loads((ROOT / 'PROPOSED.json').read_text())
        self.assertEqual([r['role'] for r in proposal['roles']], ROLES)
        self.assertFalse(proposal['CONTROL_changed'])
        for row in proposal['roles']:
            old = (ROOT / 'before' / (row['role'] + '.toml')).read_bytes()
            new = (ROOT / 'after' / (row['role'] + '.toml')).read_bytes()
            self.assertEqual(new, old + b'\n[agents]\nenabled = false\n')
            self.assertEqual(hashlib.sha256(old).hexdigest(), row['before_sha256'])
            self.assertEqual(hashlib.sha256(new).hexdigest(), row['after_sha256'])

    def test_only_agent_policy_changes(self):
        for role in ROLES:
            old = tomllib.loads((ROOT / 'before' / (role + '.toml')).read_text())
            new = tomllib.loads((ROOT / 'after' / (role + '.toml')).read_text())
            self.assertNotIn('agents', old)
            self.assertEqual(new.pop('agents'), {'enabled': False})
            self.assertEqual(new, old)

    def test_actual_five_deepseek_renders_preserve_disabled_agents(self):
        raw = AUTH.read_bytes()
        self.assertEqual(hashlib.sha256(raw).hexdigest(), '7f88723f1b764c2fada160788b0c311a6507fbf16cd910927a8bde301c84a0b8')
        module = types.ModuleType('exact_reviewed_profiles')
        exec(compile(raw, str(AUTH), 'exec'), module.__dict__)
        def require(ok, message):
            if not ok:
                raise ValueError(message)
        common = types.SimpleNamespace(role=lambda x: require(x in ROLES[1:6], 'role'), require=require,
             MODEL='deepseek-flash', ORIGIN='https://api.deepseek.com/',
             PYTHON='/fixed/python', PUBLIC=Path('/fixed/public'), STATE=Path('/fixed/private'),
             WORK=Path('/Users/charlesbarkman/Documents/Codex/2026-10-28/h/work'))
        for role in ROLES[1:6]:
            original = tomllib.loads((ROOT / 'before' / (role + '.toml')).read_text())
            updated = tomllib.loads((ROOT / 'after' / (role + '.toml')).read_text())
            expected = module.render(original, role, common)
            actual = module.render(updated, role, common)
            self.assertEqual(actual.pop('agents'), {'enabled': False})
            self.assertEqual(actual, expected)

    def test_rendered_toml_retains_authoritative_toggle(self):
        raw = AUTH.read_bytes()
        self.assertEqual(hashlib.sha256(raw).hexdigest(), '7f88723f1b764c2fada160788b0c311a6507fbf16cd910927a8bde301c84a0b8')
        module = types.ModuleType('exact_reviewed_profiles')
        exec(compile(raw, str(AUTH), 'exec'), module.__dict__)
        for role in ROLES:
            data = tomllib.loads((ROOT / 'after' / (role + '.toml')).read_text())
            self.assertEqual(tomllib.loads(module.toml(data).decode()), data)


if __name__ == '__main__':
    unittest.main()
