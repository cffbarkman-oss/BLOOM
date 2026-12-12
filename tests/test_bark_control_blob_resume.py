"""Partial-publication recovery using dummy objects only; no network or secrets."""
import base64
import copy
import io
import json
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts'))
import bark_control_blob_resume as resume
import bark_control_publish as pub
from test_bark_control_publish import request, approval, FakePublication


def bundle():
    p = request()
    for name, raw in [('docs/second.txt', b'second'), ('docs/third.txt', b'third')]:
        p['files'].append({'path': name, 'mode': '100644', 'before_sha': None,
                           'content_base64': base64.b64encode(raw).decode()})
    return p


def journals(p, count=2):
    return [{'effect': 'blob', 'path': row['path'], 'sha': pub.blob(base64.b64decode(row['content_base64']))}
            for row in p['files'][:count]]


def client(p=None):
    p = bundle() if p is None else p
    c = resume.ResumeClient(p, p, journals(p), resume.Trace())
    c.token = 'DUMMY_NOT_A_REAL_TOKEN'
    c.app_slug = 'bark-control-dummy'
    return p, c


def publish_blob(c, row):
    body = {'encoding': 'base64', 'content': row['content_base64']}
    c.allow_payload('blob', body)
    return c.call('POST', pub.PREFIX + '/git/blobs', body)


