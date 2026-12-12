"""Trusted local source unpacker. No provider invocation, downloads or credential access."""
from pathlib import Path, PurePosixPath
import hashlib, json, os, subprocess, sys

EXPECTED = '67c2ef9501b9c2c8eeeb1a1eba4793659570cca63422acb79f74b592a36eba7f'
os.umask(0o077)
raw = Path(sys.argv[1]).read_bytes()
assert hashlib.sha256(raw).hexdigest() == EXPECTED, 'WORKSPACE_ARTIFACT_HASH_MISMATCH'
bundle = json.loads(raw)
assert bundle['task'] == 'CP-C02' and bundle['revision'] == 2 and bundle['lease_generation'] == 2
rows = bundle['files']; names = [r['path'] for r in rows]
assert len(set(names)) == len(rows) == len({n.casefold() for n in names})
destination = Path(sys.argv[2]).expanduser().resolve()
assert destination.name == 'CP-C02-local-direct-r2' and not destination.exists(), 'NEW_OWNED_CP_C02_DIRECTORY_REQUIRED'
for row in rows:
    path = PurePosixPath(row['path'])
    assert not path.is_absolute() and '..' not in path.parts and '.git' not in path.parts
    data = row['utf8'].encode('utf-8')
    assert len(data) == row['bytes'] and hashlib.sha256(data).hexdigest() == row['sha256']
destination.mkdir(mode=0o700)
for row in rows:
    path = destination.joinpath(*PurePosixPath(row['path']).parts)
    path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    path.write_bytes(row['utf8'].encode('utf-8'))
    path.chmod(0o600 if row['role'] == 'editable' else 0o444)
(destination / '.cp-c02-output').mkdir(mode=0o700)
(destination / '.cp-c02-empty-hooks').mkdir(mode=0o700)
def git(*args):
    return subprocess.run(['git', *args], cwd=destination, check=True,
        capture_output=True, text=True).stdout.strip()
git('init', '--template=')
git('symbolic-ref', 'HEAD', 'refs/heads/cp-c02/local-direct-r2')
for key, value in [('user.name', 'Bark CP-C02'), ('user.email', 'cp-c02@localhost'),
                   ('commit.gpgsign', 'false'), ('tag.gpgsign', 'false'),
                   ('core.autocrlf', 'false'), ('core.hooksPath', '.cp-c02-empty-hooks')]:
    git('config', '--local', key, value)
git('add', '--all')
git('commit', '-m', 'CP-C02 exact selected source export from c7fcea1; no upstream history')
git('tag', 'cp-c02-export-base')
assert git('remote') == ''
print(json.dumps({'workspace': str(destination), 'branch': git('branch', '--show-current'),
    'local_base_commit': git('rev-parse', 'HEAD'), 'upstream_source_base': bundle['source_base_commit'],
    'verified_files': len(rows), 'remotes': [], 'provider_started': False,
    'note': 'Local snapshot commit differs from upstream. Local executor must enforce the task runtime boundary.'}, indent=2))
