#!/usr/bin/env python3
"""Pinned read-only grid/build artifact preparation. Does not install or execute."""
import argparse
import base64
import hashlib
import io
import json
import tarfile
import urllib.request
from pathlib import Path, PurePosixPath
HERE = Path(__file__).resolve().parent
parser = argparse.ArgumentParser()
parser.add_argument('--root', type=Path, required=True)
mode = parser.add_mutually_exclusive_group(required=True)
mode.add_argument('--verify', action='store_true')
mode.add_argument('--download', action='store_true')
args = parser.parse_args()
review = json.loads((HERE / 'GRID-PACKAGE-REVIEW.json').read_text())
if args.download:
    args.root.mkdir(parents=True, exist_ok=False)
for package in review['packages']:
    expected = {row['path']: row for row in package['members']}
    if args.download:
        assert package['tarball_url'].startswith('https://registry.npmjs.org/')
        with urllib.request.urlopen(package['tarball_url'], timeout=20) as response:
            data = response.read(20_000_001)
        assert len(data) == package['tarball_bytes'] < 20_000_000
        assert hashlib.sha256(data).hexdigest() == package['tarball_sha256']
        assert 'sha512-' + base64.b64encode(hashlib.sha512(data).digest()).decode() == package['integrity']
        with tarfile.open(fileobj=io.BytesIO(data), mode='r:gz') as archive:
            seen = set()
            files = {}
            for member in archive.getmembers():
                path = PurePosixPath(member.name)
                assert not path.is_absolute() and '..' not in path.parts and member.name not in seen
                assert not member.issym() and not member.islnk() and (member.isdir() or member.isfile())
                assert path.parts[0] == 'package'
                seen.add(member.name)
                if member.isfile():
                    target = PurePosixPath('node_modules') / package['name'] / PurePosixPath(*path.parts[1:])
                    files[target.as_posix()] = member
            assert set(files) == set(expected)
            for target, member in files.items():
                data = archive.extractfile(member).read()
                assert hashlib.sha256(data).hexdigest() == expected[target]['sha256']
                dest = args.root / target
                dest.parent.mkdir(parents=True, exist_ok=True)
                dest.write_bytes(data)
    dest = args.root / 'node_modules' / package['name']
    assert {p.relative_to(args.root).as_posix() for p in dest.rglob('*') if p.is_file()} == set(expected)
    for relative, row in expected.items():
        data = (args.root / relative).read_bytes()
        assert len(data) == row['bytes'] and hashlib.sha256(data).hexdigest() == row['sha256'], relative
print('Verified 267 pinned grid/build package files; no installation or execution')
