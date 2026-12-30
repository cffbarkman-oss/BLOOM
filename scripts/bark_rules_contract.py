"""Check the active Bark rule set (root AGENTS.md / CLAUDE.md) against the owner decision of 7 Dec 2026 17:26 and the later dated decisions it now carries.

CLAUDE.md does not import the full decision log. It carries an active decisions index that links the log, and this check keeps the index, the link and
its safety lines in place.

It replaces the retired 13-worker / DeepSeek roster assertion. Returns a list of error strings; an empty list means the contract holds.
"""
from pathlib import Path
import re

REQUIRED = [
    'outside security audit',
    'same-model review',
    'Opus 5.6',
    'Astra 6.3',
    'Fable are not used',
    'max_tokens 128k and a lane timeout of at least 90 minutes',
    '75% of weekly',
    'at most 3',
    'netcup is primary',
    'AstraSol is a separate project',
    'approved, versioned interface',
    'never on the v1 critical path',
    'only with the capped test wallet',
    'BARK_DEVNET_KEYPAIR',
    'cap 10 devnet SOL',
    'Secrets rule',
    'helius.env',
    'Never delete branches',
    'archive/',
    'Missing evidence is never',
    'Rate each bug from 1 to 10',
    'Do not design for rare or future cases nobody asked about',
]
# Who decides and who merges. Each entry is one whole line of both rule files, compared exactly, because a changed joining word
# ("under" to "or per", "included" to "excepted") is enough to turn a condition into an alternative.
# A new owner decision on authority changes the line here and in both files.
AUTHORITY_LINES = [
    "- Charlie decides Bark's product, architecture, permissions, money and release, and is the named human reviewer and "
    'the payments owner up to devnet.',
    '- Charlie merges. T3 may merge a `ready-to-merge` PR with green CI and clean reviews on the '
    "exact head, under Charlie's standing permission of 10 Dec 2026; an uncertain PR stays with Charlie. "
    'Mainnet, custody and spending money still require Charlie.',
    '- Agents other than T3 never merge. No agent, T3 included, approves an owner-merge ask or pushes to `main` or the integration branch.',
]
# Retired statements that must not come back into the active rule files.
FORBIDDEN = [
    'absolute first priority',
    "user's #1 priority",
    'must not be independently re-implemented',
    'AstraSol is the #1',
    'V2 remains inactive',
    'until the recorded CUTOVER',
    'leave changes uncommitted',
    'deepseek',
    'thirteen-worker',
    '13-worker',
    'cross-family',
    'ChatGPT Work controls',
    '60% of',
    'only one who merges',
    'Opus 5.5',
]
# The only sentences that may name the retired models. Any other mention is an active rule that uses them.
RETIRED_MODEL_NOTES = [
    'zero Sonnet 5.6 and zero Fable anywhere',
    'zero Sonnet and zero Fable anywhere',
    'Haiku, Sonnet 5.6, and Fable are not used',
]
IMPORTS = ['@docs/bark/context/README.md', '@docs/bark/context/VISION.md']
INDEX_HEADING = '## Active decisions index'
LOG_LINK = '[docs/bark/context/DECISIONS.md](docs/bark/context/DECISIONS.md)'
FOUR_MEME_DISCLOSURE = ('Venue admin: a 3-of-7 multisig can upgrade this contract, withdraw the BNB and tokens held by the curve, '
                        'and block buys and sells, with no delay.')
# Each entry is one whole index line, compared exactly. A fragment would let the subject, the approval or the limit of a rule change unnoticed.
# A new owner decision on one of these rules changes the line here and in CLAUDE.md together.
INDEX_LINES = [
    '- **Devnet/localnet only & zero real funds**: no mainnet, real funds, custody or live trading until the outside security audit and Charlie approve; '
    'devnet signing uses only the capped wallet `FFJ3...pv` (cap 10 devnet SOL, genesis-checked); '
    'public read-only mainnet data only via `BARK_MAINNET_READ=1`.',
    '- **Zero Bark fees on v1**: 0 bps Bark fee (no platform fee, no fee-split override) until Charlie decides otherwise (F1, F2, 8 Dec); '
    "fee previews refuse non-zero Bark fees. Any change to a fee amount, rate or split needs Charlie's own sign-off (F-all, 8 Dec).",
    '- Show "Outcome unknown. Don\'t retry." Before any retry, prove that the transaction can no longer land and did not execute '
    '(expiry alone is not enough), then get fresh consent (6 Dec #7; B2, 8 Dec evening).',
    '- Never use a venue mode that takes custody of user funds (B1, 8 Dec evening). '
    'Bridges use only escrow the user can recover (BRIDGE1, 24 Dec).',
    '- Slippage is capped at 10,000 bps everywhere (N7, 8 Dec).',
    '- An unreported venue fee is "unknown", never 0 (F5, 8 Dec).',
    '- Pause a venue when its program changes. On mainnet-read data, an unknown layout shows "unavailable: venue program changed" '
    'until a reviewed decoder update (A8, 8 Dec evening). After an EVM venue upgrade, quotes and trading stay paused until a CRITICAL-reviewed '
    're-baseline merges; an authority change pauses read-only data too (D1, 9 Dec evening).',
    '- Four.meme / OpenFour disclosure, exact text: "' + FOUR_MEME_DISCLOSURE + '" (D2, 9 Dec evening)',
    '- Money choices (fees, prices, plans, spend, custody, signing and on-chain authority) go to Charlie one by one, '
    'never in a batch approval (9 Dec 21:04).',
    '- Legal answers come before anything public, private alpha included; the Meteora answer gates the devnet rehearsal (B9, 8 Dec evening).',
    '- Token pages show facts only, with no "safe" or "protected" badge (M1, 9 Dec night). '
    "A provider's address flag is a labelled provider warning, never a Bark verdict (M3, 9 Dec night).",
    '- Devnet rehearsal: at most 1.5 SOL per run and 0.5 SOL per transaction, a 2.0 SOL floor, a plan approved by digest, '
    "and Charlie's sign-off before the first `--send` (R1–R11, 8 Dec). Public EVM testnets need the same: caps, a plan approved by digest, "
    "and Charlie's sign-off before the first send (M6, 9 Dec night).",
    '- Every open PR has exactly one status label: `ready-to-merge`, `needs-owner-decision`, `in-progress`, `needs-attention` or `on-hold` (8 Dec 22:18).',
    '- Protected rows: "Rebase and merge" applied only until the history gates became merge-aware (N4, 8 Dec). '
    'They are now, so use "Create a merge commit"; a rebase can drop a recorded row (`docs/audit/README.md`).',
]
SECRET_PATTERNS = [rb'gh[pousr]_[A-Za-z0-9]{30,}', rb'github_pat_[A-Za-z0-9_]{30,}', rb'-----BEGIN (?:RSA |EC |OPENSSH |ENCRYPTED )?PRIVATE KEY-----', rb'\bsk-[A-Za-z0-9_-]{32,}', rb'sk-ant-[A-Za-z0-9_-]{20,}']
MAX_ROOT_BYTES = 12000


