#!/usr/bin/env python3
"""Explicit local integrity/calculation receipt; no download/install/vendor execution."""
import argparse
import hashlib
import json
from pathlib import Path, PurePosixPath
import subprocess
from integer_model import report

HERE = Path(__file__).resolve().parent


def require(condition, message):
    if not condition:
        raise ValueError(message)


def verify_sources(root=HERE, cache=None):
    capsule = json.loads((root / 'SOURCE-EVIDENCE.json').read_text())
    count = 0
    for source in capsule['sources']:
        full = None
        if cache:
            full = subprocess.check_output(['git', '--git-dir', str(cache), 'show', capsule['commit'] + ':' + source['source']])
            require(hashlib.sha256(full).hexdigest() == source['source_sha256'], 'Pinned full source drift')
            require(hashlib.sha1(f'blob {len(full)}\0'.encode() + full).hexdigest() == source['git_blob_sha1'], 'Git blob drift')
        for item in source['excerpts']:
            relative = PurePosixPath(item['local'])
            require(not relative.is_absolute() and '..' not in relative.parts, 'Unsafe excerpt path')
            path = root.joinpath(*relative.parts)
            require(path.resolve().is_relative_to(root.resolve()), 'Excerpt escapes root')
            data = path.read_bytes()
            require(len(data) == item['bytes'] and hashlib.sha256(data).hexdigest() == item['sha256'], 'Excerpt drift')
            if full is not None:
                start, end = item['lines']
                require(data == b''.join(full.splitlines(keepends=True)[start - 1:end]), 'Excerpt line binding drift')
            count += 1
    interface = json.loads((root / 'DAMM-V2-INTERFACE.json').read_text())
    require(hashlib.sha256((root / 'DAMM-V2-INTERFACE.json').read_bytes()).hexdigest()
            == capsule['selected_interface_sha256'], 'Selected interface receipt drift')
    if cache:
        raw = subprocess.check_output(['git', '--git-dir', str(cache), 'show', capsule['commit'] + ':' + interface['source']])
        require(hashlib.sha256(raw).hexdigest() == interface['source_sha256'], 'IDL source drift')
        instructions = json.loads(raw)['instructions']
        require(all(row in instructions for row in interface['selected']), 'Selected interface drift')
    return {'source_files': len(capsule['sources']), 'excerpts': count,
            'full_cached_objects_verified': cache is not None, 'vendor_execution': False}


def encoded_report():
    # Financial integer values serialized as strings, including values exceeding JS precision.
    def strings(value):
        if type(value) is int:
            return str(value)
        if isinstance(value, dict):
            return {key: strings(item) for key, item in value.items()}
        if isinstance(value, list):
            return [strings(item) for item in value]
        return value
    return (json.dumps(strings(report()), indent=2) + '\n').encode()


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument('--verify', action='store_true', help='Default: verify saved results without writing')
    mode.add_argument('--write', action='store_true', help='Deliberately write model receipt after reviewed change')
    parser.add_argument('--cache', type=Path, help='Explicit existing bare Git objects; read only, never fetch')
    args = parser.parse_args()
    result = verify_sources(cache=args.cache)
    expected = encoded_report()
    target = HERE / 'MODEL-RESULTS.json'
    if args.write:
        target.write_bytes(expected)
    else:
        require(target.read_bytes() == expected, 'Model receipt drift; review before --write')
    print(json.dumps({**result, 'model_result_sha256': hashlib.sha256(expected).hexdigest(),
                      'receipt_mode': 'write' if args.write else 'verify'}, indent=2))
