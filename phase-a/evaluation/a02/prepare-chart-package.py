#!/usr/bin/env python3
"""Explicit, pinned read-only package retrieval/verification; never installs or executes."""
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
mode.add_argument('--download', action='store_true', help='Network retrieval into a NEW directory, no install')
args = parser.parse_args()
review = json.loads((HERE / 'PRIMITIVE-PACKAGE-REVIEW.json').read_text())
if args.download:
    args.root.mkdir(parents=True, exist_ok=False)
for pkg in review['packages']:
    dest = args.root / pkg['name']
    if args.download:
        url = pkg['tarball_url']
        assert url.startswith('https://registry.npmjs.org/')
        with urllib.request.urlopen(url, timeout=20) as response:
            data = response.read(5_000_001)
        assert len(data) == pkg['tarball_bytes'] < 5_000_000
        assert hashlib.sha256(data).hexdigest() == pkg['tarball_sha256']
        assert 'sha512-' + base64.b64encode(hashlib.sha512(data).digest()).decode() == pkg['integrity']
        with tarfile.open(fileobj=io.BytesIO(data), mode='r:gz') as archive:
            seen = set()
            for member in archive.getmembers():
                path = PurePosixPath(member.name)
                assert not path.is_absolute() and '..' not in path.parts and member.name not in seen
                assert not member.issym() and not member.islnk() and (member.isdir() or member.isfile())
                seen.add(member.name)
            expected = {row['path']: row for row in pkg['members']}
            assert {m.name for m in archive.getmembers() if m.isfile()} == set(expected)
            # No automatic extraction API or archive-supplied permissions.
            for member in archive.getmembers():
                if member.isfile():
                    data = archive.extractfile(member).read()
                    assert hashlib.sha256(data).hexdigest() == expected[member.name]['sha256']
                    target = dest.joinpath(*PurePosixPath(member.name).parts)
                    target.parent.mkdir(parents=True, exist_ok=True)
                    target.write_bytes(data)
    expected = {row['path']: row for row in pkg['members']}
    assert {p.relative_to(dest).as_posix() for p in (dest / 'package').rglob('*') if p.is_file()} == set(expected)
    for path, row in expected.items():
        data = (dest / path).read_bytes()
        assert len(data) == row['bytes'] and hashlib.sha256(data).hexdigest() == row['sha256'], path
print('Verified 39 pinned package files; no installation or execution')
