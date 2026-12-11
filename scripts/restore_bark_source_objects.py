"""Restore pinned original Git objects into a NEW bare lookup store, offline.

No refs, checkout, hooks, credentials, application or controller are loaded.
Existing source-integrity checks remain responsible for accepting source bytes.
"""
import argparse
import base64
import hashlib
import json
from pathlib import Path
import re
import shutil
import subprocess
import tempfile

MANIFEST_SHA256 = 'e94e967d8a7d99990e2be31fe19bc2d51b7c5efb10683b21cfd4855dc438f229'
PACK_SHA256 = 'c7d299686e1897fca3713aafe914fe789128dca505cdc3c150643e518a7ee960'
REQUIRED = {
    '092d7130b4d7f85bff19539df7b6d1f0046e173e',
    '19bb626ba93c972a4a5ebcdf982c423b0feec778',
    '716b1945732b48d275b8f4b4d82d619e81dd61c2',
    'f124407bd1107c58ee6906f845696759caa0aa5b',
    'f146e762b055060d67b863a062251b2facd32ad5',
}


def require(condition, reason):
    if not condition:
        raise ValueError(reason)


def restore(repository, destination):
    data_root = Path(repository) / 'docs/bark/workflow-v2/history-recovery'
    raw = (data_root / 'MANIFEST.json').read_bytes()
    require(hashlib.sha256(raw).hexdigest() == MANIFEST_SHA256, 'Historical manifest pin mismatch')
    manifest = json.loads(raw)
    require(manifest['schema'] == 1 and set(manifest['required_commits']) == REQUIRED,
            'Required historical commit set mismatch')
    require(manifest['artifact'] == 'source-objects.pack.b64', 'Unexpected artifact path')
    encoded = (data_root / 'source-objects.pack.b64').read_bytes()
    require(len(encoded) == manifest['encoded_bytes'] and
            hashlib.sha256(encoded).hexdigest() == manifest['encoded_sha256'],
            'Encoded historical pack mismatch')
    pack = base64.b64decode(encoded, validate=True)
    require(len(pack) == manifest['pack_bytes'] == 16078 and
            hashlib.sha256(pack).hexdigest() == manifest['pack_sha256'] == PACK_SHA256,
            'Historical pack pin mismatch')
    expected = {}
    for row in manifest['objects']:
        oid = row['oid']
        require(re.fullmatch('[0-9a-f]{40}', oid) is not None and oid not in expected,
                'Invalid/duplicate object identity')
        require(row['type'] in {'commit', 'tree'} and isinstance(row['bytes'], int)
                and row['bytes'] >= 0, 'Invalid historical object metadata')
        expected[oid] = (row['type'], row['bytes'])
    require(len(expected) == 94 and all(expected.get(oid, ('', 0))[0] == 'commit'
                                       for oid in REQUIRED), 'Historical object set mismatch')
    destination = Path(destination).absolute()
    require(not destination.exists() and not destination.is_symlink(), 'New destination required')
    git = shutil.which('git')
    require(git is not None, 'Existing Git executable required')
    destination.mkdir(mode=0o700)
    environment = {'PATH': '/usr/bin:/bin', 'LANG': 'C', 'GIT_CONFIG_NOSYSTEM': '1',
                   'GIT_CONFIG_GLOBAL': '/dev/null', 'GIT_CONFIG_SYSTEM': '/dev/null',
                   'GIT_NO_REPLACE_OBJECTS': '1'}

    def run(*args, input=None):
        return subprocess.run([git, *args], input=input, env=environment,
                              capture_output=True, check=True).stdout

    with tempfile.TemporaryDirectory(prefix='bark-empty-template-', dir=destination.parent) as template:
        run('init', '--bare', '--template=' + template, str(destination))
    run('--git-dir', str(destination), 'index-pack', '--stdin', input=pack)
    actual = {}
    for line in run('--git-dir', str(destination), 'cat-file', '--batch-all-objects',
                    '--batch-check').decode().splitlines():
        oid, kind, size = line.split()
        actual[oid] = (kind, int(size))
    require(actual == expected, 'Restored object inventory mismatch')
    require(run('--git-dir', str(destination), 'for-each-ref') == b'',
            'Historical lookup store must have no refs')
    return {'status': 'ORIGINAL_SOURCE_OBJECTS_RESTORED_NOT_ACCEPTANCE',
            'objects': len(actual), 'required_commits': len(REQUIRED),
            'objects_directory': str(destination / 'objects'), 'refs_created': 0,
            'network_used': False, 'controller_initialized': False}


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--destination', type=Path, required=True)
    args = parser.parse_args()
    print(json.dumps(restore(Path(__file__).resolve().parents[1], args.destination)))
