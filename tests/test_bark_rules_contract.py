import shutil
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'scripts'))
from bark_rules_contract import check_rules  # noqa: E402

FILES = ['AGENTS.md', 'CLAUDE.md', 'docs/history/AGENTS-2026-12-07-pre-rewrite.md', 'docs/history/CLAUDE-2026-12-07-pre-rewrite.md',
         'docs/bark/context/DECISIONS.md', 'docs/bark/workflow-v2/RETIRED-2026-12-07.md', 'docs/bark/context/ARCHIVE-SHAS.md']


class RulesContract(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, self.tmp, True)
        for f in FILES:
            dst = self.tmp / f
            dst.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy(ROOT / f, dst)

    def edit(self, name, fn):
        p = self.tmp / name
        p.write_text(fn(p.read_text()))

    def test_repository_passes(self):
        self.assertEqual(check_rules(ROOT), [])

    def test_missing_required_rule_fails(self):
        for name in ('AGENTS.md', 'CLAUDE.md'):
            self.edit(name, lambda t: t.replace('75% of weekly', 'most of the'))
        errs = check_rules(self.tmp)
        self.assertTrue(any('75% of weekly' in e for e in errs))

    def test_retired_astrasol_priority_fails(self):
        self.edit('AGENTS.md', lambda t: t + "\nAstraSol is the absolute first priority.\n")
        self.assertTrue(any('absolute first priority' in e for e in check_rules(self.tmp)))

    def test_deepseek_roster_in_rules_fails(self):
        self.edit('CLAUDE.md', lambda t: t + "\nThirteen-worker roster with DeepSeek.\n")
        errs = check_rules(self.tmp)
        self.assertTrue(any('deepseek' in e.lower() for e in errs))

    def test_rule_files_must_not_diverge(self):
        self.edit('AGENTS.md', lambda t: t.replace('Pacing:', 'Pacing (changed):'))
        self.assertTrue(any('diverge' in e for e in check_rules(self.tmp)))

    def test_history_must_be_preserved(self):
        (self.tmp / 'docs/history/AGENTS-2026-12-07-pre-rewrite.md').write_text('empty')
        self.assertTrue(any('not preserved' in e for e in check_rules(self.tmp)))

    def test_missing_owner_decision_fails(self):
        self.edit('docs/bark/context/DECISIONS.md', lambda t: t.replace('Owner decision 7 Dec 2026 17:26', 'x'))
        self.assertTrue(any('7 Dec 2026 17:26' in e for e in check_rules(self.tmp)))

    def test_credential_shape_fails(self):
        self.edit('AGENTS.md', lambda t: t + '\n' + 'gh' + 'p_' + 'A' * 36 + '\n')
        self.edit('CLAUDE.md', lambda t: t + '\n' + 'gh' + 'p_' + 'A' * 36 + '\n')
        self.assertTrue(any('credential-shaped' in e for e in check_rules(self.tmp)))


if __name__ == '__main__':
    unittest.main()
