"""Future-only typed CONTROL integration merge; ordinary publication only.

Uninstalled candidate. Reuses the existing App, protected storage and publication
acceptance. No arbitrary API, source publication, review, release or activation.
Each PR permits one normal admitted attempt; uncertainty requires separate
reviewed reconciliation, never a changed operation name or automatic retry.
"""
import argparse
import collections
import datetime
import hashlib
import importlib.metadata
import json
from pathlib import Path
import re
import sys
import urllib.error
import urllib.request

SCRIPTS = Path('/Users/charlesbarkman/Documents/Codex/2026-10-28/h/work/migration/scripts')
sys.path.insert(0, str(SCRIPTS))
import bark_control_app as app
import bark_control_publish as publication

PREFIX = '/repos/' + app.REPO
BRANCH = 'workstreams/ps04-integration-2026-10-26'
BOT = 'bark-control-cffbarkman-oss[bot]'
APP_ID = 5541072
INSTALLATION_ID = 176882537
LIMIT = 8 * 1024 * 1024
NAMES = {'Static artifact integrity', 'Bark workflow contract and handoff', 'Bark accepted runtime contracts'}
ROUTES = {'owner_manual_and_browser', 'control_operator_and_app', 'old_working_coordinator',
          'sdk_destination', 'native_and_local_workers', 'grok_cursor_cloud_routes',
          'github_auto_merge_and_workflows'}


def digest(raw):
    return hashlib.sha256(raw).hexdigest()


def canonical(value):
    return json.dumps(value, sort_keys=True, separators=(',', ':'), allow_nan=False).encode()


def strict_json(raw):
    def unique(pairs):
        result = {}
        for key, value in pairs:
            app.require(key not in result, 'Duplicate JSON field')
            result[key] = value
        return result
    def invalid(_):
        raise app.BoundaryError('Nonfinite JSON value')
    return json.loads(raw, object_pairs_hook=unique, parse_constant=invalid)


def intent(value):
    fields = {'version', 'operation_id', 'repository', 'pr_number', 'head_sha', 'base_sha',
              'tree_sha', 'main_sha', 'base_branch', 'head_branch', 'human_review_id',
              'check_ids', 'publication_operation', 'publication_kind', 'commit_title', 'commit_message'}
    app.require(type(value) is dict and set(value) == fields and type(value['version']) is int and value['version'] == 1,
                'Unexpected merge intent schema')
    publication.operation(value['operation_id'])
    publication.operation(value['publication_operation'])
    app.require(value['operation_id'] != value['publication_operation'], 'Separate merge operation required')
    app.require(value['repository'] == app.REPO and value['base_branch'] == BRANCH,
                'Only the existing Bark integration branch is allowed')
    app.require(type(value['pr_number']) is int and value['pr_number'] >= 21,
                'Completed and historical PRs cannot use this future-only interface')
    app.require(type(value['human_review_id']) is int and value['human_review_id'] > 0, 'Exact human review required')
    for name in ['head_sha', 'base_sha', 'tree_sha', 'main_sha']:
        app.require(type(value[name]) is str and re.fullmatch('[0-9a-f]{40}', value[name]), 'Invalid immutable source pin')
    app.require(value['head_branch'] == 'control/' + value['publication_operation'] and
                value['publication_kind'] == 'ordinary-single-parent', 'Unsupported publication binding')
    ids = value['check_ids']
    app.require(type(ids) is list and len(ids) == len(set(ids)) == 6 and
                all(type(i) is int and i > 0 for i in ids), 'Six exact check IDs required')
    for name, bound in [('commit_title', 200), ('commit_message', 4000)]:
        app.require(type(value[name]) is str and 0 < len(value[name]) <= bound, 'Missing merge attribution text')
    app.require('\n' not in value['commit_title'], 'Invalid merge title')
    try:
        publication.handoff.validate_file_bytes('merge-intent.json', canonical(value))
    except ValueError:
        raise app.BoundaryError('Sensitive content rejected from merge intent') from None
    return value


def payload(s):
    return {'sha': s['head_sha'], 'merge_method': 'merge',
            'commit_title': s['commit_title'], 'commit_message': s['commit_message']}


