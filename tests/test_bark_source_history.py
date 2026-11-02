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
