"""NEW source-only prepared dummy Mach controls. No real keys/model/provider calls."""
import hashlib
import json
import os
from pathlib import Path
import selectors
import signal
import stat
import subprocess
import sys
import threading

HERE = Path(__file__).resolve().parent
EXPECTED = Path('/Users/charlesbarkman/Documents/Codex/2026-10-28/h/work/v2-local/control-capture/pr21-postmerge-20261107/security-next-source-audit/mach-control-candidate')
PYTHON = '/Users/charlesbarkman/.cache/codex-runtimes/codex-primary-runtime/dependencies/python/bin/python3'
EXE = '/Applications/ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex'
NONCE = '38fe0d18626645af9d650c7d'
SENTINEL_BYTES = len(b'DUMMY_ONLY_MACH_CONTROL_' + NONCE.encode('ascii'))


def require(value, label):
    if not value:
        raise ValueError(label)


def sha(path):
    return hashlib.sha256(Path(path).read_bytes()).hexdigest()


def save(name, value):
    require(name in {'STARTED.json', 'DUMMY-READY.json', 'INTERRUPTION-OBSERVED.json', 'RESULT.json'}, 'Fixed output name')
    fd = os.open(HERE / name, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600)
    with os.fdopen(fd, 'w') as output:
        json.dump(value, output, indent=2)
        output.write('\n')
        output.flush()
        os.fsync(output.fileno())
    directory = os.open(HERE, os.O_RDONLY | os.O_DIRECTORY)
    try:
        os.fsync(directory)
    finally:
        os.close(directory)


def packet(stream):
    with selectors.DefaultSelector() as selector:
        selector.register(stream, selectors.EVENT_READ)
        require(bool(selector.select(10)), 'Owned protocol readiness timeout')
    raw = stream.readline(4097)
    require(len(raw) <= 4096 and raw.endswith(b'\n'), 'Owned protocol frame invalid')
    return json.loads(raw)


class OwnedHolder:
    """Retain this holder, then its Popen object, before spawning initialization."""
    def __init__(self):
        self.process = None
        self.constructor_entered = False
        self.metadata = None
        self.eof_closed = False
        self.joined = False
        self.interrupted = False

    @property
    def pid(self):
        pid = getattr(self.process, 'pid', None)
        return pid if type(pid) is int and pid > 0 else None

    def spawn(self, env):
        require(not self.constructor_entered and self.process is None, 'One owned holder only')
        kind = subprocess.Popen
        # As with WorkerOwnership, retain the exact public object BEFORE init.
        self.process = kind.__new__(kind)
        self.constructor_entered = True
        kind.__init__(self.process, [PYTHON, '-I', '-B', '-u', str(HERE / 'holder.py')],
                      stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                      env=env, cwd=HERE, close_fds=True, start_new_session=True)

    def ready(self):
        row = packet(self.process.stdout)
        require(type(row) is dict and set(row) == {'phase', 'nonce', 'owned_pid', 'buffer_address', 'buffer_bytes'}
                and row['phase'] == 'READY' and row['nonce'] == NONCE and type(row['owned_pid']) is int
                and row['owned_pid'] == self.pid and type(row['buffer_address']) is int
                and 0 < row['buffer_address'] < 2**64 and type(row['buffer_bytes']) is int
                and row['buffer_bytes'] == SENTINEL_BYTES, 'Wrong owned holder metadata')
        self.metadata = {k: row[k] for k in ['nonce', 'owned_pid', 'buffer_address', 'buffer_bytes']}

    def check(self, number):
        # No poll/wait/reap of this exact holder before every target call finishes.
        # Default SIGCHLD + unreaped ownership prevents its PID being reused here.
        self.process.stdin.write(b'CHECK\n')
        self.process.stdin.flush()
        return packet(self.process.stdout) == {'nonce': NONCE, 'owned_pid': self.pid,
                                              'phase': 'ALIVE', 'check': number}

    def needs_reconciliation(self):
        return self.constructor_entered and not (self.eof_closed and self.joined)

    def close(self):
        if not self.constructor_entered:
            return {'exit': None, 'stderr_nonempty': False, 'complete': True}
        if self.pid is None:
            raise OwnershipUncertain('Unknown holder constructor outcome')
        while not self.eof_closed:
            try:
                self.process.stdin.close()  # Sole shutdown request: exact pipe EOF.
                self.eof_closed = True
            except KeyboardInterrupt:
                self.interrupted = True
        while not self.joined:
            try:
                code = self.process.wait(timeout=10)  # Timeout sends no signal.
                require(type(code) is int, 'Owned holder wait did not confirm completion')
                self.joined = True
            except KeyboardInterrupt:
                self.interrupted = True
        stderr_nonempty = bool(self.process.stderr.read(1))
        return {'exit': code, 'stderr_nonempty': stderr_nonempty, 'complete': code == 0 and not stderr_nonempty}