def paths(s):
    p = PREFIX + '/pulls/' + str(s['pr_number'])
    return {'pr': p, 'ref': PREFIX + '/git/ref/heads/' + BRANCH,
            'main': PREFIX + '/git/ref/heads/main', 'reviews': p + '/reviews?per_page=100',
            'checks': PREFIX + '/commits/' + s['head_sha'] + '/check-runs?filter=all&per_page=100',
            'open_prs': PREFIX + '/pulls?state=open&per_page=100',
            'head': PREFIX + '/git/commits/' + s['head_sha'], 'merge': p + '/merge'}


def source_hashes():
    return {'merge': digest(Path(__file__).read_bytes()), 'helper': digest(Path(app.__file__).read_bytes()),
            'publisher': digest(Path(publication.__file__).read_bytes()),
            'handoff': digest(Path(publication.handoff.__file__).read_bytes()),
            'python': digest(Path(sys.executable).read_bytes())}


def exact_app_config(cfg):
    app.config(cfg)
    app.require(cfg['app_id'] == APP_ID and cfg['installation_id'] == INSTALLATION_ID and
                cfg['slug'] + '[bot]' == BOT, 'Only the owner-approved CONTROL App identity is supported')
    return cfg


def validate_ordinary_publication(state, s, q):
    op = s['publication_operation']
    raw = app.private_read(state / 'requests' / (op + '.json'), limit=publication.BUNDLE_LIMIT * 2)
    app.require(digest(raw) == q['publication_request_sha256'], 'Publication request changed')
    p = publication.plan(strict_json(raw))
    publication.acceptance(state, p)
    app.require(p['operation_id'] == op and p['head_branch'] == s['head_branch'] and
                p['parent_sha'] == p['base_sha'] == s['base_sha'] and p['base_branch'] == BRANCH,
                'Publication source/destination substitution')
    started = app.private_read(state / 'publications' / (op + '.STARTED.json'))
    app.require(digest(started) == q['publication_started_sha256'], 'Publication start record changed')
    publication.validate_marker(strict_json(started), raw, op)
    complete = app.private_read(state / 'publications' / (op + '.COMPLETE.json'))
    app.require(digest(complete) == q['publication_complete_sha256'], 'Publication completion record changed')
    c = strict_json(complete)
    fields = {'operation_id', 'commit', 'source_parent_commit', 'commit_attribution', 'pr_url', 'pr_number',
              'draft', 'merged', 'human_review_eligibility_tested', 'CI_status', 'V2_active'}
    app.require(type(c) is dict and set(c) == fields, 'Only the actual ordinary publication schema is supported')
    app.require(c['operation_id'] == op and c['commit'] == s['head_sha'] and
                c['source_parent_commit'] == s['base_sha'] and c['pr_number'] == s['pr_number'] and
                c['pr_url'] == 'https://github.com/' + app.REPO + '/pull/' + str(s['pr_number']) and
                c['commit_attribution'] == 'APP_AUTHOR_GITHUB_VERIFIED_SERVICE_COMMITTER' and
                c['draft'] is True and c['merged'] is False and c['human_review_eligibility_tested'] is False and
                c['CI_status'] == 'NOT_QUALIFIED_BY_PUBLICATION' and c['V2_active'] is False,
                'Wrong or incomplete ordinary source publication')
    # Publication-time facts stay immutable. Current Ready/review/CI are live checks.
    return {'request_sha256': digest(raw), 'started_sha256': digest(started), 'complete_sha256': digest(complete)}


