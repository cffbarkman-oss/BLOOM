"""One reviewed Task002 partial-blob continuation; no retry, merge or credential expansion."""
import argparse
import base64
import json
from pathlib import Path
import sys
import time

import bark_control_publish as pub

ORIGINAL = 'task-002-network-recovery-20261104'
CONTINUATION = 'task-002-partial-blob-recovery-20261104'
KEY_VERIFIED_CONTINUATION = 'task-002-key-verified-recovery-20261104'


def verified_predecessor(state, record):
    """Admit only this preserved pre-network stop after an observed auth check."""
    proof = record.get('predecessor', {})
    pub.app.require(proof.get('operation_id') == CONTINUATION, 'Wrong local-stop predecessor')
    raw = pub.app.private_read(state / 'requests' / (CONTINUATION + '.json'), limit=pub.BUNDLE_LIMIT * 2)
    pub.app.require(pub.digest(raw) == proof.get('request_sha256'), 'Predecessor request changed')
    old = pub.plan(json.loads(raw))
    pub.app.require(old['operation_id'] == CONTINUATION, 'Predecessor operation changed')
    pub.acceptance(state, old)
    qualification_raw = pub.app.private_read(state / 'blob-continuations' / (CONTINUATION + '.json'), limit=pub.LIMIT)
    pub.app.require(pub.digest(qualification_raw) == proof.get('qualification_sha256'), 'Predecessor qualification changed')
    old_qualification = json.loads(qualification_raw)
    pub.app.require(old_qualification.get('version') == 1 and
                    old_qualification.get('status') == 'QUALIFIED_EXACT_PARTIAL_BLOB_CONTINUATION' and
                    old_qualification.get('operation_id') == CONTINUATION and old_qualification.get('original_operation_id') == ORIGINAL and
                    old_qualification.get('request_sha256') == pub.digest(raw), 'Predecessor qualification intent differs')
    start_raw = pub.app.private_read(state / 'publications' / (CONTINUATION + '.STARTED.json'))
    stop_raw = pub.app.private_read(state / 'publications' / (CONTINUATION + '.STOPPED.json'))
    pub.app.require(pub.digest(start_raw) == proof.get('start_sha256') and pub.digest(stop_raw) == proof.get('stop_sha256'), 'Predecessor stop changed')
    start = json.loads(start_raw)
    stop = json.loads(stop_raw)
    pub.app.require(start.get('operation_id') == CONTINUATION and start.get('scope') == 'EXACT_PARTIAL_BLOB_CONTINUATION_DRAFT_ONLY' and
                    start.get('request_sha256') == pub.digest(raw) and start.get('qualification_sha256') == pub.digest(qualification_raw) and
                    start.get('continuation_sha256') == old_qualification.get('continuation_sha256'), 'Predecessor intent differs')
    helper_rows = [x for x in old['files'] if x['path'] == 'scripts/bark_control_blob_resume.py']
    pub.app.require(len(helper_rows) == 1 and pub.digest(base64.b64decode(helper_rows[0]['content_base64'], validate=True)) == start['continuation_sha256'], 'Original helper not preserved in accepted request')
    pub.app.require(stop == {'operation_id': CONTINUATION, 'error_class': 'ValueError', 'reason_class': None,
                    'last_network_phase': 'LOCAL_PREFLIGHT', 'method': None, 'source_POST_attempts': 0,
                    'http_status': None, 'automatic_retry_allowed': False, 'credential_values_recorded': False, 'V2_active': False}, 'Not the exact pre-network stop')
    pub.app.require(not list((state / 'publications').glob(CONTINUATION + '.[0-9][0-9][0-9][0-9].json')) and
                    not (state / 'publications' / (CONTINUATION + '.COMPLETE.json')).exists(), 'Predecessor has unresolved effects')
    name = proof.get('access_receipt_name')
    pub.app.require(isinstance(name, str) and pub.re.fullmatch(r'ACCESS-[0-9]{1,25}\.json', name), 'Invalid read-only access receipt')
    access_raw = pub.app.private_read(state / name)
    pub.app.require(pub.digest(access_raw) == proof.get('access_receipt_sha256'), 'Access receipt changed')
    access = json.loads(access_raw)
    cfg = pub.app.config(json.loads(pub.app.private_read(state / 'app.json')))
    pub.app.require(access.get('verdict') == 'PASS_APP_IDENTITY_CORE_ONLY_TOKEN_AND_READ' and
                    all(access.get(k) == cfg[k] for k in ('app_id', 'installation_id', 'repository', 'repository_id', 'permissions')) and
                    access.get('app_slug') == cfg['slug'] and access.get('credential_values_recorded') is False and
                    access.get('source_write_tested') is False and access.get('merge_or_activation') is False,
                    'Read-only verification identity/scope mismatch')
    dates = [pub.datetime.datetime.fromisoformat(x.replace('Z', '+00:00')) for x in
             (start['utc'], proof['stopped_observed_utc'], access['utc'])]
    pub.app.require(all(x.tzinfo is not None for x in dates) and dates[0] <= dates[1] < dates[2], 'Access check does not follow reconciled local stop')
    return old


