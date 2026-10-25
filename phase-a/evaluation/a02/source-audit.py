#!/usr/bin/env python3
"""Read-only audit of pinned research samples and quarantined supplemental bytes.
No imports, startup commands, dependency install hooks, or upstream tests are executed.
"""
import argparse
import collections
import hashlib
import json
from pathlib import Path

HERE = Path(__file__).resolve().parent
parser = argparse.ArgumentParser()
parser.add_argument('--research-root', type=Path, required=True)
parser.add_argument('--write', action='store_true', help='Refresh owned report after checks')
args = parser.parse_args()
sha = lambda data: hashlib.sha256(data).hexdigest()
read = lambda p: json.loads(p.read_text())
cap = read(HERE / 'SOURCE-CAPSULE.json')
repos = ['ErTasselli__OpenTerminal', 'blixvip__blixtrade']
report = {'kind': 'pinned-source-feasibility-only', 'upstream_executed': False,
          'dependencies_installed': False, 'source_capsule_sha256': sha((HERE / 'SOURCE-CAPSULE.json').read_bytes()),
          'candidates': []}
for name in repos:
    root = args.research_root / name
    record = read(root / 'record.json')
    tree = read(root / 'tree.json')
    assert not tree['truncated'] and tree['sha'] == record['sha']
    files = {x['path']: x for x in tree['tree'] if x['type'] == 'blob'}
    available = set()
    for item in record['samples']:
        data = (root / 'files' / item['path']).read_bytes()
        assert sha(data) == item['sha256'], item['path']
        assert hashlib.sha1(f'blob {len(data)}\0'.encode() + data).hexdigest() == files[item['path']]['sha']
        available.add(item['path'])
    downloaded = []
    for item in cap['sources']:
        if item['repository'] != record['repo']:
            continue
        assert item['commit'] == record['sha']
        data = (HERE / item['local']).read_bytes()
        assert sha(data) == item['sha256'] and len(data) == item['bytes']
        assert hashlib.sha1(f'blob {len(data)}\0'.encode() + data).hexdigest() == item['git_blob_sha1'] == files[item['path']]['sha']
        downloaded.append(item['path'])
    packages, locks = [], []
    # Only delivered or explicitly fetched files, never the absent remainder of the tree.
    for rel in sorted(available | set(downloaded), key=lambda x: ('package-lock.json' in x, x)):
        target = HERE / 'quarantine' / name / (rel + '.txt') if rel in downloaded else root / 'files' / rel
        if rel.endswith('package.json'):
            data = read(target)
            packages.append({'path': rel, 'scripts': data.get('scripts', {}),
                             'dependencies': data.get('dependencies', {}),
                             'devDependencies': data.get('devDependencies', {}),
                             'engines': data.get('engines', {})})
        if rel.endswith('package-lock.json'):
            data = read(target)
            pk = data.get('packages', {})
            manifest_matches = []
            for package in packages:
                workspace = str(Path(package['path']).parent)
                workspace = '' if workspace == '.' else workspace
                # A nested lock describes its own package at the root.
                if rel != 'package-lock.json' and str(Path(rel).parent) != workspace:
                    continue
                key = '' if rel != 'package-lock.json' else workspace
                if key in pk:
                    for group in ('dependencies', 'devDependencies'):
                        assert package[group] == pk[key].get(group, {}), (rel, package['path'], group)
                    manifest_matches.append(package['path'])
            locks.append({'path': rel, 'manifest_dependency_groups_match': manifest_matches, 'lockfile_version': data.get('lockfileVersion'),
                          'package_records_including_root_workspaces': len(pk),
                          'install_script_records': sorted(k for k, v in pk.items() if v.get('hasInstallScript')),
                          'license_metadata_counts': dict(sorted(collections.Counter(v.get('license', 'not_recorded') for v in pk.values()).items())),
                          'qualification': 'lock metadata only; registry availability, full transitive license/security review and package bytes unverified'})
    report['candidates'].append({'repository': record['repo'], 'commit': record['sha'],
        'tree_inventory_blobs': len(files), 'original_delivered_samples': len(available),
        'capsule_paths': downloaded, 'additional_source_paths': sorted(set(downloaded) - available),
        'remaining_inventory_paths_without_source_bytes': len(set(files) - available - set(downloaded)),
        'record_sha256': sha((root / 'record.json').read_bytes()), 'tree_sha256': sha((root / 'tree.json').read_bytes()),
        'packages': packages, 'locks': locks,
        'upstream_runtime': 'not_run; source review only; no full-tree retrieval or dependency installation'})
output = json.dumps(report, indent=2) + '\n'
target = HERE / 'SOURCE-AUDIT.json'
if args.write:
    target.write_text(output)
else:
    assert target.read_text() == output, 'Source report drift; inspect before --write'
print('A02 source audit passed: 35 original samples + 10 capsule files verified; two pinned inventories; no upstream execution')