def writer_hold(s, hold, *, owner_authorized=False, now=None):
    now = datetime.datetime.now(datetime.timezone.utc) if now is None else now
    app.require(type(hold) is dict and hold.get('operation_id') == s['operation_id'] and
                hold.get('repository') == app.REPO and hold.get('branch') == BRANCH and
                hold.get('head') == s['head_sha'] and hold.get('base') == s['base_sha'], 'Wrong writer-hold binding')
    app.require(hold.get('owner_gate') == 'EXPLICIT_FINAL_TTY_PHRASE_ALSO_CONFIRMS_PROSPECTIVE_HOLD' and
                hold.get('owner_phrase') == 'MERGE PR' + str(s['pr_number']), 'Missing exact prospective owner gate')
    start = datetime.datetime.fromisoformat(hold['valid_from'])
    expiry = datetime.datetime.fromisoformat(hold['admission_expires'])
    app.require(start.tzinfo is not None and expiry.tzinfo is not None and start <= now < expiry,
                'Stale writer-hold admission; expiry never releases an admitted hold')
    app.require(hold.get('trust_model') == 'TRUSTED_OWNER_WRITER_EXCLUSION_NOT_SERVER_ATOMICITY' and
                hold.get('release_rule') == 'EXPLICIT_OPERATOR_RELEASE_AFTER_POSTMERGE_OR_RECONCILIATION' and
                hold.get('unresolved_routes') == [], 'Writer exclusion unresolved or overstated')
    rows = hold.get('known_writer_routes')
    app.require(type(rows) is list and len(rows) == len(ROUTES) and
                {r.get('route') for r in rows if type(r) is dict} == ROUTES and
                all(type(r) is dict and r.get('held') is True and r.get('evidence') and r.get('qualification') for r in rows),
                'Incomplete current known-writer evidence')
    return {'sha256': digest(canonical(hold)), 'owner_authorized_at_entry': owner_authorized is True,
            'server_base_CAS': False, 'release_rule': hold['release_rule']}


def load_qualified(state, operation, *, existing_admission_sha256=None):
    op = publication.operation(operation)
    app.require_qualified_setup(state)
    publication.qualified_extension(state)
    app.require(importlib.metadata.version('cryptography') == '50.0.2', 'Qualified cryptography runtime required before hidden entry')
    raw = app.private_read(state / 'merge-requests' / (op + '.json'))
    s = intent(strict_json(raw))
    app.require(s['operation_id'] == op, 'Wrong operation request')
    q = strict_json(app.private_read(state / 'merge-qualifications' / (op + '.json')))
    fields = {'version', 'verdict', 'request_sha256', 'source_hashes', 'CONTROL_review', 'security_review',
              'negative_controls', 'evidence', 'publication_request_sha256', 'publication_started_sha256',
              'publication_complete_sha256', 'writer_hold_sha256', 'app_config_sha256'}
    app.require(type(q) is dict and set(q) == fields and type(q['version']) is int and q['version'] == 1 and
                q['verdict'] == 'ACCEPT_EXACT_ORDINARY_PUBLICATION_INTEGRATION_MERGE' and
                q['request_sha256'] == digest(raw) and q['source_hashes'] == source_hashes(), 'Merge interface/source is not qualified')
    app.require(all(q[k] == 'PASS' for k in ['CONTROL_review', 'security_review', 'negative_controls']) and
                type(q['evidence']) is list and q['evidence'] and all(type(x) is str and x for x in q['evidence']),
                'Independent merge qualification incomplete')
    cfg_raw = app.private_read(state / 'app.json')
    app.require(digest(cfg_raw) == q['app_config_sha256'], 'Approved App configuration changed')
    exact_app_config(strict_json(cfg_raw))
    validate_ordinary_publication(state, s, q)
    hold_raw = app.private_read(state / 'merge-holds' / (op + '.json'))
    app.require(digest(hold_raw) == q['writer_hold_sha256'], 'Protected writer exclusion changed')
    hold = strict_json(hold_raw)
    writer_hold(s, hold)
    folder = app.private_directory(state / 'merge-attempts' / str(s['pr_number']))
    files = list(folder.iterdir())
    if existing_admission_sha256 is None:
        app.require(not files, 'This PR already has attempt records; separate reconciliation required')
    else:
        expected = folder / (s['operation_id'] + '.ADMITTED.json')
        app.require(files == [expected] and digest(app.private_read(expected)) == existing_admission_sha256,
                    'Only this exact owner admission may survive the post-authentication recheck')
    return s, q, hold, folder


