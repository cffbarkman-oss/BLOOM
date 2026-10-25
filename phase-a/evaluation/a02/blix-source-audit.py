#!/usr/bin/env python3
"""Verify exact workflow samples and list first-order literal imports, not execution/dataflow."""
import argparse
import hashlib
import json
import re
from pathlib import Path, PurePosixPath
HERE = Path(__file__).resolve().parent
parser = argparse.ArgumentParser()
parser.add_argument('--research-root', type=Path, required=True)
parser.add_argument('--write', action='store_true')
args = parser.parse_args()
capsule = json.loads((HERE / 'BLIX-WORKFLOW-CAPSULE.json').read_text())
record = json.loads((args.research_root / 'record.json').read_text())
tree = json.loads((args.research_root / 'tree.json').read_text())
assert record['sha'] == capsule['commit'] == tree['sha']
blobs = {x['path']: x for x in tree['tree'] if x['type'] == 'blob'}
available = {x['path'] for x in record['samples']} | {x['path'] for x in capsule['sources']}
rows = []
for item in capsule['sources']:
    data = (HERE / item['local']).read_bytes()
    assert len(data) == item['bytes'] and hashlib.sha256(data).hexdigest() == item['sha256']
    assert hashlib.sha1(f'blob {len(data)}\0'.encode() + data).hexdigest() == item['git_blob_sha1'] == blobs[item['path']]['sha']
    edges = []
    # First-order literal source inspection only: type-only imports may also appear.
    for dependency in sorted(set(re.findall(r'\b(?:from\s*|import\s*)[\'"]([^\'"]+)[\'"]', data.decode()))):
        base = None
        if dependency.startswith('@/'):
            base = 'web/src/' + dependency[2:]
        elif dependency.startswith('.'):
            import posixpath
            base = posixpath.normpath(str(PurePosixPath(item['path']).parent / dependency))
        if base is None:
            edges.append({'import': dependency, 'kind': 'package', 'qualification': 'not added to this experiment'})
        else:
            candidates = [base, base + '.ts', base + '.tsx', base + '.js', base + '/index.ts', base + '/index.tsx']
            target = next((x for x in candidates if x in blobs), None)
            assert target, (item['path'], dependency)
            edges.append({'import': dependency, 'kind': 'source', 'target': target, 'bytes_available_in_stated_sample_union': target in available})
    rows.append({'path': item['path'], 'sha256': item['sha256'], 'literal_imports': edges})
result = {'kind': 'read-only first-order Blix workflow closure', 'repository': capsule['repository'], 'commit': capsule['commit'], 'sources_verified': len(rows), 'upstream_executed': False, 'new_dependencies_installed': False, 'method_limit': 'Literal imports include type-only references; not a full transitive graph, API audit or runtime qualification.', 'sources': rows}
output = json.dumps(result, indent=2) + '\n'
target = HERE / 'BLIX-SOURCE-AUDIT.json'
if args.write:
    target.write_text(output)
else:
    assert target.read_text() == output, 'Source closure drift; inspect before --write'
print('Verified 9 exact workflow source samples and first-order source/package edges; no upstream execution')
