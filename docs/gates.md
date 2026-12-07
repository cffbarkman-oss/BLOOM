# Repository gate mutation evidence

Generated from the aggregate manifest, verification metadata and S127 synthetic case catalogue by
`node scripts/gate-mutations.mjs --write-docs`. Do not edit this table by hand.

These are repository checks, not the independent frontier release gates G1–G11.
A successful clean command followed by a case-specific rejection in a fresh disposable copy
provides one negative control; it does not prove completeness, authorization, or production readiness.
The validator preflight is deliberately advisory and must not be reported as a failing gate.

After `npm ci && npm run build`, run the full offline suite:

```sh
BARK_GATE_MUTATIONS=1 node scripts/gate-mutations.mjs
```

The full suite is opt-in because it runs every clean and mutated command, including the unit and system suites.
The default `npm test` subset runs `lockfile integrity`, `counts`, `frontier TODO registry` plus manifest, guide and verdict assertions.
Each case runs the real gate unless a narrower evidence path is explicitly identified.
Selftest-group mutations verify assertion-failure propagation, not a second independent audit of every assertion.
The runner distinguishes caught, missed, infrastructure errors and advisory evidence; a miss/error exits nonzero.
It uses copied files and read-only Git history, strips live/extended options, and removes the copy in a finally block.
No planted violation is written into the working checkout; expected diagnostics are matched, not just exit status.
See the S127 [handoff](handoff/wave4-127-gate-mutation-tests.md) for the measured full-suite results.

