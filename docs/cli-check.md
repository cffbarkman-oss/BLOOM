# The CLI harness

Every command has unit tests for its parts and one golden file for the page, but nothing ran the
built binary end to end and asserted exit codes. A CLI is a contract in two halves - what it prints
and what it returns - and only the second is easy to leave untested.

    node scripts/cli-check.mjs

    ok   help prints usage
    ok   an unknown command with no target is a usage error
    ...
    cli check ok: 15 cases

---

## What it covers, and how

Fifteen cases over five commands. Fixtures are written to a temp directory in the exact shapes the
commands read, and the check is fully offline: no RPC, no network, no keys.

| Kind of case | Example |
| --- | --- |
| success + content | page with launch, risks and holders prints the supplied line |
| **usage error** | a malformed pair exits 2 and names the expected shape |
| **wrong file** | a lag file passed to basis --summary is refused by name |
| **already exists** | a duplicate label is refused at write time |
| **missing input** | a page against an absent store exits 2 |

The assertion is always two-part: exit code **and** a substring. A command that exits 0 with the
wrong output fails, and so does one that prints the right thing and returns the wrong code.

---

## The bug it found on its first run

label add appended a duplicate mint without checking, so the file was wrong between the add and the
next status call - and the export then exited 1 for a duplicate the labeller had not been told
about. The command now refuses at write time: a labeller may never run the later command.

---

## Why a script and not a test

It spawns the built binary, which is what a user runs. Unit tests exercise functions; this exercises
the process - argv parsing, exit codes, stdout versus stderr - which is where a CLI actually fails.

---

## It is proved like the others

scripts/selftest.mjs now corrupts one expectation in the harness - a substring that never appears -
requires a failure, and restores the file. A checker nobody has seen fail is a checker nobody knows
works, and the CLI check was the only one without that proof.

The "real tree" pass at the end of the selftest runs four checks now: index, claims, map and cli.
That matters because the mutation restores the file by writing original bytes, and if the restore
were wrong the CLI check would be the one to notice.

The mutation is deliberately blunt. The harness has no internal seams worth corrupting, and a blunt
mutation is exactly what a real typo looks like.

---

## The machine-readable outputs have a shape too

Three commands print JSON for a consumer to parse: page, basis --summary and alerts. A renamed key
is a breaking change that no human-readable test would catch, so the harness asserts the keys:

| Command | Required keys |
| --- | --- |
| page --json | mint, trades, candles, phase, risks, concentration, missing, chart |
| basis --summary --json | summary, gaps, malformed |
| alerts --json | events, duplicates, wouldDeliver, failures, perRule, malformedStoreLines |

The check parses stdout itself. If the command printed a log line before the JSON it would fail with
"stdout is not JSON", which is the correct outcome: a JSON mode that emits human text is not
machine-readable, whatever shape the object has.

---

## Recorded fixtures turn a network command into an offline case

holders reads an RPC node, so its JSON shape was declared unchecked. A --fixture flag accepts the
same two responses the command would fetch - supply and largest accounts - and the harness now runs
the real command against them:

    holders <mint> --fixture holders-fixture.json --json
    keys checked: mint, decimals, covered, topShares, hhi, gini

The flag is not a test hook bolted on from outside: it is how a user reproduces a bug without a
node, and the JSON shape it produces is the same shape the live path produces. That is why the
declared-unchecked list shrank from seven commands to six by evidence rather than argument.

The remaining five (capture, pool, quote, risk, watch) need a live node, a provider key or a
subscription, and their reasons are printed in docs/commands.md next to each command.

---

## curve joined them

curve decodes one account, so --account takes a recorded account as base64 and the harness checks
the same JSON the live path produces: address, layout, complete, the four reserves, creator. The
fixture is the real 166-byte bonding curve imported from the decoder tests, not an invented
gimmick - which is why its numbers match the decoder assertions exactly.

pool needs three accounts (the pool and both token accounts), which is a multi-account fixture and
a different shape of work; that is the remaining gap rather than a missing flag.

---

## A misspelled flag fails

    $ bark-recon resolve BONK --asstes assets.json
    unknown flag(s): --asstes
    known flags: --account --assets --cache ...
    exit 2

Unrecognized flags used to be ignored, so a typo quietly used a default - the same failure serve had
with --store. The guard is deliberately part of the CLI rather than the harness: the harness cannot
see stderr, and a rule enforced only in tests is a rule users do not have.

---

## Synthetic backup commands

The harness also checks the backup help and a refusal when the expected checkpoint ID
is absent. The CLI tests independently exercise create, verify and restore
through the executable, with exact JSON success records, typed refusals, strict
flags and explicit test-profile gating. See the [operator runbook](runbooks/backup-restore.md).


## Offline repository diagnostics

The harness checks the JSON keys and nonzero exit status of `doctor` and
`status` on a deliberately empty synthetic repository. Dedicated CLI tests
also exercise help, strict option parsing, missing records, synthetic labels
and offline read-only behavior. The core tests use populated and malformed
synthetic repository trees to exercise both the normal and refusal paths.
Run the commands from the repository root; they inspect recorded local
evidence, not a live deployment or an independent gate decision.
