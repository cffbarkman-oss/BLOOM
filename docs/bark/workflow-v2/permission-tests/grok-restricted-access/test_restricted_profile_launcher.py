import importlib.util
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

code_path = Path(__file__).with_name('restricted-profile-launcher.py')
if not code_path.exists():
    code_path = Path('outputs/GROK-RESTRICTED-ACCESS/restricted-profile-launcher.py')
spec = importlib.util.spec_from_file_location('restricted_launcher', code_path)
launcher = importlib.util.module_from_spec(spec)
spec.loader.exec_module(launcher)


def fake_token(character):
    return 'github' + '_pat_' + character * 40


class RestrictedLauncherTests(unittest.TestCase):
    def test_core_gets_only_selected_token_and_read_only_profile(self):
        a, b = fake_token('A'), fake_token('B')
        args, env = launcher.child_plan('core', '/bin/pinned', '/empty/core', {
            'BARK_GITHUB_CORE_READ_TOKEN': a, 'BARK_GITHUB_RESEARCH_WRITE_TOKEN': b,
            'GITHUB_TOOLSETS': 'all', 'GITHUB_TOOLS': 'merge_pull_request',
            'GH_TOKEN': 'unrelated-test-sentinel', 'GITHUB_OAUTH_CLIENT_ID': 'unused'})
        self.assertEqual(args, ['/bin/pinned', 'stdio', '--read-only', '--toolsets=context,repos,issues,pull_requests'])
        self.assertEqual(env, {'PATH': '/usr/bin:/bin', 'HOME': '/empty/core', 'LANG': 'C.UTF-8', 'GITHUB_PERSONAL_ACCESS_TOKEN': a})

    def test_research_has_seven_tools_without_ambient_widening(self):
        token = fake_token('B')
        args, env = launcher.child_plan('research', '/bin/pinned', '/empty/research', {
            'BARK_GITHUB_RESEARCH_WRITE_TOKEN': token, 'GITHUB_TOOLSETS': 'all'})
        self.assertEqual(args, ['/bin/pinned', 'stdio', '--tools=get_me,get_file_contents,get_commit,list_branches,create_branch,create_or_update_file,push_files'])
        self.assertEqual(set(env), {'PATH', 'HOME', 'LANG', 'GITHUB_PERSONAL_ACCESS_TOKEN'})
        self.assertEqual(env['GITHUB_PERSONAL_ACCESS_TOKEN'], token)

    def test_missing_credential_never_uses_ambient_owner_token(self):
        with self.assertRaises(ValueError):
            launcher.child_plan('core', '/bin/pinned', '/empty', {'GITHUB_PERSONAL_ACCESS_TOKEN': fake_token('A')})

    def test_dummy_classic_and_whitespace_values_refused_without_echo(self):
        for value in ['DUMMY_INVALID_TOKEN_CORE_000', 'classic-test-sentinel', fake_token('A') + '\n', ' ' + fake_token('A')]:
            with self.subTest(kind='invalid'):
                with self.assertRaises(ValueError) as caught:
                    launcher.child_plan('core', '/bin/pinned', '/empty', {'BARK_GITHUB_CORE_READ_TOKEN': value})
                self.assertNotIn(value, str(caught.exception))

    def test_same_credential_for_both_profiles_refused(self):
        token = fake_token('A')
        with self.assertRaises(ValueError):
            launcher.child_plan('core', '/bin/pinned', '/empty', {
                'BARK_GITHUB_CORE_READ_TOKEN': token, 'BARK_GITHUB_RESEARCH_WRITE_TOKEN': token})

    def test_unknown_profile_refused(self):
        with self.assertRaises(ValueError):
            launcher.child_plan('unknown', '/bin/pinned', '/empty', {})

    def test_binary_digest_failure_prevents_exec(self):
        with tempfile.TemporaryDirectory() as folder:
            base = Path(folder).resolve(); binary = base/'binary'; binary.write_bytes(b'wrong binary'); binary.chmod(0o700)
            home = base/'empty'; home.mkdir()
            with patch.object(launcher, 'BASE', base), patch.object(sys, 'argv', ['launcher', 'core', str(binary), str(home)]), patch.object(launcher.os, 'execve') as execute:
                with self.assertRaisesRegex(ValueError, 'digest'):
                    launcher.main()
                execute.assert_not_called()

    def test_nonempty_home_prevents_exec(self):
        with tempfile.TemporaryDirectory() as folder:
            base = Path(folder).resolve(); binary = base/'binary'; raw = b'test executable'; binary.write_bytes(raw); binary.chmod(0o700)
            home = base/'home'; home.mkdir(); (home/'ambient-config').write_text('test')
            with patch.object(launcher, 'BASE', base), patch.object(launcher, 'BINARY_SHA256', launcher.hashlib.sha256(raw).hexdigest()), patch.object(sys, 'argv', ['launcher', 'core', str(binary), str(home)]), patch.object(launcher.os, 'execve') as execute:
                with self.assertRaisesRegex(ValueError, 'empty HOME'):
                    launcher.main()
                execute.assert_not_called()

    def test_symlink_escape_prevents_exec(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder).resolve(); base = root/'allowed'; base.mkdir(); other = root/'other'; other.mkdir()
            binary = other/'binary'; binary.write_bytes(b'test'); binary.chmod(0o700)
            link = base/'binary'; link.symlink_to(binary); home = base/'home'; home.mkdir()
            with patch.object(launcher, 'BASE', base), patch.object(sys, 'argv', ['launcher', 'core', str(link), str(home)]), patch.object(launcher.os, 'execve') as execute:
                with self.assertRaisesRegex(ValueError, 'inside'):
                    launcher.main()
                execute.assert_not_called()

    def test_valid_fixture_execs_exact_pinned_binary_with_scrubbed_environment(self):
        with tempfile.TemporaryDirectory() as folder:
            base = Path(folder).resolve(); binary = base/'binary'; raw = b'test executable'; binary.write_bytes(raw); binary.chmod(0o700)
            home = base/'home'; home.mkdir(); token = fake_token('A')
            parent = {'BARK_GITHUB_CORE_READ_TOKEN': token, 'GITHUB_TOOLSETS': 'all', 'GH_TOKEN': 'ambient-test-sentinel'}
            with patch.object(launcher, 'BASE', base), patch.object(launcher, 'BINARY_SHA256', launcher.hashlib.sha256(raw).hexdigest()), patch.object(sys, 'argv', ['launcher', 'core', str(binary), str(home)]), patch.dict(launcher.os.environ, parent, clear=True), patch.object(launcher.os, 'execve') as execute:
                launcher.main()
                execute.assert_called_once_with(str(binary), [str(binary), 'stdio', '--read-only', '--toolsets=context,repos,issues,pull_requests'], {'PATH': '/usr/bin:/bin', 'HOME': str(home), 'LANG': 'C.UTF-8', 'GITHUB_PERSONAL_ACCESS_TOKEN': token})


if __name__ == '__main__':
    unittest.main()
