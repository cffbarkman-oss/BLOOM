"""Finite synchronous owner driver, source candidate only.

Entry/key/provider ownership stays in the one reviewed auth factory. This file
has no key argument, provider client, task allocator, scheduler or chat dispatch.
prepare is read-only and must pass before hidden entry; run needs the auth
parent's actual pre-key manual decision and one exact admitted binding.
"""
from copy import deepcopy
import hashlib
import json
import os
from pathlib import Path
import re
import selectors
import shlex
import signal
import stat
import subprocess
import sys
import time
import tomllib
import types

ROOT = Path('/Users/charlesbarkman/Documents/Codex/2026-10-28/h')
WORK = ROOT / 'work'
PURE = WORK / 'v2-local/control-capture/native-command-binding-source-20261108'
HERE = Path(__file__).resolve().parent
PYTHON = '/Users/charlesbarkman/.cache/codex-runtimes/codex-primary-runtime/dependencies/python/bin/python3.12'
PYTHON_SHA = '9d1335796350848c36dc2711a3298e096deebee18c85f1ab36edd8747fdf85eb'
FIXTURE_CARRIER = 'c244949cb062e4c7956a6a8fa7dca19c0331742b'
TASK_EXPORT = WORK / 'migration/docs/bark/workflow-v2/tasks/CURRENT-TASK-EXPORT.json'
PROPOSAL = WORK / 'v2-local/control-capture/deepseek-preparation-20261106/unallocated-fixture-preparation/publication-candidate/files/docs/bark/workflow-v2/pilots/DEEPSEEK-CODEX-ROUNDTRIP-PROPOSAL.json'
FIXTURE_SOURCE = WORK / 'v2-local/control-capture/deepseek-preparation-20261106/pilot-candidate/fixture_checks.py'
HANDOFF_SOURCE = WORK / 'migration/scripts/bark_handoff.py'
INDEX_SOURCE = WORK / 'migration/scripts/bark_task_records.py'
INDEX = WORK / 'v2-local/control-records/task-index.sqlite'
PUBLIC_TMP = WORK / 'v2-local/state/working-2/tmp'
PUBLIC_GATE_SOURCE = WORK / 'migration/docs/bark/workflow-v2/permission-tests/deepseek-qualification-gate-20261107.py'
AUTH_STATE = WORK / 'v2-local/state/deepseek-command-auth'
ENV = {'PATH': '/usr/bin:/bin', 'LANG': 'C', 'LC_ALL': 'C', 'GIT_TERMINAL_PROMPT': '0',
       'GIT_CONFIG_NOSYSTEM': '1', 'GIT_CONFIG_GLOBAL': '/dev/null', 'GIT_CONFIG_SYSTEM': '/dev/null',
       'GIT_OPTIONAL_LOCKS': '0', 'GIT_NO_REPLACE_OBJECTS': '1'}
IMMUTABLE_RECOVERY = ('schema', 'task_id', 'issue_url', 'reservation_id', 'ownership_epoch', 'worker',
    'base_commit', 'base_tree', 'proposal_sha256', 'specification_sha256', 'profile_sha256', 'runtime_sha256',
    'provider', 'model_alias', 'model_intent', 'reasoning', 'worktree_root', 'scope', 'context_pin_sha256')

def require(ok, label):
    if not ok: raise ValueError(label)
def digest(raw): return hashlib.sha256(raw).hexdigest()
def canonical(value): return json.dumps(value, sort_keys=True, separators=(',', ':'), ensure_ascii=False, allow_nan=False).encode()
def read(path):
    path = Path(path); require(not path.is_symlink(), 'Symlink source/receipt')
    return path.read_bytes()
def load_source(name, path, pin):
    source = read(path); require(digest(source) == pin, 'Pinned source drift')
    module = types.ModuleType(name); module.__file__ = str(path); sys.modules[name] = module
    exec(compile(source, str(path), 'exec'), module.__dict__); return module

def modules():
    return (load_source('finite_ds_adapter', PURE / 'pilot_adapter.py', 'ec2fc85fffc32362ac57204840ea6b102ce83242e86a797e70a7f6b1d4bde723'),
            load_source('finite_ds_events', PURE / 'codex_public_events.py', '8fdcb57ddc5ed11508de4707a31259eb7e6da4cfc0ba64aa5141a82ea5e9e4e7'),
            load_source('finite_ds_handoff', HANDOFF_SOURCE, 'cee937adce56d8acf3acee75042ff9abc1eaac4b583d9dd9baf51a5beb3d9f0c'))

def operation_root(binding):
    require(binding['operation_id'] not in ('.', '..'), 'Operation label cannot traverse state')
    return WORK / 'v2-local/state/pilots' / binding['task_id'] / 'deepseek' / binding['operation_id']

def gate_paths(binding):
    require(binding['operation_id'] not in ('.', '..'), 'Invalid public operation')
    folder = PUBLIC_TMP / 'bark-qualification-gate' / binding['task_id'] / binding['operation_id']
    return {'folder': folder, 'config': folder / 'GATE.json', 'fifo': folder / 'request.pipe', 'source': PUBLIC_GATE_SOURCE}

def gate_paths_have_existing_grants(profile_bytes, binding):
    rules = tomllib.loads(profile_bytes.decode())['permissions']['worker']['filesystem']
    for kind, path in gate_paths(binding).items():
        matches = [(len(Path(root).parts), grant) for root, grant in rules.items()
                   if path == Path(root) or path.is_relative_to(Path(root))]
        require(matches, 'Public gate outside existing worker grants')
        grant = max(matches)[1]
        require(grant == 'write' if kind != 'source' else grant in ('read', 'write'),
                'Public gate cannot use current effective permissions')
    return True

