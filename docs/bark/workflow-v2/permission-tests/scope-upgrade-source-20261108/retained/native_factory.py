"""One CONTROL-bound native client and private credential channel; no scheduler.

Only a reviewed trusted owner driver may consume exact child/public events.
The driver shares this credential parent's Python memory domain; this is not
memory isolation from that deterministic reviewed component. No key argument is
sent to the driver or to worker/model/tool inputs, argv, environment or metadata.
"""
import importlib.util
import hashlib
import json
import os
from pathlib import Path
import signal
import stat
import sys
import time
import types

HERE = Path(__file__).parent
def load(name):
    path = HERE / (name + '.py'); raw = path.read_bytes()
    installed = Path('/Users/charlesbarkman/Documents/Codex/2026-10-28/h/work/migration/scripts/bark_deepseek_auth_v1')
    candidate = Path('/Users/charlesbarkman/Documents/Codex/2026-10-28/h/work/v2-local/control-capture/operational-auth-preparation-20261107/source')
    if HERE.resolve() not in (installed, candidate): raise ValueError('Unreviewed source location')
    if HERE.resolve() == installed:
        record = Path('/Users/charlesbarkman/Documents/Codex/2026-10-28/h/work/v2-local/state/deepseek-command-auth/installation.json')
        fd = os.open(record, os.O_RDONLY | os.O_NOFOLLOW | os.O_CLOEXEC)
        with os.fdopen(fd, 'rb') as handle:
            meta = os.fstat(handle.fileno())
            if not (stat.S_ISREG(meta.st_mode) and stat.S_IMODE(meta.st_mode) == 0o600 and meta.st_uid == os.getuid() and meta.st_size <= 1048576):
                raise ValueError('Untrusted installed source pins')
            pins = json.loads(handle.read(1048577))['installed_sha256']
        if hashlib.sha256(Path(__file__).read_bytes()).hexdigest() != pins.get(str(Path(__file__))):
            raise ValueError('Installed factory source changed')
        if hashlib.sha256(raw).hexdigest() != pins.get(str(path)): raise ValueError('Installed local source changed')
    value = types.ModuleType('bark_auth_' + name); value.__file__ = str(path)
    sys.modules[value.__name__] = value
    exec(compile(raw, str(path), 'exec'), value.__dict__); return value
common, storage, profiles, observation = [load(name) for name in ('common', 'storage', 'profiles', 'storage_observation')]


class Redactor:
    """Exact byte redaction only; never claim protection for encoded variants."""
    def __init__(self, source, secret):
        self.source, self.secret, self.pending = source, bytes(secret), b''
        self.ready, self.eof = b'', False
    def fileno(self): return self.source.fileno()
    def _feed(self, chunk, final=False):
        data = self.pending + chunk; self.pending = b''; pos, output = 0, []
        while pos < len(data):
            found = data.find(self.secret, pos)
            if found >= 0:
                output.extend([data[pos:found], b'[REDACTED]']); pos = found + len(self.secret)
                continue
            tail = data[pos:]; held = 0 if final else min(len(tail), len(self.secret) - 1)
            while held and not tail.endswith(self.secret[:held]): held -= 1
            output.append(tail[:-held] if held else tail)
            self.pending = tail[-held:] if held else b''; break
        return b''.join(output)
    def read(self, count=8192):
        if count == 0: return b''
        while not self.ready and not self.eof:
            raw = self.source.read(8192 if count < 0 else count)
            self.eof = not raw; self.ready += self._feed(raw, self.eof)
        take = len(self.ready) if count < 0 else count
        out, self.ready = self.ready[:take], self.ready[take:]
        return out
    def readline(self, limit=-1):
        # Line assembly occurs after redaction; driver never receives a partial key.
        out = bytearray()
        while limit < 0 or len(out) < limit:
            value = self.read(1)
            if not value: break
            out.extend(value)
            if value.endswith(b'\n'): break
        return bytes(out)
    def read1(self, count=8192):
        """At most one underlying available read; b'' is EOF only if .eof.

        A partial exact-secret prefix may be withheld without underlying EOF.
        Selectors must drain .buffered_bytes before waiting on the descriptor.
        """
        if count == 0: return b''
        if not self.ready and not self.eof:
            reader = getattr(self.source, 'read1', self.source.read)
            raw = reader(count); self.eof = not raw
            self.ready += self._feed(raw, self.eof)
        out, self.ready = self.ready[:count], self.ready[count:]
        return out
    @property
    def buffered_bytes(self): return len(self.ready)
    def close(self): return self.source.close()


