"""Receipt corruption controls, not protocol or controller security tests."""
import json
from pathlib import Path
import shutil
import tempfile
import unittest
from check import ROOT, verify


class ReceiptChecks(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name)
        for name in ["SOURCE-EVIDENCE.json", "DBC-INTERFACE-COMPARISON.json"]:
            shutil.copyfile(ROOT / name, self.root / name)
        shutil.copytree(ROOT / "source-excerpts", self.root / "source-excerpts")

    def tearDown(self):
        self.temp.cleanup()

    def mutate(self, fn):
        p = self.root / "SOURCE-EVIDENCE.json"
        j = json.loads(p.read_text())
        fn(j)
        p.write_text(json.dumps(j))

    def test_valid_portable(self):
        self.assertEqual(verify(self.root)["excerpts"], 28)

    def test_corrupt_excerpt(self):
        j = json.loads((self.root / "SOURCE-EVIDENCE.json").read_text())
        (self.root / j["sources"][0]["excerpts"][0]["local"]).write_bytes(b"tamper")
        with self.assertRaises(ValueError):
            verify(self.root)

    def test_path_escape(self):
        self.mutate(lambda j: j["sources"][0]["excerpts"][0].update(local="../outside"))
        with self.assertRaises(ValueError):
            verify(self.root)

    def test_wrong_pin(self):
        self.mutate(lambda j: j["repositories"][0].update(commit="0" * 40))
        with self.assertRaises(ValueError):
            verify(self.root)

    def test_missing_source(self):
        self.mutate(lambda j: j["sources"].pop())
        with self.assertRaises(ValueError):
            verify(self.root)

    def test_invalid_range(self):
        self.mutate(lambda j: j["sources"][0]["excerpts"][0].update(lines=[0, 54]))
        with self.assertRaises(ValueError):
            verify(self.root)

    def test_inconsistent_idl_claim(self):
        p = self.root / "DBC-INTERFACE-COMPARISON.json"
        j = json.loads(p.read_text())
        j["records"][0]["selected_instructions"][0]["name"] = "tampered"
        p.write_text(json.dumps(j))
        with self.assertRaises(ValueError):
            verify(self.root)


if __name__ == "__main__":
    unittest.main()