def check_index(text):
    """Errors for the CLAUDE.md part that stands in for an eager import of the decision log."""
    errors = []
    lines = text.splitlines()
    for name in IMPORTS:
        if name not in lines:
            errors.append('CLAUDE.md must import ' + name[1:])
    if re.search(r'@\S*DECISIONS\.md', text):
        errors.append('CLAUDE.md must not import docs/bark/context/DECISIONS.md; it links the log from the active decisions index')
    if INDEX_HEADING not in lines:
        return errors + ['CLAUDE.md lacks the active decisions index: ' + repr(INDEX_HEADING)]
    index = lines[lines.index(INDEX_HEADING) + 1:]
    end = next((at for at, line in enumerate(index) if line.startswith('#')), len(index))
    index = index[:end]
    if not any(LOG_LINK in line for line in index):
        errors.append('the active decisions index must link docs/bark/context/DECISIONS.md')
    for line in INDEX_LINES:
        if line not in index:
            errors.append(f'the active decisions index lacks this exact line: {line!r}')
    return errors


def check_rules(root):
    root = Path(root)
    errors = []
    texts = {}
    for name in ('AGENTS.md', 'CLAUDE.md'):
        p = root / name
        if not p.is_file():
            errors.append('missing ' + name)
            continue
        raw = p.read_bytes()
        t = raw.decode('utf-8')
        texts[name] = t
        if len(raw) > MAX_ROOT_BYTES:
            errors.append(f'{name} is {len(raw)} bytes; the active rules must stay short (max {MAX_ROOT_BYTES})')
        for phrase in REQUIRED:
            if phrase.lower() not in t.lower():
                errors.append(f'{name} lacks required rule text: {phrase!r}')
        lines = t.splitlines()
        for line in AUTHORITY_LINES:
            if line not in lines:
                errors.append(f'{name} lacks this exact authority line: {line!r}')
        for phrase in FORBIDDEN:
            if phrase.lower() in t.lower():
                errors.append(f'{name} contains retired rule text: {phrase!r}')
        active = t
        for note in RETIRED_MODEL_NOTES:
            active = active.replace(note, '')
        for model in ('Fable', 'Sonnet'):
            if model.lower() in active.lower():
                errors.append(f'{name} has an active rule that names the retired model {model}')
        if any(re.search(pat, raw) for pat in SECRET_PATTERNS):
            errors.append(f'{name} contains a credential-shaped string')
    if len(texts) == 2:
        body = texts['AGENTS.md'].strip()
        if body not in texts['CLAUDE.md']:
            errors.append('CLAUDE.md must contain the full AGENTS.md rule text (the two rule sets must not diverge)')
    if 'CLAUDE.md' in texts:
        errors += check_index(texts['CLAUDE.md'])
    hist = root / 'docs/history'
    for name, marker in (('AGENTS-2026-12-07-pre-rewrite.md', 'V2 remains inactive'), ('CLAUDE-2026-12-07-pre-rewrite.md', 'V2 remains inactive')):
        p = hist / name
        if not p.is_file() or marker not in p.read_text(encoding='utf-8'):
            errors.append('retired rules not preserved in docs/history/' + name)
    dec = root / 'docs/bark/context/DECISIONS.md'
    if not dec.is_file() or 'Owner decision 7 Dec 2026 17:26' not in dec.read_text(encoding='utf-8'):
        errors.append('docs/bark/context/DECISIONS.md lacks the dated 7 Dec 2026 17:26 owner decision')
    if not (root / 'docs/bark/workflow-v2/RETIRED-2026-12-07.md').is_file():
        errors.append('docs/bark/workflow-v2/RETIRED-2026-12-07.md missing (V2 retirement notice)')
    if not (root / 'docs/bark/context/ARCHIVE-SHAS.md').is_file():
        errors.append('docs/bark/context/ARCHIVE-SHAS.md missing (archive refs for closed PRs)')
    return errors


if __name__ == '__main__':
    import sys
    errs = check_rules(Path(__file__).resolve().parents[1])
    for e in errs:
        print('FAIL:', e)
    sys.exit(1 if errs else 0)