def unlock_before_start(state, password, expected_receipt_sha256=None):
    """Owner-only local custody/unlock check; no API and no execution marker."""
    receipt_raw = pub.app.private_read(state / 'credentials/IMPORT-RECEIPT.json')
    pub.app.require(expected_receipt_sha256 is None or pub.digest(receipt_raw) == expected_receipt_sha256, 'Key import receipt changed')
    receipt = json.loads(receipt_raw)
    pub.app.require(isinstance(receipt, dict) and all(isinstance(receipt.get(k), str) and pub.re.fullmatch(r'[0-9a-f]{64}', receipt[k])
                    for k in ('encrypted_key_sha256', 'public_key_sha256')), 'Invalid key custody receipt')
    encrypted = pub.app.private_read(state / 'credentials/app-key.pkcs8.pem', limit=32768)
    pub.app.require(pub.digest(encrypted) == receipt.get('encrypted_key_sha256'), 'Encrypted key differs from import receipt')
    public = pub.app.encrypted_public_key(encrypted, password)
    pub.app.require(pub.digest(public) == receipt.get('public_key_sha256'), 'Key fingerprint differs from import receipt')
    return encrypted


def require_absent_delivery(client, prior):
    ref = pub.branch_path(prior['head_branch'])
    prs = pub.PublicationClient(prior).pr_list_path()
    client.reads.update({ref, prs})
    client.optional.add(ref)
    pub.app.require(client.call('GET', ref) is None and client.call('GET', prs) == [], 'Prior branch/PR now exists; do not duplicate')


def journal_proofs(original, records):
    """A subsequent acknowledged POST proves the preceding exact GET completed.

    This is preserved source-flow evidence, not a fresh remote observation.
    The final acknowledged blob has no such successor and must be read live.
    """
    pub.plan(original)
    pub.app.require(1 <= len(records) < len(original['files']), 'Not a partial blob prefix')
    proven = {}
    for index, entry in enumerate(records):
        row = original['files'][index]
        pub.app.require(row['content_base64'] is not None, 'Deletion cannot be a blob receipt')
        sha = pub.blob(base64.b64decode(row['content_base64'], validate=True))
        pub.app.require(entry.get('effect') == 'blob' and entry.get('path') == row['path'] and entry.get('sha') == sha,
                        'Journal differs from accepted blob prefix')
        if index < len(records) - 1:
            pub.app.require(sha not in proven or proven[sha] == row['content_base64'], 'Conflicting immutable object')
            proven[sha] = row['content_base64']
    last = records[-1]['sha']
    # Always obtain a live read of the final receipt, even if its content also
    # occurred earlier. Its own final GET outcome was not recorded.
    proven.pop(last, None)
    return proven, last


class Trace:
    def __init__(self):
        self.phase = 'LOCAL_PREFLIGHT'
        self.method = None
        self.source_post_attempts = 0
        self.http_status = None

    def request(self, method, path, auth=False):
        self.method = method
        self.http_status = None
        self.phase = 'AUTH_API' if auth else (
            'BLOB_READ' if '/git/blobs/' in path else
            'BLOB_CREATE' if path.endswith('/git/blobs') else
            'TREE_API' if '/git/trees' in path else
            'COMMIT_API' if '/git/commits' in path or '/commits/' in path else
            'REF_API' if '/git/ref' in path else 'PR_API')
    def transport_attempt(self, method):
        if method == 'POST' and self.phase != 'AUTH_API':
            self.source_post_attempts += 1

    def diagnostic(self, error):
        reason = getattr(error, 'reason', None)
        # Never stringify exceptions, URLs, headers, bodies, JWTs or tokens.
        return {'error_class': type(error).__name__, 'reason_class': type(reason).__name__ if reason else None,
                'last_network_phase': self.phase, 'method': self.method, 'source_POST_attempts': self.source_post_attempts,
                'http_status': self.http_status,
                'automatic_retry_allowed': False, 'credential_values_recorded': False, 'V2_active': False}