class BlobContinuationTests(unittest.TestCase):
    def test_successor_proof_is_historical_and_last_receipt_is_not_proven(self):
        p = bundle()
        proven, last = resume.journal_proofs(p, journals(p))
        self.assertEqual(len(proven), 1)
        self.assertEqual(last, journals(p)[-1]['sha'])
        self.assertNotIn(last, proven)

    def test_bad_missing_reordered_and_extra_journal_prefix_rejected(self):
        p = bundle()
        for entries in ([], journals(p)[::-1], journals(p, 3)):
            with self.subTest(entries=len(entries)), self.assertRaises(pub.app.BoundaryError):
                resume.journal_proofs(p, entries)
        for key in ('effect', 'path', 'sha'):
            entries = journals(p)
            entries[0][key] = 'wrong'
            with self.assertRaises(pub.app.BoundaryError):
                resume.journal_proofs(p, entries)

    def test_proven_blob_requires_no_POST_or_fresh_GET_and_retains_provenance(self):
        p, c = client()
        with patch.object(c, 'wire', side_effect=AssertionError('No network for proven object')):
            result = publish_blob(c, p['files'][0])
            sha = result['sha']
            read = c.call('GET', pub.PREFIX + '/git/blobs/' + sha)
        self.assertIn('NOT_FRESH_GET', read['bark_provenance'])
        self.assertEqual(c.actions[sha], 'REUSED_BOUND_PRIOR_READBACK')

    def test_boundary_requires_live_exact_GET_without_POST(self):
        p, c = client()
        sha = journals(p)[-1]['sha']
        response = {'sha': sha, 'encoding': 'base64', 'content': p['files'][1]['content_base64'] + '\n'}
        with patch.object(c, 'wire', return_value=response) as wire:
            publish_blob(c, p['files'][1])
            c.call('GET', pub.PREFIX + '/git/blobs/' + sha)
        self.assertEqual(wire.call_count, 1)
        self.assertEqual(wire.call_args.args, ('GET', pub.PREFIX + '/git/blobs/' + sha))
        self.assertNotIn(pub.PREFIX + '/git/blobs/' + sha, c.optional)

    def test_boundary_duplicate_is_live_once_and_actual_row_counts_are_observed(self):
        p = bundle()
        p['files'].insert(1, {**p['files'][1], 'path': 'docs/same-object.txt'})
        c = resume.ResumeClient(p, p, journals(p, 3), resume.Trace())
        c.token = 'DUMMY_NOT_A_REAL_TOKEN'
        sha = journals(p, 3)[-1]['sha']
        response = {'sha': sha, 'encoding': 'base64', 'content': p['files'][1]['content_base64']}
        with patch.object(c, 'wire', return_value=response) as wire:
            publish_blob(c, p['files'][0])
            publish_blob(c, p['files'][1])
            publish_blob(c, p['files'][2])
        self.assertEqual(wire.call_count, 1)
        self.assertTrue(c.boundary_live_verified)
        self.assertEqual(c.reuse_counts, {'historical_rows': 1, 'live_blob_reads': 1, 'live_cache_rows': 1, 'created_blob_POSTs': 0})

    def test_tree_cannot_be_created_without_live_boundary_verification(self):
        _, c = client()
        with patch.object(c, 'wire', side_effect=AssertionError('No tree mutation')):
            with self.assertRaises(pub.app.BoundaryError):
                c.call('POST', pub.PREFIX + '/git/trees', {})

    def test_missing_or_corrupt_acknowledged_boundary_stops_without_POST(self):
        p = bundle()
        sha = journals(p)[-1]['sha']
        for response in (None, {'sha': sha, 'encoding': 'base64', 'content': 'YmFk'},
                         {'sha': 'f' * 40, 'encoding': 'base64', 'content': p['files'][1]['content_base64']}):
            _, c = client(p)
            with patch.object(c, 'wire', return_value=response) as wire:
                with self.assertRaises(pub.app.BoundaryError):
                    publish_blob(c, p['files'][1])
            self.assertTrue(all(call.args[0] == 'GET' for call in wire.call_args_list))

    def test_possible_unlogged_POST_is_adopted_by_exact_GET_without_replay(self):
        p, c = client()
        row = p['files'][2]
        sha = pub.blob(base64.b64decode(row['content_base64']))
        with patch.object(c, 'wire', return_value={'sha': sha, 'encoding': 'base64', 'content': row['content_base64']}) as wire:
            publish_blob(c, row)
        self.assertEqual(wire.call_count, 1)
        self.assertEqual(wire.call_args.args[0], 'GET')
        self.assertEqual(c.actions[sha], 'REUSED_LIVE_EXACT_READBACK')

    def test_only_missing_unacknowledged_blob_gets_one_POST_and_no_retry(self):
        p, c = client()
        with patch.object(c, 'wire', side_effect=[None, TimeoutError('DUMMY private error')]) as wire:
            with self.assertRaises(TimeoutError):
                publish_blob(c, p['files'][2])
        self.assertEqual([x.args[0] for x in wire.call_args_list], ['GET', 'POST'])

    def test_different_expected_payload_and_unregistered_payload_never_reach_network(self):
        p, c = client()
        with patch.object(c, 'wire', side_effect=AssertionError('No network')):
            with self.assertRaises(pub.app.BoundaryError):
                c.call('POST', pub.PREFIX + '/git/blobs', {'encoding': 'base64', 'content': p['files'][0]['content_base64']})
            wrong = {'encoding': 'base64', 'content': base64.b64encode(b'not approved').decode()}
            c.allow_payload('blob', wrong)
            with self.assertRaises(pub.app.BoundaryError):
                c.call('POST', pub.PREFIX + '/git/blobs', wrong)

    def test_no_token_forbidden_routes_and_cached_body_are_still_refused(self):
        p, c = client()
        with patch.object(c.auth.opener, 'open', side_effect=AssertionError('No network')):
            for method, path in [('PUT', pub.PREFIX + '/pulls/19/merge'), ('POST', pub.PREFIX + '/pulls/19/reviews'),
                                 ('POST', pub.PREFIX + '/releases'), ('GET', '/repos/other/private/git/blobs/' + 'a' * 40)]:
                with self.assertRaises(pub.app.BoundaryError):
                    c.call(method, path)
        publish_blob(c, p['files'][0])
        path = pub.PREFIX + '/git/blobs/' + journals(p)[0]['sha']
        with self.assertRaises(pub.app.BoundaryError):
            c.call('GET', path, {})
        c.token = None
        with self.assertRaises(pub.app.BoundaryError):
            c.call('GET', path)

    def test_full_typed_publication_preserves_tree_identity_and_no_known_blob_POSTs(self):
        p, c = client()
        server = FakePublication(p)
        present = set(x['sha'] for x in journals(p))
        calls = []

        def wire(method, path, body=None):
            calls.append((method, path, body))
            if method == 'GET' and '/git/blobs/' in path and path.rsplit('/', 1)[1] not in present:
                return None
            if method == 'POST' and path.endswith('/git/blobs'):
                present.add(pub.blob(base64.b64decode(body['content'])))
            return server.call(method, 'DUMMY-PR-LIST' if path == c.pr_list_path() else path, body)

        with patch.object(c, 'wire', side_effect=wire):
            result = pub.publish(p, c, lambda *args: None)
        posts = [x for x in calls if x[0] == 'POST' and x[1].endswith('/git/blobs')]
        self.assertEqual(len(posts), 1)
        self.assertEqual(posts[0][2]['content'], p['files'][2]['content_base64'])
        self.assertTrue(result['draft'])
        self.assertFalse(result['merged'])
        self.assertEqual(server.new['docs/keep.txt'], server.old['docs/keep.txt'])

    def test_wrong_resulting_tree_or_wrong_author_never_creates_ref(self):
        for wrong in ('tree', 'author'):
            p, c = client()
            def change(server, method, path, result):
                if wrong == 'tree' and '/git/trees/' in path and path.endswith('d' * 40 + '?recursive=1'):
                    result['truncated'] = True
                if wrong == 'author' and path == pub.commit_identity_path('e' * 40):
                    result['author']['login'] = 'unapproved-human'
                return result
            server = FakePublication(p, change)
            def wire(method, path, body=None):
                return server.call(method, 'DUMMY-PR-LIST' if path == c.pr_list_path() else path, body)
            with patch.object(c, 'wire', side_effect=wire), self.assertRaises(pub.app.BoundaryError):
                pub.publish(p, c, lambda *args: None)
            self.assertFalse(any(m == 'POST' and path.endswith('/git/refs') for m, path, _ in server.calls))

    def test_diagnostics_never_stringify_private_exception_or_reason(self):
        class PrivateReason:
            def __str__(self):
                raise AssertionError('Private reason string must not be read')
        error = TimeoutError('DUMMY-PASSPHRASE-SHOULD-NOT-APPEAR')
        error.reason = PrivateReason()
        trace = resume.Trace()
        trace.request('POST', pub.PREFIX + '/git/blobs')
        trace.transport_attempt('POST')
        data = trace.diagnostic(error)
        self.assertNotIn('DUMMY-PASSPHRASE', json.dumps(data))
        self.assertEqual(data['source_POST_attempts'], 1)
        self.assertFalse(data['automatic_retry_allowed'])

    def test_successful_json_null_is_not_explicit404_and_never_creates_blob(self):
        p, c = client()
        class Response:
            status = 200
            headers = {}
            def __enter__(self): return self
            def __exit__(self, *args): pass
            def read(self, limit): return b'null'
        with patch.object(c.auth.opener.inner, 'open', return_value=Response()) as opened:
            with self.assertRaisesRegex(pub.app.BoundaryError, 'observed HTTP404'):
                publish_blob(c, p['files'][2])
        self.assertEqual(opened.call_count, 1)
        self.assertEqual(opened.call_args.args[0].get_method(), 'GET')
        self.assertEqual(c.trace.http_status, 200)
        self.assertEqual(c.trace.source_post_attempts, 0)

    def test_successful_null_branch_is_also_rejected_and_status_values_are_filtered(self):
        _, c = client()
        class Response:
            status = 'DUMMY-PRIVATE-STATUS'
            headers = {}
            def __enter__(self): return self
            def __exit__(self, *args): pass
            def read(self, limit): return b'null'
        with patch.object(c.auth.opener.inner, 'open', return_value=Response()):
            with self.assertRaisesRegex(pub.app.BoundaryError, 'observed HTTP404'):
                c.call('GET', pub.branch_path(c.data['head_branch']))
        self.assertIsNone(c.trace.http_status)
        self.assertNotIn('DUMMY-PRIVATE', json.dumps(c.trace.diagnostic(pub.app.BoundaryError('DUMMY'))))

    def test_actual_explicit404_allows_one_POST_and_other_errors_do_not(self):
        for status in (404, 403, 500, None):
            p, c = client()
            sha = pub.blob(base64.b64decode(p['files'][2]['content_base64']))
            class Response:
                status = 201
                headers = {}
                def __enter__(self): return self
                def __exit__(self, *args): pass
                def read(self, limit): return pub.canonical({'sha': sha})
            error = (TimeoutError('DUMMY') if status is None else
                     pub.urllib.error.HTTPError('https://api.github.com/dummy', status, 'DUMMY', {}, None))
            with patch.object(c.auth.opener.inner, 'open', side_effect=[error, Response()]) as opened:
                if status == 404:
                    self.assertEqual(publish_blob(c, p['files'][2])['sha'], sha)
                    self.assertEqual(opened.call_count, 2)
                    self.assertEqual(c.trace.source_post_attempts, 1)
                else:
                    with self.assertRaises((pub.app.BoundaryError, TimeoutError)):
                        publish_blob(c, p['files'][2])
                    self.assertEqual(opened.call_count, 1)
                    self.assertEqual(c.trace.source_post_attempts, 0)

    def test_wrong_continuation_id_is_rejected_before_store_or_authentication(self):
        with patch.object(pub.app, 'require_qualified_setup', side_effect=AssertionError('No store')):
            with self.assertRaises(pub.app.BoundaryError):
                resume.load(Path('/unused'), 'other-operation')


