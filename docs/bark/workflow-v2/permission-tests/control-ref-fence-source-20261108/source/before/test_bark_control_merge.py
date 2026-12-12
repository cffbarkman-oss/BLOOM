"""Offline typed merge negative controls; no credential or network access."""
import base64
import copy
import datetime
import io
import json
from pathlib import Path
import sys
import tempfile
import unittest
import urllib.error
from unittest import mock
from contextlib import redirect_stdout, redirect_stderr

# These imports resolve relative to the checkout in both native and Linux CI.
# Preload shared modules before the unchanged owner-local merge entrypoint adds
# its production scripts path. Test qualification remains wholly synthetic.
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts'))
import bark_control_app
import bark_control_publish
import bark_handoff
import bark_control_merge as m


def synthetic_publication(s):
    """Minimal inert ordinary schema; no real operation or acceptance fixture."""
    p = {'version': 1, 'operation_id': s['publication_operation'],
         'parent_branch': s['base_branch'], 'parent_sha': s['base_sha'],
         'base_branch': s['base_branch'], 'base_sha': s['base_sha'],
         'head_branch': s['head_branch'], 'title': 'Synthetic ordinary publication',
         'body': 'Unit-test-only source binding; no owner approval or live qualification.',
         'message': 'Exercise an inert ordinary publication schema.',
         'files': [{'path': 'docs/synthetic-merge-fixture.txt', 'mode': '100644',
                    'before_sha': None, 'content_base64': base64.b64encode(b'SYNTHETIC ONLY\n').decode()}],
         'acceptance_sha256': '0' * 64}
    a = {'version': 1, 'status': 'ACCEPTED_FOR_DRAFT_PUBLICATION',
         'operation_id': p['operation_id'], 'parent_sha': p['parent_sha'],
         'base_branch': p['base_branch'], 'base_sha': p['base_sha'],
         'files_sha256': m.digest(m.canonical(p['files'])),
         'title': p['title'], 'body': p['body'], 'message': p['message'],
         'technical_review': 'PASS', 'tests': 'PASS', 'risk': 'LOW',
         'evidence': ['SYNTHETIC_ONLY_NOT_QUALIFICATION']}
    acceptance_raw = m.canonical(a)
    p['acceptance_sha256'] = m.digest(acceptance_raw)
    return m.canonical(p), acceptance_raw


def spec():
    return {'version': 1, 'operation_id': 'synthetic-merge-tests-20261106', 'repository': m.app.REPO,
            'pr_number': 21, 'head_sha': 'd5f776c7f1b0eb38f5bc463eaac33ad696653c83',
            'base_sha': '7958678b1bd5905d3903e386f48093f5688a86e6',
            'tree_sha': 'f51e2e6a1c1d797ef31c396280745d98026b538f', 'main_sha': 'a1eb2d0dbc6944dc354e11ae6f0d1438ecc1097f',
            'base_branch': m.BRANCH, 'head_branch': 'control/deepseek-fixture-baseline-20261106',
            'human_review_id': 5806817888, 'check_ids': [128053557322, 128053556950, 128053555605, 128053533166, 128053532628, 128053532148],
            'publication_operation': 'deepseek-fixture-baseline-20261106', 'publication_kind': 'ordinary-single-parent',
            'commit_title': 'Synthetic offline integration boundary', 'commit_message': 'Synthetic tests only; no merge or activation.'}


def app_config():
    return {'version': 1, 'app_id': m.APP_ID, 'client_id': 'SYNTHETIC_CLIENT_1234',
            'slug': m.BOT.removesuffix('[bot]'), 'installation_id': m.INSTALLATION_ID,
            'repository': m.app.REPO, 'repository_id': m.app.REPO_ID, 'permissions': m.app.PERMISSIONS}


def hold(s):
    now = datetime.datetime.now(datetime.timezone.utc)
    return {'operation_id': s['operation_id'], 'repository': m.app.REPO, 'branch': m.BRANCH,
            'head': s['head_sha'], 'base': s['base_sha'],
            'owner_gate': 'EXPLICIT_FINAL_TTY_PHRASE_ALSO_CONFIRMS_PROSPECTIVE_HOLD',
            'owner_phrase': 'MERGE PR21', 'valid_from': (now-datetime.timedelta(minutes=1)).isoformat(),
            'admission_expires': (now+datetime.timedelta(minutes=30)).isoformat(),
            'trust_model': 'TRUSTED_OWNER_WRITER_EXCLUSION_NOT_SERVER_ATOMICITY',
            'release_rule': 'EXPLICIT_OPERATOR_RELEASE_AFTER_POSTMERGE_OR_RECONCILIATION',
            'unresolved_routes': [], 'known_writer_routes': [
                {'route': route, 'held': True, 'evidence': 'synthetic-only', 'qualification': 'SYNTHETIC_NOT_LIVE'}
                for route in sorted(m.ROUTES)]}