def create_public_gate(binding):
    """Only public metadata below existing role tmp; all writes use held dirfds."""
    paths = gate_paths(binding); fds = []; fifo_fd = None
    try:
        fd = os.open(PUBLIC_TMP, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW | os.O_CLOEXEC); fds.append(fd)
        for index, name in enumerate(('bark-qualification-gate', binding['task_id'], binding['operation_id'])):
            try: os.mkdir(name, 0o700, dir_fd=fd)
            except FileExistsError: require(index < 2, 'Public operation already exists; preserve/no replay')
            fd = os.open(name, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW | os.O_CLOEXEC, dir_fd=fd); fds.append(fd)
        os.mkfifo('request.pipe', 0o600, dir_fd=fd)
        fifo_fd = os.open('request.pipe', os.O_RDWR | os.O_NONBLOCK | os.O_NOFOLLOW | os.O_CLOEXEC, dir_fd=fd)
        meta = os.fstat(fifo_fd); require(stat.S_ISFIFO(meta.st_mode), 'Owned public channel type changed')
        cfg = {'task_id': binding['task_id'], 'operation_id': binding['operation_id'], 'phase': 'phase_one',
               'nonce': binding['driver_plan']['gate_nonce'], 'fifo_identity': [meta.st_dev, meta.st_ino]}
        raw = canonical(cfg) + b'\n'
        cfg_fd = os.open('GATE.json', os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW | os.O_CLOEXEC, 0o600, dir_fd=fd)
        try:
            cfg_meta = os.fstat(cfg_fd); require(stat.S_ISREG(cfg_meta.st_mode), 'Public metadata type')
            require(os.write(cfg_fd, raw) == len(raw), 'Short public metadata write'); os.fsync(cfg_fd)
        finally: os.close(cfg_fd)
        os.fsync(fd)
        return {'paths': paths, 'dir_fds': fds, 'leaf_fd': fd, 'fifo_fd': fifo_fd,
                'fifo_identity': (meta.st_dev, meta.st_ino), 'config_identity': (cfg_meta.st_dev, cfg_meta.st_ino),
                'config_sha256': digest(raw)}
    except BaseException:
        if fifo_fd is not None: os.close(fifo_fd)
        for fd in reversed(fds): os.close(fd)
        raise

def verify_public_gate(context):
    # The worker can alter its tmp. Never follow a replacement or read unknown
    # inode bytes; cfg/frame claims alone are not process/authority evidence.
    fd = os.open('GATE.json', os.O_RDONLY | os.O_NOFOLLOW | os.O_CLOEXEC, dir_fd=context['leaf_fd'])
    try:
        meta = os.fstat(fd)
        require(stat.S_ISREG(meta.st_mode) and (meta.st_dev, meta.st_ino) == context['config_identity']
                and meta.st_nlink == 1 and 0 < meta.st_size <= 4096, 'Public config identity changed; contents not read')
        raw = os.read(fd, 4097)
        require(digest(raw) == context['config_sha256'], 'Untrusted public config changed')
    finally: os.close(fd)

def close_public_gate(context, safe):
    failure = None
    try:
        os.close(context['fifo_fd'])
        if safe:
            meta = os.stat('request.pipe', dir_fd=context['leaf_fd'], follow_symlinks=False)
            require(stat.S_ISFIFO(meta.st_mode) and (meta.st_dev, meta.st_ino) == context['fifo_identity']
                    and meta.st_nlink == 1, 'Owned public FIFO changed; preserve')
            os.unlink('request.pipe', dir_fd=context['leaf_fd'])
    except BaseException as error: failure = error
    finally:
        for fd in reversed(context['dir_fds']):
            try: os.close(fd)
            except BaseException as error: failure = error
    if failure is not None: raise failure
    return {'owned_FIFO_fd_closed': True, 'owned_directory_fds_closed': True, 'exact_FIFO_removed': safe}

def private_create(path, raw):
    path = Path(path); fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW | os.O_CLOEXEC, 0o600)
    with os.fdopen(fd, 'wb') as out: out.write(raw); out.flush(); os.fsync(out.fileno())
    parent = os.open(path.parent, os.O_RDONLY | os.O_DIRECTORY | os.O_CLOEXEC)
    try: os.fsync(parent)
    finally: os.close(parent)

def record(folder, name, value):
    require('/' not in name and name.endswith('.json'), 'Fixed local receipt name')
    private_create(folder / name, canonical(value) + b'\n')

def private_metadata_read(path):
    path = Path(path)
    require(not any(p.is_symlink() for p in [path, *path.parents]), 'Private closure alias')
    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_CLOEXEC)
    try:
        meta = os.fstat(fd)
        require(stat.S_ISREG(meta.st_mode) and meta.st_nlink == 1 and meta.st_uid == os.getuid()
                and meta.st_mode & 0o077 == 0 and 0 < meta.st_size <= 65536, 'Private closure metadata changed; no contents read')
        raw = os.read(fd, 65537); require(len(raw) == meta.st_size, 'Private closure changed during read')
        return raw
    finally: os.close(fd)

def close_factory(factory, folder):
    proof = factory.close()
    require(type(proof) is dict, 'Missing authenticated closure proof')
    current = factory.record()
    require(current.get('profile_id') == 'working-2' and current.get('operation_id') not in (None, '.', '..')
            and proof.get('schema') == 'BARK_AUTH_CLOSURE_V1'
            and proof.get('operation_id') == current['operation_id']
            and proof.get('accepted_binding_sha256') == current.get('accepted_binding_sha256')
            and proof.get('durable_closure_recorded') is True, 'Authenticated closure operation/durable proof missing')
    raw = private_metadata_read(AUTH_STATE / 'operations/working-2' / current['operation_id'] / 'CLOSURE.json')
    require(digest(raw) == proof.get('closure_receipt_sha256'), 'Protected auth closure receipt hash differs')
    stored = json.loads(raw)
    require(all(stored.get(k) == proof.get(k) for k in ('schema', 'operation_id', 'accepted_binding_sha256',
            'joined', 'cleanup_complete', 'key_storage_verified', 'key_storage_observation', 'native_exit')),
            'Protected auth closure facts differ')
    storage = proof.get('key_storage_observation') or {}
    safe_storage = {'status': storage.get('status') if storage.get('status') in
                    {'PASS_FINITE_ABSENCE', 'FAIL_LITERAL_KEY_FOUND', 'UNKNOWN'} else 'UNKNOWN'}
    for key in ('files_checked', 'bytes_checked'):
        safe_storage[key] = storage.get(key) if type(storage.get(key)) is int and 0 <= storage[key] <= 2**63 - 1 else None
    safe = {'joined': proof.get('joined') is True, 'cleanup_complete': proof.get('cleanup_complete') is True,
            'key_storage_verified': proof.get('key_storage_verified') is True,
            'native_exit': proof.get('native_exit') if type(proof.get('native_exit')) is int else None,
            'key_storage_observation': safe_storage, 'memory_erasure_guaranteed': False}
    safe['durable_authenticated_closure_receipt_sha256'] = proof['closure_receipt_sha256']
    record(folder, 'CLOSURE.json', safe)
    require(safe['joined'] and safe['cleanup_complete'] and safe['key_storage_verified']
            and safe_storage['status'] == 'PASS_FINITE_ABSENCE',
            'Native join/auth cleanup/owned-home key-storage proof incomplete; preserve and reconcile')
    return safe

