"""Check the active Bark rule set (root AGENTS.md / CLAUDE.md) against the owner decision of 7 Dec 2026 17:26.

It replaces the retired 13-worker / DeepSeek roster assertion. Returns a list of error strings; an empty list means the contract holds.
"""
from pathlib import Path
import re

REQUIRED = [
    'only one who merges',
    'named human reviewer',
    'payments owner up to devnet',
    'outside security audit',
    'same-model review',
    'Fable 5.2',
    'Sonnet 5.5',
    'Opus 5.5',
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
]
SECRET_PATTERNS = [rb'gh[pousr]_[A-Za-z0-9]{30,}', rb'github_pat_[A-Za-z0-9_]{30,}', rb'-----BEGIN (?:RSA |EC |OPENSSH |ENCRYPTED )?PRIVATE KEY-----', rb'\bsk-[A-Za-z0-9_-]{32,}', rb'sk-ant-[A-Za-z0-9_-]{20,}']
MAX_ROOT_BYTES = 12000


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
        for phrase in FORBIDDEN:
            if phrase.lower() in t.lower():
                errors.append(f'{name} contains retired rule text: {phrase!r}')
        if any(re.search(pat, raw) for pat in SECRET_PATTERNS):
            errors.append(f'{name} contains a credential-shaped string')
    if len(texts) == 2:
        body = texts['AGENTS.md'].strip()
        if body not in texts['CLAUDE.md']:
            errors.append('CLAUDE.md must contain the full AGENTS.md rule text (the two rule sets must not diverge)')
        if '@docs/bark/context/DECISIONS.md' not in texts['CLAUDE.md']:
            errors.append('CLAUDE.md must import docs/bark/context/DECISIONS.md')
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
