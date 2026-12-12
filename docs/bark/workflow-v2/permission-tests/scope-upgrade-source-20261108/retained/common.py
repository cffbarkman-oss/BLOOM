"""Prepared operational native-auth constants/validation; no import-time I/O."""
import hashlib
import json
import re
from pathlib import Path

WORK = Path('/Users/charlesbarkman/Documents/Codex/2026-10-28/h/work')
PUBLIC = WORK / 'migration/scripts/bark_deepseek_auth_v1'
STATE = WORK / 'v2-local/state/deepseek-command-auth'
PYTHON = '/Users/charlesbarkman/.cache/codex-runtimes/codex-primary-runtime/dependencies/python/bin/python3'
NATIVE = '/Applications/ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex'
ENDPOINT = 'https://api.deepseek.com/responses'
ORIGIN = 'https://api.deepseek.com/'
MODEL = 'deepseek-flash'
INTENT = 'DeepSeek-V4.1-Flash-1017'
PROPOSAL = 'PROMPTS-DS-CODEX-QUALIFICATION-20261106'
PROPOSAL_SHA256 = 'ca0d1c78df182f633958a0abbabe32386f89ea238c18a60e3afa976350bb5078'
ROLES = tuple(f'working-{n}' for n in range(2, 7))
MAX_TOKEN = 2048
SCOPE = tuple('qualification/deepseek-codex-roundtrip/' + p for p in
              ['notes.txt', 'payload.bin', 'tool.sh', 'obsolete.txt', 'test_fixture.py', 'SELF-REVIEW.txt'])


class BoundaryError(ValueError): pass


def require(ok, reason):
    if not ok: raise BoundaryError(reason)


def digest(data): return hashlib.sha256(data).hexdigest()
def canonical(value):
    return json.dumps(value, sort_keys=True, separators=(',', ':'), ensure_ascii=False, allow_nan=False).encode()


def usage_metadata(response):
    """Preserve actual numeric usage only; missing is unknown, never invented zero."""
    if response.get('usage') is None: return {'status': 'NOT_REPORTED', 'counters': None}
    def numeric_tree(value, depth=0):
        require(type(value) is dict and depth <= 3 and len(value) <= 64, 'Malformed provider usage object')
        out = {}
        for key, item in value.items():
            require(type(key) is str and re.fullmatch(r'[a-z][a-z0-9_]{0,63}', key), 'Malformed usage counter name')
            if type(item) is dict: out[key] = numeric_tree(item, depth+1)
            else:
                import math
                require(type(item) in (int, float) and math.isfinite(item) and item >= 0, 'Malformed numeric usage counter')
                out[key] = item
        return out
    return {'status': 'REPORTED', 'counters': numeric_tree(response['usage'])}


def role(value):
    require(value in ROLES, 'Unknown fixed worker')
    return value


def operation(value):
    require(type(value) is str and re.fullmatch(r'[a-z0-9][a-z0-9-]{7,95}', value), 'Invalid operation identity')
    return value


def token_bytes(value):
    require(type(value) in (str, bytes, bytearray), 'Invalid credential input type')
    try: data = value.encode('ascii') if type(value) is str else bytes(value)
    except UnicodeError: raise BoundaryError('Credential must be an opaque ASCII bearer value') from None
    require(1 <= len(data) <= MAX_TOKEN and re.fullmatch(rb'[A-Za-z0-9._~+/=-]+', data), 'Credential outside reviewed opaque bearer bound')
    return data


def clean_environment(worker, home=None):
    role(worker)
    # Literal values only. Never consult/inherit caller secret values.
    return {'PATH': '/usr/bin:/bin', 'LANG': 'C', 'LC_ALL': 'C',
            'HOME': str(home or STATE / 'bootstrap-home'), 'TMPDIR': str(WORK / 'v2-local/state' / worker / 'tmp'),
            'GIT_CONFIG_GLOBAL': '/dev/null', 'GIT_CONFIG_NOSYSTEM': '1', 'GIT_NO_REPLACE_OBJECTS': '1'}