| Gate | What the gate checks | Synthetic planted violation | Required mutation evidence |
| --- | --- | --- | --- |
| test-reporter-pinned | literal Node test argument lists, shell commands and root npm entry points explicitly choose a reporter | rejects a literal Node invocation without a reporter | Nonzero exit; actual gate command |
| test-reporter-pinned selftests | synthetic reporter lint regression cases and root Node engine and runner-version metadata satisfy the portability contract | propagates a planted assertion failure in scripts/test-reporter-pinned.test.mjs | Nonzero exit; actual gate command |
| lockfile integrity | the same lockfile validation passes in the local aggregate and after CI installation | rejects lockfile and manifest identity mismatch | Nonzero exit; actual gate command |
| frontier-boundary | tracked and prospective package sources respect the recon-to-frontier/app prohibition and frontier-to-recon public index boundary | rejects a recon-to-frontier implementation import (source only) | Nonzero exit; actual gate command |
| frontier gates | Frontier assumption calls name registered records and environment reads respect the key boundary. | rejects a duplicate assumption in the registry | Nonzero exit; actual gate command |
| recon-decisions | the packaged recon decision data exactly matches the canonical owner register | rejects stale packaged owner-decision bytes | Nonzero exit; actual gate command |
| recon-fence-sites | the generated owner-decision fence inventory matches statically resolved package, app and script call sites, with test-only calls separated | rejects a stale fence-site register | Nonzero exit; actual gate command |
| recon-fence-sites selftests | synthetic direct, alias, namespace and reexport calls are inventoried, unrelated references excluded, and stale inventory rejected | propagates a planted assertion failure in scripts/recon-fence-sites.synthetic.test.mjs | Nonzero exit; actual gate command |
| compliance-sites | all OpenAPI routes tagged effectful or publication map to explicit recon Q05 hook calls, including the search audience delegate; generated call-site inventory is current | rejects a stale compliance-site register | Nonzero exit; actual gate command |
| compliance-sites selftests | fixture route coverage and alias identity are checked, shadowed or misplaced hooks rejected, stale documentation and missing routes rejected | propagates a planted assertion failure in scripts/compliance-sites.synthetic.test.mjs | Nonzero exit; actual gate command |
| commit scope | wave3 commits preserve the historical protections; round-3 commits respect role-specific scope, independently authorized exact exceptions and commit-bound protected approvals against every parent; runner skip commits add only the matching validated skip record | rejects a prospective scope exception lacking independent authorization | Nonzero exit; actual gate command |
| frontier boundary selftests | synthetic package trees, commit histories and trailer/approval cases pin permitted and prohibited scope changes without external calls | propagates a planted assertion failure in scripts/check-frontier-boundary.synthetic.test.mjs | Nonzero exit; actual gate command |
| runtime dependencies | root and recon have no external runtime dependency or reverse implementation dependency; isolated frontier/app closure is subject to the licence gate | rejects a recon runtime dependency despite matching lock metadata | Nonzero exit; actual gate command |
| licences and notices | installed and workspace package licences are allowlisted and vendored interfaces have provenance notices | rejects a disallowed root licence even when manifest agrees with lockfile | Nonzero exit; actual gate command |
| SBOM | a local CycloneDX software bill of materials can be generated from the workspace and lockfile | rejects a dangling dependency edge after lock shape checks | Nonzero exit; actual gate command |
| secret scan | the tree and committed branch history pass the offline secret-shape scan with scoped synthetic exceptions | rejects a repeated zero-symbol lexical marker; no key material | Nonzero exit; actual gate command |
| forbidden sources | the source tree has no detected excluded-provider source markers outside documented references | rejects a synthetic provenance marker without any forbidden source content | Nonzero exit; actual gate command |
| supply chain selftests | supply-chain gate regression cases detect synthetic invalid metadata, provenance, sources and secret-shaped inputs | propagates a planted assertion failure in scripts/supply-chain.test.mjs | Nonzero exit; actual gate command |
| recorded fixtures | recorded fixtures and devnet program corpora conform to closed schemas, paths, discriminator witnesses, manifest membership and counts, integrity digests and secret-shape checks; aggregate devnet file bytes are strictly below 50 MB | rejects a synthetic-only file placed in a recorded corpus | Nonzero exit; actual gate command |
| recorded fixture selftests | opt-in capture and paginated devnet discovery, discriminator catalog, resume behavior and offline corpus gates are exercised with synthetic RPC replies and invalid fixtures | propagates a planted assertion failure in scripts/capture-tx.synthetic.test.mjs | Nonzero exit; actual gate command |
| observability SLO selftests | synthetic SLO compiler fixtures match emitted metric, route and view registries; deterministic rule and panel rendering, runbook coverage and drift detection are exercised in temporary test directories only; operational artifacts are blocked by scope | propagates a planted assertion failure in scripts/slo.synthetic.test.mjs | Nonzero exit; actual gate command |
| program drift selftests | synthetic account observations exercise opt-in read-only program monitoring, loader and IDL validation, pinned comparisons and unavailable-state reporting | propagates a planted assertion failure in scripts/program-drift.synthetic.test.mjs | Nonzero exit; actual gate command |
| perf-budgets selftests | synthetic workload dispatch, calibration, coverage, comparison and report-only versus enforced behavior are checked offline without timing thresholds | propagates a planted assertion failure in scripts/perf-budgets.synthetic.test.mjs | Nonzero exit; actual gate command |
| perf-budgets | three complete calibrated local synthetic reports cover the benchmark inventory with 30% headroom; CI also measures the inventory and writes the advisory report artifact | rejects a synthetic budget missing a required measurement-size row | Nonzero exit; actual gate command |
| claims | every ledger status cites a test that exists, with the quoted name | rejects a built claim citing a nonexistent registered test | Nonzero exit; actual gate command |
| index | the package index includes current purposes, public API, registered frontier markers, manifest dependencies and source test counts; README and prose counts agree | Stale generated package index | Nonzero exit; actual gate command |
| package READMEs | every package has a substantive README at its root or a companion outside a sealed whole-package path | Remove a workspace's required Public API heading | Nonzero exit; actual gate command |
| i18n catalogues | Both catalogues contain exactly the literal runtime message IDs, matching placeholder contracts and the Swedish draft marker. | Source uses a synthetic missing message ID | Nonzero exit; actual gate command |
| i18n catalogue selftests | Catalogue inventory recognizes static runtime calls and rejects hidden or dynamic message IDs. | Source uses a synthetic missing message ID; actual-inventory selftest fails | Nonzero exit; actual gate command |
| counts | the prose counts in README, architecture, project state and research map are generated from repository data without writes | Wrong README test count | Nonzero exit; actual gate command |
| frontier TODO registry | every frontier marker names a known FRONTIER-WORK item and the generated source-location registry is current | Unregistered canonical frontier marker in synthetic source | Nonzero exit; actual gate command |
| test TODO registry | TODO test declarations have registered blocker references and responsible owners, and their generated inventory is current | Synthetic TODO declaration lacks registered reference | Nonzero exit; actual gate command |
| test hygiene selftests | synthetic TODO inventory and shuffled-suite outcome detector regressions are exercised offline without repeated workspace runs | Planted failing test assertion in the hygiene selftest group | Nonzero exit; actual gate command |
| handoff index | the wave and hardening handoff index matches recorded prompt metadata, test counts, known STOP notes and skip attempts | Stale generated handoff index | Nonzero exit; actual gate command |
| frontier-status | the frontier status register and skip-runs table match available HEAD history, handoffs, skip records, STOP classes, decision blockers and assumption evidence without consulting runner logs | Stale generated frontier status table | Nonzero exit; actual gate command |
| skip record selftests | offline synthetic runner evidence is redacted before retention and skip-record shape and provenance reject unsafe or contradictory input | Planted failing test assertion in the skip-record selftest group | Nonzero exit; actual gate command |
| frontier status selftests | synthetic commit history and handoffs exercise result precedence, blocker and assumption extraction, and failure on invalid or drifting evidence | Planted failing test assertion in frontier-status selftests | Nonzero exit; actual gate command |
| workspace graph | the generated graph reflects workspace dependency declarations, including dependency scopes | Stale generated workspace graph block | Nonzero exit; actual gate command |
| protected-regions | every money-moving citation has a uniquely resolved protected source region and individual package/app/crate scopes retain their original baseline digests unless a commit-bound pending-review exception is recorded | Unapproved whitespace edit in protected whole-package path | Nonzero exit; actual gate command |
| audit-status | the audit catalog and unresolved inventory match the status tables and recorded Git commits | Stale generated open audit register | Nonzero exit; actual gate command |
| R3 audit status | the unresolved round-3 and F13 findings summary matches the recorded status and model-review evidence | Stale generated round-three audit register | Nonzero exit; actual gate command |
| audit-regressions | each locally fixed or partial audit ID has named compiled regression tests which run and pass without a TODO or skip | Remove existing mapped regression evidence for a fixed/partial finding | Nonzero exit; actual gate command |
| audit regression selftests | the regression map checker rejects incomplete and invalid test evidence using synthetic test fixtures | Planted failing test assertion in the audit regression selftest group | Nonzero exit; actual gate command |
| project docs | the state document lists the recorded open audit residuals and money-moving deferrals; frontier references are portable and superseded snapshots are marked | Stale generated audit inventory inside current project state | Nonzero exit; actual gate command |
| documentation selftests | documentation generator regression cases exercise the derivations and reject stale or malformed inputs; synthetic region fixtures verify scoped integrity checks and pending-review records; synthetic route/environment drift and extraction checks pin the review inventory gate | Planted failing test assertion in the documentation selftest group | Nonzero exit; actual gate command |
| SQL migrations | legacy and parity reference SQL names are sequential and unique; tables have primary keys, exact base units and declared parity mutation policies; append-only protection clauses exist and literal repository SQL has no mutation paths | Missing required table policy on synthetic-copy alert delivery SQL | Nonzero exit; actual gate command |
| sql-lint selftests | the package SQL reference inventory contains the pinned paths and tables; synthetic candidates exercise the standalone SQL convention lint | Planted failing test assertion in the SQL lint selftest group | Nonzero exit; actual gate command |
| privacy data map | storage evidence in workspace source and SQL matches the reviewed data map and synthetic runtime inventory; every group has a validated retention placeholder or explicit Q05 deferral in the synthetic test fixture (not an operational policy) | Unregistered synthetic in-memory storage evidence | Nonzero exit; actual gate command |
| privacy map selftests | the inventory tripwire detects new storage signals and missing, changed, stale or inconsistent registrations; retention coverage cases reject missing, extra and duplicate policies or inappropriate purge placeholders | Planted failing test assertion in the privacy selftest group | Nonzero exit; actual gate command |
| selftest | the checkers reject deliberate mutations and the real tree still passes | Wrong README count so selftest's clean-tree prerequisite fails | Nonzero exit; actual gate command |
| map | map paths, findings, rankings, matrix cells, prose numbers, audit counts, gaps and open questions all hold | Cite an absent repository path in the research map. | Nonzero exit; actual gate command |
| calibration | the synthetic calibration reproduces its published figures | Change a frozen calibration golden threshold. | Nonzero exit; actual gate command |
| held-out evaluation | the retrospective held-out results match the pinned protocol, label and signal snapshots and frozen split IDs, including intervals and report caveats | Drift the frozen split artifact without changing its underlying observations. | Nonzero exit; actual gate command |
| AstraSol model cards | every synthetic v1 capability has a complete model card and a local evaluation summary link | Remove required disclosure of a synthetic model card. | Nonzero exit; actual gate command |
| system tests | the failure scenario and cross-package flows behave | Plant a failing assertion in the compiled integration suite. | Nonzero exit; actual gate command |
| e2e dry run | the pinned offline end-to-end steps run and the step list has not shrunk | Remove one named step from the frozen offline harness manifest. | Nonzero exit; actual gate command |
| unit tests | all registered workspace tests run offline (including system tests and the default synthetic gate mutation controls); explicit TODOs remain unverified | Plant a failing assertion in a compiled unit suite. | Nonzero exit; actual gate command |
| serve doc | every serve flag that is parsed is described, and every described flag is still parsed | Remove a documented serve flag from the metadata. | Nonzero exit; actual gate command |
| serve self test | store, scheduler and server start together and /health answers | Make an offline localhost health response report unavailable status. | Nonzero exit; actual gate command |
| cli | the CLI contract cases pass with the expected exit codes and JSON keys | Make the compiled CLI help omit the expected usage heading. | Nonzero exit; actual gate command |
| commands doc | every CLI command is described, and every --json command is shape-checked or says why not | Drift the generated command reference. | Nonzero exit; actual gate command |
| review attack surface | the F13 review inventory matches the compiled route registry, statically discovered environment names and source surface index | Drift the generated review-surface inventory. | Nonzero exit; actual gate command |
| routes doc | the route reference matches the route table, including launchpad and market policies and evidence shapes | Drift the generated route reference. | Nonzero exit; actual gate command |
| OpenAPI contract | OpenAPI and standalone client agree with typed routes and wire shapes; committed breaking changes require a matching changelog entry | Add an unreviewed required query parameter to the read-only health contract and regenerate both artifacts. | Nonzero exit; actual gate command |
| api-client-drift | the standalone client source exactly matches deterministic generation from the checked-in OpenAPI document | Drift the generated client artifact. | Nonzero exit; actual gate command |
| api-client-drift selftests | offline generation covers the declared read operation methods and refuses drift | Plant a failing assertion in the client generator selftest suite. | Nonzero exit; actual gate command |
| api-docs | the Markdown API reference accurately regenerates from the checked OpenAPI contract and synthetic contract-test examples | Drift the generated API reference. | Nonzero exit; actual gate command |
| api-changelog | the comparator-generated API change inventory matches the local base and current OpenAPI contracts | Edit text within an autogenerated contract comparison. | Nonzero exit; actual gate command |
| api-docs selftests | offline synthetic regressions cover reference generation, availability labels, compatibility classification, drift rejection and gate registration | Plant a failing assertion in the API-docs generator selftest suite. | Nonzero exit; actual gate command |
| plan | every build-plan item marked done cites a path that exists | Add a done item without an evidence path. | Nonzero exit; actual gate command |
| blockers | every unverified claim has one blocker entry naming what would settle it, with existing evidence | Remove one unverified claim's matching blocker entry. | Nonzero exit; actual gate command |
| sources | every dated appendix source is cited in the body, no URL repeats, and the generated summary matches the table | Duplicate a source appendix row (offline only). | Nonzero exit; actual gate command |
| urls | every docs host is a bibliography host or an exception with a reason and a namedIn document that contains it | Introduce an unallowlisted documentation host (reserved invalid domain). | Nonzero exit; actual gate command |
| findings refs | every F-number cited anywhere in docs/, including the map itself, names a finding the map has | Cite a finding number not present in the research map. | Nonzero exit; actual gate command |
| ranks | both top-25 rankings have 25 rows with ranks 1..25, no gaps and no duplicates | Give a ranked row a duplicate position. | Nonzero exit; actual gate command |
| ledger refs | the final ranking cites 25 existing ledger items and every status column agrees with docs/claims.json | Change one final ranking row to refer to an absent ledger item. | Nonzero exit; actual gate command |
| matrix | the capability matrix distribution recomputes from its cells, with no unknown symbol | Change the claimed capability-matrix cell count. | Nonzero exit; actual gate command |
| verification index | CI delegates to the same local runner and this document describes every effective gate | Drift the generated verification index. | Nonzero exit; actual gate command |
| validator | the validator toolchain is present; a skip is reported with its reason | Hide the validator toolchain with an empty synthetic home and PATH. | Advisory (exit 0); The preflight intentionally exits zero when unavailable; an explicit SKIPPED warning, not failure, is the advertised behavior. |
| unverified | the five unverified claims are well formed, linked to ledger items and still blocked | Remove one unverified claim's blocker text. | Nonzero exit; actual gate command |
