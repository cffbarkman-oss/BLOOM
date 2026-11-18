"""Prepared manual entry point. No live installation/admission is created here.

validate-prepared: no key, model or process.
admitted-launch: clean exec first, then protected preflight, manual dispatch,
hidden entry, one declared no-tool identity request, one reviewed driver session.
"""
import getpass
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import signal
import stat
import sys
import types
import urllib.error
import warnings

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
            raise ValueError('Installed entry source changed')
        if hashlib.sha256(raw).hexdigest() != pins.get(str(path)):
            raise ValueError('Installed local source changed')
    value = types.ModuleType('bark_entry_' + name); value.__file__ = str(path)
    sys.modules[value.__name__] = value
    exec(compile(raw, str(path), 'exec'), value.__dict__); return value
common, storage, profiles, provider, native = [load(n) for n in
    ('common', 'storage', 'profiles', 'provider_identity', 'native_factory')]


class OperationFailure(common.BoundaryError):
    def __init__(self, safe_receipt):
        self.safe_receipt = safe_receipt
        super().__init__('Reconciliation required; no automatic retry')


def operation_failure(error, root, binding, accepted_pin, phase, attempts, *, cleanup=False):
    """Fixed safe telemetry only; never read exception body/header/message/URL."""
    status = error.code if isinstance(error, urllib.error.HTTPError) else None
    status = status if type(status) is int and 100 <= status <= 599 else 'UNKNOWN'
    receipt = {'schema': 'BARK_AUTH_OPERATION_FAILURE_V1', 'operation_id': binding['operation_id'],
        'task_id': binding['task_id'], 'worker': binding['worker'], 'accepted_binding_sha256': accepted_pin,
        'error_class': type(error).__name__, 'http_status': status, 'last_phase': phase,
        'identity_request_attempts': attempts, 'automatic_retry_allowed': False,
        'credential_values_recorded': False, 'V2_active': False,
        'status': 'RECONCILIATION_REQUIRED_NO_REPLAY'}
    filename = 'CLEANUP-FAILURE.json' if cleanup else 'FAILURE.json'
    try:
        storage.private_json(root/filename, receipt)
        recorded, recording_error = True, None
    except BaseException as record_error:
        recorded, recording_error = False, type(record_error).__name__
    return OperationFailure({**receipt, 'failure_receipt_file': filename,
        'failure_receipt_recorded': recorded, 'failure_record_error_class': recording_error})


def clean_exec(worker, api=os):
    """Always replace this process's startup image before any hidden entry."""
    worker = common.role(worker)
    api.execve(common.PYTHON, [common.PYTHON, '-I', '-B', str(common.PUBLIC / 'entry.py'),
                            '_clean_admitted_launch', worker], common.clean_environment(worker))
    raise common.BoundaryError('Clean exec returned; no key entry is permitted')


def verify_pins(installation):
    common.require(type(installation) is dict and installation.get('schema') == 'BARK_AUTH_INSTALLATION_V1',
                   'Reviewed installation missing')
    for section in ('installed_sha256', 'external_sha256'):
        pins = installation.get(section)
        common.require(type(pins) is dict and bool(pins), 'Installation pins incomplete')
        for path, expected in pins.items():
            common.require(type(path) is str and type(expected) is str and len(expected) == 64 and
                           storage.sha(path) == expected, 'Reviewed source/runtime changed')
    installed = installation['installed_sha256']
    for name in ('entry.py', 'common.py', 'storage.py', 'resolver.py', 'profiles.py',
                 'provider_identity.py', 'native_factory.py', 'storage_observation.py', 'owner_driver.py'):
        common.require(str(common.PUBLIC / name) in installed, 'Fixed installed source not pinned')
    common.require(common.NATIVE in installation['external_sha256'], 'Native runtime pin missing')
    common.require(installation.get('review_status') == 'CONTROL_REVIEWED_SOURCE_ONLY', 'Unreviewed installation')


