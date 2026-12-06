# S99 — Round-3 recon review fixes

Date: 2026-12-06

Disposition: pass — local findings remediated; independent review remains pending.

## 1. Triage (before implementation)

| Finding | Severity | Triage | Intended local correction |
| --- | --- | --- | --- |
| R3-RECON-001 | high | fix | Require independent scope-exception authorization; preserve historically assigned paths. |
| R3-RECON-002 | medium | fix | Fail closed on unclassified reachable repository modules. |
| R3-RECON-003 | medium | fix | Require cluster authorization and trusted public endpoint binding. |
| R3-RECON-004 | medium | fix | Enforce root-only endpoint admission before transport. |
| R3-RECON-005 | medium | fix | Require canonical runner permission as well as the drift opt-in. |
| R3-RECON-006 | low | fix | Bind recorded filenames, manifest and capture provenance; explicitly deny or handle legacy names. |

F13-RECON-001/002: independently reviewed in A27; no new projection finding to fix.

## 2. Gate hardening

- **R3-RECON-001:** `scripts/check-commit-scope.mjs` treats the candidate
  policy as declarations, not authorization. Independently supplied exact
  grants bind protected exceptions to a single parent; the pre-S99
  runner-accepted snapshot and exact introducing commit IDs bind the
  historical exceptions, including the named S84 reporter permission.
  A new independent runner-controlled JSON file must be external to the
  worktree; absent input grants nothing additional. A protected digest
  approval remains separately mandatory. The verifier and its runner
  environment are the trust boundary, not trailer text or candidate inputs.
  `scripts/check-commit-scope.synthetic.test.mjs`: "named reporter exception
  requires independent scope authorization" failed first (20 pass, 1 fail).
  Added controls: "historical named reporter grant remains valid only on
  its accepted commit"; "runner grants: exact parent and prompt binding (synthetic Git)"; "runner authorization manifest
  rejects malformed or duplicate scope grants"; "an independent named
  region grant still requires the exact audit and digest approval";
  "runner manifest must be an external file, with absent input granting
  nothing". The preexisting exact exception positive control receives an
  independent grant; assertion results unchanged. Real committed-history
  check passed for 71 round-3/wave-3 commits.
  No new exception is required here. For future exceptions the runner/CI
  must independently provision and retain the external manifest documented
  in [runner protocol](../runbooks/runner-commit-protocol.md); this change
  does not assert human approval or authenticate authorship.
- **R3-RECON-002:** `scripts/check-frontier-boundary.mjs` refuses
  unclassified repository-local imports/exports at the importing module
  (relative paths, file URLs, resolved aliases and unregistered directories).
  The existing three named test tooling modules are scanned under recon
  policy and directly admitted only for their owning workspace tests.
  Compiled literal module-relative URL references use the configured
  emitted location. Existing public-index and package-direction controls
  remain. In `scripts/check-frontier-boundary.synthetic.test.mjs`,
  "recon imports require a classified repository module owner" and
  "named recon test tooling: owner-only admission and checked imports" both failed before implementation (8 pass, 2 fail)
  and passed after. Whole-repository boundary check passed. No existing
  assertion changed. The static scanner is not a runtime sandbox:
  computed runtime targets, ignored/generated output and custom loaders
  still require separate review.

Both gates continue in the existing offline aggregate selftests.
No arbitrary untrusted module was executed; test inputs are inert,
synthetic policy and history fixtures. Documentation-only and status
recording steps have no executable failing-first behavior of their own.

## 3. Capture, drift and projection

**R3-RECON-003/004:** shared capture admission in
`scripts/capture-tx.mjs` and `scripts/discover-tx.mjs` accepts only the
official cluster root, optionally with a trailing slash. Exact
`BARK_MAINNET_READ=1` is required for the mainnet label in addition
to tool opt-in; the projection flag does not authorize it. Raw custom
hosts, credential paths, userinfo, query, fragment and ports are refused
before transport. `scripts/capture-tx.synthetic.test.mjs`:
"capture requires exact canonical read permission before mainnet-beta
transport" and "capture refuses unbound and non-root endpoints before
transport, without logging URL paths" failed first and now pass with
zero transport calls for denied requests. Existing two-view and redaction
controls use the pinned devnet root instead of a custom non-root URL;
the existing mainnet-shaped stub control now requires the runner flag,
retaining the two-read-only-method assertion.

