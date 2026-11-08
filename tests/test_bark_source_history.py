"""Historical Git objects must be exact, offline and unable to replace a workspace."""
import importlib.util
from pathlib import Path
import shutil
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location('recovery', ROOT / 'scripts/restore_bark_source_objects.py')
recovery = importlib.util.module_from_spec(spec)
spec.loader.exec_module(recovery)


class HistoricalSourceRecoveryTests(unittest.TestCase):
    def test_original_pack_restores_without_refs_or_checkout(self):
        with tempfile.TemporaryDirectory() as temp:
            destination = Path(temp) / 'lookup.git'
            result = recovery.restore(ROOT, destination)
            self.assertEqual(result['objects'], 94)
            self.assertEqual(result['required_commits'], 5)
            self.assertEqual(result['refs_created'], 0)
            self.assertFalse((destination / 'hooks').exists())
            self.assertFalse((destination / 'shallow').exists())

    def test_existing_destination_is_preserved(self):
        with tempfile.TemporaryDirectory() as temp:
            target = Path(temp)
            sentinel = target / 'sentinel'
            sentinel.write_text('preserve')
            with self.assertRaisesRegex(ValueError, 'New destination'):
                recovery.restore(ROOT, target)
            self.assertEqual(sentinel.read_text(), 'preserve')
            self.assertEqual(list(target.iterdir()), [sentinel])

    def mutated_fixture(self, temp, filename):
        root = Path(temp) / 'fixture'
        destination = root / 'docs/bark/workflow-v2/history-recovery'
        shutil.copytree(ROOT / 'docs/bark/workflow-v2/history-recovery', destination)
        path = destination / filename
        path.write_bytes(path.read_bytes() + b'!')
        return root

    def test_corrupt_pack_fails_before_destination_creation(self):
        with tempfile.TemporaryDirectory() as temp:
            root = self.mutated_fixture(temp, 'source-objects.pack.b64')
            target = Path(temp) / 'lookup.git'
            with self.assertRaisesRegex(ValueError, 'Encoded historical pack'):
                recovery.restore(root, target)
            self.assertFalse(target.exists())

    def test_changed_manifest_fails_before_destination_creation(self):
        with tempfile.TemporaryDirectory() as temp:
            root = self.mutated_fixture(temp, 'MANIFEST.json')
            target = Path(temp) / 'lookup.git'
            with self.assertRaisesRegex(ValueError, 'Historical manifest pin'):
                recovery.restore(root, target)
            self.assertFalse(target.exists())


if __name__ == '__main__':
    unittest.main()


import hashlib
import json
import types
_supplement_path=ROOT/'scripts/bark_source_catalog.py'
_supplement=types.ModuleType('bark_source_catalog_ci')
exec(compile(_supplement_path.read_bytes(),str(_supplement_path),'exec'),_supplement.__dict__)
verify_supplement=_supplement.verify_supplement

class SupplementalSourceTests(unittest.TestCase):
    def fixture(self, root, rows=None):
        (root / 'sources').mkdir()
        (root / 'sources/original.txt').write_bytes(b'original')
        (root / 'sources/owner.txt').write_bytes(b'owner instruction')
        row = {'path':'owner.txt','bytes':17,'sha256':hashlib.sha256(b'owner instruction').hexdigest()}
        raw = json.dumps({'schema':'BARK_SUPPLEMENTAL_OWNER_SOURCES_V1','sources':rows if rows is not None else [row]},sort_keys=True).encode()
        (root / 'SUPPLEMENTAL-SOURCE-MANIFEST.json').write_bytes(raw)
        return hashlib.sha256(raw).hexdigest(), row

    def test_adds_exact_owner_source(self):
        with tempfile.TemporaryDirectory() as temp:
            root=Path(temp); pin,_=self.fixture(root)
            self.assertEqual(verify_supplement(root, {'original.txt'}, pin), {'owner.txt'})

    def test_changed_manifest_rejected(self):
        with tempfile.TemporaryDirectory() as temp:
            root=Path(temp); pin,_=self.fixture(root)
            (root/'SUPPLEMENTAL-SOURCE-MANIFEST.json').write_bytes(b'{}')
            with self.assertRaises(ValueError):verify_supplement(root, {'original.txt'}, pin)

    def test_changed_or_missing_source_rejected(self):
        with tempfile.TemporaryDirectory() as temp:
            root=Path(temp); pin,_=self.fixture(root)
            (root/'sources/owner.txt').write_bytes(b'wrong')
            with self.assertRaises(ValueError):verify_supplement(root, {'original.txt'}, pin)
            (root/'sources/owner.txt').unlink()
            with self.assertRaises(ValueError):verify_supplement(root, {'original.txt'}, pin)

    def test_extra_source_rejected(self):
        with tempfile.TemporaryDirectory() as temp:
            root=Path(temp); pin,_=self.fixture(root)
            (root/'sources/unindexed.txt').write_bytes(b'x')
            with self.assertRaises(ValueError):verify_supplement(root, {'original.txt'}, pin)

    def test_original_or_repeated_name_rejected(self):
        for name in ['original.txt', 'owner.txt']:
            with tempfile.TemporaryDirectory() as temp:
                root=Path(temp); _,row=self.fixture(root)
                rows=[row,dict(row,path=name)]
                raw=json.dumps({'schema':'BARK_SUPPLEMENTAL_OWNER_SOURCES_V1','sources':rows}).encode()
                (root/'SUPPLEMENTAL-SOURCE-MANIFEST.json').write_bytes(raw)
                with self.assertRaises(ValueError):verify_supplement(root, {'original.txt'}, hashlib.sha256(raw).hexdigest())

    def test_escape_and_boolean_size_rejected(self):
        for change in [{'path':'../owner.txt'},{'bytes':True}]:
            with tempfile.TemporaryDirectory() as temp:
                root=Path(temp); _,row=self.fixture(root);row.update(change)
                raw=json.dumps({'schema':'BARK_SUPPLEMENTAL_OWNER_SOURCES_V1','sources':[row]}).encode()
                (root/'SUPPLEMENTAL-SOURCE-MANIFEST.json').write_bytes(raw)
                with self.assertRaises(ValueError):verify_supplement(root, {'original.txt'}, hashlib.sha256(raw).hexdigest())