def source_module(path, pin, name):
    source = Path(path).read_bytes(); common.require(common.digest(source) == pin, 'Reviewed source changed')
    module = types.ModuleType(name); module.__file__ = str(path); sys.modules[name] = module
    exec(compile(source, str(path), 'exec'), module.__dict__)
    return module


class Factory:
    def __init__(self, worker, binding, profile_bytes, manifest, secret, receipt_pin, *, accepted_binding_sha256,
                 owner_manual_dispatch_confirmed=False):
        common.require(common.digest(common.canonical(binding)) == accepted_binding_sha256,
                       'Accepted protected admission changed before factory construction')
        common.require(type(profile_bytes) is bytes and common.digest(profile_bytes) == binding.get('effective_profile_sha256'),
                       'Actual effective native profile differs from accepted admission')
        self.__accepted_binding_sha256 = accepted_binding_sha256
        self.worker, self.binding, self.manifest = common.role(worker), json.loads(common.canonical(binding)), manifest
        self.secret = bytearray(common.token_bytes(secret)); self.profile = profile_bytes
        self.receipt_pin = receipt_pin; self.started = False; self.owned = None
        self.owner_manual_dispatch_confirmed = owner_manual_dispatch_confirmed is True
        self.fd = None; self.fifo_identity = self.active_identity = None
        self.closed = False; self.closing = False
        self.fifo_created = False; self.fifo_create_attempted = False; self.active_create_attempted = False
        self.home_identity = None; self.__closure_receipt = None
        self.root = common.STATE / 'operations' / worker / common.operation(binding['operation_id'])
        guard = common.WORK / 'v2-local/control-capture/pr21-postmerge-20261107/security-next-source-audit/mach-control-candidate/run_candidate.py'
        self.guards = source_module(guard, manifest['external_sha256'][str(guard)], 'bark_auth_owned_guard')
        self.guards.HERE = self.root

    def start_native(self):
        self.assert_accepted_binding()
        common.require(not self.started and not self.closed and not self.closing and self.receipt_pin and self.owner_manual_dispatch_confirmed,
                       'One manually dispatched identity-accepted native session only')
        self.started = True  # Consume before effects; no restart/re-key fallback.
        private = self.root
        storage.mkdir_private(private)
        home = private / 'codex-home'; self.home_identity = storage.mkdir_private(home)
        storage.private_json(private / 'NATIVE-INTENT.json', {'operation_id': self.binding['operation_id'],
            'worker': self.worker, 'profile_sha256': common.digest(self.profile), 'identity_receipt_sha256': self.receipt_pin})
        fd = os.open(home / 'config.toml', os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW | os.O_CLOEXEC, 0o600)
        with os.fdopen(fd, 'wb') as config: config.write(self.profile); config.flush(); os.fsync(config.fileno())
        fifo = private / 'key.pipe'; self.fifo_create_attempted = True
        os.mkfifo(fifo, 0o600); self.fifo_created = True
        self.fd = os.open(fifo, os.O_RDWR | os.O_NONBLOCK | os.O_NOFOLLOW | os.O_CLOEXEC)
        meta = os.fstat(self.fd)
        self.fifo_identity = (meta.st_dev, meta.st_ino)
        parent = private.stat()
        common.require(stat.S_ISFIFO(meta.st_mode), 'Wrong owned auth channel')
        common.require(len(self.secret) <= os.fpathconf(self.fd, 'PC_PIPE_BUF'), 'Credential exceeds atomic channel capacity')
        self._active()
        common.require(os.write(self.fd, self.secret) == len(self.secret), 'Partial auth channel write')
        assignment = common.STATE / 'assignments' / (self.binding['operation_id'] + '.txt')
        prompt = assignment.read_bytes()
        common.require(common.digest(prompt) == self.binding['assignment_sha256'], 'Approved assignment changed')
        # This is the admitted task prompt, never a caller-supplied command/key.
        command = [common.NATIVE, 'exec', '--skip-git-repo-check', '--ephemeral', '--json',
                   '-C', self.binding['worktree_root'], '--', prompt.decode('utf-8')]
        env = common.clean_environment(self.worker, home)
        env['CODEX_HOME'] = str(home)
        self._active()
        self.owned = self.guards.WorkerOwnership()  # Retain before constructor.
        self.owned.spawn(command, env)
        self._active()
        native_pid = self.owned.record()['owned_worker_pid']
        common.require(type(native_pid) is int and native_pid > 0, 'Unknown native constructor outcome')
        self.active_create_attempted = True
        self.active_identity = storage.private_json(common.STATE / 'active' / (self.worker + '.json'),
            {'schema': 'BARK_NATIVE_AUTH_ACTIVE_V1', 'worker': self.worker, 'operation_id': self.binding['operation_id'],
             'native_pid': native_pid, 'expires_at': time.monotonic() + 30,
             'parent_dev': parent.st_dev, 'parent_ino': parent.st_ino, 'fifo_dev': meta.st_dev, 'fifo_ino': meta.st_ino})
        self._active()
        child = self.owned.child
        # Public-event consumer sees no literal key even if an unexpected error echoes it.
        child.stdout = Redactor(child.stdout, self.secret); child.stderr = Redactor(child.stderr, self.secret)
        return child

    def close(self):
        if self.__closure_receipt is not None: return {**self.__closure_receipt, 'already_closed': True}
        if self.closing: return {'joined': False, 'cleanup_complete': False, 'reason_class': 'CLEANUP_ALREADY_CONSUMED'}
        self.closing = True  # Consume before join/close/unlink callbacks.
        if self.owned is not None and not self.owned.joined: self.owned.join()
        joined = self.owned is None or self.owned.may_close_holder()
        if not joined:
            return self._closure(False, False, {'status': 'UNKNOWN', 'files_checked': 0,
                'bytes_checked': 0, 'reason_class': 'NATIVE_CHILD_NOT_JOINED'})
        if self.fd is not None: os.close(self.fd); self.fd = None
        scan = observation.scan_owned_home(self.root/'codex-home', self.home_identity, self.secret)
        if self.fifo_create_attempted and self.fifo_identity is None:
            return self._closure(True, False, scan, 'UNBOUND_CHANNEL_PRESERVED')
        if self.active_create_attempted and self.active_identity is None:
            return self._closure(True, False, scan, 'UNBOUND_ACTIVE_METADATA_PRESERVED')
        if self.active_identity is not None:
            storage.unlink_exact(common.STATE / 'active' / (self.worker + '.json'), self.active_identity)
            self.active_identity = None
        if self.fifo_identity is not None:
            storage.unlink_exact(self.root / 'key.pipe', self.fifo_identity, fifo=True)
            self.fifo_identity = None
            self.fifo_created = False
        return self._closure(True, True, scan)

    def _closure(self, joined, cleanup, scan, reason=None):
        receipt = {'schema': 'BARK_AUTH_CLOSURE_V1', 'operation_id': self.binding['operation_id'],
                'accepted_binding_sha256': self.__accepted_binding_sha256, 'joined': joined, 'cleanup_complete': cleanup,
                'key_storage_observation': scan, 'key_storage_verified': scan.get('status') == 'PASS_FINITE_ABSENCE',
                'native_exit': self.owned.child.returncode if self.owned and self.owned.joined else None,
                'memory_erasure_guaranteed': False, 'durable_closure_recorded': True}
        if reason: receipt['reason_class'] = reason
        path = self.root/'CLOSURE.json'
        # A write/fsync/metadata exception returns no false durable confirmation;
        # the unknown file and role lock remain for explicit reconciliation.
        storage.private_json(path, receipt)
        pin = common.digest(json.dumps(receipt,sort_keys=True,separators=(',',':')).encode()+b'\n')
        self.__closure_receipt = {**receipt, 'closure_receipt_sha256': pin}
        if joined:
            for n in range(len(self.secret)): self.secret[n] = 0
        self.closed = joined and cleanup and receipt['key_storage_verified']
        return dict(self.__closure_receipt)

    def _active(self):
        self.assert_accepted_binding()
        common.require(self.started and not self.closed and not self.closing, 'Native lifecycle interrupted/closed')

    @property
    def accepted_binding_sha256(self): return self.__accepted_binding_sha256

    def assert_accepted_binding(self):
        common.require(common.digest(common.canonical(self.binding)) == self.__accepted_binding_sha256,
                       'Accepted protected admission changed')
        common.require(type(self.profile) is bytes and common.digest(self.profile) == self.binding.get('effective_profile_sha256'),
                       'Actual effective native profile changed')

    def record(self):
        return {'worker': self.binding['worker'], 'profile_id': self.worker, 'operation_id': self.binding['operation_id'],
                'task_id': self.binding['task_id'], 'phase': self.binding['phase'],
                'owner_manual_dispatch_confirmed': self.owner_manual_dispatch_confirmed,
                'accepted_binding_sha256': self.__accepted_binding_sha256,
                'effective_profile_sha256': common.digest(self.profile),
                'started': self.started, 'closed': self.closed,
                'owned': self.owned.record() if self.owned is not None else None}

    @property
    def profile_bytes(self): return self.profile

    def fence_if_uncertain(self):
        if self.owned is not None and not self.owned.may_close_holder(): self.guards.hold_for_manual_reconciliation()
