"""Prepared real-value native auth resolver. Fixed roles/paths; no fallback.

No input key/env/config lookup: consume one protected operation FIFO and return
only its bounded opaque bearer to a pipe owned by the recorded native parent.
No normal stdout/stderr logging, process listing, memory query or provider call.
"""
import importlib.util
import hashlib
import json
import math
import os
from pathlib import Path
import selectors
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
            raise ValueError('Installed resolver source changed')
        if hashlib.sha256(raw).hexdigest() != pins.get(str(path)): raise ValueError('Installed local source changed')
    value = types.ModuleType('bark_operational_' + name); value.__file__ = str(path)
    sys.modules[value.__name__] = value
    exec(compile(raw, str(path), 'exec'), value.__dict__); return value
common, storage = load('common'), load('storage')


def take(worker, api=os, clock=time.monotonic, sleeper=time.sleep, selector_factory=selectors.DefaultSelector):
    common.role(worker)
    deadline = clock() + 5
    active = common.STATE / 'active' / (worker + '.json')
    while True:
        try: meta = storage.read_json(active); break
        except FileNotFoundError:
            common.require(clock() < deadline, 'Native registration not ready')
            sleeper(.01)
    common.require(type(meta) is dict and set(meta) == {'schema', 'worker', 'operation_id', 'native_pid',
                   'expires_at', 'parent_dev', 'parent_ino', 'fifo_dev', 'fifo_ino'}, 'Active operation schema')
    common.require(meta['schema'] == 'BARK_NATIVE_AUTH_ACTIVE_V1' and meta['worker'] == worker,
                   'Wrong active operation')
    common.operation(meta['operation_id'])
    common.require(type(meta['native_pid']) is int and meta['native_pid'] > 0 and api.getppid() == meta['native_pid'],
                   'Only the current native parent may receive authentication')
    common.require(type(meta['expires_at']) in (int, float) and math.isfinite(meta['expires_at']) and
                   clock() < meta['expires_at'], 'Expired auth operation')
    root = common.STATE / 'operations' / worker / meta['operation_id']
    directory = root.lstat()
    common.require(stat.S_ISDIR(directory.st_mode) and stat.S_IMODE(directory.st_mode) == 0o700 and
                   directory.st_uid == api.getuid() and (directory.st_dev, directory.st_ino) == (meta['parent_dev'], meta['parent_ino']),
                   'Private operation identity changed')
    # Exclusive non-secret marker BEFORE any token read/output.401/re-entry fails.
    marker = api.open(root / 'AUTH-CALLBACK-STARTED', api.O_WRONLY | api.O_CREAT | api.O_EXCL | api.O_NOFOLLOW | api.O_CLOEXEC, 0o600)
    api.close(marker)
    fifo = root / 'key.pipe'; before = fifo.lstat()
    common.require(stat.S_ISFIFO(before.st_mode) and stat.S_IMODE(before.st_mode) == 0o600 and before.st_uid == api.getuid()
                   and (before.st_dev, before.st_ino) == (meta['fifo_dev'], meta['fifo_ino']), 'Wrong private channel')
    fd = api.open(fifo, api.O_RDONLY | api.O_NONBLOCK | api.O_NOFOLLOW | api.O_CLOEXEC)
    try:
        held = api.fstat(fd)
        common.require((held.st_dev, held.st_ino) == (before.st_dev, before.st_ino), 'Private channel replaced')
        with selector_factory() as selector:
            selector.register(fd, selectors.EVENT_READ)
            wait = min(deadline, meta['expires_at']) - clock()
            common.require(wait > 0 and bool(selector.select(wait)), 'Auth channel timeout')
            value = api.read(fd, common.MAX_TOKEN + 1)
        value = common.token_bytes(value)
        common.require(clock() < meta['expires_at'] and api.getppid() == meta['native_pid'], 'Auth caller changed/expired')
        return value
    finally: api.close(fd)


def main(argv=None, api=os):
    argv = sys.argv if argv is None else argv
    if len(argv) != 2: return 78
    try:
        common.role(argv[1])
        common.require(stat.S_ISFIFO(api.fstat(1).st_mode), 'Private pipe output required')
        value = take(argv[1], api=api)
        # One bounded write only; no echo, stderr, file, retry or alternate source.
        return 0 if api.write(1, value) == len(value) else 78
    except BaseException: return 78


if __name__ == '__main__': raise SystemExit(main())