class MergeClient:
    def __init__(self, s):
        self.spec = strict_json(canonical(intent(s)))
        self.path = paths(self.spec)
        self.auth = app.Client()
        self.token = None
        self.write_attempted = False
        self.successful_merge_sha = None
        self.last_phase = 'NOT_AUTHENTICATED'
        self.last_http_status = None
        self.last_pr_shape = None
        self.reads = {v for k, v in self.path.items() if k != 'merge'}

    def authenticate(self, cfg, encrypted, password):
        exact_app_config(cfg)
        outer = self
        class AuthOnly:
            def call(self, method, path, authorization, body=None):
                outer.last_phase = 'SCOPED_APP_AUTHENTICATION'
                result = outer.auth.call(method, path, authorization, body)
                if method == 'POST':
                    outer.token = result.get('token')
                return result
        result = app.verify_access(cfg, encrypted, password, AuthOnly())
        app.require(self.token and result['main_read_sha'] == self.spec['main_sha'] and
                    result.get('app_id') == APP_ID and result.get('installation_id') == INSTALLATION_ID and
                    result.get('app_slug', '') + '[bot]' == BOT, 'Scoped token/App/main identity mismatch')

    def merged_commit(self, sha):
        app.require(self.write_attempted and self.successful_merge_sha == sha and
                    type(sha) is str and re.fullmatch('[0-9a-f]{40}', sha), 'No matching successful PUT commit SHA')
        self.reads.add(PREFIX + '/git/commits/' + sha)

    def call(self, method, path, body=None):
        app.require(self.token, 'Scoped CONTROL authentication required')
        write = method == 'PUT' and path == self.path['merge'] and body == payload(self.spec)
        app.require((method == 'GET' and path in self.reads and body is None) or write, 'Outside operation-bound merge surface')
        self.last_phase = 'MERGE_PUT' if write else next((k.upper() for k, v in self.path.items() if v == path), 'MERGED_COMMIT')
        self.last_http_status = None
        if write:
            app.require(not self.write_attempted, 'One PUT only; preserve and reconcile')
            self.write_attempted = True  # before any I/O, including uncertain response
        request = urllib.request.Request('https://api.github.com' + path, method=method,
            data=canonical(body) if body is not None else None,
            headers={'Authorization': 'Bearer ' + self.token, 'Accept': 'application/vnd.github+json',
                     'Content-Type': 'application/json', 'X-GitHub-Api-Version': '2026-03-10'})
        try:
            with self.auth.opener.open(request, timeout=30) as response:
                app.require('rel="next"' not in response.headers.get('Link', ''), 'Incomplete pagination')
                raw = response.read(LIMIT + 1)
                app.require(len(raw) <= LIMIT, 'Oversized merge response')
        except urllib.error.HTTPError as error:
            self.last_http_status = error.code
            raise app.BoundaryError('Operation-bound GitHub request rejected; preserve receipts') from None
        result = strict_json(raw)
        if method == 'GET' and path == self.path['pr']:
            keys = ['number', 'user', 'head', 'base', 'merged', 'draft', 'state', 'merge_commit_sha', 'merged_by']
            self.last_pr_shape = {k: type(result[k]).__name__ if type(result) is dict and k in result else 'ABSENT' for k in keys}
        if write and type(result) is dict and result.get('merged') is True and \
                type(result.get('sha')) is str and re.fullmatch('[0-9a-f]{40}', result['sha']):
            self.successful_merge_sha = result['sha']
        return result


def pr_identity(s, p, *, merged=False):
    app.require(type(p) is dict and p.get('number') == s['pr_number'] and p.get('user', {}).get('login') == BOT, 'Wrong PR identity')
    app.require(p.get('head', {}).get('sha') == s['head_sha'] and p['head'].get('ref') == s['head_branch'] and
                p.get('base', {}).get('ref') == BRANCH, 'Wrong head/ref/target')
    for key in ['head', 'base']:
        repo = p[key].get('repo') or {}
        app.require(repo.get('id') == app.REPO_ID and repo.get('full_name') == app.REPO, 'Repository substitution')
    app.require(p.get('merged') is merged and p.get('draft') is False, 'Unexpected PR state')
    if not merged:
        app.require(p['base'].get('sha') == s['base_sha'] and p.get('state') == 'open' and
                    p.get('mergeable') is True and p.get('mergeable_state') == 'clean', 'Changed or unqualified merge conditions')