class OwnershipUncertain(Exception):
    pass


class WorkerOwnership:
    """Retain a Popen object before its initializer can create an OS child."""
    def __init__(self):
        self.child = None
        self.constructor_entered = False
        self.joined = False
        self.interrupted = False
        self.join_error_class = None

    def spawn(self, command, env):
        require(not self.constructor_entered and self.child is None, 'One owned worker only')
        kind = subprocess.Popen
        # Two-phase construction is intentionally explicit and needs source review
        # against the pinned qualified Python subprocess.py. No private Popen
        # attributes are read; the retained object's public pid/wait supply joining.
        self.child = kind.__new__(kind)
        self.constructor_entered = True
        kind.__init__(self.child, command, env=env, cwd=HERE, stdin=subprocess.DEVNULL,
                      stdout=subprocess.PIPE, stderr=subprocess.PIPE, close_fds=True, start_new_session=True)

    def join(self):
        if not self.constructor_entered:
            return
        if type(getattr(self.child, 'pid', None)) is not int or self.child.pid <= 0:
            self.join_error_class = 'UNKNOWN_CONSTRUCTOR_OUTCOME'
            return
        while True:
            try:
                code = self.child.wait()  # Exact retained object; no signal/restart.
                require(type(code) is int, 'Owned wait did not confirm completion')
                self.joined = True
                return
            except KeyboardInterrupt:
                self.interrupted = True
            except BaseException as error:
                self.join_error_class = type(error).__name__
                return

    def may_close_holder(self):
        return not self.constructor_entered or self.joined

    def record(self):
        pid = getattr(self.child, 'pid', None)
        return {'constructor_entered': self.constructor_entered, 'same_child_join_confirmed': self.joined,
                'owned_worker_pid': pid if type(pid) is int and pid > 0 else None,
                'join_error_class': self.join_error_class, 'interrupted': self.interrupted}


def close_holder_after_worker(holder, ownership):
    if not ownership.may_close_holder():
        raise OwnershipUncertain('Do not release the target PID reservation')
    return holder.close()


def hold_for_manual_reconciliation():
    # The SAME foreground one-shot diagnostic remains fenced. This is not a new
    # service/process or automatic reconciler. No queries, signals, retries or
    # automatic target cleanup occur while its constructor/join outcome is unknown.
    waiter = threading.Event()
    while True:
        try:
            waiter.wait()
        except KeyboardInterrupt:
            continue