def preflight(worker):
    common.role(worker)
    for directory in (common.STATE, common.STATE/'admissions', common.STATE/'assignments', common.STATE/'locks',
                      common.STATE/'active', common.STATE/'operations', common.STATE/'operations'/worker):
        storage.private_directory(directory)
    installation = storage.read_json(common.STATE / 'installation.json', maximum=1048576)
    verify_pins(installation)
    binding = storage.read_json(common.STATE / 'admissions' / (worker + '.json'))
    common.validate_binding(binding, worker, admitted=True)
    common.require(binding['runtime_sha256'] == storage.sha(common.NATIVE), 'Admitted runtime mismatch')
    adapter_path = common.WORK / 'v2-local/control-capture/deepseek-pilot-source-preparation-20261107/pilot_adapter.py'
    common.require(str(adapter_path) in installation['external_sha256'], 'Pure pilot validator not pinned')
    adapter = native.source_module(adapter_path, installation['external_sha256'][str(adapter_path)], 'bark_auth_pilot_validator')
    accepted_binding_sha256 = adapter.validate_binding(binding)  # Before TTY/key input.
    base = common.WORK / 'v2-local/state' / worker / 'config.toml'
    common.require(storage.sha(base) == binding['profile_sha256'], 'Existing role profile changed')
    import tomllib
    before = tomllib.loads(base.read_text())
    profile_bytes = profiles.toml(profiles.render(before, worker, common, binding['worktree_root'], binding['scope']))
    common.require(common.digest(profile_bytes) == binding.get('effective_profile_sha256'), 'Effective admitted profile mismatch')
    assignment = common.STATE / 'assignments' / (binding['operation_id'] + '.txt')
    common.require(storage.sha(assignment) == binding['assignment_sha256'], 'Approved assignment changed')
    mapping = common.STATE / 'provider-documentary-refresh.json'
    common.require(storage.sha(mapping) == binding['auth'].get('documentary_mapping_sha256'), 'Documented alias mapping changed')
    driver_path = common.PUBLIC / 'owner_driver.py'
    driver = native.source_module(driver_path, installation['installed_sha256'][str(driver_path)], 'bark_auth_owner_driver')
    readiness = driver.prepare(binding, profile_bytes)  # Concrete technical gates, before key.
    require_driver_ready(readiness, accepted_binding_sha256)
    common.require(common.digest(common.canonical(binding)) == accepted_binding_sha256, 'Driver mutated accepted admission')
    verify_pins(installation)
    return binding, profile_bytes, installation, adapter, driver, accepted_binding_sha256


def require_driver_ready(value, accepted_binding_sha256):
    common.require(type(value) is dict and value.get('ready') is True and value.get('ready_for_key_entry') is True
                   and value.get('binding_sha256') == accepted_binding_sha256, 'Concrete driver is not ready for this admitted binding')


def revalidate_preflight(worker, binding, accepted_pin, profile_bytes, installation):
    """Re-read CONTROL admission/task/base/lease after owner input, before effects."""
    common.require(common.digest(common.canonical(binding)) == accepted_pin, 'Captured admission mutated')
    verify_pins(installation)  # Old retained pins first; never trust a new manifest first.
    current = preflight(worker)
    now_binding, now_profile, now_installation, adapter, driver, now_pin = current
    common.require(now_pin == accepted_pin and common.canonical(now_binding) == common.canonical(binding),
                   'Protected admission changed during owner input')
    common.require(now_profile == profile_bytes and common.canonical(now_installation) == common.canonical(installation),
                   'Protected profile/installation changed during owner input')
    return adapter, driver


def check_clean_environment(worker):
    expected_environment = common.clean_environment(worker)
    common.require(sys.flags.isolated and sys.flags.dont_write_bytecode and
                   set(os.environ) == set(expected_environment), 'Clean isolated entry required')
    common.require(all(os.environ[name] == value for name, value in expected_environment.items()),
                   'Clean replacement startup environment values required')


def hidden_entry():
    # getpass's echoing fallback is forbidden even if /dev/tty unexpectedly fails.
    with warnings.catch_warnings():
        warnings.simplefilter('error', getpass.GetPassWarning)
        return getpass.getpass('DeepSeek API key (hidden; not saved): ')