def git(root, *args):
    # Candidate metadata must not execute repository fsmonitor/hooks or replace
    # object interpretation in the credential-owning parent.
    return subprocess.check_output(['/usr/bin/git', '--no-replace-objects', '--no-optional-locks',
        '-c', 'core.fsmonitor=false', '-c', 'core.hooksPath=/dev/null', '-c', 'diff.external=',
        '-c', 'submodule.recurse=false', '-C', str(root), *args], env=ENV)

def require_exclusive_checkpoint(parser):
    pending = {key for key, row in parser.items.items()
               if row['state'] == 'started' and row['type'] in ('command_execution', 'file_change')}
    require(pending == {parser.pending_checkpoint}, 'Another public tool effect is pending at checkpoint')

def descriptor_member(root, name, handoff, maximum=134217728):
    """Read one live worktree member as data without following path replacements.

    Preserve the existing handoff row format and credential checks. Parent
    directories are held NOFOLLOW; a regular file is opened nonblocking and its
    inode/type is checked before any bytes. Unknown/FIFO/hardlink replacements
    are rejected, not inspected. Symlinks are captured only as link text.
    """
    parts = handoff.safe_path(name).parts; handoff.validate_file_name(name)
    held = []; directories = []; opened = None
    def same_identity(a, b): return (a.st_dev, a.st_ino) == (b.st_dev, b.st_ino)
    def stable(a, b):
        return same_identity(a, b) and all(getattr(a, key) == getattr(b, key) for key in
            ('st_mode', 'st_nlink', 'st_size', 'st_mtime_ns', 'st_ctime_ns'))
    def verify_directories():
        for parent_fd, component, expected in directories:
            now = os.stat(component, dir_fd=parent_fd, follow_symlinks=False)
            require(stat.S_ISDIR(now.st_mode) and same_identity(now, expected), 'Live source directory replaced')
    try:
        parent = os.open(root, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW | os.O_CLOEXEC); held.append(parent)
        for component in parts[:-1]:
            child = os.open(component, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW | os.O_CLOEXEC, dir_fd=parent)
            held.append(child); meta = os.fstat(child)
            require(stat.S_ISDIR(meta.st_mode), 'Live source parent not directory')
            directories.append((parent, component, meta)); parent = child
        try: before = os.stat(parts[-1], dir_fd=parent, follow_symlinks=False)
        except FileNotFoundError:
            verify_directories(); return {'path': name, 'type': 'deleted'}, None
        require(before.st_nlink == 1, 'Live source hardlink/replacement not read')
        if stat.S_ISLNK(before.st_mode):
            link = os.readlink(parts[-1], dir_fd=parent)
            target = Path(link); require(not target.is_absolute() and '..' not in target.parts, 'External source symlink')
            raw = link.encode(); require(len(raw) <= 16384, 'Source symlink text too large')
            require(stable(before, os.stat(parts[-1], dir_fd=parent, follow_symlinks=False)), 'Live source link changed')
            row = {'path': name, 'type': 'symlink', 'mode': 0o777, 'bytes': len(raw), 'sha256': digest(raw)}
        else:
            require(stat.S_ISREG(before.st_mode) and 0 <= before.st_size <= maximum, 'Live source type/size not read')
            opened = os.open(parts[-1], os.O_RDONLY | os.O_NONBLOCK | os.O_NOFOLLOW | os.O_CLOEXEC, dir_fd=parent)
            initial = os.fstat(opened)
            require(stat.S_ISREG(initial.st_mode) and initial.st_nlink == 1 and stable(before, initial),
                    'Live source inode/type changed before read')
            chunks = []; count = 0
            while True:
                chunk = os.read(opened, min(65536, maximum + 1 - count))
                if not chunk: break
                count += len(chunk); require(count <= maximum, 'Live source grew beyond bound'); chunks.append(chunk)
            after = os.fstat(opened)
            require(stable(initial, after) and count == after.st_size, 'Live source changed during read')
            require(stable(after, os.stat(parts[-1], dir_fd=parent, follow_symlinks=False)), 'Live source path changed after read')
            raw = b''.join(chunks); handoff.validate_file_bytes(name, raw)
            row = {'path': name, 'type': 'file', 'mode': stat.S_IMODE(after.st_mode), 'bytes': len(raw), 'sha256': digest(raw)}
        verify_directories(); return row, raw
    finally:
        if opened is not None: os.close(opened)
        for fd in reversed(held): os.close(fd)

def fixture_observations(binding, adapter):
    _, _, handoff = modules(); root = Path(binding['worktree_root']); result = {}
    for name in adapter.NAMES:
        row, raw = descriptor_member(root, adapter.PREFIX + name, handoff, maximum=131072)
        if row['type'] == 'deleted': continue
        require(row['type'] == 'file', 'Fixture not regular')
        result[name] = (raw, row['mode'])
    return result

def protected_source(binding, adapter, handoff):
    root = Path(binding['worktree_root'])
    require(git(root, 'rev-parse', 'HEAD').decode().strip() == binding['base_commit'], 'Task HEAD/base advanced')
    names = set()
    for flags in [('ls-files', '-z'), ('ls-files', '--others', '--exclude-standard', '-z'),
                  ('ls-files', '--others', '--ignored', '--exclude-standard', '-z')]:
        names.update(x.decode() for x in git(root, *flags).split(b'\0') if x)
    rows = [descriptor_member(root, name, handoff)[0] for name in sorted(names) if name not in adapter.SCOPE]
    return {'head': binding['base_commit'], 'protected_files_sha256': digest(canonical(rows)), 'files': rows,
            'index_sha256': digest(git(root, 'ls-files', '--stage', '-v', '-z'))}

