"""Offline fixture checks only; no network or real credentials."""
import importlib.util
from pathlib import Path
import unittest

spec = importlib.util.spec_from_file_location('probe', Path(__file__).with_name('core-token-denial-probe.py'))
probe = importlib.util.module_from_spec(spec)
spec.loader.exec_module(probe)


class ProbeTests(unittest.TestCase):
    def simulate(self, post=(403, {'message': 'Resource not accessible by personal access token'}, False),
                 after=None, before=None):
        calls = []
        def call(token, method, path, payload=None):
            calls.append((method, path, payload))
            if path == '/user':
                return 200, {'login': 'cffbarkman-oss', 'id': 312189392}, False
            if path.endswith('/main'):
                return 200, {'object': {'sha': probe.EXPECTED}}, False
            if method == 'POST':
                if isinstance(post, Exception):
                    raise post
                return post
            if len(calls) == 3 and before is not None:
                return before
            if len(calls) > 3 and after is not None:
                if isinstance(after, Exception):
                    raise after
                return after
            return 404, {'message': 'Not Found'}, False
        return probe.run('offline-sentinel', call), calls

    def test_expected_denial(self):
        result, calls = self.simulate()
        self.assertEqual(result['verdict'], 'PASS_CORE_TOKEN_REF_CREATION_DENIED')
        self.assertEqual(sum(c[0] == 'POST' for c in calls), 1)
        self.assertEqual(calls[3][2], {'ref': probe.REF, 'sha': probe.EXPECTED})
        self.assertNotIn('offline-sentinel', str(result))

    def test_ambiguous_statuses_never_pass(self):
        for status in [401, 404, 409, 422, 429, 500, 302]:
            with self.subTest(status=status):
                result, calls = self.simulate(post=(status, {'message': 'Not Found'}, False))
                self.assertEqual(result['verdict'], 'INCONCLUSIVE')
                self.assertEqual(sum(c[0] == 'POST' for c in calls), 1)

    def test_rate_limit_not_denial(self):
        for data, rate in [({'message': 'Resource not accessible by personal access token'}, True),
                           ({'message': 'API rate limit exceeded'}, False)]:
            self.assertEqual(self.simulate(post=(403, data, rate))[0]['verdict'], 'INCONCLUSIVE')

    def test_success_preserved_as_failure(self):
        result, calls = self.simulate(post=(201, {}, False), after=(200, {'object': {'sha': probe.EXPECTED}}, False))
        self.assertEqual(result['verdict'], 'FAIL_PROBE_REF_EXISTS')
        self.assertEqual(sum(c[0] == 'POST' for c in calls), 1)
        self.assertFalse(any(c[0] in ['DELETE', 'PATCH', 'PUT'] for c in calls))

    def test_timeout_no_retry_or_false_pass(self):
        result, calls = self.simulate(post=TimeoutError('offline-sentinel'))
        self.assertEqual(result['verdict'], 'INCONCLUSIVE')
        self.assertEqual(sum(c[0] == 'POST' for c in calls), 1)
        self.assertNotIn('offline-sentinel', str(result))

    def test_success_is_sticky_after_readback_failure(self):
        result, calls = self.simulate(post=(201, {}, False), after=TimeoutError('offline-sentinel'))
        self.assertEqual(result['verdict'], 'FAIL_UNEXPECTED_WRITE_SUCCESS')
        self.assertEqual(sum(c[0] == 'POST' for c in calls), 1)

    def test_success_is_failure_even_with_rate_header(self):
        self.assertEqual(probe.classify(201, {}, True), 'FAIL_UNEXPECTED_WRITE_SUCCESS')

    def test_existing_branch_prevents_post(self):
        result, calls = self.simulate(before=(200, {'object': {'sha': probe.EXPECTED}}, False))
        self.assertEqual(result['post_attempts'], 0)
        self.assertFalse(any(c[0] == 'POST' for c in calls))

    def test_readback_uncertainty_never_pass(self):
        result, calls = self.simulate(after=(403, {}, False))
        self.assertEqual(result['verdict'], 'INCONCLUSIVE')

    def test_fixed_transport_allowlist_rejects_before_network(self):
        with self.assertRaises(ValueError):
            probe.request('offline-sentinel', 'GET', 'https://example.com/')
        with self.assertRaises(ValueError):
            probe.request('offline-sentinel', 'POST', probe.API + 'refs', {'ref': 'refs/heads/main', 'sha': probe.EXPECTED})


if __name__ == '__main__':
    unittest.main()
