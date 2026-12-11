"""CONTROL-only review probes; do not modify submitted or reconstructed source."""
import ast
import copy
import hashlib
import html
import importlib.util
import json
import os
from pathlib import Path
import subprocess
import sys
import unittest

OUT = Path(__file__).resolve().parent
SOURCE = OUT / 'reconstructed/scripts/bark_scorecard.py'
BASE = OUT / 'baseline/scripts/bark_scorecard.py'
ENV = dict(os.environ, PYTHONDONTWRITEBYTECODE='1', TMPDIR=str(OUT / 'tmp'))
COMMANDS = []


def load(name, path):
    spec = importlib.util.spec_from_file_location(name, path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


candidate = load('control_candidate', SOURCE)
baseline = load('control_baseline', BASE)


def fixture():
    return {'source': 'CONTROL independent synthetic fixture',
            'scope': 'local fixture only; not observed throughput',
            'retrieved_at': '2026-11-01T19:00:00Z', 'tasks': []}


def task(number='001', status='Implementing'):
    return {'id': number, 'issue_url': 'https://example.test/issues/' + number,
            'worker': 'fixture worker', 'model': 'fixture model', 'status': status}


def charge(source, amount):
    return {'kind': 'account-charge', 'currency': 'USD', 'source': source, 'amount': amount}


def cli(label, script, data, options=()):
    directory = OUT / 'logs/independent-cli' / label
    directory.mkdir(parents=True, exist_ok=False)
    path = directory / 'input.json'
    raw = (json.dumps(data, indent=2) + '\n').encode()
    path.write_bytes(raw)
    command = [sys.executable, '-B', str(script), str(path), *options]
    result = subprocess.run(command, cwd=OUT / 'reconstructed', env=ENV, capture_output=True)
    (directory / 'stdout.log').write_bytes(result.stdout)
    (directory / 'stderr.log').write_bytes(result.stderr)
    COMMANDS.append({'label': label, 'command': command, 'cwd': str(OUT / 'reconstructed'),
                     'exit_code': result.returncode, 'stdout': str(directory / 'stdout.log'),
                     'stderr': str(directory / 'stderr.log'),
                     'input_sha256': hashlib.sha256(raw).hexdigest(),
                     'input_unchanged': path.read_bytes() == raw,
                     'directory_members': sorted(p.name for p in directory.iterdir())})
    if path.read_bytes() != raw:
        raise AssertionError('CLI input mutated')
    return result


class IndependentReview(unittest.TestCase):
    def test_unchanged_measurement_functions(self):
        old, new = BASE.read_text(), SOURCE.read_text()
        segments = lambda source: {n.name: ast.get_source_segment(source, n)
                                   for n in ast.parse(source).body if isinstance(n, ast.FunctionDef)}
        a, b = segments(old), segments(new)
        for name in ['require', 'timestamp', 'seconds', 'measure']:
            self.assertEqual(a[name], b[name], name)

    def test_baseline_and_candidate_cli_modes(self):
        missing = fixture()
        missing['tasks'] = [task()]
        empty = fixture()
        sourced_zero = copy.deepcopy(missing)
        sourced_zero['tasks'][0]['costs'] = [charge('receipt-zero', '0')]
        for name, data in [('empty', empty), ('sourced-zero', sourced_zero), ('missing-cost', missing)]:
            old = cli(name + '-base', BASE, data)
            new = cli(name + '-candidate-default', SOURCE, data)
            explicit = cli(name + '-candidate-json', SOURCE, data, ['--format', 'json'])
            md = cli(name + '-candidate-markdown', SOURCE, data, ['--format', 'markdown'])
            self.assertEqual(old.returncode, new.returncode)
            self.assertEqual(new.returncode, explicit.returncode)
            self.assertEqual(old.stdout, new.stdout)
            self.assertEqual(new.stdout, explicit.stdout)
            self.assertEqual(md.returncode, 0, md.stderr.decode())
            if name == 'missing-cost':
                self.assertEqual(old.returncode, 1)
                for result in [old, new, explicit]:
                    self.assertIn(b'TypeError: Object of type Decimal is not JSON serializable', result.stderr)
                self.assertIn(b'Actual account cost (USD): unavailable', md.stdout)
            else:
                self.assertEqual(new.returncode, 0)
                self.assertEqual(json.loads(old.stdout), candidate.measure(data))

    def test_validation_equivalence(self):
        valid = fixture()
        merged = task(status='Merged & Verified')
        merged.update(merged_sha='a' * 40, post_merge_evidence='local-proof.log')
        valid['tasks'] = [merged]
        cases = []
        for field in ['source', 'scope', 'retrieved_at']:
            data = copy.deepcopy(valid)
            data.pop(field)
            cases.append(('missing-' + field, data))
        for field in ['merged_sha', 'post_merge_evidence']:
            data = copy.deepcopy(valid)
            data['tasks'][0].pop(field)
            cases.append(('missing-' + field, data))
        data = copy.deepcopy(valid)
        data['tasks'].append(copy.deepcopy(data['tasks'][0]))
        cases.append(('duplicate', data))
        for changes in [
            {'merged_sha': 'invalid'},
            {'reviews': [{'verdict': 'maybe'}]},
            {'assigned_at': '2026-11-01T18:00:00Z', 'merged_verified_at': '2026-11-01T17:00:00Z'},
            {'provider_usage': [{'source': '', 'tokens': 1}]},
            {'provider_usage': [{'source': 'receipt', 'tokens': True}]},
            {'costs': [dict(charge('receipt', '1'), kind='list-price-estimate')]},
            {'costs': [charge('', '1')]},
            {'costs': [charge('receipt', '-1')]},
            {'costs': [charge('receipt', 'NaN')]},
            {'costs': [charge('receipt', 'Infinity')]},
            {'costs': [dict(charge('receipt', '1'), currency='EUR')]},
            {'status': 'CONTROL Review', 'submitted_at': '2026-11-01T20:00:00Z'},
        ]:
            data = copy.deepcopy(valid)
            data['tasks'][0].update(changes)
            cases.append((repr(changes), data))
        outcomes = []
        for name, data in cases:
            results = []
            for fn in [baseline.measure, candidate.measure, candidate.markdown_report]:
                try:
                    fn(copy.deepcopy(data))
                    results.append('UNEXPECTED ACCEPTANCE')
                except Exception as error:
                    results.append(type(error).__name__ + ': ' + str(error))
            outcomes.append({'case': name, 'results': results})
            self.assertEqual(results[0], results[1], name)
            self.assertEqual(results[0], results[2], name)
            self.assertNotEqual(results[0], 'UNEXPECTED ACCEPTANCE', name)
        (OUT / 'logs/validation-equivalence.json').write_text(json.dumps(outcomes, indent=2) + '\n')

    def test_metrics_and_missing_data(self):
        data = fixture()
        a = task('001', 'Merged & Verified')
        a.update(merged_sha='a' * 40, post_merge_evidence='proof.log',
                 assigned_at='2026-11-01T17:00:00Z', merged_verified_at='2026-11-01T18:00:00Z',
                 reviews=[{'verdict': 'accepted', 'started_at': '2026-11-01T17:50:00Z',
                           'finished_at': '2026-11-01T18:00:00Z'}],
                 provider_usage=[{'source': 'usage-receipt', 'tokens': 12}],
                 costs=[charge('receipt-A', '0.1'), charge('receipt-B', '0.2')])
        b = task('002', 'CONTROL Review')
        b.update(submitted_at='2026-11-01T18:30:00Z', reviews=[{'verdict': 'pending'}])
        c = task('003', 'Blocked')
        c.update(worker='no-samples worker')
        data['tasks'] = [a, b, c, task('004', 'Awaiting Owner Decision')]
        original = copy.deepcopy(data)
        result = candidate.measure(data)
        self.assertEqual(result, baseline.measure(data))
        for field, value in {'accepted_tasks': 1, 'mean_assignment_to_verified_seconds': 3600,
                             'lead_time_samples': 1, 'mean_review_seconds': 600, 'review_samples': 1,
                             'first_pass_acceptance': 1, 'first_pass_samples': 1,
                             'max_queue_age_seconds': 1800, 'queue_age_samples': 1}.items():
            self.assertEqual(result[field], value, field)
        rendered = html.unescape(candidate.markdown_report(data))
        for expected in ['Actual account cost (USD): 0.3; sourced charge samples: 2',
                         'Provider tokens: 12; usage samples: 1',
                         'Actual account cost (USD): unavailable; sourced charge samples: 0',
                         'Recorded reasons: not supplied', 'Decision description: not supplied',
                         'Additional supplied owner decisions: not supplied',
                         'does not prove a process is currently running',
                         'fixture data does not establish operational throughput']:
            self.assertIn(expected, rendered)
        self.assertEqual(original, data)

    def test_supplied_text_is_inert_and_single_line(self):
        hostile = '[click](https://evil.test) <img src=x onerror=alert(1)>\n## FORGED\r\n|x| `code` &lt;b&gt;\x00\x1b\u202e\u2028\u2029'
        data = fixture()
        data.update(source=hostile, scope=hostile, owner_decisions=[hostile])
        states = ['Merged & Verified', 'Implementing', 'Blocked', 'Ready for CONTROL',
                  'CONTROL Review', 'Awaiting Owner Decision', hostile]
        for number, state in enumerate(states):
            a = task(str(number) + hostile, state)
            a.update(title=hostile, issue_url=str(number) + hostile, worker=hostile, model=hostile,
                     merged_sha='a' * 40, post_merge_evidence=hostile,
                     acceptance_evidence={'nested': hostile}, blockers=[hostile],
                     decision_description=hostile, reviews=[{'verdict': 'pending', 'note': hostile}],
                     provider_usage=[{'source': hostile, 'tokens': 0}], costs=[charge(hostile, '0')])
            data['tasks'].append(a)
        original = copy.deepcopy(data)
        report = candidate.markdown_report(data)
        (OUT / 'logs/inert-hostile.md').write_text(report)
        for forbidden in ['<', '>', '[click]', '|x|', '`code`', '\r', '\x00', '\x1b', '\u202e', '\u2028', '\u2029', '\n## FORGED']:
            self.assertNotIn(forbidden, report)
        self.assertIn('[click](https://evil.test) <img src=x onerror=alert(1)>\\n## FORGED\\r\\n', html.unescape(report))
        self.assertEqual(original, data)
        self.assertEqual(sum(line.startswith('# ') for line in report.splitlines()), 1)
        self.assertEqual(sum(line.startswith('## ') for line in report.splitlines()), 8)

    def test_deterministic_charge_source_order_across_task_permutation(self):
        forward = json.loads((OUT / 'logs/ordering-forward.json').read_text())
        reverse = json.loads((OUT / 'logs/ordering-reverse.json').read_text())
        self.assertEqual(candidate.markdown_report(forward), candidate.markdown_report(reverse),
                         'Same two tasks/charges render their charge sources in different orders; see ordering-permutation.diff')


if __name__ == '__main__':
    suite = unittest.defaultTestLoader.loadTestsFromTestCase(IndependentReview)
    result = unittest.TextTestRunner(verbosity=2).run(suite)
    (OUT / 'INDEPENDENT-CLI-RUNS.json').write_text(json.dumps(COMMANDS, indent=2) + '\n')
    sys.exit(0 if result.wasSuccessful() else 1)