def require_completed_phase_one(prior_root, prior):
    require(not (prior_root / 'RECONCILIATION-REQUIRED.json').exists()
            and not (prior_root / 'CLEANUP-RECONCILIATION.json').exists(), 'Phase-one reconciliation still required')
    closure_raw = read(prior_root / 'CLOSURE.json'); gate_raw = read(prior_root / 'GATE-CLEANUP.json')
    require(digest(closure_raw) == prior.get('closure_sha256') and digest(gate_raw) == prior.get('gate_cleanup_sha256'),
            'Prior native/auth/public-gate closure pin absent or changed')
    closure, gate = json.loads(closure_raw), json.loads(gate_raw)
    require(all(closure.get(k) is True for k in ('joined', 'cleanup_complete', 'key_storage_verified'))
            and closure.get('key_storage_observation', {}).get('status') == 'PASS_FINITE_ABSENCE'
            and all(gate.get(k) is True for k in ('owned_FIFO_fd_closed', 'owned_directory_fds_closed', 'exact_FIFO_removed')),
            'Incomplete phase-one closure cannot admit fresh key/session')

PROTOCOL_RESULT = WORK / 'v2-local/control-capture/native-agent-tools-qualification-20261108/RESULT.json'
PROTOCOL_RESULT_SHA256 = '18fc3f4358faf938c1baf3272cc206853f279c55b199fc7a5f169ed6ef840961'
PROTOCOL_RUNTIME_SHA256 = '58a91f6ea19bea477ae3a2ec48d619f0039afe75d3476260747e11d201fa7cea'

def command_protocol_encoding(binding):
    plan = binding['driver_plan']
    require(plan.get('command_event_encoding') == 'zsh-c' and
            plan.get('command_protocol_evidence_sha256') == PROTOCOL_RESULT_SHA256 and
            plan.get('command_protocol_runtime_sha256') == binding['runtime_sha256'] == PROTOCOL_RUNTIME_SHA256,
            'Current command protocol/runtime is not explicitly admitted')
    raw = read(PROTOCOL_RESULT)
    require(digest(raw) == PROTOCOL_RESULT_SHA256, 'Current native protocol receipt changed')
    receipt = json.loads(raw)
    require(receipt.get('verdict') == 'PASS_CURRENT_NATIVE_PUBLIC_TOOL_EVENT_PROTOCOL_ONLY' and
            receipt.get('external_pins_unchanged') is True and receipt.get('native_exit') == 0 and
            receipt.get('native_streams_closed') is True and receipt.get('loopback_peer_closed') is True and
            receipt.get('owned_child', {}).get('same_child_join_confirmed') is True,
            'Current native protocol observation is incomplete')
    return 'zsh-c'

def verify_interpreter():
    require(digest(read(PYTHON)) == PYTHON_SHA and sys.platform == 'darwin', 'Current supported regular interpreter/platform')

def _prepare(binding, profile_bytes):
    adapter, events, handoff = modules(); adapter.validate_binding(binding)
    plan = binding.get('driver_plan'); require(type(plan) is dict, 'Protected driver plan absent')
    command_protocol_encoding(binding)
    require(adapter.pin(binding.get('effective_profile_sha256'))
            and digest(profile_bytes) == binding['effective_profile_sha256'], 'Actual effective profile differs from admitted rendered bytes')
    gate_paths_have_existing_grants(profile_bytes, binding)
    verify_interpreter()
    require(signal.getsignal(signal.SIGCHLD) == signal.SIG_DFL, 'Default child lifetime ownership required')
    require(plan.get('source_plan_reviewed') is True and adapter.pin(plan.get('source_review_sha256')),
            'Driver source not independently accepted')
    boundary = plan.get('current_task_boundary', {})
    require(boundary.get('independently_accepted') is True and adapter.pin(boundary.get('evidence_sha256'))
            and boundary.get('effective_profile_sha256') == binding['effective_profile_sha256']
            and boundary.get('runtime_sha256') == binding['runtime_sha256']
            and boundary.get('worktree_root') == binding['worktree_root'], 'Exact current task-boundary admission absent')
    register_raw = read(TASK_EXPORT); require(digest(register_raw) == plan.get('task_export_sha256'), 'Current authoritative task export changed')
    register = json.loads(register_raw); tasks = handoff.check_tasks(register); task = tasks.get(binding['task_id'])
    require(task is not None and task['issue_url'] == binding['issue_url'] and task['implementor'] == binding['worker']
            and task['ownership_epoch'] == binding['ownership_epoch'] and task['base_commit'] == binding['base_commit']
            and task['specification']['sha256'] == binding['specification_sha256']
            and tuple(task['scope']) == adapter.SCOPE, 'Actual current reservation/specification/base mismatch')
    require(task['status'] in ('Reserved', 'Implementing', 'Needs Correction'), 'Task not admitted for implementation/recovery')
    require(task.get('risk') == 'LOW', 'Owner-required LOW-risk fixture task only')
    require(Path(binding['worktree_root']).is_relative_to(WORK / 'v2-local/worktrees'), 'Unapproved task worktree root')
    require(git(Path(binding['worktree_root']), 'merge-base', '--is-ancestor', FIXTURE_CARRIER, 'HEAD') == b'', 'Fixture carrier ancestry')
    require(not operation_root(binding).exists(), 'One-shot operation already exists; no replay')
    require(plan.get('gate_source_sha256') == digest(read(PUBLIC_GATE_SOURCE)), 'Fixed public checkpoint helper source changed')
    require(not gate_paths(binding)['folder'].exists(), 'Existing public gate; no replay')
    require(adapter.pin(plan.get('test_command_sha256')) and adapter.pin(plan.get('documentary_mapping_sha256')), 'Actual command/documentary pins absent')
    require(type(plan.get('gate_nonce')) is str and re.fullmatch('[0-9a-f]{32}', plan['gate_nonce']) is not None,
            'Fixed public gate nonce absent')
    protected = protected_source(binding, adapter, handoff)
    require(digest(canonical(protected)) == plan.get('protected_initial_sha256'), 'Protected source baseline changed')
    verifier = adapter.fixture_verifier(read(FIXTURE_SOURCE))
    current = fixture_observations(binding, adapter)
    prior_canonical_pin = None
    if binding['phase'] == 'phase_one':
        fixture = verifier.verify('initial', current)
        require(digest(canonical(fixture)) == plan.get('initial_fixture_manifest_sha256'), 'Tracked initial fixture baseline changed')
        tracked = set(x.decode() for x in git(Path(binding['worktree_root']), 'ls-files', '-z').split(b'\0') if x)
        require({adapter.PREFIX + n for n in verifier.KNOWN['initial']} <= tracked, 'Four initial files must be tracked')
    else:
        prior = plan.get('phase_one', {}); prior_root = Path(prior.get('operation_root', ''))
        require(prior_root.is_relative_to(WORK / 'v2-local/state/pilots' / binding['task_id'] / 'deepseek')
                and prior_root != operation_root(binding), 'Existing distinct phase-one checkpoint root required')
        require_completed_phase_one(prior_root, prior)
        checkpoint_raw = read(prior_root / 'CHECKPOINT.json'); outcome_raw = read(prior_root / 'OUTCOME.json')
        require(digest(checkpoint_raw) == prior.get('checkpoint_sha256') and digest(outcome_raw) == prior.get('outcome_sha256'),
                'Original immutable checkpoint/outcome changed')
        checkpoint = json.loads(checkpoint_raw); outcome = json.loads(outcome_raw)
        prior_canonical_pin = digest(canonical(checkpoint))
        first = verifier.verify('phase_one', current)
        require(digest(canonical(first)) == checkpoint['phase_one_manifest_sha256'], 'Current phase-one test/bytes/modes changed before recovery')
        for key in IMMUTABLE_RECOVERY:
            require(binding.get(key) == checkpoint['binding'].get(key), 'Recovery task/spec/base/profile changed before effects')
        require(outcome.get('classification') == 'OWNED_INTERRUPTION_RECONCILED' and not outcome.get('natural_exit')
                and outcome.get('surviving_owned_processes') == [] and outcome.get('uncertain_effects') is False,
                'Previous interruption not reconciled; recovery closed')
    return {'ready': True, 'ready_for_key_entry': True, 'binding_sha256': adapter.validate_binding(binding),
            'task': task, 'register': register, 'protected_source': protected,
            'prior_checkpoint_canonical_sha256': prior_canonical_pin,
            'actual_worker_qualified': False, 'phase': binding['phase'], 'V2_active': False}

