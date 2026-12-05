# What a green build proves

Generated from .github/workflows/ci.yml, scripts/check-all.mjs and docs/verification.json. CI requires full checkout history and the origin/main ref, checks the lockfile before installation, runs install, build, typecheck, then npm run check; the aggregate command is expanded below rather than counted twice. Regenerate with node scripts/verify-index.mjs.

A passing build does not mean everything works. It means these 57 things hold, and docs/unverified.json names the five that do not.

| # | Command | Proves | Fails when |
| --- | --- | --- | --- |
| 1 | test "$(git rev-parse --is-shallow-repository)" = false && git rev-parse --verify 'refs/remotes/origin/main^{commit}' | CI checkout has a non-shallow history and the remote main branch resolves to a commit | the checkout is shallow, the base ref is absent or Git cannot read it |
| 2 | node scripts/lockfile-check.mjs | the lockfile has registry-only sources, integrity metadata and consistent dependency manifests before installation | an unapproved origin, missing integrity, malformed entry or manifest drift |
| 3 | npm ci | the lockfile installs exactly what CI will build | a dependency changed without a lockfile update |
| 4 | npm run build | TypeScript compiles across all workspaces | a type error or a missing project reference |
| 5 | npm run typecheck | the root TypeScript project references typecheck across the workspaces | a type error or inconsistent project references |
| 6 | node scripts/lockfile-check.mjs --check | the same lockfile validation passes in the local aggregate and after CI installation | an unapproved origin, missing integrity, malformed entry or manifest drift |
| 7 | node scripts/check-frontier-boundary.mjs | tracked and prospective package sources respect the recon-to-frontier/app prohibition and frontier-to-recon public index boundary | a prohibited static module reference or workspace dependency |
| 8 | node scripts/check-commit-scope.mjs | each wave3 Prompt trailer commit in the configured range preserves all whole-path and named region protections against each parent | a changed whole protected path or changed, missing or ambiguous protected region in such a commit, or unreadable history |
| 9 | node --test scripts/check-frontier-boundary.synthetic.test.mjs scripts/check-commit-scope.synthetic.test.mjs | synthetic package trees and commit-parent records pin permitted and prohibited scope changes without external calls | a regression in the source-boundary or commit-scope gate |
| 10 | node scripts/dependency-check.mjs --check | root and recon have no external runtime dependency or reverse implementation dependency; isolated frontier/app closure is subject to the licence gate | an external recon runtime dependency, a recon-to-implementation declaration, an undocumented recon dev dependency, or unresolved external closure |
| 11 | node scripts/licence-check.mjs --check | installed and workspace package licences are allowlisted and vendored interfaces have provenance notices | an absent or unapproved licence, package drift or a missing or incomplete NOTICE |
| 12 | node scripts/sbom.mjs | a local CycloneDX software bill of materials can be generated from the workspace and lockfile | missing or inconsistent package metadata or dependency relationships |
| 13 | node scripts/secret-scan.mjs --check | the tree and committed branch history pass the offline secret-shape scan with scoped synthetic exceptions | a secret-like finding outside the allowlist or an inaccessible scan input, or a missing configured base ref |
| 14 | node scripts/forbidden-source-check.mjs --check | the source tree has no detected excluded-provider source markers outside documented references | a detected excluded source marker |
| 15 | node --test scripts/supply-chain.test.mjs scripts/sbom.test.mjs scripts/security-scan.synthetic.test.mjs | supply-chain gate regression cases detect synthetic invalid metadata, provenance, sources and secret-shaped inputs | a regression in an offline security gate or its failure handling |
| 16 | node scripts/check-recorded-fixtures.mjs | recorded transaction fixtures conform to the capture format, filename and cluster conventions, integrity digest and secret-shape checks | an invalid or misplaced fixture, suspicious data, inconsistent digest or inaccessible corpus |
| 17 | node --test scripts/capture-tx.synthetic.test.mjs | the opt-in read-only capture and offline validation are exercised with synthetic RPC replies and invalid fixtures | a capture boundary, transport, evidence, integrity or validation regression |
| 18 | node scripts/claims.mjs --check | every ledger status cites a test that exists, with the quoted name | a status outrunning its test, or a renamed test |
| 19 | node scripts/index.mjs --check | the package index includes current purposes, public API, registered frontier markers, manifest dependencies and source test counts; README and prose counts agree | a stale package section, README table or generated count |
| 20 | node scripts/counts.mjs --check | the prose counts in README, architecture, project state and research map are generated from repository data without writes | a stale or missing count or malformed source data |
| 21 | node scripts/frontier-todos.mjs --check | every frontier marker names a known FRONTIER-WORK item and the generated source-location registry is current | an untagged or unknown item, or a stale registry |
| 22 | node scripts/handoff-index.mjs --check | the wave and hardening handoff index matches the recorded prompt metadata, test counts and known STOP notes | a stale or missing handoff index entry |
| 23 | node scripts/arch-graph.mjs --check | the generated graph reflects workspace dependency declarations, including dependency scopes | a stale graph, unknown workspace dependency or malformed manifest |
| 24 | node scripts/check-protected.mjs | every money-moving citation has a uniquely resolved protected source region and immutable package scopes retain their baseline digests unless an exact pending-review exception is recorded | a missing, ambiguous, changed or unmapped region, missing package scope or malformed/unrecorded frontier-review exception |
| 25 | node scripts/audit-status.mjs --check | the audit catalog and unresolved inventory match the status tables and recorded Git commits | stale generated status, an unknown audit ID or a missing fixed-row commit |
| 26 | node scripts/audit-regressions.mjs | each locally fixed or partial audit ID has named compiled regression tests which run and pass without a TODO or skip | a fixed or partial audit ID lacks mapped tests, a mapped test is missing, ambiguous, skipped, TODO or failing, or the map is malformed |
| 27 | node --test scripts/audit-regressions.synthetic.test.mjs | the regression map checker rejects incomplete and invalid test evidence using synthetic test fixtures | the regression map check accepts missing or inactive test evidence or refuses valid evidence |
| 28 | node scripts/project-docs.mjs --check | the state document lists the recorded open audit residuals and money-moving deferrals; frontier references are portable and superseded snapshots are marked | a stale audit summary, machine-specific reference or absent historical header |
| 29 | node --test scripts/handoff-index.test.mjs scripts/package-sections.test.mjs scripts/arch-graph.test.mjs scripts/project-docs.test.mjs scripts/audit-status.test.mjs scripts/check-protected.synthetic.test.mjs | documentation generator regression cases exercise the derivations and reject stale or malformed inputs; synthetic region fixtures verify scoped integrity checks and pending-review records | a regression in a documentation generator or check mode or protected-region gate regression |
| 30 | node scripts/migrations-check.mjs | legacy and parity reference SQL names are sequential and unique; tables have primary keys, exact base units and declared parity mutation policies; append-only protection clauses exist and literal repository SQL has no mutation paths | malformed migration identities, missing primary keys or parity policy/protections, destructive migration statements, nonexact base-unit types, or literal repository mutations of append-only tables |
| 31 | node scripts/privacy-data-map.mjs | storage evidence in workspace source and SQL matches the reviewed data map and synthetic runtime inventory | missing or stale registration, changed storage surface, or inconsistent retention key or model disposition |
| 32 | node --test scripts/privacy-data-map.synthetic.test.mjs | the inventory tripwire detects new storage signals and missing, changed, stale or inconsistent registrations | regression in the offline inventory check |
| 33 | node scripts/selftest.mjs | the checkers reject deliberate mutations and the real tree still passes | a guard that stopped guarding, or a restore that did not restore |
| 34 | node scripts/map-check.mjs | map paths, findings, rankings, matrix cells, prose numbers, audit counts, gaps and open questions all hold | the report disagreeing with its own evidence |
| 35 | node scripts/calibration.mjs --check | the synthetic calibration reproduces its published figures | the harness, split or rules changing silently |
| 36 | node scripts/eval-holdout.mjs --check | the retrospective held-out results match the pinned protocol, label and signal snapshots and frozen split IDs, including intervals and report caveats | input, split or generated report drift |
| 37 | node scripts/astrasol-modelcards.mjs | every synthetic v1 capability has a complete model card and a local evaluation summary link | a card missing or invalid, a duplicate capability, a model qualification claim or a missing summary |
| 38 | npm run test:system | the failure scenario and cross-package flows behave | a component contract breaking in composition |
| 39 | node scripts/e2e.mjs --dry-run --check | the pinned offline end-to-end steps run and the step list has not shrunk | a step renamed, removed or replaced by a trivial one |
| 40 | npm test | all registered workspace tests run offline (including system tests); explicit TODOs remain unverified | any behaviour change the tests pin |
| 41 | node scripts/serve-doc.mjs --check | every serve flag that is parsed is described, and every described flag is still parsed | a new flag without a description, a removed flag still documented, or a stale table |
| 42 | node scripts/serve.mjs --self-test | store, scheduler and server start together and /health answers | the wiring between three tested parts |
| 43 | node scripts/cli-check.mjs | the CLI contract cases pass with the expected exit codes and JSON keys | a command's contract changing |
| 44 | node scripts/commands-doc.mjs --check | every CLI command is described, and every --json command is shape-checked or says why not | a command added or removed without updating docs/commands.json |
| 45 | node scripts/routes-doc.mjs --check | the route reference matches the route table, including launchpad and market policies and evidence shapes | a stale route reference, unknown path, missing evidence shape or inconsistent route metadata |
| 46 | node scripts/openapi.mjs --check | OpenAPI and standalone client agree with typed routes and wire shapes; committed breaking changes require a matching changelog entry | missing or stale generated contract, undocumented route, or unacknowledged breaking change, or a missing configured base ref |
| 47 | node scripts/plan-check.mjs | every build-plan item marked done cites a path that exists | a done item with no path, or a path that has been renamed or removed |
| 48 | node scripts/blockers-check.mjs | every unverified claim has one blocker entry naming what would settle it, with existing evidence | a claim without a blocker, a blocker for a claim that is not unverified, or evidence that does not exist |
| 49 | node scripts/sources-check.mjs --offline | every dated appendix source is cited in the body, no URL repeats, and the generated summary matches the table | a malformed or undated source, uncited row, duplicate URL or stale count |
| 50 | node scripts/urls-check.mjs | every docs host is a bibliography host or an exception with a reason and a namedIn document that contains it | an unnamed host, an exception without a reason, or a stale exception |
| 51 | node scripts/findings-refs-check.mjs | every F-number cited anywhere in docs/, including the map itself, names a finding the map has | a reference to a deleted or renumbered finding |
| 52 | node scripts/ranks-check.mjs | both top-25 rankings have 25 rows with ranks 1..25, no gaps and no duplicates | a duplicated rank, a missing rank, or a row lost in an edit |
| 53 | node scripts/ledger-refs-check.mjs | the final ranking cites 25 existing ledger items and every status column agrees with docs/claims.json | a citation to a nonexistent ledger item, or a status that drifted from the ledger |
| 54 | node scripts/matrix-check.mjs | the capability matrix distribution recomputes from its cells, with no unknown symbol | an edited cell without the sentence, or a cell the summary does not count |
| 55 | node scripts/verify-index.mjs --check | CI delegates to the same local runner and this document describes every effective gate | CI commands diverge from the local runner entry point, an aggregate gate is duplicated, or its description drifts |
| 56 | node scripts/validator.mjs | the validator toolchain is present; a skip is reported with its reason | nothing - it exits 0, and says so in the run summary |
| 57 | node scripts/unverified.mjs --check | the five unverified claims are well formed, linked to ledger items and still blocked | a claim without a blocker, or an expired exemption |

## Order matters

Early steps fail fast and generally; later ones are specific. A build that fails at npm test has already been told that the type system, the ledgers and the map agree, and that some behaviour changed.

The 9 fast gates are timed by node scripts/gate-timings.mjs, and the other 48 CI commands are not - the slowest timed gate is usually the CLI harness. Durations are not committed, because they describe one machine.

