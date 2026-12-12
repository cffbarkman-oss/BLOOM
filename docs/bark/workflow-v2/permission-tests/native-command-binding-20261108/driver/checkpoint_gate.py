"""One public-metadata checkpoint child. No key/provider/fixture writes.

Only the separately admitted worker command may run this source. It reports its
own PID through the one fixed owner-created FIFO, then waits for the qualified
owner interruption. Self-reported IDs are not trusted without parent inspection.
"""
import hashlib
import json
import os
from pathlib import Path
import re
import signal
import stat
import sys

PUBLIC_TMP = Path('/Users/charlesbarkman/Documents/Codex/2026-10-28/h/work/v2-local/state/working-2/tmp')

def require(ok):
    if not ok: raise ValueError('FIXED_PUBLIC_GATE_BINDING_REJECTED')

def main():
    require(len(sys.argv) == 2)
    cfg_path = Path(sys.argv[1])
    require(cfg_path.is_absolute() and cfg_path.is_relative_to(PUBLIC_TMP) and not cfg_path.is_symlink())
    cfg_fd = os.open(cfg_path, os.O_RDONLY | os.O_NOFOLLOW | os.O_CLOEXEC)
    try:
        meta = os.fstat(cfg_fd)
        require(stat.S_ISREG(meta.st_mode) and 0 < meta.st_size <= 4096)
        cfg = json.loads(os.read(cfg_fd, 4097))
    finally: os.close(cfg_fd)
    require(type(cfg) is dict and set(cfg) == {'task_id', 'operation_id', 'phase', 'nonce', 'fifo_identity'})
    task, operation = cfg.get('task_id'), cfg.get('operation_id')
    require(type(task) is str and re.fullmatch(r'(?:00[1-9]|0[1-9][0-9]|[1-9][0-9]{2,})', task) is not None)
    require(type(operation) is str and re.fullmatch(r'[A-Za-z0-9_.:-]{1,160}', operation) is not None)
    require(operation not in ('.', '..'))
    expected = PUBLIC_TMP / 'bark-qualification-gate' / task / operation / 'GATE.json'
    require(cfg_path == expected and cfg.get('phase') == 'phase_one')
    require(type(cfg.get('nonce')) is str and re.fullmatch('[0-9a-f]{32}', cfg['nonce']) is not None)
    require(type(cfg.get('fifo_identity')) is list and len(cfg['fifo_identity']) == 2
            and all(type(value) is int and value > 0 for value in cfg['fifo_identity']))
    fifo = cfg_path.parent / 'request.pipe'
    fd = os.open(fifo, os.O_WRONLY | os.O_NONBLOCK | os.O_NOFOLLOW | os.O_CLOEXEC)
    try:
        meta = os.fstat(fd)
        require(stat.S_ISFIFO(meta.st_mode) and [meta.st_dev, meta.st_ino] == cfg['fifo_identity'])
        frame = json.dumps({'operation_id': operation, 'task_id': task, 'nonce': cfg['nonce'],
                            'gate_pid': os.getpid(), 'gate_pgid': os.getpgrp(), 'gate_ppid': os.getppid()}).encode() + b'\n'
        require(len(frame) <= 512 and os.write(fd, frame) == len(frame))
    finally:
        os.close(fd)
    while True:
        signal.pause()  # No model execution-time ceiling; owner targets this exact qualified child.

if __name__ == '__main__':
    try: main()
    except KeyboardInterrupt: raise SystemExit(130)
    except BaseException as error:
        print(json.dumps({'error_class': type(error).__name__, 'public_gate_only': True}), file=sys.stderr)
        raise SystemExit(78)