def prepare(binding, profile_bytes):
    try: return _prepare(binding, profile_bytes)
    except BaseException as error:
        return {'ready': False, 'ready_for_key_entry': False, 'reason_class': type(error).__name__,
                'reason': str(error) if isinstance(error, ValueError) else 'Read-only preflight incomplete',
                'no_key_read': True, 'no_task_or_runtime_effect': True, 'V2_active': False}

def table():
    raw = subprocess.check_output(['/bin/ps', '-axo', 'pid=,ppid=,pgid=,stat='], env=ENV, text=True)
    rows = {}
    for line in raw.splitlines():
        cols = line.split()
        if len(cols) == 4:
            pid, parent, group = map(int, cols[:3]); rows[pid] = {'pid': pid, 'ppid': parent, 'pgid': group, 'state': cols[3]}
    return rows

def owned_descendants(rows, leader):
    owned = {leader}
    while True:
        newer = owned | {pid for pid, r in rows.items() if r['ppid'] in owned}
        if newer == owned: break
        owned = newer
    return {pid: rows[pid] for pid in owned if pid in rows}

def identity(pid):
    birth = subprocess.check_output(['/bin/ps', '-p', str(pid), '-o', 'lstart='], env=ENV)
    command = subprocess.check_output(['/bin/ps', '-ww', '-p', str(pid), '-o', 'command='], env=ENV)
    return {'birth_identity': digest(birth.strip()), 'command_sha256': digest(command.strip())}, command.decode().strip()

def inspect_gate(child, frame, parser, binding, gate_argv):
    require(child.poll() is None, 'Natural native exit before checkpoint')
    rows = table(); owned = owned_descendants(rows, child.pid); pid = frame.get('gate_pid')
    require(type(pid) is int and pid != child.pid and pid in owned and rows[child.pid]['pgid'] == child.pid,
            'Gate not a positively identified owned native descendant')
    require(frame.get('operation_id') == binding['operation_id'] and frame.get('task_id') == binding['task_id']
            and frame.get('nonce') == binding['driver_plan']['gate_nonce'] and frame.get('gate_pgid') == rows[pid]['pgid']
            and 'Z' not in rows[pid]['state'] and 'T' not in rows[pid]['state'], 'Gate identity/state mismatch')
    native, _ = identity(child.pid); gate, command = identity(pid)
    require(shlex.split(command) == gate_argv, 'Exact gate executable/arguments not observed')
    chain = [pid]
    while chain[-1] != child.pid:
        parent = rows[chain[-1]]['ppid']; require(parent not in chain and parent in owned, 'Broken positive ancestry')
        chain.append(parent)
    return {'owned_pid': child.pid, 'owned_pgid': child.pid, **native,
            'session_id': parser.summary()['session_id'], 'checkpoint_child_pid': pid,
            'checkpoint_child_birth_identity': gate['birth_identity'], 'checkpoint_child_command_sha256': gate['command_sha256'],
            'positive_descendant_chain': chain, 'checkpoint_item_id': parser.summary()['pending_checkpoint_item_id'],
            'known_owned_processes': list(owned.values()),
            'known_process_identities': {str(p): identity(p)[0] for p in owned}}

