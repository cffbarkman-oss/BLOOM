import importlib.util
from pathlib import Path
import unittest

path = Path('outputs/GROK-RESTRICTED-ACCESS/dummy-profile-launcher.py')
spec = importlib.util.spec_from_file_location('dummy_launcher', path)
launcher = importlib.util.module_from_spec(spec)
spec.loader.exec_module(launcher)


class DummyLauncherTests(unittest.TestCase):
    def test_core_selects_only_its_dummy_and_fixed_read_only_profile(self):
        env = {'BARK_PILOT_CORE_DUMMY': 'DUMMY_INVALID_TOKEN_CORE_000',
               'BARK_PILOT_RESEARCH_DUMMY': 'DUMMY_INVALID_TOKEN_RESEARCH_000',
               'GITHUB_TOOLSETS': 'all', 'GITHUB_TOOLS': 'merge_pull_request',
               'GH_TOKEN': 'unrelated-test-sentinel', 'HOME': '/old/home'}
        args, child = launcher.child_plan('core', '/pilot/bin', '/pilot/empty', env)
        self.assertEqual(args, ['/pilot/bin', 'stdio', '--read-only', '--toolsets=context,repos,issues,pull_requests'])
        self.assertEqual(child, {'PATH': '/usr/bin:/bin', 'HOME': '/pilot/empty', 'LANG': 'C.UTF-8',
                                'GITHUB_PERSONAL_ACCESS_TOKEN': 'DUMMY_INVALID_TOKEN_CORE_000'})

    def test_research_has_only_seven_named_tools_without_inherited_widening(self):
        args, child = launcher.child_plan('research', '/pilot/bin', '/pilot/empty',
            {'BARK_PILOT_RESEARCH_DUMMY': 'DUMMY_INVALID_TOKEN_RESEARCH_000', 'GITHUB_TOOLSETS': 'all',
             'GITHUB_OAUTH_CLIENT_ID': 'unrelated-test-sentinel'})
        self.assertEqual(args, ['/pilot/bin', 'stdio', '--tools=get_me,get_file_contents,get_commit,list_branches,create_branch,create_or_update_file,push_files'])
        self.assertEqual(child['GITHUB_PERSONAL_ACCESS_TOKEN'], 'DUMMY_INVALID_TOKEN_RESEARCH_000')
        self.assertEqual(set(child), {'PATH', 'HOME', 'LANG', 'GITHUB_PERSONAL_ACCESS_TOKEN'})

    def test_wrong_profile_dummy_cannot_substitute(self):
        with self.assertRaises(ValueError):
            launcher.child_plan('core', '/pilot/bin', '/pilot/empty',
                {'BARK_PILOT_CORE_DUMMY': 'DUMMY_INVALID_TOKEN_RESEARCH_000'})

    def test_arbitrary_credential_is_refused_without_echoing_value(self):
        sentinel = 'nonsecret-real-credential-shape-sentinel'
        with self.assertRaises(ValueError) as caught:
            launcher.child_plan('research', '/pilot/bin', '/pilot/empty', {'BARK_PILOT_RESEARCH_DUMMY': sentinel})
        self.assertNotIn(sentinel, str(caught.exception))

    def test_absent_dummy_has_no_ambient_token_fallback(self):
        with self.assertRaises(ValueError):
            launcher.child_plan('core', '/pilot/bin', '/pilot/empty', {'GITHUB_PERSONAL_ACCESS_TOKEN': 'ambient-test-sentinel'})

    def test_unknown_profile_fails_closed(self):
        with self.assertRaises(ValueError):
            launcher.child_plan('other', '/pilot/bin', '/pilot/empty', {})


if __name__ == '__main__':
    unittest.main()