def finish_credential_parent(factory, secret, lock_path, lock_identity, old_signals, api=signal):
    """Defer supported owner signals through exact-child cleanup and fencing.

    A callable/metadata failure in close cannot skip the uncertainty fence. No
    SIGKILL/admin/universal process-lifetime claim is made by this critical section.
    """
    try:
        previous_mask = api.pthread_sigmask(api.SIG_BLOCK, {api.SIGINT, api.SIGTERM})
    except BaseException:
        if factory is not None: factory.fence_if_uncertain()
        raise
    try:
        closure = {'joined': True, 'cleanup_complete': True, 'key_storage_verified': True,
                   'durable_closure_recorded': True}  # No native factory existed.
        try:
            if factory is not None: closure = factory.close()
        finally:
            if factory is not None: factory.fence_if_uncertain()
        common.require(closure.get('joined') is True and closure.get('cleanup_complete') is True and
                       closure.get('key_storage_verified') is True and closure.get('durable_closure_recorded') is True,
                       'Owned cleanup incomplete; role lock preserved')
        for n in range(len(secret)): secret[n] = 0
        storage.unlink_exact(lock_path, lock_identity)
    finally:
        # Unknown owned-child outcomes are held inside the fence above, so this
        # point cannot restore a signal while releasing an uncertain holder.
        for number, old in old_signals.items(): api.signal(number, old)
        api.pthread_sigmask(api.SIG_SETMASK, previous_mask)


def execute(worker, *, prompt=input, hidden=hidden_entry):
    """Only called in the clean replacement image; never called by preparation."""
    common.require(HERE.resolve() == common.PUBLIC, 'Candidate is not installed')
    check_clean_environment(worker)
    common.require(sys.stdin.isatty() and sys.stderr.isatty(), 'Owner interactive entry required')
    binding, profile_bytes, installation, adapter, driver, accepted_pin = preflight(worker)
    phrase = 'DISPATCH ' + binding['task_id'] + ' ' + binding['phase']
    common.require(prompt('Type ' + phrase + ': ') == phrase, 'No manual dispatch')
    root = common.STATE / 'operations' / worker / binding['operation_id']
    storage.mkdir_private(root)  # Parent hierarchy is reviewed installation work.
    # Durable one-shot marker BEFORE hidden entry or any possibly billed request.
    storage.private_json(root / 'STARTED.json', {'operation_id': binding['operation_id'],
        'task_id': binding['task_id'], 'worker': binding['worker'], 'accepted_binding_sha256': accepted_pin,
        'automatic_retry_allowed': False})
    lock_path = common.STATE / 'locks' / (worker + '.json')
    lock_identity = storage.private_json(lock_path, {'operation_id': binding['operation_id'], 'worker': worker})
    secret = bytearray(); factory = None; old_signals = {}; result = None
    pending_failure = None; phase = 'OWNER_KEY_ENTRY'; attempts = 0
    def interrupted(signum, frame): raise KeyboardInterrupt()
    try:
        secret.extend(common.token_bytes(hidden()))
        # No actual credential was present in startup environment/argv. This key
        # remains in this Python/native memory domain until owned children join.
        for number in (signal.SIGINT, signal.SIGTERM):
            old_signals[number] = signal.signal(number, interrupted)
        phase = 'POST_INPUT_ADMISSION_REVALIDATION'
        adapter, driver = revalidate_preflight(worker, binding, accepted_pin, profile_bytes, installation)
        phase = 'IDENTITY_ATTEMPT_MARKER'
        storage.private_json(root / 'IDENTITY-ATTEMPT.json', {'endpoint': common.ENDPOINT,
            'request_sha256': common.digest(common.request_body()), 'attempts': 1, 'tools': 0})
        phase = 'IDENTITY_REQUEST'; attempts = 1  # Entered/uncertain one-shot call, not a server receipt claim.
        status, response = provider.request(common, secret)
        phase = 'IDENTITY_RESPONSE_VALIDATION'
        receipt = common.identity_receipt(binding, response, status,
            binding['auth']['documentary_mapping_sha256'], binding['profile_sha256'], binding['runtime_sha256'], secret,
            effective_profile_pin=common.digest(profile_bytes))
        receipt_pin = hashlib.sha256(adapter.canonical(receipt)).hexdigest()
        adapter.validate_identity_receipt(binding, receipt, accepted_receipt_sha256=receipt_pin,
            documentary_mapping_sha256=binding['auth']['documentary_mapping_sha256'])
        phase = 'IDENTITY_RECEIPT_PERSISTENCE'
        storage.private_json(root / 'IDENTITY-RECEIPT.json', receipt)
        storage.private_json(root / 'IDENTITY-ACCEPTED.json', {'sha256': receipt_pin,
            'source': 'CONTROL trusted launcher actual no-tool response; not worker self-report'})
        phase = 'PRE_NATIVE_ADMISSION_REVALIDATION'
        adapter, driver = revalidate_preflight(worker, binding, accepted_pin, profile_bytes, installation)
        phase = 'FACTORY_CONSTRUCTION'
        factory = native.Factory(worker, binding, profile_bytes, installation, secret, receipt_pin,
                                 accepted_binding_sha256=accepted_pin, owner_manual_dispatch_confirmed=True)
        phase = 'DRIVER_NATIVE_PHASE'
        result = driver.run(binding, factory, receipt, receipt_pin)
    except BaseException as error:
        pending_failure = operation_failure(error, root, binding, accepted_pin, phase, attempts)
    finally:
        # A driver interruption cannot release the key holder while an exact
        # owned child is uncertain. Existing guard joins, preserves, never kills.
        try:
            finish_credential_parent(factory, secret, lock_path, lock_identity, old_signals)
        except BaseException as error:
            closure_failure = operation_failure(error, root, binding, accepted_pin, 'CREDENTIAL_PARENT_CLEANUP', attempts, cleanup=True)
            if pending_failure is None: pending_failure = closure_failure
            else:
                pending_failure.safe_receipt['cleanup_error_class'] = closure_failure.safe_receipt['error_class']
                pending_failure.safe_receipt['cleanup_failure_receipt_recorded'] = closure_failure.safe_receipt['failure_receipt_recorded']
    if pending_failure is not None: raise pending_failure from None
    try: verify_pins(installation)
    except BaseException as error:
        raise operation_failure(error, root, binding, accepted_pin, 'SOURCE_POSTCHECK', attempts) from None
    return result