**R3-RECON-005:** `scripts/program-drift.mjs` now independently requires
the canonical runner permission `BARK_MAINNET_READ=1` and the drift-specific
opt-in before mainnet inventory admission. The
zero-mainnet-call synthetic contract in
`scripts/program-drift.synthetic.test.mjs` ("mainnet requires canonical
runner read permission as well as tool opt-in") failed before the change,
then passed. It covers absent, empty, false-like and non-exact flags,
with a three-read devnet control; setting the projection-only permission
does not grant access. The existing exact-tool-opt-in and
authentication-denial tests now supply runner permission to exercise
their original branches; the missing-endpoint assertion additionally
requires both rows to remain unavailable (previously it only checked
the mainnet rows). Existing endpoint and denied-read assertions remain.
Environment and drift runbook describe the additional permission.
No live RPC call took place.

**R3-RECON-006:** direct capture, discovery, corpus reader and offline
gate (`scripts/capture-tx.mjs`, `scripts/discover-tx.mjs`,
`scripts/recorded-corpus.mjs`, `scripts/check-recorded-fixtures.mjs`)
now require consistent recorded filenames and explicit read-only capture
profiles tied to cluster and pinned source host. The profile participates
in fixture and wrapper digests. The closed schemas under `docs/fixtures/`
require it; manifest entries bind the deterministic marked filename and
record digest. The writer requires its output directory, program/signature
name and captured primary program to agree. Corpus manifests are themselves
marked `manifest.recorded.json`. Old unmarked or profile-less artifacts
are denied, not renamed or promoted; no checked-in recorded corpus exists.
The [recorded fixtures](../recorded-fixtures.md) and [corpus](../recorded-corpus.md)
guides document separate legacy archival storage and fresh authorized
recapture. No synthetic evidence is promoted by these validators.

The remaining failing-first cases in `scripts/capture-tx.synthetic.test.mjs`
and `scripts/recorded-corpus.synthetic.test.mjs` were:
- "capture binds explicit read-only capture profile and cluster to retained fixture digest";
- "direct capture and offline intake require a deterministic recorded filename";
- "recorded manifest binds the capture profile and deterministic recorded member filenames";
- "manifest-bound intake refuses unmarked legacy files".

All six new capture/corpus tests initially failed and passed after the
correction; two additional controls pass: "capture cannot publish a
recorded filename inconsistent with the observed primary program" and
"resume refuses legacy manifest names and missing profiles". Existing direct/digest/manifest filename
expectations gain the recorded marker; the malformed-name test still
uses a wrong digest, now marked, and the closed-schema tests additionally
refuse missing or mismatched profile/name. The discovery tests retain
pagination, witness and resume validation. All recorded-shaped test
inputs are synthetic, in test files and disposable directories only.

F13-RECON-001 and F13-RECON-002 were confirmed fixed for their original
synthetic contracts by A27; their independent disposition is retained.
No projection source or test altered by S99.


## 4. Findings register and scope

All six Sol-owned R3 findings, R3-RECON-001 through R3-RECON-006, are
marked `fixed (pending independent review)` with commit `self` in
[the findings catalog](../audit/R3-FINDINGS.json). The A27 review itself
and the two F13 independent confirmations are unchanged. No other review
finding is closed or reclassified. These metadata changes have no
standalone failing-first runtime test; the preceding focused regressions
are the verification evidence.

Changed source and test files are named in steps 2–3. Documentation:
`docs/frontier-boundary.md`, `docs/runbooks/runner-commit-protocol.md`,
`docs/runbooks/program-drift.md`, `docs/env.md`, `.env.example`,
`docs/recorded-fixtures.md`, `docs/recorded-corpus.md`, the three
closed recorded JSON schemas and `docs/verification.json`. Generated
verification index, attack-surface inventory, TODO register, handoff index
and frontier status refreshed via their generators; package/count and
audit register generators also ran. The privacy inventory's reviewed
footprints are refreshed from its candidate generator: policy metadata
and capture indexing changes, no new personal data store or retention
authority. No changes to frontier packages, programs, apps, protected
regions, money calculations, production profiles or dependencies.
No Git writes; the runner owns commit and post-commit check.

## 5. Residual observations

No local offline acceptance regression remains failing. The independent
verifier/runner authorization and static-analysis boundaries above remain
trust requirements, not qualification evidence. No actual provider
observations or deployment qualification were attempted. Human G6 review,
owner decisions (including N1, Q03 and N6) and G11 release authorization
remain outstanding as recorded in A27; S99 does not address or change them.
No newly blocked or decision-needed S99 sub-item.

Assumptions-invoked: none

## Verification

Baseline from A27 and the pre-change focused script tests. Counts are
registered / pass / TODO / fail (system tests also included in workspace).

| Suite | Before | After |
| --- | --- | --- |
| Workspace | 3958 / 3824 / 134 / 0 | 3958 / 3824 / 134 / 0 |
| System | 76 / 76 / 0 / 0 | 76 / 76 / 0 / 0 |
| Commit scope script | 20 / 20 / 0 / 0 | 26 / 26 / 0 / 0 |
| Frontier boundary script | 8 / 8 / 0 / 0 | 10 / 10 / 0 / 0 |
| Recorded fixture script group | 47 / 43 / 4 / 0 | 55 / 51 / 4 / 0 |
| Program drift script | 27 / 26 / 1 / 0 | 28 / 27 / 1 / 0 |

Runner command (base already fetched):

```sh
npm ci && npm run build && npm run typecheck && npm test && npm run test:system && node scripts/e2e.mjs && npm run check
```

Install, build, typecheck, workspace tests, system tests and offline E2E
(19/19) passed on Node 22.23.5, without skips or cancellations.
The first aggregate run stopped at the secret scan on prose/test-title
false positives. Shortened three test titles and their handoff references;
no assertion, secret-scan rule or allowlist changed. The second run passed the secret scan and stopped at the selftest URL
inventory: public-root documentation lacked a slash before Markdown
delimiters. Clarified the public-root examples; URL checking is unchanged.

Final full command: exit 0 (Node 22.23.5). All 64 aggregate gates passed,
including their repeated workspace/system runs, recorded-fixture gate
(zero retained observations), scope/boundary selftests, protected-region
and secret-scan checks, and OpenAPI compatibility (169 routes).