class StatusOpener:
    """Keep only the HTTP status; never retain request or credential objects."""
    def __init__(self, inner, trace):
        self.inner = inner
        self.trace = trace

    def open(self, request, timeout):
        self.trace.transport_attempt(request.get_method())
        try:
            response = self.inner.open(request, timeout=timeout)
        except pub.urllib.error.HTTPError as error:
            self.trace.http_status = error.code if type(error.code) is int and 100 <= error.code <= 599 else None
            raise
        status = getattr(response, 'status', None)
        self.trace.http_status = status if type(status) is int and 100 <= status <= 599 else None
        return response


class DiagnosticAuth(pub.app.Client):
    def __init__(self, trace):
        super().__init__()
        self.trace = trace
        self.opener = StatusOpener(self.opener, trace)

    def call(self, method, path, authorization, body=None):
        self.trace.request(method, path, auth=True)
        return super().call(method, path, authorization, body)


class ResumeClient(pub.PublicationClient):
    """Reuse bound immutable proofs; read the uncertain boundary before writes."""
    def __init__(self, data, original, records, trace):
        super().__init__(data)
        self.trace = trace
        self.auth = DiagnosticAuth(trace)
        self.proven, self.last = journal_proofs(original, records)
        self.cache = {}
        self.actions = {}
        self.reuse_counts = {'historical_rows': 0, 'live_blob_reads': 0, 'live_cache_rows': 0, 'created_blob_POSTs': 0}
        self.boundary_live_verified = False
        self.expected = {}
        for row in data['files']:
            if row['content_base64'] is None:
                continue
            sha = pub.blob(base64.b64decode(row['content_base64'], validate=True))
            pub.app.require(sha not in self.expected or self.expected[sha] == row['content_base64'], 'Conflicting expected object')
            self.expected[sha] = row['content_base64']

    def wire(self, method, path, body=None):
        self.trace.request(method, path)
        result = super().call(method, path, body)
        if method == 'GET' and result is None:
            pub.app.require(path in self.optional and self.trace.http_status == 404, 'API absence requires an observed HTTP404')
        return result

    def readback(self, sha, result):
        pub.app.require(isinstance(result, dict) and result.get('sha') == sha and result.get('encoding') == 'base64' and
                        ''.join(result.get('content', '').split()) == self.expected[sha], 'Existing blob bytes differ')
        return result

    def call(self, method, path, body=None):
        pub.app.require(self.token, 'Authenticate before continuation')
        if method == 'POST' and path == pub.PREFIX + '/git/blobs':
            pub.app.require((path, pub.digest(pub.canonical(body))) in self.payloads, 'Unregistered blob payload')
            pub.app.require(isinstance(body, dict) and set(body) == {'encoding', 'content'} and body['encoding'] == 'base64', 'Unexpected blob payload')
            raw = base64.b64decode(body['content'], validate=True)
            sha = pub.blob(raw)
            pub.app.require(self.expected.get(sha) == body['content'], 'Blob outside exact accepted bundle')
            self.allow_object_read('git/blobs', sha)
            blob_path = pub.PREFIX + '/git/blobs/' + sha
            if sha in self.proven:
                pub.app.require(self.proven[sha] == body['content'], 'Prior proof content differs')
                result = {'sha': sha, 'encoding': 'base64', 'content': self.proven[sha],
                          'bark_provenance': 'PRIOR_EXACT_READBACK_PROVEN_BY_SUCCESSOR_JOURNAL_NOT_FRESH_GET'}
                self.actions[sha] = 'REUSED_BOUND_PRIOR_READBACK'
                self.reuse_counts['historical_rows'] += 1
            elif blob_path in self.cache:
                # Immutable object was read live earlier in this invocation.
                result = self.cache[blob_path]
                self.actions[sha] = 'REUSED_LIVE_EXACT_READBACK'
                self.reuse_counts['live_cache_rows'] += 1
            else:
                # The final acknowledged blob is mandatory. Only unacknowledged
                # expected objects may be absent and then created once.
                if sha != self.last:
                    self.optional.add(blob_path)
                result = self.wire('GET', blob_path)
                if result is None:
                    pub.app.require(sha != self.last, 'Acknowledged boundary blob missing')
                    self.actions[sha] = 'CREATE_MISSING_ONCE'
                    self.reuse_counts['created_blob_POSTs'] += 1
                    return self.wire(method, path, body)
                self.readback(sha, result)
                self.reuse_counts['live_blob_reads'] += 1
                if sha == self.last:
                    self.boundary_live_verified = True
                self.actions[sha] = 'REUSED_LIVE_EXACT_READBACK'
            self.cache[blob_path] = result
            return {'sha': sha}
        if method == 'GET' and path in self.cache:
            pub.app.require(path in self.reads and body is None, 'Unregistered cached read')
            return self.cache[path]
        if method == 'POST' and path == pub.PREFIX + '/git/trees':
            pub.app.require(self.boundary_live_verified, 'Boundary blob not verified live')
        return self.wire(method, path, body)