def pr(s, merged=False):
    repo = {'id': m.app.REPO_ID, 'full_name': m.app.REPO}
    return {'number': s['pr_number'], 'user': {'login': m.BOT},
            'head': {'sha': s['head_sha'], 'ref': s['head_branch'], 'repo': repo},
            'base': {'sha': s['base_sha'], 'ref': m.BRANCH, 'repo': copy.deepcopy(repo)},
            'merged': merged, 'draft': False, 'state': 'closed' if merged else 'open',
            'mergeable': True, 'mergeable_state': 'clean', 'merged_by': {'login': m.BOT}}


class FakeClient:
    def __init__(self):
        self.spec = spec(); self.path = m.paths(self.spec); self.write_attempted = False
        self.calls = []; self.merge_sha = 'f'*40; self.allow_commit = None; self.override = {}

    def merged_commit(self, sha):
        m.app.require(type(sha) is str and len(sha) == 40 and set(sha) <= set('0123456789abcdef'), 'Bad merge SHA')
        self.allow_commit = sha

    def call(self, method, path, body=None):
        self.calls.append((method, path))
        s, p = self.spec, self.path
        if method == 'PUT':
            m.app.require(path == p['merge'] and body == m.payload(s) and not self.write_attempted, 'Wrong/duplicate PUT')
            self.write_attempted = True
            return copy.deepcopy(self.override.get('put', {'merged': True, 'sha': self.merge_sha}))
        if path == p['pr']:
            return copy.deepcopy(self.override.get('merged_pr' if self.write_attempted else 'pr', pr(s, self.write_attempted)))
        if path == p['ref']:
            return {'object': {'sha': self.override.get('final_ref', self.merge_sha) if self.write_attempted else self.override.get('base', s['base_sha'])}}
        if path == p['main']:
            return {'object': {'sha': self.override.get('main', s['main_sha'])}}
        if path == p['head']:
            return copy.deepcopy(self.override.get('head', {'sha': s['head_sha'], 'tree': {'sha': s['tree_sha']}}))
        if path == p['reviews']:
            return copy.deepcopy(self.override.get('reviews', [{'id': s['human_review_id'], 'state': 'APPROVED',
                'commit_id': s['head_sha'], 'user': {'login': 'cffbarkman-oss', 'id': 312189392}}]))
        if path == p['checks']:
            return copy.deepcopy(self.override.get('checks', {'total_count': 6, 'check_runs': [
                {'id': i, 'name': list(sorted(m.NAMES))[n//2], 'head_sha': s['head_sha'], 'status': 'completed',
                 'conclusion': 'success', 'app': {'slug': 'github-actions'}} for n, i in enumerate(s['check_ids'])]}))
        if path == p['open_prs']:
            return copy.deepcopy(self.override.get('open_prs', []))
        if path == m.PREFIX+'/git/commits/'+self.merge_sha:
            m.app.require(self.allow_commit == self.merge_sha, 'Unbound object read')
            return copy.deepcopy(self.override.get('commit', {'sha': self.merge_sha, 'tree': {'sha': s['tree_sha']},
                'parents': [{'sha': s['base_sha']}, {'sha': s['head_sha']}]}))
        raise AssertionError('Unexpected synthetic route')


class TypedMergeTests(unittest.TestCase):
    def run_merge(self, client=None):
        c = FakeClient() if client is None else client
        rows = []
        result = m.merge_once(c, lambda kind, data: rows.append((kind, data)), hold(c.spec), owner_authorized=True)
        return c, rows, result

    def test_matching_and_missing_optional_summary_follow_all_proofs(self):
        for present in [True, False]:
            c = FakeClient(); p = pr(c.spec, True)
            if present: p['merge_commit_sha'] = c.merge_sha
            c.override['merged_pr'] = p
            c, rows, result = self.run_merge(c)
            self.assertEqual([x[0] for x in rows], ['STARTED', 'PUT-RESULT', 'COMPLETE'])
            self.assertEqual(sum(x[0] == 'PUT' for x in c.calls), 1)
            self.assertFalse(result['writer_hold_released']); self.assertFalse(result['V2_active'])
            self.assertNotIn('task_status', result)
            self.assertEqual(c.calls[-1], ('GET', c.path['main']))

    def test_present_null_false_empty_or_conflicting_summary_rejected(self):
        for value in [None, False, '', 'a'*40, 1, {}]:
            c = FakeClient(); p = pr(c.spec, True); p['merge_commit_sha'] = value; c.override['merged_pr'] = p
            with self.subTest(value=value), self.assertRaises(m.app.BoundaryError): self.run_merge(c)
            self.assertTrue(c.write_attempted)

    def test_wrong_postmerge_sha_tree_or_ordered_parents_rejected(self):
        for field, value in [('sha', 'a'*40), ('tree', {'sha': 'a'*40}), ('parents', []),
                             ('parents', [{'sha': spec()['head_sha']}, {'sha': spec()['base_sha']}])]:
            c = FakeClient(); commit = {'sha': c.merge_sha, 'tree': {'sha': c.spec['tree_sha']},
                'parents': [{'sha': c.spec['base_sha']}, {'sha': c.spec['head_sha']}]}; commit[field] = value; c.override['commit'] = commit
            with self.subTest(field=field), self.assertRaises(m.app.BoundaryError): self.run_merge(c)

    def test_invalid_put_result_never_becomes_commit_identity(self):
        for data in [{'merged': False}, {'merged': True, 'sha': None}, {'merged': True, 'sha': '../x'}]:
            c = FakeClient(); c.override['put'] = data
            with self.subTest(data=data), self.assertRaises(m.app.BoundaryError): self.run_merge(c)
            self.assertIsNone(c.allow_commit)

    def test_changed_base_main_head_review_or_check_blocks_before_put(self):
        for key, value in [('base', 'a'*40), ('main', 'a'*40), ('head', {'sha': 'a'*40}),
                           ('reviews', []), ('checks', {'total_count': 0, 'check_runs': []}),
                           ('open_prs', [{'base': {'ref': m.BRANCH}, 'auto_merge': {'enabled': True}}])]:
            c = FakeClient(); c.override[key] = value
            with self.subTest(key=key), self.assertRaises(m.app.BoundaryError): self.run_merge(c)
            self.assertFalse(c.write_attempted)

    def test_later_change_request_or_foreign_approval_blocks(self):
        c = FakeClient(); approval = c.call('GET', c.path['reviews'])[0]
        for change in [{'id': approval['id']+1, 'state': 'CHANGES_REQUESTED', 'user': {'login': 'other'}},
                       {**approval, 'id': approval['id']+1, 'state': 'DISMISSED'}]:
            c = FakeClient(); c.override['reviews'] = [approval, change]
            with self.assertRaises(m.app.BoundaryError): self.run_merge(c)
            self.assertFalse(c.write_attempted)

    def test_stale_wrong_or_incomplete_hold_and_missing_owner_gate_block(self):
        s = spec(); good = hold(s)
        for update in [{'base': 'a'*40}, {'known_writer_routes': []}, {'unresolved_routes': ['unknown']},
                       {'admission_expires': '2000-01-01T00:00:00+00:00'}, {'owner_gate': 'ASSUMED_OWNER_PAUSE'}]:
            with self.subTest(update=update), self.assertRaises(m.app.BoundaryError): m.writer_hold(s, {**good, **update})
        c = FakeClient()
        with self.assertRaises(m.app.BoundaryError): m.merge_once(c, lambda *_: None, good)
        self.assertFalse(c.calls)

    def test_failure_to_save_started_prevents_put(self):
        c = FakeClient()
        def record(*_): raise OSError('synthetic fsync failure')
        with self.assertRaises(OSError): m.merge_once(c, record, hold(c.spec), owner_authorized=True)
        self.assertFalse(c.write_attempted)

    def test_base_race_is_postcondition_detection_not_server_fence(self):
        c = FakeClient(); c.override['commit'] = {'sha': c.merge_sha, 'tree': {'sha': c.spec['tree_sha']},
            'parents': [{'sha': 'a'*40}, {'sha': c.spec['head_sha']}]}
        with self.assertRaises(m.app.BoundaryError): self.run_merge(c)
        self.assertTrue(c.write_attempted)
        self.assertEqual(sum(x[0] == 'PUT' for x in c.calls), 1)

    def test_closed_attribution_and_final_ref_are_required(self):
        for kind in ['actor', 'draft', 'head', 'ref']:
            c = FakeClient(); p = pr(c.spec, True)
            if kind == 'actor': p['merged_by'] = {'login': 'other'}
            elif kind == 'draft': p['draft'] = True
            elif kind == 'head': p['head']['sha'] = 'a'*40
            else: c.override['final_ref'] = 'a'*40
            c.override['merged_pr'] = p
            with self.subTest(kind=kind), self.assertRaises(m.app.BoundaryError): self.run_merge(c)

    def test_strict_intent_and_json_reject_unknown_types_old_prs_and_targets(self):
        for update in [{'pr_number': 20}, {'pr_number': True}, {'base_branch': 'main'}, {'repository': 'other/repo'},
                       {'publication_kind': 'recovery'}, {'head_branch': 'other'}, {'extra': 1}, {'head_sha': 'x'}]:
            with self.subTest(update=update), self.assertRaises(m.app.BoundaryError): m.intent({**spec(), **update})
        for raw in [b'{"x":1,"x":2}', b'{"x":NaN}']:
            with self.assertRaises(m.app.BoundaryError): m.strict_json(raw)

    def test_every_premerge_identity_axis_blocks_before_put(self):
        for field in ['number', 'author', 'head', 'head_ref', 'base_ref', 'repo_id', 'draft', 'merged', 'state', 'readiness']:
            c = FakeClient(); p = pr(c.spec)
            if field == 'number': p['number'] += 1
            elif field == 'author': p['user']['login'] = 'other'
            elif field == 'head': p['head']['sha'] = 'a'*40
            elif field == 'head_ref': p['head']['ref'] = 'other'
            elif field == 'base_ref': p['base']['ref'] = 'main'
            elif field == 'repo_id': p['head']['repo']['id'] += 1
            elif field == 'draft': p['draft'] = True
            elif field == 'merged': p['merged'] = True
            elif field == 'state': p['state'] = 'closed'
            else: p['mergeable'] = None
            c.override['pr'] = p
            with self.subTest(field=field), self.assertRaises(m.app.BoundaryError): self.run_merge(c)
            self.assertFalse(c.write_attempted)

    def test_exact_review_id_actor_id_commit_and_latest_state_required(self):
        good = FakeClient().call('GET', m.paths(spec())['reviews'])[0]
        for change in [{'id': good['id']-1}, {'user': {'login': 'cffbarkman-oss', 'id': 1}},
                       {'commit_id': 'a'*40}, {'state': 'DISMISSED'}, {'state': 'PENDING'}]:
            c = FakeClient(); c.override['reviews'] = [{**good, **change}]
            with self.subTest(change=change), self.assertRaises(m.app.BoundaryError): self.run_merge(c)
            self.assertFalse(c.write_attempted)

    def test_failed_spoofed_pending_stale_extra_or_missing_check_rejected(self):
        good = FakeClient().call('GET', m.paths(spec())['checks'])
        for change in ['pending', 'failure', 'spoofed', 'stale', 'extra', 'missing']:
            checks = copy.deepcopy(good)
            if change == 'pending': checks['check_runs'][0]['status'] = 'in_progress'
            elif change == 'failure': checks['check_runs'][0]['conclusion'] = 'failure'
            elif change == 'spoofed': checks['check_runs'][0]['app']['slug'] = 'other'
            elif change == 'stale': checks['check_runs'][0]['head_sha'] = 'a'*40
            elif change == 'extra': checks['check_runs'].append(copy.deepcopy(checks['check_runs'][0])); checks['total_count'] += 1
            else: checks['check_runs'].pop(); checks['total_count'] -= 1
            c = FakeClient(); c.override['checks'] = checks
            with self.subTest(change=change), self.assertRaises(m.app.BoundaryError): self.run_merge(c)
            self.assertFalse(c.write_attempted)

    def test_final_pr_read_change_blocks_before_put(self):
        c = FakeClient(); original = c.call; seen = 0
        def call(method, path, body=None):
            nonlocal seen
            value = original(method, path, body)
            if path == c.path['pr']:
                seen += 1
                if seen == 2: value['head']['sha'] = 'a'*40
            return value
        c.call = call
        with self.assertRaises(m.app.BoundaryError): self.run_merge(c)
        self.assertFalse(c.write_attempted)

    def test_raw_put_extra_fields_and_sensitive_intent_are_never_recorded(self):
        c = FakeClient(); c.override['put'] = {'merged': True, 'sha': c.merge_sha, 'unexpected': 'DUMMY_DO_NOT_LOG'}
        _, rows, _ = self.run_merge(c)
        self.assertNotIn('DUMMY_DO_NOT_LOG', json.dumps(rows))
        self.assertEqual(set(rows[1][1]), {'merged', 'sha', 'raw_response_recorded'})
        value = spec(); value['commit_message'] = 'ghp_' + 'A'*36
        with self.assertRaises(m.app.BoundaryError): m.intent(value)


class OrdinaryPublicationTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(); self.addCleanup(self.temp.cleanup)
        self.state = Path(self.temp.name).resolve(); self.state.chmod(0o700); self.s = spec()
        for n in ['requests', 'acceptance', 'publications', 'merge-requests', 'merge-qualifications', 'merge-holds', 'merge-attempts']:
            (self.state/n).mkdir(mode=0o700)
        (self.state/'merge-attempts/21').mkdir(mode=0o700)
        self.request_raw, acceptance_raw = synthetic_publication(self.s)
        self.p = json.loads(self.request_raw); op = self.p['operation_id']
        m.app.private_create(self.state/'requests'/(op+'.json'), self.request_raw)
        m.app.private_create(self.state/'acceptance'/(self.p['acceptance_sha256']+'.json'), acceptance_raw)
        started = {'operation_id': op, 'request_sha256': m.digest(self.request_raw), 'scope': 'DRAFT_PUBLICATION_ONLY',
                   'publisher_sha256': m.digest(Path(m.publication.__file__).read_bytes()),
                   'helper_sha256': m.digest(Path(m.app.__file__).read_bytes()),
                   'handoff_sha256': m.digest(Path(m.publication.handoff.__file__).read_bytes())}
        self.start_raw = m.canonical(started)
        self.complete = {'operation_id': op, 'commit': self.s['head_sha'], 'source_parent_commit': self.s['base_sha'],
            'commit_attribution': 'APP_AUTHOR_GITHUB_VERIFIED_SERVICE_COMMITTER', 'pr_url': 'https://github.com/'+m.app.REPO+'/pull/21',
            'pr_number': 21, 'draft': True, 'merged': False, 'human_review_eligibility_tested': False,
            'CI_status': 'NOT_QUALIFIED_BY_PUBLICATION', 'V2_active': False}
        self.complete_raw = m.canonical(self.complete)
        m.app.private_create(self.state/'publications'/(op+'.STARTED.json'), self.start_raw)
        m.app.private_create(self.state/'publications'/(op+'.COMPLETE.json'), self.complete_raw)
        raw = m.canonical(self.s); hraw = m.canonical(hold(self.s))
        config_raw = m.canonical(app_config())
        m.app.private_create(self.state/'app.json', config_raw)
        self.q = {'version': 1, 'verdict': 'ACCEPT_EXACT_ORDINARY_PUBLICATION_INTEGRATION_MERGE',
            'request_sha256': m.digest(raw), 'source_hashes': m.source_hashes(), 'CONTROL_review': 'PASS', 'security_review': 'PASS',
            'negative_controls': 'PASS', 'evidence': ['SYNTHETIC_ONLY_NOT_QUALIFICATION'],
            'publication_request_sha256': m.digest(self.request_raw), 'publication_started_sha256': m.digest(self.start_raw),
            'publication_complete_sha256': m.digest(self.complete_raw), 'writer_hold_sha256': m.digest(hraw),
            'app_config_sha256': m.digest(config_raw)}
        self.write('merge-requests', self.s['operation_id'], raw)
        self.write('merge-qualifications', self.s['operation_id'], m.canonical(self.q))
        self.write('merge-holds', self.s['operation_id'], hraw)

    def write(self, folder, op, raw):
        path = self.state/folder/(op+'.json')
        if path.exists(): path.unlink()  # synthetic temp fixtures only, never real records
        m.app.private_create(path, raw)

    def load(self, **kwargs):
        with mock.patch.object(m.app, 'require_qualified_setup'), mock.patch.object(m.publication, 'qualified_extension'):
            return m.load_qualified(self.state, self.s['operation_id'], **kwargs)

    def test_actual_ordinary_schema_qualifies_without_recovery_field_or_credentials(self):
        reads = []
        real = m.app.private_read
        def read(path, **kw): reads.append(str(path)); return real(path, **kw)
        with mock.patch.object(m.app, 'private_read', side_effect=read), mock.patch.object(m.app, 'hidden') as hidden:
            s, _, _, _ = self.load()
        self.assertEqual(s, self.s); hidden.assert_not_called()
        self.assertFalse(any('/credentials/' in p for p in reads))
        self.assertNotIn('acknowledged_blob_POSTs_replayed', self.complete)

    def test_recovery_only_field_is_rejected_even_with_rebound_synthetic_hash(self):
        value = {**self.complete, 'acknowledged_blob_POSTs_replayed': False}; raw = m.canonical(value)
        self.write('publications', self.p['operation_id']+'.COMPLETE', raw)
        q = {**self.q, 'publication_complete_sha256': m.digest(raw)}
        with self.assertRaises(m.app.BoundaryError): m.validate_ordinary_publication(self.state, self.s, q)

    def test_changed_publication_marker_or_source_or_qualification_fails(self):
        for key in ['publication_request_sha256', 'publication_started_sha256', 'publication_complete_sha256', 'writer_hold_sha256']:
            q = {**self.q, key: '0'*64}; self.write('merge-qualifications', self.s['operation_id'], m.canonical(q))
            with self.subTest(key=key), self.assertRaises(m.app.BoundaryError): self.load()
        q = copy.deepcopy(self.q); q['source_hashes']['merge'] = '0'*64
        self.write('merge-qualifications', self.s['operation_id'], m.canonical(q))
        with self.assertRaises(m.app.BoundaryError): self.load()

    def test_admitted_pr_blocks_renaming_and_only_exact_postauth_admission_allowed(self):
        folder = self.state/'merge-attempts/21'; marker = folder/(self.s['operation_id']+'.ADMITTED.json')
        m.app.private_create(marker, b'{}')
        with self.assertRaises(m.app.BoundaryError): self.load()
        self.load(existing_admission_sha256=m.digest(b'{}'))
        with self.assertRaises(m.app.BoundaryError): self.load(existing_admission_sha256='0'*64)
        m.app.private_create(folder/'another-operation.FAILURE.json', b'{}')
        with self.assertRaises(m.app.BoundaryError): self.load(existing_admission_sha256=m.digest(b'{}'))

    def test_otherwise_valid_different_operation_cannot_bypass_same_pr_fence(self):
        m.app.private_create(self.state/'merge-attempts/21/old-operation.ADMITTED.json', b'{}')
        new = {**self.s, 'operation_id': 'synthetic-other-operation-20261106'}
        q = {**self.q, 'request_sha256': m.digest(m.canonical(new))}
        self.write('merge-requests', new['operation_id'], m.canonical(new))
        self.write('merge-qualifications', new['operation_id'], m.canonical(q))
        h = hold(new); q['writer_hold_sha256'] = m.digest(m.canonical(h))
        self.write('merge-qualifications', new['operation_id'], m.canonical(q))
        self.write('merge-holds', new['operation_id'], m.canonical(h))
        with mock.patch.object(m.app, 'require_qualified_setup'), mock.patch.object(m.publication, 'qualified_extension'), self.assertRaises(m.app.BoundaryError):
            m.load_qualified(self.state, new['operation_id'])

    def test_alternate_same_scope_app_rejected_even_if_hash_is_rebound(self):
        value = {**app_config(), 'slug': 'bark-control-other', 'app_id': m.APP_ID+1}
        raw = m.canonical(value); (self.state/'app.json').unlink(); m.app.private_create(self.state/'app.json', raw)
        q = {**self.q, 'app_config_sha256': m.digest(raw)}
        self.write('merge-qualifications', self.s['operation_id'], m.canonical(q))
        with self.assertRaises(m.app.BoundaryError): self.load()

    def driver(self, *, phrase='MERGE PR21', tty=True, after_auth=None, input_change=None):
        class TTY(io.StringIO):
            def isatty(self): return tty
        output, errors = TTY(), TTY(); clients = []
        def auth(client, cfg, blob, password):
            clients.append(client); client.token = 'DUMMY_TOKEN_NEVER_LOG'
            if after_auth: after_auth()
        def entered(_):
            if input_change: input_change()
            return phrase
        stack = [mock.patch.object(m.app, 'STATE', self.state), mock.patch.object(m.app, 'require_qualified_setup'),
                 mock.patch.object(m.publication, 'qualified_extension'), mock.patch.object(m.sys, 'argv', ['tool', 'merge', self.s['operation_id']]),
                 mock.patch.object(m.sys, 'stdin', TTY()), redirect_stdout(output), redirect_stderr(errors),
                 mock.patch('builtins.input', side_effect=entered), mock.patch.object(m.app, 'hidden', return_value='DUMMY_PASSWORD_NEVER_LOG'),
                 mock.patch.object(m.MergeClient, 'authenticate', auth), mock.patch.object(m, 'preflight', side_effect=m.app.BoundaryError('DUMMY_EXCEPTION_NEVER_LOG'))]
        from contextlib import ExitStack
        with ExitStack() as active:
            handles = [active.enter_context(x) for x in stack]
            with self.assertRaises(m.app.BoundaryError): m.main()
        self.assertNotIn('DUMMY_PASSWORD_NEVER_LOG', output.getvalue()+errors.getvalue())
        self.assertNotIn('DUMMY_EXCEPTION_NEVER_LOG', output.getvalue()+errors.getvalue())
        self.assertNotIn('DUMMY_TOKEN_NEVER_LOG', output.getvalue()+errors.getvalue())
        self.last_preflight_mock = handles[10]
        return handles[7], handles[8], clients

    def make_dummy_ciphertext(self):
        (self.state/'credentials').mkdir(mode=0o700)
        m.app.private_create(self.state/'credentials/app-key.pkcs8.pem', b'DUMMY_CIPHERTEXT_NOT_A_KEY')

    def test_main_wrong_phrase_non_tty_or_metadata_failure_never_asks_secret(self):
        entered, hidden, _ = self.driver(tty=False); entered.assert_not_called(); hidden.assert_not_called()
        _, hidden, _ = self.driver(phrase='MERGE PR20'); hidden.assert_not_called()
        q = {**self.q, 'request_sha256': '0'*64}
        self.write('merge-qualifications', self.s['operation_id'], m.canonical(q))
        entered, hidden, _ = self.driver(); entered.assert_not_called(); hidden.assert_not_called()
        self.assertFalse(list((self.state/'merge-attempts/21').iterdir()))

    def test_main_rechecks_after_phrase_before_secret(self):
        def change():
            self.write('merge-qualifications', self.s['operation_id'], m.canonical({**self.q, 'request_sha256': '0'*64}))
        _, hidden, _ = self.driver(input_change=change); hidden.assert_not_called()
        self.assertFalse(list((self.state/'merge-attempts/21').iterdir()))

    def test_main_authenticated_failure_durable_sanitized_and_not_retriable(self):
        self.make_dummy_ciphertext()
        _, hidden, clients = self.driver(); hidden.assert_called_once()
        folder = self.state/'merge-attempts/21'
        self.assertTrue((folder/(self.s['operation_id']+'.ADMITTED.json')).exists())
        failure = json.loads((folder/(self.s['operation_id']+'.FAILURE.json')).read_text())
        self.assertFalse(failure['merge_put_attempted']); self.assertFalse(failure['automatic_retry_allowed'])
        self.assertIsNone(clients[0].token)
        _, hidden, _ = self.driver(); hidden.assert_not_called()

    def test_main_postauth_metadata_change_fails_before_preflight(self):
        self.make_dummy_ciphertext()
        def change():
            self.write('merge-holds', self.s['operation_id'], m.canonical({'changed': True}))
        _, hidden, clients = self.driver(after_auth=change); hidden.assert_called_once()
        self.last_preflight_mock.assert_not_called()
        self.assertFalse(clients[0].write_attempted)
        self.assertFalse(any('STARTED' in p.name for p in (self.state/'merge-attempts/21').iterdir()))


class TransportTests(unittest.TestCase):
    def client(self):
        c = m.MergeClient(spec()); c.token = 'DUMMY_ONLY_TEST_TOKEN'; return c

    def test_forbidden_methods_paths_payloads_and_unbound_object_reads_never_open_network(self):
        c = self.client()
        with mock.patch.object(c.auth.opener, 'open') as opening:
            for method, path, body in [('POST', c.path['pr']+'/reviews', {'event':'APPROVE'}),
                ('DELETE', m.PREFIX+'/git/refs/heads/main', None), ('PUT', c.path['merge'], {}),
                ('GET', m.PREFIX+'/git/commits/'+'a'*40, None), ('POST', m.PREFIX+'/releases', {})]:
                with self.subTest(path=path), self.assertRaises(m.app.BoundaryError): c.call(method, path, body)
            opening.assert_not_called()
        with self.assertRaises(m.app.BoundaryError): c.merged_commit('a'*40)

    def test_uncertain_put_is_attempted_once_without_retry(self):
        c = self.client()
        with mock.patch.object(c.auth.opener, 'open', side_effect=OSError('DUMMY_ONLY_NETWORK_ERROR')) as opening:
            with self.assertRaises(OSError): c.call('PUT', c.path['merge'], m.payload(c.spec))
            self.assertTrue(c.write_attempted)
            with self.assertRaises(m.app.BoundaryError): c.call('PUT', c.path['merge'], m.payload(c.spec))
            self.assertEqual(opening.call_count, 1)

    def test_pagination_oversize_and_duplicate_json_responses_are_rejected(self):
        for headers, raw in [({'Link':'x; rel="next"'}, b'{}'), ({}, b'x'*(m.LIMIT+1)), ({}, b'{"x":1,"x":2}')]:
            c = self.client(); response = mock.MagicMock(); response.__enter__.return_value = response
            response.headers = headers; response.read.return_value = raw
            with mock.patch.object(c.auth.opener, 'open', return_value=response), self.assertRaises(m.app.BoundaryError):
                c.call('GET', c.path['pr'])

    def test_only_matching_successful_put_can_add_dynamic_commit_read(self):
        c = self.client(); response = mock.MagicMock(); response.__enter__.return_value = response; response.headers = {}
        response.read.return_value = m.canonical({'merged': True, 'sha': 'f'*40})
        with mock.patch.object(c.auth.opener, 'open', return_value=response): c.call('PUT', c.path['merge'], m.payload(c.spec))
        with self.assertRaises(m.app.BoundaryError): c.merged_commit('a'*40)
        c.merged_commit('f'*40)
        self.assertIn(m.PREFIX+'/git/commits/'+'f'*40, c.reads)

    def test_authentication_rejects_other_app_before_any_put(self):
        c = self.client()
        result = {'main_read_sha': c.spec['main_sha'], 'app_id': m.APP_ID, 'installation_id': m.INSTALLATION_ID,
                  'app_slug': 'bark-control-other'}
        with mock.patch.object(m.app, 'verify_access', return_value=result), self.assertRaises(m.app.BoundaryError):
            c.authenticate(app_config(), b'DUMMY_NOT_A_KEY', b'DUMMY_NOT_A_PASSWORD')
        self.assertFalse(c.write_attempted)

    def test_http_and_redirect_failures_do_not_log_private_exception_text(self):
        c = self.client(); error = urllib.error.HTTPError('https://api.github.com', 403, 'DUMMY_PRIVATE_REASON', {}, None)
        with mock.patch.object(c.auth.opener, 'open', side_effect=error), self.assertRaises(m.app.BoundaryError) as caught:
            c.call('GET', c.path['pr'])
        self.assertEqual(c.last_http_status, 403); self.assertNotIn('DUMMY_PRIVATE_REASON', str(caught.exception))
        with self.assertRaises(m.app.BoundaryError): m.app.NoRedirect().redirect_request(None, None, None, None, None, None)

    def test_pr_shape_diagnostics_contain_types_only(self):
        c = self.client(); response = mock.MagicMock(); response.__enter__.return_value = response; response.headers = {}
        value = pr(c.spec); value['user'] = {'login': 'DUMMY_PRIVATE_METADATA'}; response.read.return_value = m.canonical(value)
        with mock.patch.object(c.auth.opener, 'open', return_value=response): c.call('GET', c.path['pr'])
        self.assertEqual(c.last_pr_shape['user'], 'dict')
        self.assertNotIn('DUMMY_PRIVATE_METADATA', json.dumps(c.last_pr_shape))


if __name__ == '__main__':
    unittest.main()
