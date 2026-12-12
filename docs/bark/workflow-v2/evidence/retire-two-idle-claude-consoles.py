"""Owner-authorized retirement of exactly two preserved, idle Bark consoles."""
import datetime
import hashlib
import json
import os
from pathlib import Path
import signal
import subprocess
import time

BASE = Path('/Users/charlesbarkman/Documents/Codex/2026-10-28/h')
SOURCE_PARENT = Path('/Users/charlesbarkman/Documents/Codex')
TARGETS = [
    (98243, 'BARK/claude-tasks/CP-C02/direct/workspace', 'Tue Oct 27 16:51:19 2026'),
    (98970, 'BARK/claude-tasks/CP-C03/workspace', 'Tue Oct 27 17:12:59 2026'),
]
OUT = BASE / 'outputs/LEGACY-CLAUDE-RETIREMENT-RECEIPT.json'
SKIP = {'.git', 'node_modules', '.next', '.turbo', '.venv', 'venv', '__pycache__', '.DS_Store'}
SENSITIVE = {'auth.json', 'credentials.json', '.credentials.json', '.env', '.env.local', '.env.production', 'id_rsa', 'id_ed25519'}

def run(args):
    return subprocess.run(args, capture_output=True, text=True, check=False)

def utc():
    return datetime.datetime.now(datetime.timezone.utc).isoformat()

def source_snapshot():
    manifest = json.loads((BASE / 'work/preservation/2026-10-28/MANIFEST.json').read_text())
    prefixes = [t[1] + '/' for t in TARGETS]
    expected = {e['path']: e for e in manifest['files'] if any(e['path'].startswith(p) for p in prefixes)}
    assert len(expected) == 109, 'Original preservation scope mismatch'
    observed = {}
    excluded = []
    for _, relroot, _ in TARGETS:
        for parent, dirs, files in os.walk(SOURCE_PARENT / relroot, followlinks=False):
            dirs[:] = [d for d in dirs if d not in SKIP]
            for name in sorted(files):
                if name in SKIP:
                    continue
                p = Path(parent) / name
                rel = str(p.relative_to(SOURCE_PARENT))
                if name in SENSITIVE or (name.startswith('.env.') and name not in {'.env.example', '.env.sample'}):
                    excluded.append(rel)
                    continue
                if p.is_symlink():
                    observed[rel] = {'type': 'symlink', 'target': os.readlink(p), 'mode': p.lstat().st_mode & 0o777}
                else:
                    st = p.stat()
                    data = p.read_bytes()
                    end = p.stat()
                    assert (st.st_mtime_ns, st.st_size, st.st_ino) == (end.st_mtime_ns, end.st_size, end.st_ino), 'Source changed during capture'
                    observed[rel] = {'type': 'file', 'sha256': hashlib.sha256(data).hexdigest(), 'size': len(data), 'mode': st.st_mode & 0o777}
    assert set(observed) == set(expected), 'New or missing source requires preservation before retirement'
    assert not excluded, 'Unexpected credential names: stop without reading contents'
    for rel, e in expected.items():
        v = observed[rel]
        if e['type'] == 'symlink':
            assert v['type'] == 'symlink' and v['target'] == e['target'], 'Symlink changed'
        else:
            assert v['sha256'] == e['sha256'] and v['size'] == e['size'], 'Source changed since preservation'
    return observed

def identity(pid, relroot, started):
    start = run(['/bin/ps', '-p', str(pid), '-o', 'lstart='])
    assert start.returncode == 0 and start.stdout.strip() == started, 'PID start identity changed'
    r = run(['/usr/sbin/lsof', '-a', '-p', str(pid), '-d', 'cwd,txt', '-Fn'])
    assert r.returncode == 0, 'Process metadata unavailable'
    lines = r.stdout.splitlines()
    assert 'n' + str(SOURCE_PARENT / relroot) in lines, 'Target cwd changed'
    assert 'n/usr/local/lib/node_modules/@anthropic-ai/claude-code/bin/claude.exe' in lines, 'Target executable changed'
    children = run(['/usr/bin/pgrep', '-P', str(pid)])
    assert children.returncode == 1 and not children.stdout.strip(), 'Target has children; stop for reconciliation'
    return {'pid': pid, 'cwd': str(SOURCE_PARENT / relroot), 'started': start.stdout.strip(), 'executable': '/usr/local/lib/node_modules/@anthropic-ai/claude-code/bin/claude.exe', 'children': []}

def save(record):
    tmp = OUT.with_suffix('.tmp')
    with tmp.open('w') as stream:
        os.chmod(tmp, 0o600)
        stream.write(json.dumps(record, indent=2) + '\n')
        stream.flush()
        os.fsync(stream.fileno())
    os.replace(tmp, OUT)
    directory = os.open(str(OUT.parent), os.O_RDONLY)
    try:
        os.fsync(directory)
    finally:
        os.close(directory)

def main():
    assert not OUT.exists(), 'Existing receipt: inspect instead of repeating retirement'
    before = source_snapshot()
    identities = [identity(*t) for t in TARGETS]
    record = {'utc_started': utc(), 'owner_authorization': {'question_id': 'call_7254388b90c6405d877b0fb1b64dc882', 'answer': 'Yes', 'scope': 'Confirmed idle with no unsent text; close only CP-C02 and CP-C03 consoles'}, 'source_entries_verified': len(before), 'source_snapshot': before, 'targets': identities, 'operations': [], 'authority_transfer': False, 'leases_changed': False, 'feature_work': False}
    save(record)
    for target in TARGETS:
        identity(*target)
        assert source_snapshot() == before, 'Source changed immediately before signal'
        pid = target[0]
        operation = {'pid': pid, 'signal': 'SIGTERM', 'intent_saved_utc': utc(), 'signal_sent': False}
        record['operations'].append(operation)
        save(record)
        identity(*target)
        os.kill(pid, signal.SIGTERM)
        operation['signal_sent'] = True
        operation['signal_sent_utc'] = utc()
        save(record)
        deadline = time.monotonic() + 5
        while time.monotonic() < deadline:
            status = run(['/bin/ps', '-p', str(pid), '-o', 'pid='])
            if status.returncode == 1 and not status.stdout.strip():
                break
            time.sleep(0.1)
        operation['absent_after'] = status.returncode == 1 and not status.stdout.strip()
        operation['source_unchanged_after'] = source_snapshot() == before
        save(record)
        assert operation['absent_after'], 'Target did not exit; no escalation authorized by this helper'
        assert operation['source_unchanged_after'], 'Source changed: preserve before continuing'
    record['utc_finished'] = utc()
    record['verdict'] = 'PASS_TWO_SPECIFIC_IDLE_CONSOLES_RETIRED_SOURCE_UNCHANGED'
    record['limitations'] = ['No Terminal window closed; its shell may remain available.', 'This retires these two observed processes only, not unknown remote processes or all future owner-authorized entrypoints.']
    save(record)
    print(json.dumps({'verdict': record['verdict'], 'pids': [t[0] for t in TARGETS], 'source_entries_unchanged': len(before), 'receipt': str(OUT)}))

if __name__ == '__main__':
    main()