class ContinuationIntentTests(unittest.TestCase):
    def prepared(self, state):
        for name in ('requests', 'acceptance', 'publications', 'blob-continuations'):
            (state / name).mkdir(mode=0o700)
        def save(path, data):
            raw = pub.canonical(data) + b'\n'
            pub.app.private_create(path, raw)
            return raw
        original = request()
        original.update(operation_id=resume.ORIGINAL, head_branch='control/' + resume.ORIGINAL)
        original['files'] = [{'path': 'docs/dummy-' + str(i) + '.txt', 'mode': '100644', 'before_sha': None,
                              'content_base64': base64.b64encode(('dummy' + str(i)).encode()).decode()} for i in range(400)]
        new = copy.deepcopy(original)
        new.update(operation_id=resume.CONTINUATION, head_branch='control/' + resume.CONTINUATION,
                   body=original['body'] + '\nReviewed dummy continuation')
        raws = {}
        for data in (original, new):
            a = approval(data)
            if data is new:
                a.update(recovery_required=True, original_operation_id=resume.ORIGINAL)
            a_raw = pub.canonical(a) + b'\n'
            sha = pub.digest(a_raw)
            pub.app.private_create(state / 'acceptance' / (sha + '.json'), a_raw)
            data['acceptance_sha256'] = sha
            raws[data['operation_id']] = save(state / 'requests' / (data['operation_id'] + '.json'), data)
        source_pins = {'publisher_sha256': pub.digest(Path(pub.__file__).read_bytes()),
                       'app_sha256': pub.digest(Path(pub.app.__file__).read_bytes()),
                       'handoff_sha256': pub.digest(Path(pub.handoff.__file__).read_bytes())}
        marker = {'operation_id': resume.ORIGINAL, 'scope': 'DRAFT_PUBLICATION_ONLY',
                  'request_sha256': pub.digest(raws[resume.ORIGINAL]), 'publisher_sha256': source_pins['publisher_sha256'],
                  'helper_sha256': source_pins['app_sha256'], 'handoff_sha256': source_pins['handoff_sha256']}
        marker_raw = save(state / 'publications' / (resume.ORIGINAL + '.STARTED.json'), marker)
        pins = {}
        for index, row in enumerate(original['files'][:398], 1):
            name = resume.ORIGINAL + '.' + str(index).zfill(4) + '.json'
            e = {'effect': 'blob', 'path': row['path'], 'sha': pub.blob(base64.b64decode(row['content_base64']))}
            pins[name] = pub.digest(save(state / 'publications' / name, e))
        record = {'version': 1, 'status': 'QUALIFIED_EXACT_PARTIAL_BLOB_CONTINUATION',
                  'operation_id': resume.CONTINUATION, 'original_operation_id': resume.ORIGINAL,
                  'continuation_sha256': pub.digest(Path(resume.__file__).read_bytes()), **source_pins,
                  'technical_review': 'PASS', 'security_review': 'PASS', 'tests': 'PASS', 'owner_scope': 'OWNER_MIGRATION_DRAFT_ONLY',
                  'original_request_sha256': pub.digest(raws[resume.ORIGINAL]), 'original_marker_sha256': pub.digest(marker_raw),
                  'original_journals_sha256': pins, 'request_sha256': pub.digest(raws[resume.CONTINUATION])}
        save(state / 'blob-continuations' / (resume.CONTINUATION + '.json'), record)
        return original, new

    def test_bound_load_has_no_credential_read_and_retains_original_records(self):
        with tempfile.TemporaryDirectory() as temp:
            state = Path(temp).resolve()
            old, new = self.prepared(state)
            read = pub.app.private_read
            def checked(path, *args, **kwargs):
                self.assertNotEqual(Path(path).suffix, '.pem')
                return read(path, *args, **kwargs)
            with patch.object(pub.app, 'require_qualified_setup'), patch.object(pub, 'qualified_extension'), patch.object(pub.app, 'private_read', side_effect=checked):
                _, actual_old, actual_new, entries, _, _ = resume.load(state, resume.CONTINUATION)
            self.assertEqual(actual_old, old)
            self.assertEqual(actual_new, new)
            self.assertEqual(len(entries), 398)

    def test_tampered_code_marker_request_journal_and_completed_original_fail_before_auth(self):
        for kind in ('code', 'marker', 'request', 'journal', 'extra-journal', 'missing-journal', 'complete', 'security'):
            with self.subTest(kind=kind), tempfile.TemporaryDirectory() as temp:
                state = Path(temp).resolve()
                self.prepared(state)
                if kind in ('code', 'security'):
                    f = state / 'blob-continuations' / (resume.CONTINUATION + '.json')
                    data = json.loads(f.read_text())
                    data['continuation_sha256' if kind == 'code' else 'security_review'] = 'wrong'
                    f.write_bytes(pub.canonical(data))
                elif kind == 'extra-journal':
                    pub.app.private_create(state / 'publications' / (resume.ORIGINAL + '.0399.json'), b'{}')
                elif kind == 'missing-journal':
                    (state / 'publications' / (resume.ORIGINAL + '.0001.json')).unlink()
                elif kind == 'complete':
                    pub.app.private_create(state / 'publications' / (resume.ORIGINAL + '.COMPLETE.json'), b'{}')
                else:
                    f = (state / 'requests' / (resume.CONTINUATION + '.json') if kind == 'request' else
                         state / 'publications' / (resume.ORIGINAL + ('.STARTED.json' if kind == 'marker' else '.0001.json')))
                    f.write_bytes(f.read_bytes() + b' ')
                with patch.object(pub.app, 'require_qualified_setup'), patch.object(pub, 'qualified_extension'), patch.object(pub.app, 'hidden', side_effect=AssertionError('No credential prompt')):
                    with self.assertRaises(pub.app.BoundaryError):
                        resume.load(state, resume.CONTINUATION)

    def test_started_continuation_is_refused_before_any_new_prompt(self):
        with tempfile.TemporaryDirectory() as temp:
            state = Path(temp).resolve()
            self.prepared(state)
            pub.app.private_create(state / 'publications' / (resume.CONTINUATION + '.STARTED.json'), b'{}')
            with patch.object(pub.app, 'STATE', state), patch.object(pub.app, 'require_qualified_setup'), patch.object(pub, 'qualified_extension'), patch('sys.argv', ['resume', 'continue', resume.CONTINUATION]), patch('builtins.input', side_effect=AssertionError('No repeated prompt')):
                with self.assertRaises(pub.app.BoundaryError):
                    resume.main()

    def test_second_operation_cannot_skip_the_predecessor_gate(self):
        with tempfile.TemporaryDirectory() as temp:
            state = Path(temp).resolve()
            _, data = self.prepared(state)
            data = copy.deepcopy(data)
            data.update(operation_id=resume.KEY_VERIFIED_CONTINUATION, head_branch='control/' + resume.KEY_VERIFIED_CONTINUATION)
            accepted = approval(data)
            accepted.update(recovery_required=True, original_operation_id=resume.ORIGINAL)
            raw = pub.canonical(accepted) + b'\n'; digest = pub.digest(raw)
            pub.app.private_create(state / 'acceptance' / (digest + '.json'), raw)
            data['acceptance_sha256'] = digest
            raw = pub.canonical(data) + b'\n'
            pub.app.private_create(state / 'requests' / (resume.KEY_VERIFIED_CONTINUATION + '.json'), raw)
            q = json.loads((state / 'blob-continuations' / (resume.CONTINUATION + '.json')).read_text())
            q.update(operation_id=resume.KEY_VERIFIED_CONTINUATION, request_sha256=pub.digest(raw))
            pub.app.private_create(state / 'blob-continuations' / (resume.KEY_VERIFIED_CONTINUATION + '.json'), pub.canonical(q))
            with patch.object(pub.app, 'require_qualified_setup'), patch.object(pub, 'qualified_extension'), \
                 patch.object(resume, 'verified_predecessor', side_effect=pub.app.BoundaryError('Predecessor required')) as check:
                with self.assertRaisesRegex(pub.app.BoundaryError, 'Predecessor required'):
                    resume.load(state, resume.KEY_VERIFIED_CONTINUATION)
            self.assertEqual(check.call_count, 1)


