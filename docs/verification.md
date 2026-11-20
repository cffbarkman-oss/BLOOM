# What a green build proves

Generated from .github/workflows/ci.yml and docs/verification.json. Regenerate with node scripts/verify-index.mjs; the check fails if either list changes without the other.

A passing build does not mean everything works. It means these 26 things hold, and docs/unverified.json names the five that do not.

| # | Command | Proves | Fails when |
| --- | --- | --- | --- |
| 1 | npm ci | the lockfile installs exactly what CI will build | a dependency changed without a lockfile update |
| 2 | npm run build | TypeScript compiles across all workspaces | a type error or a missing project reference |
| 3 | node scripts/claims.mjs --check | every ledger status cites a test that exists, with the quoted name | a status outrunning its test, or a renamed test |
| 4 | node scripts/index.mjs --check | the package index and the map's test count match the repository | a package or test added without regenerating docs |
| 5 | node scripts/selftest.mjs | thirty-three checkers fail when deliberately corrupted, and the tree is clean afterwards | a guard that stopped guarding, or a restore that did not restore |
| 6 | node scripts/map-check.mjs | map paths, findings, rankings, matrix cells, prose numbers, audit counts, gaps and open questions all hold | the report disagreeing with its own evidence |
| 7 | node scripts/calibration.mjs --check | the synthetic calibration reproduces its published figures | the harness, split or rules changing silently |
| 8 | npm run test:system | the failure scenario and cross-package flows behave | a component contract breaking in composition |
| 9 | node scripts/e2e.mjs --dry-run --check | eighteen end-to-end steps run and the step list has not shrunk | a step renamed, removed or replaced by a trivial one |
| 10 | npm test | 767 unit tests across 35 packages | any behaviour change the tests pin |
| 11 | node scripts/serve-doc.mjs --check | every serve flag that is parsed is described, and every described flag is still parsed | a new flag without a description, a removed flag still documented, or a stale table |
| 12 | node scripts/serve.mjs --self-test | store, scheduler and server start together and /health answers | the wiring between three tested parts |
| 13 | node scripts/cli-check.mjs | eighteen CLI cases pass with the right exit codes and JSON keys | a command's contract changing |
| 14 | node scripts/commands-doc.mjs --check | every CLI command is described, and every --json command is shape-checked or says why not | a command added or removed without updating docs/commands.json |
| 15 | node scripts/routes-doc.mjs --check | the route reference matches the route table, and no path in docs/serve.md is unknown | a route added or removed without regenerating, or a documented path that does not exist |
| 16 | node scripts/plan-check.mjs | every build-plan item marked done cites a path that exists | a done item with no path, or a path that has been renamed or removed |
| 17 | node scripts/blockers-check.mjs | every unverified claim has one blocker entry naming what would settle it, with existing evidence | a claim without a blocker, a blocker for a claim that is not unverified, or evidence that does not exist |
| 18 | node scripts/sources-check.mjs --offline | every appendix source is cited in the body, no URL repeats, and the count sentence matches the table | an appendix row no finding cites, a duplicated URL, or a stale count |
| 19 | node scripts/urls-check.mjs | every docs host is a bibliography host or an exception with a reason and a namedIn document that contains it | an unnamed host, an exception without a reason, or a stale exception |
| 20 | node scripts/findings-refs-check.mjs | every F-number cited anywhere in docs/, including the map itself, names a finding the map has | a reference to a deleted or renumbered finding |
| 21 | node scripts/ranks-check.mjs | both top-25 rankings have 25 rows with ranks 1..25, no gaps and no duplicates | a duplicated rank, a missing rank, or a row lost in an edit |
| 22 | node scripts/ledger-refs-check.mjs | the final ranking cites 25 existing ledger items and every status column agrees with docs/claims.json | a citation to a nonexistent ledger item, or a status that drifted from the ledger |
| 23 | node scripts/matrix-check.mjs | the capability matrix's stated distribution recomputes from its 19 x 8 cells, with no unknown symbol | an edited cell without the sentence, or a cell the summary does not count |
| 24 | node scripts/verify-index.mjs --check | this document lists every CI gate, and every described command still runs | a gate added or removed without updating docs/verification.json |
| 25 | node scripts/validator.mjs | the validator toolchain is present; a skip is reported with its reason | nothing - it exits 0, and says so in the run summary |
| 26 | node scripts/unverified.mjs --check | the five unverified claims are well formed, linked to ledger items and still blocked | a claim without a blocker, or an expired exemption |

## Order matters

Early steps fail fast and generally; later ones are specific. A build that fails at npm test has already been told that the type system, the ledgers and the map agree, and that some behaviour changed.

The 9 fast gates are timed by node scripts/gate-timings.mjs, and the other 17 CI commands are not - the slowest timed gate is usually the CLI harness. Durations are not committed, because they describe one machine.