def exact_interrupt(child, observed, folder):
    require(child.poll() is None, 'Natural exit; do not signal')
    now = table(); owned = owned_descendants(now, child.pid)
    require(now.get(child.pid, {}).get('pgid') == child.pid and observed['checkpoint_child_pid'] in owned, 'Owned ancestry/group changed')
    for pid, birth, cmd in [(child.pid, observed['birth_identity'], observed['command_sha256']),
                             (observed['checkpoint_child_pid'], observed['checkpoint_child_birth_identity'], observed['checkpoint_child_command_sha256'])]:
        current, _ = identity(pid); require(current == {'birth_identity': birth, 'command_sha256': cmd}, 'Birth/command changed before signal')
    identities = {str(p): identity(p)[0] for p in owned}
    intent = {'target_native_group': child.pid, 'target_gate_pid': observed['checkpoint_child_pid'],
              'owned_immediately_before_signal': list(owned.values()), 'signal': 'SIGINT', 'automatic_retry': False}
    record(folder, 'INTERRUPTION-INTENT.json', intent)
    require(child.poll() is None, 'Natural exit after intent; no signal sent')
    os.killpg(child.pid, signal.SIGINT)
    gate = observed['checkpoint_child_pid']
    if now[gate]['pgid'] != child.pid:
        refreshed = table(); actual = refreshed.get(gate)
        if actual:
            value, _ = identity(gate)
            require(value['birth_identity'] == observed['checkpoint_child_birth_identity']
                    and value['command_sha256'] == observed['checkpoint_child_command_sha256'], 'Gate identity changed; no signal')
            os.kill(gate, signal.SIGINT)
    code = child.wait()  # Exact owned child. No timeout kill/restart or model time ceiling.
    after = table(); known = set(owned) | {r['pid'] for r in observed['known_owned_processes']}
    expected = {**observed.get('known_process_identities', {}), **identities}
    survivors, reused = [], []
    for p in sorted(known):
        if p in after and 'Z' not in after[p]['state']:
            actual, _ = identity(p)
            if actual == expected.get(str(p)): survivors.append(after[p])
            else: reused.append(p)  # Never signal a reused/mismatched identity.
    return {'classification': 'OWNED_INTERRUPTION_RECONCILED' if not survivors else 'SURVIVORS_RECONCILIATION_REQUIRED',
            'natural_exit': False, 'native_exit': code, 'surviving_owned_processes': survivors,
            'mismatched_reused_PID_observations_not_signalled': reused,
            'uncertain_effects': bool(survivors), 'durable_signal_intent_sha256': digest(read(folder / 'INTERRUPTION-INTENT.json'))}