class TerminalBuffer(io.StringIO):
    """In-memory stream for tests that exercise the interactive entry point."""

    def isatty(self):
        return True


class KeyCustodyTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        from cryptography.hazmat.primitives import serialization
        from cryptography.hazmat.primitives.asymmetric import rsa
        key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
        raw = key.private_bytes(serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8, serialization.NoEncryption())
        cls.password = b'DUMMY_LOCAL_TEST_PASSPHRASE_123456789'
        cls.encrypted = pub.app.encrypt_key(raw, cls.password)
        cls.receipt = {'encrypted_key_sha256': pub.digest(cls.encrypted), 'public_key_sha256': pub.digest(pub.app.public_key(raw))}

    def key_store(self, state):
        (state / 'credentials').mkdir(mode=0o700)
        pub.app.private_create(state / 'credentials/app-key.pkcs8.pem', self.encrypted)
        pub.app.private_create(state / 'credentials/IMPORT-RECEIPT.json', pub.canonical(self.receipt))

    def test_exact_custody_unlock_reuses_same_bytes_without_network(self):
        with tempfile.TemporaryDirectory() as temp:
            state = Path(temp).resolve()
            self.key_store(state)
            with patch.object(pub.app.Client, 'call', side_effect=AssertionError('No network')):
                self.assertEqual(resume.unlock_before_start(state, self.password), self.encrypted)

    def test_reencoded_import_receipt_cannot_bypass_qualified_pin(self):
        with tempfile.TemporaryDirectory() as temp:
            state = Path(temp).resolve(); self.key_store(state)
            path = state / 'credentials/IMPORT-RECEIPT.json'; pin = pub.digest(path.read_bytes())
            path.write_bytes(path.read_bytes() + b' ')
            with patch.object(pub.app, 'encrypted_public_key', side_effect=AssertionError('Reject before key unlock')):
                with self.assertRaisesRegex(pub.app.BoundaryError, 'Key import receipt changed'):
                    resume.unlock_before_start(state, self.password, pin)

    def test_wrong_passphrase_cipher_hash_and_fingerprint_fail_closed(self):
        for kind in ('password', 'cipher_hash', 'fingerprint'):
            with self.subTest(kind=kind), tempfile.TemporaryDirectory() as temp:
                state = Path(temp).resolve()
                self.key_store(state)
                if kind != 'password':
                    receipt = dict(self.receipt)
                    receipt['encrypted_key_sha256' if kind == 'cipher_hash' else 'public_key_sha256'] = '0' * 64
                    (state / 'credentials/IMPORT-RECEIPT.json').write_bytes(pub.canonical(receipt))
                with patch.object(pub.app.Client, 'call', side_effect=AssertionError('No network')):
                    with self.assertRaises(ValueError):
                        resume.unlock_before_start(state, b'DUMMY_WRONG_PASSWORD' if kind == 'password' else self.password)

    def test_actual_main_wrong_unlock_preserves_failure_without_start_or_auth(self):
        with tempfile.TemporaryDirectory() as temp:
            state = Path(temp).resolve()
            ContinuationIntentTests().prepared(state)
            self.key_store(state)
            with patch.object(pub.app, 'STATE', state), patch.object(pub.app, 'require_qualified_setup'), patch.object(pub, 'qualified_extension'), \
                 patch('sys.argv', ['resume', 'continue', resume.CONTINUATION]), patch('builtins.input', return_value='CONTINUE'), \
                 patch.object(pub.app, 'hidden', return_value='DUMMY_WRONG_PASSWORD'), \
                 patch.object(sys, 'stdin', TerminalBuffer()), patch.object(sys, 'stdout', TerminalBuffer()), \
                 patch.object(resume.ResumeClient, 'authenticate', side_effect=AssertionError('No authentication')) as auth:
                with self.assertRaises(ValueError):
                    resume.main()
            auth.assert_not_called()
            self.assertFalse((state / 'publications' / (resume.CONTINUATION + '.STARTED.json')).exists())
            receipts = list((state / 'publications').glob(resume.CONTINUATION + '.LOCAL-UNLOCK-FAILED-*.json'))
            self.assertEqual(len(receipts), 1)
            saved = receipts[0].read_text()
            self.assertNotIn('DUMMY_WRONG_PASSWORD', saved)
            self.assertFalse(json.loads(saved)['network_attempted'])

    def test_main_reuses_locally_validated_bytes_and_starts_before_auth(self):
        from unittest.mock import Mock
        with tempfile.TemporaryDirectory() as temp:
            state = Path(temp).resolve(); ContinuationIntentTests().prepared(state); self.key_store(state)
            cfg = {'version': 1, 'app_id': 42, 'client_id': 'dummy-client-id', 'slug': 'bark-control-dummy', 'installation_id': 43,
                   'repository': pub.app.REPO, 'repository_id': pub.app.REPO_ID, 'permissions': pub.app.PERMISSIONS}
            pub.app.private_create(state / 'app.json', pub.canonical(cfg))
            fake = Mock(); fake.reads = set(); fake.optional = set(); fake.call.side_effect = [None, []]
            fake.reuse_counts = {}; fake.boundary_live_verified = True
            def authenticate(actual_cfg, encrypted, password):
                self.assertTrue((state / 'publications' / (resume.CONTINUATION + '.STARTED.json')).exists())
                self.assertEqual(actual_cfg, cfg); self.assertEqual(encrypted, self.encrypted); self.assertEqual(password, self.password)
            fake.authenticate.side_effect = authenticate
            with patch.object(pub.app, 'STATE', state), patch.object(pub.app, 'require_qualified_setup'), patch.object(pub, 'qualified_extension'), \
                 patch('sys.argv', ['resume', 'continue', resume.CONTINUATION]), patch('builtins.input', return_value='CONTINUE'), \
                 patch.object(pub.app, 'hidden', return_value=self.password.decode()), \
                 patch.object(sys, 'stdin', TerminalBuffer()), patch.object(sys, 'stdout', TerminalBuffer()), \
                 patch.object(resume, 'ResumeClient', return_value=fake), patch.object(pub, 'publish', return_value={'draft': True, 'merged': False}):
                resume.main()
            fake.authenticate.assert_called_once()
            self.assertTrue((state / 'publications' / (resume.CONTINUATION + '.COMPLETE.json')).exists())


