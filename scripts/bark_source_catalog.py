"""Strict additive source catalog, preserving the original historical manifest."""
import hashlib
import json
from pathlib import Path, PurePosixPath


def verify_supplement(document_root, expected_names, manifest_sha256):
    document_root = Path(document_root)
    raw = (document_root / 'SUPPLEMENTAL-SOURCE-MANIFEST.json').read_bytes()
    if hashlib.sha256(raw).hexdigest() != manifest_sha256:
        raise ValueError('Supplemental source manifest changed')
    manifest = json.loads(raw)
    if not isinstance(manifest, dict) or set(manifest) != {'schema', 'sources'} or manifest['schema'] != 'BARK_SUPPLEMENTAL_OWNER_SOURCES_V1':
        raise ValueError('Supplemental source schema')
    if not isinstance(manifest['sources'], list) or not manifest['sources']:
        raise ValueError('Supplemental source list')
    names = set(expected_names)
    added = set()
    for row in manifest['sources']:
        if not isinstance(row, dict) or set(row) != {'path', 'sha256', 'bytes'}:
            raise ValueError('Supplemental source fields')
        name = row['path']
        if not isinstance(name, str) or name in names or name in added or PurePosixPath(name).name != name or name in {'.', '..'} or '\\' in name:
            raise ValueError('Supplemental source path or duplicate')
        path = document_root / 'sources' / name
        if path.is_symlink() or not path.is_file():
            raise ValueError('Supplemental source must be regular')
        content = path.read_bytes()
        if type(row['bytes']) is not int or len(content) != row['bytes'] or hashlib.sha256(content).hexdigest() != row['sha256']:
            raise ValueError('Supplemental source content changed')
        added.add(name)
    actual = {p.name for p in (document_root / 'sources').iterdir() if p.is_file()}
    if actual != names | added:
        raise ValueError('Unindexed or missing owner source')
    return added
