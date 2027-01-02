import shutil
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'scripts'))
from bark_rules_contract import AUTHORITY_LINES, FOUR_MEME_DISCLOSURE, INDEX_HEADING, INDEX_LINES, LOG_LINK, MAX_ROOT_BYTES, check_rules  # noqa: E402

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

    def edit_both(self, old, new):
        """Make the same edit in both rule files, so only the rule under test can fail."""
        for name in ('AGENTS.md', 'CLAUDE.md'):
            self.assertIn(old, (self.tmp / name).read_text())
            self.edit(name, lambda t: t.replace(old, new))

    def drop_index_lines(self, phrase):
        """Remove each CLAUDE.md line that holds the phrase and return how many there were."""
        kept, dropped = [], 0
        for line in (self.tmp / 'CLAUDE.md').read_text().splitlines(keepends=True):
            if phrase in line:
                dropped += 1
            else:
                kept.append(line)
        (self.tmp / 'CLAUDE.md').write_text(''.join(kept))
        return dropped

    def test_missing_index_fails(self):
        self.edit('CLAUDE.md', lambda t: t.replace(INDEX_HEADING + '\n', ''))
        self.assertEqual(check_rules(self.tmp), ['CLAUDE.md lacks the active decisions index: ' + repr(INDEX_HEADING)])

    def test_emptied_index_fails_for_the_link_and_every_line(self):
        def empty(t):
            start = t.index(INDEX_HEADING) + len(INDEX_HEADING)
            return t[:start] + '\n\n' + t[t.index('\n# ', start) + 1:]
        self.edit('CLAUDE.md', empty)
        errs = check_rules(self.tmp)
        self.assertEqual(len(errs), 1 + len(INDEX_LINES), errs)

    def test_missing_log_link_fails(self):
        self.edit('CLAUDE.md', lambda t: t.replace(LOG_LINK, 'the decision log'))
        self.assertEqual(check_rules(self.tmp), ['the active decisions index must link docs/bark/context/DECISIONS.md'])

    def test_log_link_outside_the_index_does_not_count(self):
        self.edit('CLAUDE.md', lambda t: t.replace(LOG_LINK, 'the decision log') + '\n' + LOG_LINK + '\n')
        self.assertEqual(check_rules(self.tmp), ['the active decisions index must link docs/bark/context/DECISIONS.md'])

    def test_each_missing_safety_line_fails(self):
        original = (self.tmp / 'CLAUDE.md').read_text()
        for line in INDEX_LINES:
            with self.subTest(line=line):
                (self.tmp / 'CLAUDE.md').write_text(original)
                self.assertEqual(self.drop_index_lines(line), 1)
                self.assertEqual(check_rules(self.tmp), [f'the active decisions index lacks this exact line: {line!r}'])

    def test_safety_line_without_its_decision_fails(self):
        self.edit('CLAUDE.md', lambda t: t.replace(' (N7, 8 Dec)', ''))
        errs = check_rules(self.tmp)
        self.assertEqual(len(errs), 1, errs)
        self.assertIn('N7, 8 Dec', errs[0])

    def test_safety_line_moved_out_of_the_index_fails(self):
        line = next(line for line in INDEX_LINES if 'takes custody of user funds' in line)
        self.assertEqual(self.drop_index_lines(line), 1)
        self.edit('CLAUDE.md', lambda t: t + '\n' + line + '\n')
        self.assertEqual(check_rules(self.tmp), [f'the active decisions index lacks this exact line: {line!r}'])

    def test_weakened_safety_line_fails(self):
        """Every case keeps the decision IDs and the surrounding text. The cases are written out here, not derived from INDEX_LINES,
        and together they must reach every required line, so dropping a line from the checker fails too."""
        original = (self.tmp / 'CLAUDE.md').read_text()
        reached = set()
        for old, new in [
            ('no mainnet, real funds, custody or live trading until', 'no mainnet until'),
            ('audit and Charlie approve; devnet signing', 'audit or Charlie approves; devnet signing'),
            ('uses only the capped wallet `FFJ3...pv` (cap 10 devnet SOL', 'uses any wallet (cap 100 devnet SOL'),
            ('0 bps Bark fee', '10 bps Bark fee'),
            ('fee previews refuse non-zero Bark fees', 'fee previews accept non-zero Bark fees'),
            ("rate or split needs Charlie's own sign-off", "rate or split needs T3's own sign-off"),
            ('and did not execute', 'or did not execute'),
            (', then get fresh consent', ''),
            ('Never use a venue mode', 'Avoid a venue mode'),
            ('only escrow the user can recover', 'any escrow'),
            ('capped at 10,000 bps', 'capped at 100,000 bps'),
            ('"unknown", never 0', '0 until it is known'),
            ('Pause a venue when its program changes', 'Review a venue when its program changes'),
            ('quotes and trading stay paused until', 'quotes stay paused until'),
            (', and block buys and sells, with no delay', ', with no delay'),
            ('Money choices (fees, prices, plans, spend, custody, signing and on-chain authority) go', 'Naming choices go'),
            ('custody, signing and on-chain authority) go to Charlie', 'custody and signing) go to Charlie'),
            ('go to Charlie one by one', 'go to T3 one by one'),
            (', private alpha included', ', private alpha excluded'),
            ('the Meteora answer gates the devnet rehearsal', 'the Meteora answer can follow the devnet rehearsal'),
            ('no "safe" or "protected" badge', 'no "protected" badge'),
            ('never a Bark verdict', 'or a Bark verdict'),
            ('at most 1.5 SOL per run', 'at most 15 SOL per run'),
            (", and Charlie's sign-off before the first `--send`", ''),
            ('Public EVM testnets need the same', 'Solana devnet tests need the same'),
            ("a plan approved by digest, and Charlie's sign-off before the first send", "and Charlie's sign-off before the first send"),
            ("and Charlie's sign-off before the first send (M6", "and T3's sign-off before the first send (M6"),
            ('exactly one status label', 'a status label'),
            ('applied only until the history gates became merge-aware', 'applies'),
            ('so use "Create a merge commit"', 'so use any merge button'),
        ]:
            with self.subTest(new=new):
                self.assertEqual(original.count(old), 1)
                reached |= {line for line in original.splitlines() if old in line}
                (self.tmp / 'CLAUDE.md').write_text(original.replace(old, new))
                errs = check_rules(self.tmp)
                self.assertEqual(len(errs), 1, errs)
                self.assertIn('active decisions index lacks', errs[0])
        self.assertEqual(reached, set(INDEX_LINES))

    def test_exception_added_to_a_safety_line_fails(self):
        original = (self.tmp / 'CLAUDE.md').read_text()
        for line in INDEX_LINES:
            with self.subTest(line=line):
                (self.tmp / 'CLAUDE.md').write_text(original.replace(line, line + ' T3 may waive this.'))
                self.assertEqual(check_rules(self.tmp), [f'the active decisions index lacks this exact line: {line!r}'])

    def test_eager_import_of_the_log_fails(self):
        for line in ('@docs/bark/context/DECISIONS.md', '@./docs/bark/context/DECISIONS.md'):
            with self.subTest(line=line):
                shutil.copy(ROOT / 'CLAUDE.md', self.tmp / 'CLAUDE.md')
                self.edit('CLAUDE.md', lambda t: t.replace(INDEX_HEADING, line + '\n\n' + INDEX_HEADING))
                errs = check_rules(self.tmp)
                self.assertEqual(len(errs), 1, errs)
                self.assertIn('must not import docs/bark/context/DECISIONS.md', errs[0])

    def test_readme_and_vision_stay_imported(self):
        for name in ('README.md', 'VISION.md'):
            with self.subTest(name=name):
                shutil.copy(ROOT / 'CLAUDE.md', self.tmp / 'CLAUDE.md')
                self.edit('CLAUDE.md', lambda t: t.replace('@docs/bark/context/' + name + '\n', ''))
                self.assertEqual(check_rules(self.tmp), ['CLAUDE.md must import docs/bark/context/' + name])

    def test_index_quotes_the_newest_disclosure_in_the_log(self):
        rows = [line for line in (ROOT / 'docs/bark/context/DECISIONS.md').read_text().splitlines() if 'Venue admin: a 3-of-7 multisig' in line]
        self.assertTrue(rows[-1].startswith('| D2 | '), rows[-1])
        self.assertIn('"' + FOUR_MEME_DISCLOSURE + '"', rows[-1])

    def test_weakened_authority_line_fails_in_both_files(self):
        """Both files get the same edit, so the no-divergence rule stays silent here.
        The cases are written out by hand and together must reach every required line."""
        original = (ROOT / 'AGENTS.md').read_text()
        reached = set()
        for old, new in [
            ('permissions, money and release, and is', 'and permissions, and is'),
            ('is the named human reviewer', 'is a human reviewer'),
            ('the payments owner up to devnet', 'the payments owner'),
            ('a `ready-to-merge` PR with', 'any PR with'),
            ('with green CI and clean reviews on the exact head', 'at any time'),
            ('green CI and clean reviews', 'green CI or clean reviews'),
            (' on the exact head, under', ', under'),
            (", under Charlie's standing permission", " or per Charlie's standing permission"),
            ('an uncertain PR stays with Charlie', 'T3 decides an uncertain PR'),
            ('Mainnet, custody and spending money still require Charlie', 'Mainnet still requires Charlie'),
            ('spending money still require Charlie', 'spending money still require Charlie or T3'),
            ('Agents other than T3 never merge.', 'Agents may merge.'),
            ('T3 included', 'T3 excepted'),
            ('approves an owner-merge ask or pushes', 'pushes'),
            ('pushes to `main` or the integration branch', 'pushes to `main`'),
        ]:
            with self.subTest(new=new):
                self.assertEqual(original.count(old), 1)
                line = next(line for line in original.splitlines() if old in line)
                reached.add(line)
                for name in ('AGENTS.md', 'CLAUDE.md'):
                    shutil.copy(ROOT / name, self.tmp / name)
                self.edit_both(old, new)
                self.assertEqual(check_rules(self.tmp), [f'{name} lacks this exact authority line: {line!r}' for name in ('AGENTS.md', 'CLAUDE.md')])
        self.assertEqual(reached, set(AUTHORITY_LINES))

    def test_exception_added_to_an_authority_line_fails(self):
        for line in AUTHORITY_LINES:
            with self.subTest(line=line):
                for name in ('AGENTS.md', 'CLAUDE.md'):
                    shutil.copy(ROOT / name, self.tmp / name)
                self.edit_both(line, line + ' T3 may waive this.')
                self.assertEqual(check_rules(self.tmp), [f'{name} lacks this exact authority line: {line!r}' for name in ('AGENTS.md', 'CLAUDE.md')])

    def test_retired_sole_merger_rule_fails(self):
        self.edit_both('- Charlie merges. T3 may', '- Charlie is the only one who merges.\n- Charlie merges. T3 may')
        self.assertEqual(check_rules(self.tmp), [name + " contains retired rule text: 'only one who merges'" for name in ('AGENTS.md', 'CLAUDE.md')])

    def test_retired_models_in_an_active_rule_fail(self):
        for rule, model in [('C5 uses Fable 5.2 review.', 'Fable'), ('C1 uses Sonnet 5.6.', 'Sonnet'), ('Fallback: sonnet.', 'Sonnet')]:
            with self.subTest(rule=rule):
                for name in ('AGENTS.md', 'CLAUDE.md'):
                    shutil.copy(ROOT / name, self.tmp / name)
                self.edit_both('- ROUTINE: ', '- ' + rule + '\n- ROUTINE: ')
                self.assertEqual(check_rules(self.tmp), [name + ' has an active rule that names the retired model ' + model for name in ('AGENTS.md', 'CLAUDE.md')])

    def test_current_models_and_max_limits_are_required(self):
        for old, expected in [('Opus 5.6', "'Opus 5.6'"), ('Astra 6.3', "'Astra 6.3'"), ('Haiku, Sonnet 5.6, and Fable are not used. ', "'Fable are not used'"),
                              ('max_tokens 128k and a lane timeout of at least 90 minutes', 'max_tokens 128k')]:
            with self.subTest(old=old):
                for name in ('AGENTS.md', 'CLAUDE.md'):
                    shutil.copy(ROOT / name, self.tmp / name)
                self.edit_both(old, '')
                errs = check_rules(self.tmp)
                self.assertEqual(len(errs), 2, errs)
                self.assertTrue(all(expected in e for e in errs), errs)

    def test_rule_files_over_the_size_limit_fail(self):
        size = (self.tmp / 'CLAUDE.md').stat().st_size
        self.edit('CLAUDE.md', lambda t: t + 'x' * (MAX_ROOT_BYTES - size))
        self.assertEqual(check_rules(self.tmp), [])
        self.edit('CLAUDE.md', lambda t: t + 'x')
        errs = check_rules(self.tmp)
        self.assertEqual(len(errs), 1, errs)
        self.assertIn('must stay short', errs[0])

    def test_context_pack_agrees_with_the_rules(self):
        context = ROOT / 'docs/bark/context'
        readme = (context / 'README.md').read_text()
        self.assertNotIn('imports README, DECISIONS and VISION', readme)
        self.assertIn('imports README and VISION, and it carries the active decisions index', readme)
        for text in (readme, (ROOT / 'AGENTS.md').read_text(), (context / 'DECISIONS.md').read_text()):
            self.assertIn('Only T3 and Bark — Research & Engineering Intelligence write bark-queue prompts. Claude Code, Codex and OpenCode never write them', text)
        seats = [line.split(' | ')[1] for line in (context / 'ROLES.md').read_text().splitlines() if line.startswith('| ') and not line.startswith(('| Seat ', '| --- '))]
        self.assertEqual(len(seats), 5)
        for model in seats:
            self.assertIn('claude-opus-5-6', model)
            self.assertNotRegex(model, r'(?i)fable|sonnet|haiku|opus-5-5')

    def test_log_records_the_december_decisions(self):
        log = (ROOT / 'docs/bark/context/DECISIONS.md').read_text()
        for row, date, text in [('MERGE1', '10 Dec 2026 01:21', '`ready-to-merge` with green CI'), ('PROMPT1', '19 Dec 2026 19:15 CET', 'never write them'),
                                ('MODEL1', '23 Dec 2026 06:21 and 06:24 CET', 'Zero Sonnet 5.6'), ('MODEL2', '27 Dec 2026', 'Zero Fable')]:
            with self.subTest(row=row):
                found = [line for line in log.splitlines() if line.startswith(f'| {row} | {date} | ')]
                self.assertEqual(len(found), 1)
                self.assertIn(text, found[0])


if __name__ == '__main__':
    unittest.main()
