"""Reproduce the history receipt and scaffold restoration using isolated temporary files."""
from pathlib import Path
import hashlib
import json
import shutil
import stat
import subprocess
import tempfile
import zipfile

ROOT = Path(__file__).resolve().parents[2]
ART = ROOT / 'docs/bark/artifacts/2026-10-25'
specs = [
    ('decision-history-supplement.zip', '4c843fc38423b7e7184315597481753af40aa62ae476285d505032009bbc162a', '2d97b9fae6e625528ffdbf773664bab1b42b3f042f0e5e393d1b081d3e1061a4', 1094),
    ('paused-mac-scaffold.zip', 'a1a673e09b18403151520cbcfc297311dc86e08b4fc7a9ed17666a97fc21bfb4', '07c9f3b28af63a9c61208fe51867e6a1153a736bcbfa1a741130e42ab68a8c11', 237),
]
def sha(raw): return hashlib.sha256(raw).hexdigest()
def git(cwd, *args):
    return subprocess.check_output(['git', '-c', 'core.hooksPath=/dev/null', *args], cwd=cwd, stderr=subprocess.PIPE)

with tempfile.TemporaryDirectory(prefix='bark-source-receipt-') as directory:
    temp = Path(directory)
    roots = []
    for name, digest, manifest_digest, count in specs:
        archive = ART / name
        assert sha(archive.read_bytes()) == digest
        root = temp / name.removesuffix('.zip')
        root.mkdir()
        with zipfile.ZipFile(archive) as z:
            names = set()
            for entry in z.infolist():
                path = Path(entry.filename)
                assert not path.is_absolute() and '..' not in path.parts and '\\' not in entry.filename
                assert not stat.S_ISLNK(entry.external_attr >> 16)
                assert entry.filename not in names
                names.add(entry.filename)
            assert len(names) == count + 1
            assert sha(z.read('MANIFEST.json')) == manifest_digest
            manifest = json.loads(z.read('MANIFEST.json'))
            assert len(manifest) == count and names == set(manifest) | {'MANIFEST.json'}
            for file, expected in manifest.items():
                assert sha(z.read(file)) == expected, file
            z.extractall(root)
        roots.append(root)
    history, scaffold = roots
    messages = json.loads((history / 'conversation/MESSAGES.json').read_text())['messages']
    by_id = {x['id']: x for x in messages}
    assert len(by_id) == len(messages) == 1623
    for message in messages:
        assert sha(message['text'].encode()) == message['sha256']
    index = json.loads((history / 'conversation/USER-MESSAGE-INDEX.json').read_text())
    assert len(index) == 607
    for entry in index:
        user = by_id[entry['message']]
        assert user['role'] == 'user'
        if entry['preceding_assistant_final']:
            assistant = by_id[entry['preceding_assistant_final']]
            assert assistant['role'] == 'assistant' and assistant['phase'] == 'final_answer'
            assert assistant['source_line'] < user['source_line']
    pairs = json.loads((history / 'prior-artifacts/bloom-social-specification-2026-10-23/GOVERNANCE-EVIDENCE-INDEX.json').read_text())['pairs']
    assert len(pairs) == 393
    for pair in pairs:
        proposal = by_id['L' + str(pair['proposal_line'])]
        approval = by_id['L' + str(pair['approval_line'])]
        assert proposal['role'] == 'assistant' and proposal['sha256'] == pair['proposal_sha256']
        assert approval['role'] == 'user' and approval['text'] == pair['approval_quote']
    paths = json.loads((history / 'ABSOLUTE-PATH-MAP.json').read_text())
    assert len(paths) == 1270
    for original, value in paths.items():
        path = Path(value['path'])
        assert not path.is_absolute() and '..' not in path.parts
        source = (scaffold if path.parts[0] == 'working-tree' else history) / path
        assert sha(source.read_bytes()) == value['sha256'], original
    attachment = (history / 'OWNER-REQUEST.txt').read_bytes()
    assert sha(attachment) == 'd7ff7979ac95d32d30f741fd8bab177e43549140edb786b041b1e84f2e26ea43'
    assert len(attachment.splitlines()) == 1053
    snapshot = json.loads((scaffold / 'SNAPSHOT.json').read_text())
    restored = temp / 'restored-reference'
    subprocess.run(['git', '-c', 'core.hooksPath=/dev/null', 'clone', '--no-checkout', str(scaffold / 'history.bundle'), str(restored)], check=True, capture_output=True)
    git(restored, 'checkout', '--detach', snapshot['head'])
    assert len(snapshot['files']) == 231
    for relative, expected in snapshot['files'].items():
        source = scaffold / 'working-tree' / relative
        assert sha(source.read_bytes()) == expected
        target = restored / relative
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(source, target)
        assert sha(target.read_bytes()) == expected
    for args, name in [(('status', '--porcelain=v1'), 'STATUS.txt'), (('diff', '--binary'), 'UNCOMMITTED.patch'), (('ls-files',), 'TRACKED-FILES.txt')]:
        assert git(restored, *args) == (scaffold / name).read_bytes(), name
    print(json.dumps({'status': 'passed', 'manifest_entries': [1094, 237], 'message_hashes': 1623, 'user_index': 607, 'governance_pairs': 393, 'mapped_paths': 1270, 'restored_source_files': 231, 'dirty_status_diff_inventory': 'exact_match', 'scope': 'Source restoration only; no ignored database/caches or runtime qualification'}, indent=2))