def preflight(client):
    s, p = client.spec, client.path
    pr_identity(s, client.call('GET', p['pr']))
    app.require(client.call('GET', p['ref']).get('object', {}).get('sha') == s['base_sha'], 'Target changed')
    app.require(client.call('GET', p['main']).get('object', {}).get('sha') == s['main_sha'], 'Main changed')
    h = client.call('GET', p['head'])
    app.require(h.get('sha') == s['head_sha'] and h.get('tree', {}).get('sha') == s['tree_sha'], 'Accepted tree changed')
    reviews = client.call('GET', p['reviews'])
    app.require(type(reviews) is list, 'Invalid review inventory')
    latest = {}
    for r in sorted(reviews, key=lambda x: x['id']):
        if r.get('state') not in {'PENDING', 'COMMENTED'}:
            latest[r['user']['login']] = r
    r = latest.get('cffbarkman-oss', {})
    app.require(r.get('id') == s['human_review_id'] and r.get('state') == 'APPROVED' and
                r.get('commit_id') == s['head_sha'] and r.get('user', {}).get('id') == 312189392,
                'Exact independent human approval missing')
    app.require(not any(r.get('state') == 'CHANGES_REQUESTED' for r in latest.values()), 'Unresolved requested changes')
    checks = client.call('GET', p['checks']); rows = checks.get('check_runs')
    app.require(type(rows) is list and checks.get('total_count') == len(rows) == 6 and
                {r.get('id') for r in rows} == set(s['check_ids']) and
                collections.Counter(r.get('name') for r in rows) == collections.Counter({n: 2 for n in NAMES}),
                'Changed or incomplete check inventory')
    app.require(all(r.get('head_sha') == s['head_sha'] and r.get('status') == 'completed' and
                    r.get('conclusion') == 'success' and r.get('app', {}).get('slug') == 'github-actions' for r in rows),
                'Exact-head GitHub Actions checks not successful')
    open_prs = client.call('GET', p['open_prs'])
    app.require(type(open_prs) is list and all(x.get('auto_merge') is None for x in open_prs
                if x.get('base', {}).get('ref') == BRANCH), 'Observed competing auto-merge route')
    pr_identity(s, client.call('GET', p['pr']))
    return {'pr_number': s['pr_number'], 'head': s['head_sha'], 'base': s['base_sha'],
            'tree': s['tree_sha'], 'human_review_id': s['human_review_id'], 'checks': 6, 'V2_active': False}


