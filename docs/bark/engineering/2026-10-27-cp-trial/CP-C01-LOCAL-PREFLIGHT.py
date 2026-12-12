"""Trusted metadata-only owner preflight. NEVER starts provider inference."""
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import re
import subprocess
import sys
import tempfile

EXPECTED = '562e4a779a81a9cf75587e15dba32c427f22809fa4a480fe594e9c9e6f04329f'
os.umask(0o077)
raw = Path(sys.argv[1]).read_bytes()
assert hashlib.sha256(raw).hexdigest() == EXPECTED, 'CAPSULE_HASH_MISMATCH_STOP'
bundle = json.loads(raw)
allowed = {'TASK.json', 'PROMPT.txt', 'CRITERIA.txt', 'source/review-fixture.js'}
assert {r['path'] for r in bundle['files']} == allowed
assert len(bundle['files']) == len(allowed)
directory = Path(tempfile.mkdtemp(prefix='bark-cp-c01-preflight-'))
capsule = directory / 'task'
capsule.mkdir(mode=0o700)
for row in bundle['files']:
    path = PurePosixPath(row['path'])
    assert not path.is_absolute() and '..' not in path.parts
    data = row['utf8'].encode('utf-8')
    assert hashlib.sha256(data).hexdigest() == row['sha256']
    destination = capsule.joinpath(*path.parts)
    destination.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    destination.write_bytes(data)
    destination.chmod(0o444)
for path in sorted(capsule.rglob('*'), reverse=True):
    if path.is_dir():
        path.chmod(0o555)
capsule.chmod(0o555)

cli = '/usr/local/bin/claude'
def probe(arguments):
    try:
        run = subprocess.run([cli, *arguments], capture_output=True, text=True, timeout=20)
        return run.returncode, run.stdout
    except (OSError, subprocess.TimeoutExpired):
        return None, ''

version_code, version_text = probe(['--version'])
match = re.search(r'\b(\d+\.\d+\.\d+)\b', version_text)
version = match.group(1) if match else None
help_code, help_text = probe(['--help'])
flags = ['--bare', '--tools', '--permission-mode', '--strict-mcp-config',
         '--mcp-config', '--disallowedTools', '--output-format', '--model']
supported = {flag: bool(re.search(re.escape(flag) + r'(?=\s|,|=|$)', help_text)) for flag in flags}
auth_code, auth_text = probe(['auth', 'status', '--json'])
try:
    auth = json.loads(auth_text)
except (ValueError, TypeError):
    auth = {}
if not isinstance(auth, dict):
    auth = {}
def enum(field, values):
    return auth.get(field) if auth.get(field) in values else 'UNVERIFIED'
safe_auth = {
    'loggedIn': auth.get('loggedIn') if isinstance(auth.get('loggedIn'), bool) else None,
    'authMethod': enum('authMethod', ['claude.ai', 'apiKey', 'none']),
    'apiProvider': enum('apiProvider', ['firstParty']),
    'subscriptionType': enum('subscriptionType', ['pro', 'max', 'team', 'enterprise', 'free']),
}
report = {
    'task': 'CP-C01', 'status': 'METADATA_ONLY_NOT_READY_FOR_INFERENCE',
    'capsuleSha256': EXPECTED, 'capsuleVerified': True,
    'observedCliVersion': version, 'matchesReportedPin': version == '2.1.220',
    'probeExitCodes': {'version': version_code, 'help': help_code, 'auth': auth_code},
    'installedHelpFlags': supported, 'authMetadata': safe_auth,
    'sandboxExecPresent': Path('/usr/bin/sandbox-exec').is_file(),
    'runtimeIsolationVerified': False, 'toolNetworkDenialVerified': False,
    'effectiveToolCatalogVerified': False, 'cloudToLocalTransportVerified': False,
    'remainingAllowance': None, 'modelCalls': 0, 'credentialsReadOrCopiedByThisScript': False,
    'notes': ['Read-only file modes are not OS tool confinement.',
              'A signed-in Pro account is not evidence of remaining allowance.',
              'No inference command is executed or qualified by this preflight.',
              'Only metadata fields are retained; raw auth/help/error output is discarded.'],
}
report_path = directory / 'PREFLIGHT-REPORT.json'
report_path.write_text(json.dumps(report, indent=2) + '\n')
print(json.dumps({'report': str(report_path), 'capsule': str(capsule), **report}, indent=2))
