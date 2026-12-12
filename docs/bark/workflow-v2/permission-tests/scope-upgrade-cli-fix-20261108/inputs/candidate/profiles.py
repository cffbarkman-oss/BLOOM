"""Reproducible isolated DeepSeek auth profiles; no live profile mutation."""
import copy
import json
from pathlib import Path


def render(base, worker, common, task_root=None, task_scope=None):
    common.role(worker)
    value = copy.deepcopy(base)
    provider = value['model_providers']['deepseek']
    common.require(value['model_provider'] == 'deepseek' and value['model'] == common.MODEL and
                   value['model_reasoning_effort'] == 'high' and provider['base_url'] == common.ORIGIN and
                   provider['wire_api'] == 'responses', 'Existing selected model/provider changed')
    common.require(set(provider) == {'name', 'base_url', 'wire_api', 'env_key'} and
                   provider['env_key'] == 'DEEPSEEK_API_KEY', 'Unexpected old auth source')
    del provider['env_key']
    provider.update({'request_max_retries': 0, 'stream_max_retries': 0,
        'auth': {'command': common.PYTHON, 'args': ['-I', '-B', str(common.PUBLIC / 'resolver.py'), worker],
                 'cwd': str(common.PUBLIC), 'timeout_ms': 10000, 'refresh_interval_ms': 0}})
    value['cli_auth_credentials_store'] = 'ephemeral'
    fs = value['permissions']['worker']['filesystem']
    # Reuse observed policy syntax/bytes. Never invent a deny/none value.
    # The private root lies outside every existing explicit absolute grant;
    # current-runtime denial of this profile's ungranted private paths is
    # separately preserved as finite evidence, not inferred from :minimal.
    for path, access in fs.items():
        if path.startswith('/') and access in ('read', 'write'):
            common.require(not common.STATE.is_relative_to(path), 'Worker grant exposes private auth state')
    if task_root is not None:
        root = Path(task_root)
        parent = common.WORK / 'v2-local/worktrees'
        common.require(root.is_absolute() and root != parent and root.is_relative_to(parent)
                       and '..' not in root.parts, 'Task root outside approved worktrees')
        common.require(type(task_scope) in (list, tuple) and tuple(task_scope) == common.SCOPE,
                       'Exact approved six-file task scope required')
        old = str(parent / ('codex-' + worker))
        common.require(fs.pop(old, None) == 'write', 'Existing own-worktree scope changed')
        fs[str(root)] = 'read'
        for relative in task_scope:
            fs[str(root / relative)] = 'write'
    return value


def toml(value):
    lines = []
    def key(k): return json.dumps(k, ensure_ascii=False)
    def scalar(v):
        if type(v) is str: return json.dumps(v, ensure_ascii=False)
        if type(v) is bool: return 'true' if v else 'false'
        if type(v) is int: return str(v)
        if type(v) is list: return '[' + ', '.join(scalar(x) for x in v) + ']'
        raise ValueError('Unsupported fixed template scalar')
    def visit(data, prefix=()):
        if prefix: lines.extend(['', '[' + '.'.join(key(x) for x in prefix) + ']'])
        for k, v in data.items():
            if type(v) is not dict: lines.append(key(k) + ' = ' + scalar(v))
        for k, v in data.items():
            if type(v) is dict: visit(v, prefix + (k,))
    visit(value)
    return ('\n'.join(lines) + '\n').encode()


def changes(before, after, path=''):
    out = []
    for k in sorted(set(before) | set(after)):
        p = path + '.' + k if path else k
        if k not in before: out.append({'path': p, 'change': 'added', 'after': after[k]})
        elif k not in after: out.append({'path': p, 'change': 'removed', 'before': before[k]})
        elif type(before[k]) is dict and type(after[k]) is dict: out.extend(changes(before[k], after[k], p))
        elif before[k] != after[k]: out.append({'path': p, 'change': 'replaced', 'before': before[k], 'after': after[k]})
    return out