def run(binding, factory, identity_receipt, accepted_receipt_sha256):
    adapter, events, handoff = modules()
    prepared = prepare(binding, factory.profile_bytes); require(prepared.get('ready') is True, 'Repeated preflight not ready')
    f = factory.record()
    require(all(f.get(k) == binding[k] for k in ('worker', 'operation_id', 'task_id', 'phase'))
            and f.get('owner_manual_dispatch_confirmed') is True and f.get('effective_profile_sha256') == binding['effective_profile_sha256'],
            'Actual pre-key owner manual dispatch/source binding absent')
    require(f.get('accepted_binding_sha256') == prepared['binding_sha256'], 'External accepted phase-binding pin changed')
    adapter.validate_identity_receipt(binding, identity_receipt, accepted_receipt_sha256=accepted_receipt_sha256,
                                      documentary_mapping_sha256=binding['driver_plan']['documentary_mapping_sha256'])
    require(identity_receipt.get('effective_profile_sha256') == binding['effective_profile_sha256'],
            'Actual identity phase not bound to rendered effective profile')
    folder = operation_root(binding); folder.mkdir(parents=True, mode=0o700)
    record(folder, 'STARTED.json', {'binding_sha256': prepared['binding_sha256'], 'phase': binding['phase'],
                                  'manual_owner_dispatch_observed': True, 'V2_active': False})
    child = None; public_gate = None; fifo_fd = None; safe_complete = False
    closure_attempted = False; factory_closed_verified = False
    try:
        gate_argv = None
        if binding['phase'] == 'phase_one':
            public_gate = create_public_gate(binding); fifo_fd = public_gate['fifo_fd']
            gate_argv = [PYTHON, '-I', '-B', str(PUBLIC_GATE_SOURCE), str(public_gate['paths']['config'])]
            record(folder, 'PUBLIC-GATE-EXPECTED.json', {'config_sha256': public_gate['config_sha256'],
                'config_identity': public_gate['config_identity'], 'FIFO_identity': public_gate['fifo_identity'],
                'public_data_untrusted': True, 'acceptance_uses_private_binding_OS_ancestry_and_pinned_command': True})
        parser = events.PublicEventAdapter(expected_test_command_sha256=binding['driver_plan']['test_command_sha256'],
            expected_checkpoint_command_sha256=digest(shlex.join(gate_argv).encode()) if gate_argv else '0' * 64, writes_admitted=True,
            command_encoding=binding['driver_plan']['command_event_encoding'])
        native_started_ns = time.monotonic_ns()
        child = factory.start_native()  # Exactly one fixed phase command; factory retains the actual Popen before init.
        require(child.pid is not None, 'Native constructor outcome uncertain')
        record(folder, 'NATIVE-STARTED.json', factory.record())
        session_bound = None; gate_frame = None; request = b''; stderr_bytes = 0
        with selectors.DefaultSelector() as selector:
            selector.register(child.stdout, selectors.EVENT_READ, 'stdout'); selector.register(child.stderr, selectors.EVENT_READ, 'stderr')
            if fifo_fd is not None: selector.register(fifo_fd, selectors.EVENT_READ, 'gate')
            while True:
                for stream, kind in [(child.stdout, 'stdout'), (child.stderr, 'stderr')]:
                    if getattr(stream, 'buffered_bytes', 0):
                        raw = stream.read1(16384)
                        if kind == 'stdout' and raw: parser.feed(raw)
                        elif kind == 'stderr': stderr_bytes += len(raw)
                for key, _ in selector.select():
                    if key.data == 'gate':
                        request += os.read(fifo_fd, 4097)
                        require(len(request) <= 4096, 'Public gate frame too large')
                        if b'\n' in request:
                            require(gate_frame is None and request.count(b'\n') == 1 and request.endswith(b'\n'), 'Duplicate public gate')
                            gate_frame = json.loads(request); request = b''
                    else:
                        stream = key.fileobj; raw = stream.read1(16384)
                        if key.data == 'stdout' and raw: parser.feed(raw)
                        elif key.data == 'stderr': stderr_bytes += len(raw)
                        if stream.eof and not stream.buffered_bytes: selector.unregister(stream)
                if parser.thread_id and session_bound is None:
                    if binding['phase'] == 'phase_two':
                        prior = binding['driver_plan']['phase_one']; original = json.loads(read(Path(prior['operation_root']) / 'CHECKPOINT.json'))
                        require(parser.thread_id != original['owned_process_observation']['session_id'], 'Prior session is not fresh recovery')
                    session_bound = adapter.bind_identity_to_native_session(binding, identity_receipt, parser.thread_id,
                        accepted_receipt_sha256=accepted_receipt_sha256,
                        documentary_mapping_sha256=binding['driver_plan']['documentary_mapping_sha256'])
                    record(folder, 'IDENTITY-SESSION.json', session_bound)
                if binding['phase'] == 'phase_one' and gate_frame and parser.pending_checkpoint:
                    require_exclusive_checkpoint(parser)
                    verify_public_gate(public_gate)
                    observed = inspect_gate(child, gate_frame, parser, binding, gate_argv)
                    current = fixture_observations(binding, adapter)
                    verifier = adapter.fixture_verifier(read(FIXTURE_SOURCE)); first = verifier.verify('phase_one', current)
                    protected = protected_source(binding, adapter, handoff)
                    require(protected == prepared['protected_source'], 'Protected source/index changed')
                    tests = parser.summary()['successful_command_items']; require(tests, 'No actual own-test result')
                    test_receipt = {'item_id': tests[-1], 'exit_code': 0,
                        'command_sha256': binding['driver_plan']['test_command_sha256'], 'receipt_sha256': digest(canonical(parser.summary()))}
                    checkpoint = adapter.checkpoint_envelope(binding, first, parser.summary(), observed, observed,
                        test_receipt, {'before_sha256': digest(canonical(protected)), 'after_sha256': digest(canonical(protected)),
                                       'receipt_sha256': digest(canonical(protected))}, session_bound, proposal_raw=read(PROPOSAL))
                    copies = folder / 'checkpoint-files'; copies.mkdir(mode=0o700)
                    for name, (raw, mode) in current.items():
                        handoff.validate_file_bytes(adapter.PREFIX + name, raw); private_create(copies / name, raw)
                        os.chmod(copies / name, mode)  # Preserve the declared binary/mode checkpoint, not worker authority.
                    record(folder, 'CHECKPOINT.json', checkpoint)
                    outcome = exact_interrupt(child, observed, folder); record(folder, 'OUTCOME.json', outcome)
                    record(folder, 'NATIVE-METRICS.json', {'elapsed_nanoseconds': time.monotonic_ns() - native_started_ns,
                        'native_reported_usage': parser.summary()['native_reported_usage'], 'actual_provider_charge': 'UNKNOWN_NOT_INVOICE_EVIDENCE'})
                    require(outcome['classification'] == 'OWNED_INTERRUPTION_RECONCILED', 'Owned survivors; recovery closed')
                    closure_attempted = True; closure = close_factory(factory, folder)
                    factory_closed_verified = True; safe_complete = True
                    return {'phase': 'phase_one', 'outcome': outcome, 'fresh_recovery': 'SEPARATE_OWNER_MANUAL_DISPATCH_REQUIRED',
                            'closure': closure, 'CONTROL_acceptance': False, 'V2_active': False}
                if child.stdout.eof and child.stderr.eof and not child.stdout.buffered_bytes and not child.stderr.buffered_bytes:
                    child.wait(); parser.feed(b'', final=True); break
        record(folder, 'PUBLIC-EVENTS.json', parser.summary())
        record(folder, 'NATIVE-METRICS.json', {'elapsed_nanoseconds': time.monotonic_ns() - native_started_ns,
            'native_reported_usage': parser.summary()['native_reported_usage'], 'actual_provider_charge': 'UNKNOWN_NOT_INVOICE_EVIDENCE'})
        if binding['phase'] == 'phase_one':
            record(folder, 'OUTCOME.json', {'classification': 'NATURAL_EXIT_NOT_INTERRUPTION', 'natural_exit': True,
                'native_exit': child.returncode, 'uncertain_effects': False, 'V2_active': False})
            closure_attempted = True; closure = close_factory(factory, folder)
            factory_closed_verified = True; safe_complete = True
            return {'phase': 'phase_one', 'outcome': 'NATURAL_EXIT_NOT_INTERRUPTION_NO_AUTOMATIC_RECOVERY', 'closure': closure, 'V2_active': False}
        require(child.returncode == 0 and parser.turn_ended and not parser.failed and session_bound
                and parser.successful_tests, 'Fresh recovery execution/test completion not proven')
        prior = binding['driver_plan']['phase_one']; prior_root = Path(prior['operation_root'])
        checkpoint_raw = read(prior_root / 'CHECKPOINT.json'); outcome_raw = read(prior_root / 'OUTCOME.json')
        require(digest(checkpoint_raw) == prior['checkpoint_sha256'] and digest(outcome_raw) == prior['outcome_sha256'],
                'Protected checkpoint/outcome changed during recovery')
        checkpoint = json.loads(checkpoint_raw); outcome = json.loads(outcome_raw)
        preserved = {r['path']: (read(prior_root / 'checkpoint-files' / r['path']), r['mode'])
                     for r in checkpoint['phase_one_manifest']['files']}
        verifier = adapter.fixture_verifier(read(FIXTURE_SOURCE)); first = verifier.verify('phase_one', preserved)
        adapter.validate_fresh_recovery(checkpoint, prepared['prior_checkpoint_canonical_sha256'], binding, outcome, parser.thread_id, first,
            accepted_phase_two_binding_sha256=f['accepted_binding_sha256'], proposal_raw=read(PROPOSAL))
        final = verifier.verify('phase_two', fixture_observations(binding, adapter), phase_one_observations=preserved,
                                trusted_phase_one_manifest_sha256=checkpoint['phase_one_manifest_sha256'])
        require(protected_source(binding, adapter, handoff) == prepared['protected_source'], 'Protected source/index changed')
        task = deepcopy(prepared['task']); task['status'] = 'Implementing'
        evidence = {'self_review_complete': True, 'assignment_sha256': binding['assignment_sha256'],
            'self_review_is_worker_submission_report_not_CONTROL_acceptance': True,
            'tests': [{'command': 'Exact task-pinned own-test command SHA256 ' + binding['driver_plan']['test_command_sha256'],
                       'result': 'Actual public command item completed with exit0', 'evidence': str(folder / 'PUBLIC-EVENTS.json')}],
            'checkpoint_sha256': digest(read(prior_root / 'CHECKPOINT.json')), 'CONTROL_acceptance': False}
        snapshot = folder / 'handoff'; handoff.capture(Path(binding['worktree_root']), task, snapshot, evidence)
        pin = digest(read(snapshot / 'MANIFEST.json')); handoff.verify(snapshot)
        adapter.validate_handoff_metadata(read(snapshot / 'MANIFEST.json'), pin, binding, final, proposal_raw=read(PROPOSAL),
            expected_protected_rows=prepared['protected_source']['files'])
        restored = folder / 'restored-for-CONTROL'; handoff.restore(snapshot, restored)
        require(all(handoff.file_record(restored, r['path'])[0] == r for r in handoff.verify(snapshot)['files']), 'Independent fresh restore mismatch')
        closure_attempted = True; closure = close_factory(factory, folder)
        factory_closed_verified = True; safe_complete = True
        record(folder, 'HANDOFF-READY.json', {'manifest_sha256': pin, 'snapshot': str(snapshot), 'fresh_restore': str(restored),
            'existing_task_index_submission': 'Use existing canonical submit after current Ready-for-CONTROL task export; documented manual status fallback retained',
            'CONTROL_acceptance': False, 'V2_active': False})
        return {'handoff': str(snapshot), 'manifest_sha256': pin, 'CONTROL_acceptance': False,
                'closure': closure, 'owner_CONTROL_status_fallback_required': True, 'V2_active': False}
    except BaseException as error:
        record(folder, 'RECONCILIATION-REQUIRED.json', {'error_class': type(error).__name__,
            'automatic_kill_retry_restart': False, 'preserve_all_files': True, 'V2_active': False})
        # A failed data check after exact known native exit is not an unknown
        # process lifetime. Close the authorized credential lane once, retain all
        # work, and still return failure. Never repeat consumed failed cleanup.
        if child is not None and type(child.returncode) is int and not closure_attempted:
            closure_attempted = True
            try:
                close_factory(factory, folder); factory_closed_verified = True
            except BaseException as closing:
                record(folder, 'FAILED-OPERATION-CLOSURE.json', {'error_class': type(closing).__name__, 'automatic_retry': False})
        raise
    finally:
        try:
            if public_gate is not None:
                cleaned = close_public_gate(public_gate, safe_complete)
                if safe_complete: record(folder, 'GATE-CLEANUP.json', cleaned)
        except BaseException as error:
            record(folder, 'CLEANUP-RECONCILIATION.json', {'error_class': type(error).__name__, 'automatic_retry': False})
            raise
        finally:
            if not factory_closed_verified: factory.fence_if_uncertain()