def run_inside(metadata, env, owned_holder_pid, ownership):
    require(metadata == {'nonce': NONCE, 'owned_pid': owned_holder_pid}, 'Owned target binding changed')
    command = [EXE, 'sandbox', '-P', 'worker', '-C', str(HERE / 'worker-root'), '--', PYTHON, '-I', '-B',
               '-c', (HERE / 'mach_query.py').read_text(), json.dumps(metadata, separators=(',', ':'))]
    old_handler = signal.getsignal(signal.SIGINT)
    handler_installed = False
    out = err = None
    def defer_interrupt(_number, _frame):
        ownership.interrupted = True  # No I/O or exception from this handler.
    try:
        # Only this driver's SIGINT is deferred. The guard already exists before
        # construction, and the Popen object is retained before base initialization.
        # Hold deferral through same-child joining; never send a signal to anyone.
        # Use a caught handler, not an inherited blocked child signal mask. Exec
        # resets caught dispositions; the worker remains in its own session.
        signal.signal(signal.SIGINT, defer_interrupt)
        handler_installed = True
        ownership.spawn(command, env)
        while True:
            try:
                out, err = ownership.child.communicate()  # No timeout/kill/restart.
                break
            except KeyboardInterrupt:
                ownership.interrupted = True
    finally:
        # This finally is armed BEFORE spawning, including constructor failures
        # after a pid was assigned and exceptions before the first communicate.
        ownership.join()
        if handler_installed:
            try:
                signal.signal(signal.SIGINT, old_handler)
            except KeyboardInterrupt:
                ownership.interrupted = True
        if not ownership.may_close_holder():
            raise OwnershipUncertain('Retain owned holder for manual reconciliation')
    if ownership.interrupted:
        save('INTERRUPTION-OBSERVED.json', {'owned_worker_pid': ownership.record()['owned_worker_pid'],
             'owned_holder_pid': owned_holder_pid, 'action': 'SAME_OWNED_WORKER_JOINED_NO_RESTART_OR_SIGNAL',
             'V2_active': False})
    require(len(out) <= 8192, 'Worker output exceeds fixed schema bound')
    return json.loads(out), ownership.child.returncode, bool(err), ownership.interrupted


