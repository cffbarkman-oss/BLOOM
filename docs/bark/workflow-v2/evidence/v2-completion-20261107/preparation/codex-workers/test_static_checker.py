"""Mutation checks for the read-only setup checker; no worker/model is launched."""
import importlib.util
import json
from pathlib import Path
import tomllib
import unittest

ROOT = Path("/Users/charlesbarkman/Documents/Codex/2026-10-28/h")
HERE = Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location("checker", HERE / "check_codex_worker_setup.py")
checker = importlib.util.module_from_spec(spec)
spec.loader.exec_module(checker)


class StaticAdmissionSignals(unittest.TestCase):
    def setUp(self):
        state = ROOT / "work/v2-local/state/working-3"
        self.config = tomllib.loads((state / "config.toml").read_text())
        self.context = (state / "CONTEXT.txt").read_text()
        self.catalog = json.loads((state / "models.json").read_text())
        for data in [self.catalog["models"][0], self.catalog["models"][0]["model_messages"]]:
            key = "base_instructions" if "base_instructions" in data else "instructions_template"
            data[key] = data[key].replace("WORKING 2", "WORKING 3")

    def errors(self):
        return checker.validate(ROOT, "working-3", "WORKING 3", "codex-working-3",
                                self.config, self.context, self.catalog)

    def test_corrected_catalog_is_statically_consistent(self):
        self.assertEqual(self.errors(), [])

    def test_wrong_catalog_identity_is_rejected(self):
        self.catalog["models"][0]["base_instructions"] = self.catalog["models"][0]["base_instructions"].replace("WORKING 3", "WORKING 2")
        self.assertIn("catalog base_instructions role mismatch", self.errors())

    def test_wrong_template_identity_is_rejected(self):
        self.catalog["models"][0]["model_messages"]["instructions_template"] = "You are WORKING 2."
        self.assertIn("catalog model_messages.instructions_template role mismatch", self.errors())

    def test_provider_fallback_is_rejected(self):
        self.config["model_providers"]["deepseek"]["experimental_bearer_token"] = "PUBLIC_FAKE_PLACEHOLDER_ONLY"
        self.assertTrue(any("provider authentication" in e for e in self.errors()))

    def test_permission_widening_is_rejected(self):
        self.config["permissions"]["worker"]["filesystem"]["/"] = "read"
        self.assertTrue(any("permission map differs" in e for e in self.errors()))

    def test_network_widening_is_rejected(self):
        self.config["permissions"]["worker"]["network"]["enabled"] = True
        self.assertTrue(any("permission map differs" in e for e in self.errors()))

    def test_shell_environment_inheritance_is_rejected(self):
        self.config["shell_environment_policy"]["inherit"] = "all"
        self.assertTrue(any("shell environment policy differs" in e for e in self.errors()))

    def test_manual_dispatch_guard_missing_is_rejected(self):
        self.context = self.context.replace("No feature task is assigned.", "A task is assigned.")
        self.config["developer_instructions"] = self.context
        self.assertIn("missing dormant/manual dispatch guard", self.errors())

    def test_model_alias_drift_is_rejected(self):
        self.config["model"] = "different-model"
        self.assertIn("wrong model alias", self.errors())


if __name__ == "__main__":
    unittest.main(verbosity=2)
