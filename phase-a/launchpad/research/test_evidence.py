"""Meaningful rejection controls for evidence tooling, never protocol tests."""
import json
from pathlib import Path
import shutil
import tempfile
import unittest
from verify_evidence import HERE, local, verify


class EvidenceTests(unittest.TestCase):
    def test_original(self):
        self.assertEqual(verify(HERE)['source_samples'], 42)

    def test_mutation_rejected(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp) / 'capsule'
            shutil.copytree(HERE, root, ignore=shutil.ignore_patterns('.objects', '__pycache__'))
            manifest = json.loads((root / 'SOURCE-MANIFEST.json').read_text())
            path = root / manifest['sources'][0]['local']
            data = bytearray(path.read_bytes())
            data[0] ^= 1
            path.write_bytes(data)
            with self.assertRaisesRegex(ValueError, 'SHA256 mismatch'):
                verify(root)

    def test_path_escape_rejected(self):
        for path in ['../outside', '/outside']:
            with self.assertRaisesRegex(ValueError, 'unsafe evidence path'):
                local(HERE, path)


if __name__ == '__main__':
    unittest.main()