def merge_once(client, record, hold, *, owner_authorized=False):
    app.require(owner_authorized is True, 'Explicit owner manual gate required')
    s, p = client.spec, client.path
    exclusion = writer_hold(s, hold, owner_authorized=True)
    before = preflight(client)
    writer_hold(s, hold, owner_authorized=True)
    record('STARTED', {'operation_id': s['operation_id'], **before, 'writer_exclusion': exclusion})
    result = client.call('PUT', p['merge'], payload(s))
    safe_result = {'merged': result.get('merged') is True if type(result) is dict else False,
                   'sha': result.get('sha') if type(result) is dict and type(result.get('sha')) is str and
                   re.fullmatch('[0-9a-f]{40}', result['sha']) else None,
                   'raw_response_recorded': False}
    record('PUT-RESULT', safe_result)
    app.require(type(result) is dict and result.get('merged') is True, 'PUT result uncertain; reconcile without retry')
    sha = result.get('sha'); client.merged_commit(sha)
    c = client.call('GET', PREFIX + '/git/commits/' + sha)
    app.require(c.get('sha') == sha and c.get('tree', {}).get('sha') == s['tree_sha'] and
                [x.get('sha') for x in c.get('parents', [])] == [s['base_sha'], s['head_sha']], 'Merge source/parents/tree mismatch')
    merged = client.call('GET', p['pr']); pr_identity(s, merged, merged=True)
    app.require(merged.get('state') == 'closed' and merged.get('merged_by', {}).get('login') == BOT, 'Merged actor/state mismatch')
    # F002: absence of this optional projection never supplies commit identity.
    # Explicit null/conflict still fails; PUT+immutable tree/parents+target remain mandatory.
    if 'merge_commit_sha' in merged:
        app.require(merged['merge_commit_sha'] == sha, 'Conflicting PR merge summary')
    app.require(client.call('GET', p['ref']).get('object', {}).get('sha') == sha, 'Target advanced; reconcile')
    app.require(client.call('GET', p['main']).get('object', {}).get('sha') == s['main_sha'], 'Main advanced; reconcile')
    outcome = {'operation_id': s['operation_id'], 'pr_number': s['pr_number'], 'merge_commit': sha,
               'head': s['head_sha'], 'previous_base': s['base_sha'], 'tree': s['tree_sha'],
               'human_review_id': s['human_review_id'], 'merge_put_attempts': 1,
               'PR_merge_SHA_field': 'MATCHED' if 'merge_commit_sha' in merged else 'ABSENT_VERIFIED_BY_OTHER_MANDATORY_PROOFS',
               'post_merge_CI': 'PENDING_ACTUAL_MERGED_HEAD_VERIFICATION', 'task_allocation_performed': False,
               'writer_hold_released': False, 'operational_CONTROL_transfer': False, 'V2_active': False}
    record('COMPLETE', outcome)
    return outcome


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('command', choices=['merge']); parser.add_argument('operation_id')
    args = parser.parse_args()
    state = app.private_directory(app.STATE)
    s, q, hold, folder = load_qualified(state, args.operation_id)
    app.require(sys.stdin.isatty() and sys.stdout.isatty(), 'Owner-operated Terminal required')
    print(json.dumps({'pr_number': s['pr_number'], 'head': s['head_sha'], 'base': s['base_sha'],
                      'tree': s['tree_sha'], 'human_review_id': s['human_review_id'],
                      'method': 'merge', 'main_changes': False, 'V2_active': False}, indent=2))
    phrase = 'MERGE PR' + str(s['pr_number'])
    app.require(input('Type ' + phrase + ' to confirm this one merge AND keep the specified writers held: ') == phrase,
                'Owner did not authorize merge/prospective hold')
    s2, q2, hold2, folder2 = load_qualified(state, args.operation_id)
    app.require((s, q, hold, folder) == (s2, q2, hold2, folder2), 'Qualification changed during owner input')
    client = None; admitted = False
    try:
        admission_raw = canonical({
            'operation_id': s['operation_id'], 'pr_number': s['pr_number'], 'owner_phrase': phrase,
            'owner_authorized_merge_and_prospective_hold': True, 'request_sha256': q['request_sha256'],
            'source_hashes': q['source_hashes'], 'admitted_utc': app.now(), 'V2_active': False}) + b'\n'
        app.private_create(folder / (s['operation_id'] + '.ADMITTED.json'), admission_raw)
        admitted = True
        password = app.hidden('Local App-key passphrase (hidden, not saved): ').encode()
        cfg = app.config(strict_json(app.private_read(state / 'app.json')))
        client = MergeClient(s)
        client.authenticate(cfg, app.private_read(state / 'credentials/app-key.pkcs8.pem'), password)
        del password
        # Recheck every protected request/qualification/publication/hold byte and
        # source/runtime pin after hidden entry. Only our exact admission is allowed.
        s3, q3, hold3, folder3 = load_qualified(state, args.operation_id,
                                                existing_admission_sha256=digest(admission_raw))
        app.require((s, q, hold, folder) == (s3, q3, hold3, folder3),
                    'Protected source qualification changed during authentication')
        def record(kind, value):
            app.private_create(folder / (s['operation_id'] + '.' + kind + '.json'), canonical(value) + b'\n')
        result = merge_once(client, record, hold3, owner_authorized=True)
        print(json.dumps(result, indent=2))
    except (Exception, KeyboardInterrupt) as error:
        if admitted:
            facts = {'operation_id': s['operation_id'], 'error_class': type(error).__name__,
                     'last_phase': client.last_phase if client else 'HIDDEN_ENTRY_OR_LOCAL_CONFIG',
                     'http_status': client.last_http_status if client else None,
                     'last_pr_field_types': client.last_pr_shape if client else None,
                     'merge_put_attempted': client.write_attempted if client else False,
                     'automatic_retry_allowed': False, 'credential_values_recorded': False, 'V2_active': False}
            try:
                app.private_create(folder / (s['operation_id'] + '.FAILURE.json'), canonical(facts) + b'\n')
            except Exception:
                print('Failure receipt unavailable; preserve existing admission records.', file=sys.stderr)
            print(json.dumps(facts), file=sys.stderr)
        raise
    finally:
        if client:
            client.token = None


if __name__ == '__main__':
    try:
        main()
    except (Exception, KeyboardInterrupt) as error:
        print('CONTROL typed merge stopped: ' + type(error).__name__ + '. Preserve receipts; do not rerun. No credential values printed.', file=sys.stderr)
        raise SystemExit(1)