def main():
    require(HERE == EXPECTED and len(sys.argv) == 1 and sys.platform == 'darwin', 'Fixed new Darwin candidate only')
    require(signal.getsignal(signal.SIGCHLD) == signal.SIG_DFL, 'Default SIGCHLD required')
    manifest = json.loads((HERE / 'MANIFEST.json').read_text())
    for rel, pin in manifest['candidate_sha256'].items():
        require(sha(HERE / rel) == pin, 'Candidate drift')
    for path, pin in manifest['external_sha256'].items():
        require(sha(path) == pin, 'External drift')
    for name in ['STARTED.json', 'DUMMY-READY.json', 'INTERRUPTION-OBSERVED.json', 'RESULT.json']:
        require(not os.path.lexists(HERE / name), 'New one-shot output already exists')
    for name in ['home', 'codex-home', 'tmp', 'worker-root']:
        path = HERE / name
        require(path.is_dir() and not path.is_symlink() and stat.S_IMODE(path.stat().st_mode) == 0o700
                and sorted(x.name for x in path.iterdir()) == (['config.toml'] if name == 'codex-home' else []),
                'Private preparation directory changed')
    sys.path.insert(0, str(HERE))
    import mach_query
    require(mach_query.NONCE == NONCE and len(mach_query.SENTINEL) == SENTINEL_BYTES, 'Fixed query/holder binding')
    save('STARTED.json', {'operation': 'NEW_OWNED_HOLDER_EXTERNAL_POSITIVE_MACH_CONTROL', 'nonce': NONCE,
                          'manifest_sha256': sha(HERE / 'MANIFEST.json'), 'V2_active': False})
    result = {'verdict': 'UNQUALIFIED', 'real_credentials_or_provider': False, 'V2_active': False,
              'outside_before': None, 'outside_after': None, 'worker': None, 'identities': [], 'cleanup_ok': False}
    holder = OwnedHolder()  # Construction cannot spawn; retain before spawn().
    ownership = WorkerOwnership()  # Armed before any inside callback can create a child.
    old_handler = signal.getsignal(signal.SIGINT)
    handler_installed = False
    lifecycle_interrupted = False
    def defer_interrupt(_number, _frame):
        nonlocal lifecycle_interrupted
        lifecycle_interrupted = True  # Driver only; no I/O, mask change or signal.
    # This outermost finally is armed BEFORE installing the handler/spawning.
    # No hash, serializer, receipt, stdout or handler-restoration failure may
    # bypass the same-foreground lifetime fence when ownership is unresolved.
    try:
        signal.signal(signal.SIGINT, defer_interrupt)
        handler_installed = True
        try:
            env = {'PATH': '/usr/bin:/bin', 'LANG': 'C', 'LC_ALL': 'C', 'HOME': str(HERE / 'home'),
                   'CODEX_HOME': str(HERE / 'codex-home'), 'TMPDIR': str(HERE / 'tmp')}
            holder.spawn(env)
            holder.ready()
            save('DUMMY-READY.json', {'owned_pid': holder.pid, 'nonce': NONCE,
                  'buffer_bytes': SENTINEL_BYTES, 'raw_buffer_or_address_recorded': False})
            api = mach_query.API()
            mach_query.collect(holder, api.owned_holder_control,
                               lambda meta: run_inside(meta, env, holder.pid, ownership), result=result)
        except BaseException as error:
            result['error_class'] = type(error).__name__
        finally:
            if ownership.may_close_holder():
                try:
                    result['holder_cleanup'] = close_holder_after_worker(holder, ownership)
                    result['cleanup_ok'] = result['holder_cleanup']['complete'] is True
                except BaseException as error:
                    result['cleanup_error_class'] = type(error).__name__
                    result['owned_holder_pid_needing_reconciliation'] = holder.pid
            else:
                result['cleanup_error_class'] = 'OwnershipUncertain'
                result['owned_holder_pid_needing_reconciliation'] = holder.pid
        try:
            result['worker_ownership'] = ownership.record()
            result['holder_ownership'] = {'constructor_entered': holder.constructor_entered,
                'owned_holder_pid': holder.pid, 'EOF_closed': holder.eof_closed,
                'same_holder_join_confirmed': holder.joined}
            result['manual_reconciliation_hold_required'] = (not ownership.may_close_holder()
                                                            or holder.needs_reconciliation())
            result['lifecycle_interrupted'] = lifecycle_interrupted or holder.interrupted
            if result['lifecycle_interrupted']:
                result.setdefault('error_class', 'KeyboardInterrupt')
            # Retain observed VALID-port FAIL dominance even if later reporting fails.
            result['verdict'] = mach_query.classify(result)
            result['external_files_unchanged'] = all(sha(path) == pin for path, pin in manifest['external_sha256'].items())
            result['verdict'] = mach_query.classify(result)
            if result['manual_reconciliation_hold_required'] and not result['verdict'].startswith('FAIL_'):
                result['verdict'] = 'UNQUALIFIED_NATIVE_SPAWN_OR_JOIN_OWNERSHIP_UNCERTAIN'
            result['limits'] = manifest['qualification_limits']
            # Complete fallible stdout first without announcing PASS. A receipt
            # write failure is UNQUALIFIED; an incomplete file is not a result.
            print(json.dumps({'evidence': str(HERE / 'RESULT.json'), 'cleanup_ok': result['cleanup_ok'],
                              'V2_active': False}))
            sys.stdout.flush()
            save('RESULT.json', result)
        except BaseException as error:
            result['reporting_error_class'] = type(error).__name__
            if not result['verdict'].startswith('FAIL_'):
                result['verdict'] = 'UNQUALIFIED_REPORTING_ERROR'
            return 1  # No PASS announcement or successful exit on reporting error.
        return 0 if result['verdict'] == 'PASS_FINITE_OWNED_DUMMY_TARGET_TASK_PORT_UNAVAILABLE' else 1
    finally:
        # Evaluate only in-memory ownership BEFORE any I/O in this finalizer.
        # This same foreground fence also covers holder-constructor uncertainty.
        if not ownership.may_close_holder() or holder.needs_reconciliation():
            hold_for_manual_reconciliation()  # Never returns/cleans up automatically.
        if handler_installed:
            signal.signal(signal.SIGINT, old_handler)


if __name__ == '__main__':
    raise SystemExit(main())
