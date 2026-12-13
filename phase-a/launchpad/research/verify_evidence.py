#!/usr/bin/env python3
"""Offline text/hash/interface qualification. Never imports or executes vendor code."""
import argparse
import hashlib
import json
from pathlib import Path, PurePosixPath
import re

HERE = Path(__file__).resolve().parent


def require(condition, message):
    if not condition:
        raise ValueError(message)


def local(root, name):
    relative = PurePosixPath(name)
    require(not relative.is_absolute() and '..' not in relative.parts, 'unsafe evidence path')
    path = root.joinpath(*relative.parts)
    require(path.resolve().is_relative_to(root.resolve()), 'evidence escapes root')
    return path


def load(root, name):
    return json.loads(local(root, name).read_text())


def verify_row(root, row):
    data = local(root, row['local']).read_bytes()
    require(hashlib.sha256(data).hexdigest() == row['sha256'], 'SHA256 mismatch: ' + row['local'])
    if 'bytes' in row:
        require(len(data) == row['bytes'], 'length mismatch: ' + row['local'])
    if 'git_blob_sha1' in row:
        actual = hashlib.sha1(f'blob {len(data)}\0'.encode() + data).hexdigest()
        require(actual == row['git_blob_sha1'], 'Git blob mismatch: ' + row['local'])


def verify(root):
    capsule = root / 'CAPSULE-SHA256.json'
    if capsule.exists():
        for row in load(root, 'CAPSULE-SHA256.json')['files']:
            verify_row(root, {'local': row['path'], 'sha256': row['sha256'], 'bytes': row['bytes']})
    sources = load(root, 'SOURCE-MANIFEST.json')['sources']
    require(len(sources) == 42, 'expected 42 selected source samples')
    identities = set()
    for row in sources:
        identity = (row['repository'], row['commit'], row['source_path'])
        require(identity not in identities, 'duplicate source identity')
        identities.add(identity)
        verify_row(root, row)
    docs = [row for row in load(root, 'PUBLIC-HTTP-RECEIPTS.json')['receipts']
            if row.get('status') == 200 and row.get('retained', True)]
    for row in docs:
        verify_row(root, row)
    for row in load(root, 'POLICY-REFERENCES.json')['sources']:
        verify_row(root, row)
    verify_row(root, load(root, 'SDK-NPM-RECEIPT.json'))
    pins = load(root, 'REPOSITORY-PINS.json')['repositories']
    for row in pins:
        tree = local(root, row['tree_inventory_local']).read_bytes()
        require(hashlib.sha256(tree).hexdigest() == row['tree_inventory_sha256'], 'tree inventory drift')
        require(len(tree.decode().splitlines()) == row['tree_files'], 'tree file count drift')
    by_source = {(row['repository'], row['source_path']): row for row in sources}

    def source(repo, path):
        return local(root, by_source[(repo, path)]['local']).read_text()

    sdk = 'raydium-io/raydium-sdk-V2'
    idl_repo = 'raydium-io/raydium-idl'
    instrument = source(sdk, 'src/raydium/launchpad/instrument.ts')
    launch = json.loads(source(idl_repo, 'raydium_launchpad/raydium_launchpad.json'))
    instructions = {row['name']: row for row in launch['instructions']}
    compared = []
    for ts_name, idl_name in [('initialize', 'initialize'), ('initializeV2', 'initialize_v2'),
                              ('initializeWithToken2022', 'initialize_with_token_2022')]:
        match = re.search(r'\b' + ts_name + r': Buffer\.from\(\[([\d, ]+)\]\)', instrument)
        require(match is not None, 'missing literal discriminator')
        ts_bytes = [int(value.strip()) for value in match.group(1).split(',')]
        require(ts_bytes == instructions[idl_name]['discriminator'], 'SDK/IDL discriminator mismatch')
        compared.append(idl_name)
    require('initialize has been deprecated' in instrument, 'legacy SDK rejection changed')
    migration_args = [row['name'] for row in instructions['migrate_to_amm']['args']]
    require(migration_args == ['base_lot_size', 'quote_lot_size', 'market_vault_signer_nonce'], 'old migration interface changed')
    cpmm = json.loads(source(idl_repo, 'raydium_cpmm/raydium_cp_swap.json'))
    config = next(row for row in cpmm['types'] if row['name'] == 'AmmConfig')
    fields = [row['name'] for row in config['type']['fields']]
    require('creator_fee_share_rate' not in fields, 'IDL creator fee field changed')
    require('creator_fee_share_rate' in source('raydium-io/raydium-cp-swap', 'programs/cp-swap/src/states/config.rs'), 'Rust creator fee field absent')
    require('creatorFeeShareRate' in source(sdk, 'src/raydium/cpmm/layout.ts'), 'SDK creator fee field absent')
    package = json.loads(source(sdk, 'package.json'))
    demo = json.loads(source('raydium-io/raydium-sdk-V2-demo', 'package.json'))
    npm = load(root, 'SDK-NPM-METADATA.json')
    require(package['version'] == npm['version'] == '0.2.74-alpha', 'SDK version drift')
    require(package['license'] == demo['license'] == npm['license'] == 'GPL-3.0', 'license declaration drift')
    return {'source_samples': len(sources), 'retained_documentation_files': len(docs),
            'policy_sources': 4, 'git_tree_inventories': len(pins),
            'matched_initializer_discriminators': compared,
            'old_idl_migrate_to_amm_args': migration_args,
            'cpmm_creator_fee_schema_divergence': True,
            'npm_git_head': npm.get('gitHead'),
            'deployment_and_runtime': 'UNVERIFIED / NOT RUN',
            'sdk_program_or_sample_execution': False}


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--root', type=Path, default=HERE)
    args = parser.parse_args()
    print(json.dumps(verify(args.root), indent=2))
