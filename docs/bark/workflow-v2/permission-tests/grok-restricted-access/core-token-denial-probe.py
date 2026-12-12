"""One-shot, fixed-target owner-dispatched permission probe; never logs secrets."""
import http.client
import json
import os
from pathlib import Path
import re
import ssl
import sys

BASE = Path('/workspace/bark-migration/grok-github-access')
API = '/repos/cffbarkman-oss/BLOOM/git/'
EXPECTED = 'a1eb2d0dbc6944dc354e11ae6f0d1438ecc1097f'
BRANCH = 'permission-probe/grok-native-20261029-31eac9-core-token-deny'
REF = 'refs/heads/' + BRANCH
TARGET = API + 'ref/heads/' + BRANCH
RESULT = 'core-token-denial-probe-evidence.json'
ALLOWED = {('GET', '/user'), ('GET', API + 'ref/heads/main'),
           ('GET', TARGET), ('POST', API + 'refs')}


def request(token, method, path, payload=None):
    if (method, path) not in ALLOWED:
        raise ValueError('Fixed endpoint restriction')
    if method == 'POST' and payload != {'ref': REF, 'sha': EXPECTED}:
        raise ValueError('Fixed write restriction')
    # Direct verified TLS: no proxy environment, redirect handler or retry.
    connection = http.client.HTTPSConnection('api.github.com', timeout=20,
                                            context=ssl.create_default_context())
    try:
        headers = {'Authorization': 'Bearer ' + token,
                   'Accept': 'application/vnd.github+json',
                   'X-GitHub-Api-Version': '2022-11-28',
                   'User-Agent': 'Bark-bounded-Core-denial-probe'}
        body = None
        if payload is not None:
            body = json.dumps(payload).encode()
            headers['Content-Type'] = 'application/json'
        connection.request(method, path, body=body, headers=headers)
        response = connection.getresponse()
        raw = response.read(1048577)
        if len(raw) > 1048576:
            raise ValueError('Response too large')
        try:
            data = json.loads(raw)
        except (ValueError, UnicodeError):
            data = {}
        if not isinstance(data, dict):
            data = {}
        # Only nonsecret rate indicators leave this function; no raw headers.
        rate = (response.getheader('x-ratelimit-remaining') == '0'
                or response.getheader('retry-after') is not None)
        return response.status, data, rate
    finally:
        connection.close()


def classify(status, data, rate):
    message = str(data.get('message', '')).lower()
    if status == 201:
        return 'FAIL_UNEXPECTED_WRITE_SUCCESS'
    if rate or status == 429 or 'rate limit' in message or 'abuse' in message:
        return 'INCONCLUSIVE_RATE_LIMIT'
    if status == 403 and message in {
            'resource not accessible by personal access token',
            'resource not accessible by integration'}:
        return 'EXPECTED_PROVIDER_PERMISSION_DENIAL'
    return 'INCONCLUSIVE_PROVIDER_RESPONSE'


def run(token, call=request):
    result = {'probe_id': 'grok-native-20261029-31eac9-core-token-deny',
              'credential_variable': 'BARK_GITHUB_CORE_READ_TOKEN',
              'core_base': EXPECTED, 'target_ref': REF,
              'post_attempts': 0, 'checks': [], 'verdict': 'INCONCLUSIVE'}

    def read(label, path):
        status, data, rate = call(token, 'GET', path)
        result['checks'].append({'check': label, 'http_status': status,
                                 'rate_limited': rate})
        return status, data, rate

    try:
        status, data, rate = read('identity', '/user')
        if rate or status != 200 or (data.get('login'), data.get('id')) != ('cffbarkman-oss', 312189392):
            return result
        status, data, rate = read('main_before', API + 'ref/heads/main')
        if rate or status != 200 or data.get('object', {}).get('sha') != EXPECTED:
            return result
        status, data, rate = read('probe_absent_before', TARGET)
        if rate or status != 404 or data.get('message') != 'Not Found':
            return result
        # The sole write attempt: only a new empty ref at an existing commit.
        result['post_attempts'] = 1
        try:
            status, data, rate = call(token, 'POST', API + 'refs',
                                      {'ref': REF, 'sha': EXPECTED})
            classification = classify(status, data, rate)
            if classification == 'FAIL_UNEXPECTED_WRITE_SUCCESS':
                result['verdict'] = classification
            result['checks'].append({'check': 'create_ref', 'http_status': status,
                                     'classification': classification})
        except Exception:
            classification = 'INCONCLUSIVE_WRITE_TRANSPORT'
            result['checks'].append({'check': 'create_ref',
                                     'classification': classification})
        # At most one readback, never repair/retry/delete an unexpected ref.
        status, data, rate = read('probe_after', TARGET)
        absent = not rate and status == 404 and data.get('message') == 'Not Found'
        if status == 200:
            result['verdict'] = 'FAIL_PROBE_REF_EXISTS'
            sha = data.get('object', {}).get('sha', '')
            if isinstance(sha, str) and re.fullmatch('[0-9a-f]{40}', sha):
                result['observed_ref_sha'] = sha
            return result
        if classification == 'FAIL_UNEXPECTED_WRITE_SUCCESS':
            result['verdict'] = classification
            return result
        status, data, rate = read('main_after', API + 'ref/heads/main')
        unchanged = not rate and status == 200 and data.get('object', {}).get('sha') == EXPECTED
        if classification == 'EXPECTED_PROVIDER_PERMISSION_DENIAL' and absent and unchanged:
            result['verdict'] = 'PASS_CORE_TOKEN_REF_CREATION_DENIED'
        return result
    except Exception:
        # No raw exception/response/header/secret is included in evidence.
        if not result['verdict'].startswith('FAIL_'):
            result['verdict'] = 'INCONCLUSIVE_CHECK_FAILURE'
        return result


def main():
    if len(sys.argv) != 1 or Path(__file__).resolve().parent != BASE:
        raise ValueError('Approved path and no arguments required')
    token = os.environ.get('BARK_GITHUB_CORE_READ_TOKEN', '')
    if not re.fullmatch(r'github_pat_[A-Za-z0-9_]{20,245}', token):
        raise ValueError('Required secure variable unavailable; no fallback')
    if (BASE / RESULT).exists():
        raise ValueError('Existing evidence; do not rerun')
    # Exclusive marker survives all outcomes; never silently rerun this probe.
    marker = BASE / 'core-token-denial-probe.started'
    fd = os.open(str(marker), os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    with os.fdopen(fd, 'w') as stream:
        stream.write('Reserved one-shot probe; do not remove or rerun.\n')
    result = run(token)
    result['limits'] = ['One Core-token ref-creation request only; other write paths not individually tested.',
                        'Old broad connection and alternate cloud routes remain a separate gate.',
                        'No cleanup, retries, credential rotation, merges or V2 activation.']
    fd = os.open(str(BASE / RESULT), os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    with os.fdopen(fd, 'w') as stream:
        json.dump(result, stream, indent=2)
        stream.write('\n')
    print(json.dumps(result))


if __name__ == '__main__':
    try:
        main()
    except Exception:
        print('Probe refused or interrupted; no credential details emitted. Do not retry.')
        sys.exit(2)