def main(argv=None):
    argv = sys.argv if argv is None else argv
    if len(argv) != 3 or argv[1] not in ('validate-prepared', 'admitted-launch', '_clean_admitted_launch'): return 78
    try:
        worker = common.role(argv[2])
        if argv[1] == 'validate-prepared':
            # This mode deliberately works before allocation, installation,
            # credentials or model qualification. It creates no admission.
            print(json.dumps({'status': 'PREPARED_SOURCE_ONLY_NOT_INSTALLED_OR_ADMITTED', 'worker': worker,
                'key_prompted': False, 'provider_called': False, 'native_started': False,
                'remaining': ['review/install exact source', 'allocate/admit existing pilot',
                              'review concrete driver/process integration', 'owner manual dispatch and hidden entry']}))
        elif argv[1] == 'admitted-launch': clean_exec(worker)
        else:
            result = execute(worker)
            # Driver's reviewed public receipt schema is enforced by its source;
            # raw key, model text, command output, headers are never emitted here.
            print(json.dumps({'status': 'DRIVER_RETURNED_REQUIRES_CONTROL_REVIEW', 'worker': worker,
                              'driver_receipt_saved': bool(result), 'V2_active': False}))
        return 0
    except BaseException as error:
        # Never stringify exception messages/response bodies/headers.
        value = (error.safe_receipt if isinstance(error, OperationFailure) else
                 {'status': 'RECONCILIATION_REQUIRED_NO_REPLAY', 'error_class': type(error).__name__,
                  'http_status': 'UNKNOWN', 'last_phase': 'PRE_KEY_PREFLIGHT_OR_STARTUP', 'identity_request_attempts': 0,
                  'automatic_retry_allowed': False, 'credential_values_recorded': False, 'V2_active': False})
        print(json.dumps(value), file=sys.stderr)
        return 78


if __name__ == '__main__': raise SystemExit(main())