def validate_binding(binding, worker, admitted=False):
    role(worker)
    require(type(binding) is dict and binding.get('schema') == 'BARK_DEEPSEEK_PILOT_BINDING_V1', 'Binding schema')
    require(binding.get('worker') == 'WORKING ' + worker.split('-')[1], 'Binding worker')
    require(binding.get('provider') == 'deepseek' and binding.get('model_alias') == MODEL and
            binding.get('model_intent') == INTENT and binding.get('reasoning') == 'high', 'Approved provider/model binding')
    require(binding.get('phase') in ('phase_one', 'phase_two'), 'Fixed pilot phase')
    auth = binding.get('auth', {})
    require(auth.get('endpoint') == ENDPOINT and auth.get('proposal_id') == PROPOSAL, 'Fixed identity request plan')
    require(type(auth.get('identity_calls')) is int and auth['identity_calls'] == 1 and
            type(auth.get('native_sessions')) is int and auth['native_sessions'] == 1 and
            auth.get('identity_before_fixture_effects') is True, 'Finite ordered call plan')
    missing = [k for k in ('task_id', 'issue_url', 'reservation_id', 'ownership_epoch', 'operation_id',
                          'base_commit', 'base_tree', 'specification_sha256', 'assignment_sha256', 'proposal_sha256', 'profile_sha256', 'effective_profile_sha256',
                          'runtime_sha256', 'context_pin_sha256', 'worktree_root') if binding.get(k) is None]
    if not admitted: return missing
    require(not missing, 'Canonical allocation/admission incomplete')
    require(binding.get('status') == 'CONTROL_ADMITTED_OWNER_MANUAL_DISPATCH', 'No admitted dispatch')
    require(type(binding['task_id']) is str and re.fullmatch(r'[0-9]{3,}', binding['task_id']), 'Task number')
    require(type(binding['issue_url']) is str and re.fullmatch(r'https://github.com/cffbarkman-oss/BLOOM/issues/[1-9][0-9]*', binding['issue_url']), 'Canonical Issue')
    require(type(binding['ownership_epoch']) is int and binding['ownership_epoch'] > 0, 'Reservation epoch')
    operation(binding['operation_id'])
    for key in ('base_commit', 'base_tree'):
        require(re.fullmatch(r'[0-9a-f]{40}', binding[key]) is not None, 'Unpinned base/tree')
    require(binding['proposal_sha256'] == PROPOSAL_SHA256, 'Existing proposal changed')
    for key in ('specification_sha256', 'assignment_sha256', 'proposal_sha256', 'profile_sha256', 'effective_profile_sha256', 'runtime_sha256', 'context_pin_sha256'):
        require(re.fullmatch(r'[0-9a-f]{64}', binding[key]) is not None, 'Unpinned source/profile')
    worktree = Path(binding['worktree_root'])
    require(worktree.is_absolute() and worktree.is_relative_to(WORK / 'v2-local/worktrees') and '..' not in worktree.parts,
            'Task root outside approved worktrees')
    require(tuple(binding.get('scope', ())) == SCOPE, 'Existing qualification scope only')
    require(auth.get('standing_authorization_recorded') is True and auth.get('existing_api_billing_only') is True,
            'Recorded scope/billing missing')
    return []


def request_body():
    # Public, fixed no-tool request. Identity comes only from response.model,
    # never the model's marker/prose. No task/project data or credential input.
    return json.dumps({'model': MODEL, 'input': 'Return only BARK_NATIVE_AUTH_CHECK. Do not call tools.',
                       'tools': [], 'stream': False}, separators=(',', ':')).encode()


def identity_receipt(binding, response, status, mapping_pin, profile_pin, runtime_pin, secret, *, effective_profile_pin):
    require(type(status) is int and status == 200 and type(response) is dict, 'Identity response status/schema')
    model, response_id = response.get('model'), response.get('id')
    require(type(model) is str and 1 <= len(model) <= 160 and type(response_id) is str and 1 <= len(response_id) <= 256,
            'Actual returned identity missing')
    output = response.get('output', [])
    require(type(output) is list, 'Identity output schema')
    calls = sum(type(item) is dict and type(item.get('type')) is str and item['type'].endswith('_call') for item in output)
    require(calls == 0, 'Unexpected tool call in no-tool identity phase')
    require(type(effective_profile_pin) is str and re.fullmatch(r'[0-9a-f]{64}',effective_profile_pin) and
            effective_profile_pin == binding.get('effective_profile_sha256'), 'Actual rendered profile receipt mismatch')
    value = {'schema': 'BARK_DEEPSEEK_IDENTITY_RECEIPT_V1', 'operation_id': binding['operation_id'],
             'task_id': binding['task_id'], 'issue_url': binding['issue_url'], 'worker': binding['worker'],
             'provider': 'deepseek', 'requested_model': MODEL, 'model_intent': INTENT,
             'endpoint': ENDPOINT, 'http_status': status, 'response_id': response_id, 'returned_model': model,
             'request_sha256': digest(request_body()), 'documentary_mapping_sha256': mapping_pin,
             'profile_sha256': profile_pin, 'runtime_sha256': runtime_pin,
             'effective_profile_sha256': effective_profile_pin,
             'no_tools_requested': True, 'tool_calls_observed': calls, 'output_used_as_identity': False,
             'provider_usage': usage_metadata(response)}
    require(token_bytes(secret) not in json.dumps(value, sort_keys=True).encode(), 'Credential echo in identity metadata')
    return value