class VerifiedPredecessorTests(unittest.TestCase):
    def test_prior_delivery_ref_and_PR_checks_are_live_read_only_and_block_duplicates(self):
        from unittest.mock import Mock
        for results in ([None, []], [{'object': {'sha': 'a' * 40}}], [None, [{'number': 42}]]):
            fake = Mock(); fake.reads = set(); fake.optional = set(); fake.call.side_effect = results
            if results == [None, []]:
                resume.require_absent_delivery(fake, request())
            else:
                with self.assertRaises(pub.app.BoundaryError):
                    resume.require_absent_delivery(fake, request())
            self.assertTrue(all(call.args[0] == 'GET' for call in fake.call.call_args_list))

    def prepared(self, state):
        for name in ('requests', 'acceptance', 'publications', 'blob-continuations'):
            (state / name).mkdir(mode=0o700)
        def save(path, data):
            raw = pub.canonical(data) + b'\n'
            pub.app.private_create(path, raw)
            return raw
        old = request()
        old.update(operation_id=resume.CONTINUATION, head_branch='control/' + resume.CONTINUATION)
        helper = b'DUMMY preserved reviewed helper source, never executed'
        old['files'] = [{'path': 'scripts/bark_control_blob_resume.py', 'mode': '100644', 'before_sha': None,
                         'content_base64': base64.b64encode(helper).decode()}]
        accepted = approval(old)
        accepted.update(recovery_required=True, original_operation_id=resume.ORIGINAL)
        accepted_raw = pub.canonical(accepted) + b'\n'
        old['acceptance_sha256'] = pub.digest(accepted_raw)
        pub.app.private_create(state / 'acceptance' / (old['acceptance_sha256'] + '.json'), accepted_raw)
        raw = save(state / 'requests' / (resume.CONTINUATION + '.json'), old)
        q = {'version': 1, 'status': 'QUALIFIED_EXACT_PARTIAL_BLOB_CONTINUATION', 'operation_id': resume.CONTINUATION,
             'original_operation_id': resume.ORIGINAL, 'request_sha256': pub.digest(raw), 'continuation_sha256': pub.digest(helper)}
        qr = save(state / 'blob-continuations' / (resume.CONTINUATION + '.json'), q)
        start = {'utc': '2026-11-04T15:52:56+00:00', 'operation_id': resume.CONTINUATION,
                 'scope': 'EXACT_PARTIAL_BLOB_CONTINUATION_DRAFT_ONLY', 'request_sha256': pub.digest(raw),
                 'qualification_sha256': pub.digest(qr), 'continuation_sha256': pub.digest(helper)}
        sr = save(state / 'publications' / (resume.CONTINUATION + '.STARTED.json'), start)
        stop = {'operation_id': resume.CONTINUATION, 'error_class': 'ValueError', 'reason_class': None,
                'last_network_phase': 'LOCAL_PREFLIGHT', 'method': None, 'source_POST_attempts': 0,
                'http_status': None, 'automatic_retry_allowed': False, 'credential_values_recorded': False, 'V2_active': False}
        stopped = save(state / 'publications' / (resume.CONTINUATION + '.STOPPED.json'), stop)
        cfg = {'version': 1, 'app_id': 42, 'client_id': 'dummy-client-id', 'slug': 'bark-control-dummy', 'installation_id': 43,
               'repository': pub.app.REPO, 'repository_id': pub.app.REPO_ID, 'permissions': pub.app.PERMISSIONS}
        save(state / 'app.json', cfg)
        access = {'utc': '2026-11-04T17:31:24+00:00', 'verdict': 'PASS_APP_IDENTITY_CORE_ONLY_TOKEN_AND_READ',
                  **{k: cfg[k] for k in ('app_id', 'installation_id', 'repository', 'repository_id', 'permissions')},
                  'app_slug': cfg['slug'], 'credential_values_recorded': False, 'source_write_tested': False, 'merge_or_activation': False}
        ar = save(state / 'ACCESS-1234567890.json', access)
        proof = {'operation_id': resume.CONTINUATION, 'request_sha256': pub.digest(raw), 'qualification_sha256': pub.digest(qr),
                 'start_sha256': pub.digest(sr), 'stop_sha256': pub.digest(stopped), 'access_receipt_name': 'ACCESS-1234567890.json',
                 'access_receipt_sha256': pub.digest(ar), 'stopped_observed_utc': '2026-11-04T16:00:00+00:00'}
        return {'predecessor': proof}

    def test_bound_predecessor_and_later_access_receipt_need_no_key_or_network(self):
        with tempfile.TemporaryDirectory() as temp:
            state = Path(temp).resolve()
            record = self.prepared(state)
            read = pub.app.private_read
            def checked(path, *args, **kwargs):
                self.assertNotEqual(Path(path).suffix, '.pem')
                return read(path, *args, **kwargs)
            with patch.object(pub.app, 'private_read', side_effect=checked), patch.object(pub.app.Client, 'call', side_effect=AssertionError('No network')):
                resume.verified_predecessor(state, record)

    def test_predecessor_tamper_effects_nonlocal_stop_scope_stale_proof_and_path_rejected(self):
        for kind in ('start', 'request', 'qualification', 'effect', 'complete', 'network-stop', 'scope', 'stale', 'unsafe-path'):
            with self.subTest(kind=kind), tempfile.TemporaryDirectory() as temp:
                state = Path(temp).resolve()
                record = self.prepared(state)
                proof = record['predecessor']
                if kind in ('start', 'request', 'qualification'):
                    f = (state / 'requests' / (resume.CONTINUATION + '.json') if kind == 'request' else
                         state / 'blob-continuations' / (resume.CONTINUATION + '.json') if kind == 'qualification' else
                         state / 'publications' / (resume.CONTINUATION + '.STARTED.json'))
                    f.write_bytes(f.read_bytes() + b' ')
                elif kind in ('effect', 'complete'):
                    pub.app.private_create(state / 'publications' / (resume.CONTINUATION + ('.0001.json' if kind == 'effect' else '.COMPLETE.json')), b'{}')
                elif kind == 'network-stop':
                    f = state / 'publications' / (resume.CONTINUATION + '.STOPPED.json')
                    stop = json.loads(f.read_text()); stop['method'] = 'GET'
                    raw = pub.canonical(stop); f.write_bytes(raw); proof['stop_sha256'] = pub.digest(raw)
                elif kind == 'unsafe-path':
                    proof['access_receipt_name'] = '../credentials/app-key.pkcs8.pem'
                else:
                    f = state / proof['access_receipt_name']; access = json.loads(f.read_text())
                    access['repository_id' if kind == 'scope' else 'utc'] = 1 if kind == 'scope' else '2026-11-04T15:00:00+00:00'
                    raw = pub.canonical(access); f.write_bytes(raw); proof['access_receipt_sha256'] = pub.digest(raw)
                with patch.object(pub.app.Client, 'call', side_effect=AssertionError('No network')), self.assertRaises(ValueError):
                    resume.verified_predecessor(state, record)


if __name__ == '__main__':
    unittest.main()