def load(state, op):
    pub.app.require(op in (CONTINUATION, KEY_VERIFIED_CONTINUATION), 'Only reviewed Task002 continuations are supported')
    pub.app.require_qualified_setup(state)
    pub.qualified_extension(state)
    record_raw = pub.app.private_read(state / 'blob-continuations' / (op + '.json'), limit=pub.LIMIT)
    record = json.loads(record_raw)
    pub.app.require(record.get('version') == 1 and record.get('status') == 'QUALIFIED_EXACT_PARTIAL_BLOB_CONTINUATION' and
                    record.get('operation_id') == op and record.get('original_operation_id') == ORIGINAL,
                    'Unqualified continuation')
    for field, module in [('continuation_sha256', sys.modules[__name__]), ('publisher_sha256', pub),
                          ('app_sha256', pub.app), ('handoff_sha256', pub.handoff)]:
        pub.app.require(record.get(field) == pub.digest(Path(module.__file__).read_bytes()), 'Qualified code changed')
    pub.app.require(record.get('technical_review') == 'PASS' and record.get('security_review') == 'PASS' and
                    record.get('tests') == 'PASS' and record.get('owner_scope') == 'OWNER_MIGRATION_DRAFT_ONLY', 'Review gates incomplete')
    old_raw = pub.app.private_read(state / 'requests' / (ORIGINAL + '.json'), limit=pub.BUNDLE_LIMIT * 2)
    pub.app.require(pub.digest(old_raw) == record.get('original_request_sha256'), 'Original request changed')
    original = pub.plan(json.loads(old_raw))
    pub.app.require(original['operation_id'] == ORIGINAL, 'Original operation differs')
    pub.acceptance(state, original)
    marker_raw = pub.app.private_read(state / 'publications' / (ORIGINAL + '.STARTED.json'))
    pub.app.require(pub.digest(marker_raw) == record.get('original_marker_sha256'), 'Original marker changed')
    pub.validate_marker(json.loads(marker_raw), old_raw, ORIGINAL)
    names = [ORIGINAL + '.' + str(i).zfill(4) + '.json' for i in range(1, 399)]
    pins = record.get('original_journals_sha256', {})
    pub.app.require(sorted(pins) == names and {f.name for f in (state / 'publications').glob(ORIGINAL + '.[0-9][0-9][0-9][0-9].json')} == set(names), 'Original journal set changed')
    records = []
    for name in names:
        raw = pub.app.private_read(state / 'publications' / name)
        pub.app.require(pub.digest(raw) == pins[name], 'Original journal changed')
        records.append(json.loads(raw))
    pub.app.require(not (state / 'publications' / (ORIGINAL + '.COMPLETE.json')).exists(), 'Original completed; do not duplicate')
    raw = pub.app.private_read(state / 'requests' / (op + '.json'), limit=pub.BUNDLE_LIMIT * 2)
    pub.app.require(pub.digest(raw) == record.get('request_sha256'), 'Continuation request changed')
    data = pub.plan(json.loads(raw))
    accepted = pub.acceptance(state, data)
    pub.app.require(accepted.get('recovery_required') is True and accepted.get('original_operation_id') == ORIGINAL,
                    'Missing exact recovery acceptance')
    pub.app.require(data['operation_id'] == op and data['files'][:len(original['files'])] == original['files'], 'Original file bundle changed')
    for key in ('parent_branch', 'parent_sha', 'base_branch', 'base_sha', 'title', 'message'):
        pub.app.require(data[key] == original[key], 'Original source/description changed')
    journal_proofs(original, records)
    if op == KEY_VERIFIED_CONTINUATION:
        verified_predecessor(state, record)
        pin = record.get('key_import_receipt_sha256')
        pub.app.require(isinstance(pin, str) and pub.re.fullmatch(r'[0-9a-f]{64}', pin) and
                        pub.digest(pub.app.private_read(state / 'credentials/IMPORT-RECEIPT.json')) == pin, 'Qualified key import receipt changed')
    return record, original, data, records, raw, record_raw


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('command', choices=['continue'])
    parser.add_argument('operation_id')
    args = parser.parse_args()
    state = pub.app.private_directory(pub.app.STATE)
    record, original, data, records, request_raw, record_raw = load(state, args.operation_id)
    folder = pub.app.private_directory(state / 'publications')
    marker = folder / (args.operation_id + '.STARTED.json')
    pub.app.require(not marker.exists(), 'One-shot continuation already started; reconcile without replay')
    pub.app.require(sys.stdin.isatty() and sys.stdout.isatty(), 'Owner-operated Terminal required')
    print(json.dumps({'operation_id': args.operation_id, 'files': len(data['files']), 'acknowledged_blobs_to_reuse': 398,
                      'prior_completed_readbacks': 397, 'boundary_blob_requires_live_read': True,
                      'source_body_changes': 'reviewed recovery helper/tests/evidence only', 'merge_allowed': False, 'V2_active': False}, indent=2))
    pub.app.require(input('Type CONTINUE to proceed: ') == 'CONTINUE', 'Continuation not authorized')
    password = pub.app.hidden('Local App-key passphrase (hidden, not saved): ').encode()
    _, _, _, _, checked_raw, checked_record = load(state, args.operation_id)
    pub.app.require(checked_raw == request_raw and checked_record == record_raw, 'Intent changed during confirmation')
    try:
        encrypted = unlock_before_start(state, password, record.get('key_import_receipt_sha256'))
    except (Exception, KeyboardInterrupt) as error:
        diagnostic = {'utc': pub.app.now(), 'operation_id': args.operation_id, 'phase': 'LOCAL_KEY_UNLOCK',
                      'error_class': type(error).__name__, 'publication_started': False, 'network_attempted': False,
                      'credential_values_recorded': False, 'automatic_retry_allowed': False, 'V2_active': False}
        pub.app.private_create(folder / (args.operation_id + '.LOCAL-UNLOCK-FAILED-' + str(time.time_ns()) + '.json'), pub.canonical(diagnostic) + b'\n')
        print(json.dumps(diagnostic), file=sys.stderr)
        raise
    pub.app.private_create(marker, pub.canonical({'utc': pub.app.now(), 'operation_id': args.operation_id,
        'request_sha256': pub.digest(request_raw), 'qualification_sha256': pub.digest(record_raw),
        'continuation_sha256': pub.digest(Path(__file__).read_bytes()), 'scope': 'EXACT_PARTIAL_BLOB_CONTINUATION_DRAFT_ONLY'}) + b'\n')
    trace = Trace()
    try:
        client = ResumeClient(data, original, records, trace)
        cfg = pub.app.config(json.loads(pub.app.private_read(state / 'app.json')))
        client.app_slug = cfg['slug']
        client.authenticate(cfg, encrypted, password)
        del password, encrypted
        # Revalidate preserved local intent after the human prompt/authentication,
        # immediately before the first source API action. Never refresh its pins.
        _, _, _, _, checked_raw, checked_record = load(state, args.operation_id)
        pub.app.require(checked_raw == request_raw and checked_record == record_raw, 'Intent changed after confirmation')
        require_absent_delivery(client, original)
        if args.operation_id == KEY_VERIFIED_CONTINUATION:
            require_absent_delivery(client, verified_predecessor(state, record))
        sequence = 0

        def log(kind, facts):
            nonlocal sequence
            sequence += 1
            entry = {'utc': pub.app.now(), 'effect': kind, **facts}
            if kind == 'blob':
                entry['publication_action'] = client.actions[facts['sha']]
            pub.app.private_create(folder / (args.operation_id + '.' + str(sequence).zfill(4) + '.json'), pub.canonical(entry) + b'\n')

        result = pub.publish(data, client, log)
        result.update(original_operation_id=ORIGINAL, acknowledged_blob_POSTs_replayed=False,
                      prior_source_flow_completed_readbacks=397, observed_blob_actions=client.reuse_counts,
                      boundary_blob_read_live=client.boundary_live_verified)
        pub.app.private_create(folder / (args.operation_id + '.COMPLETE.json'), pub.canonical(result) + b'\n')
        print(json.dumps(result))
    except (Exception, KeyboardInterrupt) as error:
        diagnostic = {'operation_id': args.operation_id, **trace.diagnostic(error)}
        pub.app.private_create(folder / (args.operation_id + '.STOPPED.json'), pub.canonical(diagnostic) + b'\n')
        print(json.dumps(diagnostic), file=sys.stderr)
        raise


if __name__ == '__main__':
    try:
        main()
    except (Exception, KeyboardInterrupt) as error:
        print('CONTROL blob continuation stopped: ' + type(error).__name__ + '. Preserve records; do not rerun. No credential contents printed.', file=sys.stderr)
        raise SystemExit(1)