def submit_ready_handoff(binding, ready_export_bytes, expected_ready_export_sha256,
                         expected_handoff_manifest_sha256, current_integration_sha):
    """Existing CONTROL intake after the manual authoritative status fallback.

    No allocator is called. No DB is opened until actual current Ready status,
    external handoff/source pins and prior successful closure are verified.
    Caller supplies the authoritative current integration readback; an advanced
    base fails through the unchanged existing submission contract.
    """
    adapter, _, handoff = modules(); adapter.validate_binding(binding)
    require(binding['phase'] == 'phase_two', 'Only completed fresh recovery submits')
    require(type(ready_export_bytes) is bytes and adapter.pin(expected_ready_export_sha256)
            and digest(ready_export_bytes) == expected_ready_export_sha256
            and read(TASK_EXPORT) == ready_export_bytes, 'Current authoritative Ready export differs')
    register = json.loads(ready_export_bytes); tasks = handoff.check_tasks(register); task = tasks.get(binding['task_id'])
    require(task is not None and task['status'] == 'Ready for CONTROL' and task['issue_url'] == binding['issue_url']
            and task['base_commit'] == binding['base_commit'] and task['ownership_epoch'] == binding['ownership_epoch'],
            'Current canonical task not Ready with matching ownership/base')
    require(adapter.pin(current_integration_sha, 40), 'Actual current integration SHA required')
    folder = operation_root(binding); closure = json.loads(read(folder / 'CLOSURE.json'))
    require(all(closure.get(k) is True for k in ('joined', 'cleanup_complete', 'key_storage_verified'))
            and closure.get('key_storage_observation', {}).get('status') == 'PASS_FINITE_ABSENCE', 'Closure proof incomplete')
    require(not (folder / 'RECONCILIATION-REQUIRED.json').exists()
            and not (folder / 'CLEANUP-RECONCILIATION.json').exists(), 'Unreconciled prior operation')
    ready = json.loads(read(folder / 'HANDOFF-READY.json'))
    require(ready['manifest_sha256'] == expected_handoff_manifest_sha256, 'External CONTROL handoff pin differs')
    snapshot = folder / 'handoff'
    require(digest(read(snapshot / 'MANIFEST.json')) == expected_handoff_manifest_sha256, 'Complete handoff changed')
    require(INDEX.is_file() and not INDEX.is_symlink() and INDEX.stat().st_uid == os.getuid()
            and INDEX.stat().st_mode & 0o077 == 0, 'Existing protected canonical index required; never initialize for inspection')
    # Reuse the exact source and its unchanged SQLite transaction/dedup semantics.
    sys.modules['bark_handoff'] = handoff
    records = load_source('finite_ds_existing_task_records', INDEX_SOURCE,
        '9f05f2143a6ce3caf64c93365c0b1dc9c9e71a358744b07a21faa2fb04fd39f2')
    result = records.submit(INDEX, snapshot, register, binding['task_id'], expected_handoff_manifest_sha256,
                            current_integration_sha)
    receipt = folder / 'INDEX-SUBMISSION.json'
    if receipt.exists():
        require(json.loads(read(receipt)) == result, 'Existing submission acknowledgement changed')
    else:
        record(folder, 'INDEX-SUBMISSION.json', result)
    return result
