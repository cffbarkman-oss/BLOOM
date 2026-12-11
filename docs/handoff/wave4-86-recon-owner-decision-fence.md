# Wave 4 prompt 86 — Recon owner-decision fence

Date: 2026-12-05

Disposition: pass — the shared recon fence denies all unanswered decisions in every profile, validates packaged decision evidence, and has a deterministic call-site register; no protected call sites were installed.

## Steps and regression evidence

| Step | Files and result | Test evidence |
| --- | --- | --- |
| 1. Shared owner-decision fence | `packages/frontier/src/decision.ts`, `src/index.ts`, `src/gate.ts` (under the same package); root `package.json`, `scripts/recon-decisions.mjs`. Public synchronous `requireOwnerDecision(question, site, expectedDecisionId?)`; copy canonical register to the built package, fail closed for missing or malformed evidence. | “the shared recon owner-decision fence is exported from the public index”; “answered metadata without the expected decision id or independent release cannot authorize effects”; the isolated artifact test below. The export assertion failed first on the original compiled entry (undefined, expected function). |
| 2. N questions | `packages/frontier/src/index.ts`, `docs/frontier/decisions.json`, `scripts/frontier-gates.mjs`, generated assumptions register. Separate `OwnerQuestionN` union extends the accepted question IDs at the fence alongside the unchanged Q-only `FrontierQuestion`; all nine new entries are unanswered with null provenance. | Expanded “owner decision registry contains all seventeen unresolved Q questions and nine owner N questions with unknown provenance” (`packages/frontier/test/gate.test.ts`); the complete Q+N ID assertion failed first against the original seventeen-row register. |
| 3. Offline tests and strict schema | `packages/frontier/test/decision.synthetic.test.ts`. All 26 IDs deny, including a supplied expected ID. Retain existing shared error identity/name and F-item diagnostics; question-only errors carry the actual question/site and no fabricated F-item. No environment/profile injection. | Eight new cases listed below; public-export and complete-question assertions failed first. Strict schema, unknown, profile, artifact and answered-metadata cases exercise the new API, with no old evaluator to call. |
| 4. Call-site register | `scripts/recon-fence-sites.mjs`, `scripts/recon-fence-sites.synthetic.test.mjs`, `docs/frontier/recon-fences.md`, `scripts/check-all.mjs`, `docs/verification.json` and generated index. | Three new script tests listed below. Preimplementation selftest failed to import the absent gate; subsequent tests check real call identity, stale content and deterministic rendering. |
| 5. Document, no protected wiring | `packages/frontier/README.md`, `docs/frontier-boundary.md`. A06c/A07c own the audited runtime integrations. | Documentation and a negative scope constraint have no failing-first runtime assertion. The generated register shows zero runtime calls; boundary and protected-region gates remain unchanged, and no protected source changed. |

Package test file `packages/frontier/test/decision.synthetic.test.ts`:

- the shared recon owner-decision fence is exported from the public index
- every Q and N decision throws the shared pending error with question and site
- unregistered question inputs remain pending at runtime
- no profile selection or frontier flags release an unanswered recon decision
- the packaged decision register exactly matches the checked-in register and complete schema
- isolated packaged copy denies missing, malformed, unanswered and recorded-answer registers
- decision register validation rejects missing, duplicated, unknown, and malformed rows
- answered metadata without the expected decision id or independent release cannot authorize effects

Gate selftests (`scripts/recon-fence-sites.synthetic.test.mjs`):

- recon fence inventory finds actual calls, including aliases, qualified calls and reexports
- recon fence inventory distinguishes test calls and unknown positional arguments
- recon fence register is deterministic, detects stale content and exposes zero runtime call sites

The first two full attempts reported one workspace failure each; the
captured second attempt identified the existing composition seam pin
(`composition pins every participating workspace contract version`): folding N
into the legacy exported Q-only alias changed the inferred frontier assumption
declaration, failing its exact SHA-256 assertion. The fence, record and error
types now use `FrontierQuestion | OwnerQuestionN` explicitly, preserving the
original Q-only alias and its emitted seam byte-for-byte. No protected code
or pinned expectation was changed.

The only existing test expectation extended is the explicitly requested
question coverage: the old exact seventeen-row Q01–Q17 unanswered/null
source/null date equality now requires those exact same Q rows followed
by N1–N9, also unanswered/null source/null date. All previous assertions
are retained at least as strictly; no test was removed, skipped or weakened.
The existing `isAnswered` status-only test still accepts the legacy
metadata type but the parsed register requires an explicit decision ID
for any future answered row.

## Denial contract and ownership

The root build copies the canonical checked-in JSON into
`packages/frontier/dist/src/decisions.json`; `recon-decisions --check`
compares the exact bytes. No runtime cwd/ancestor lookup or environment
override. The schema rejects unknown or duplicate questions, missing rows,
unexpected fields, guessed provenance, invalid calendar dates and missing
or duplicate answered decision IDs. A missing or mismatched expected ID
denies even when metadata claims answered. Matching an ID is necessary
but not sufficient: G6 is open and the fence still throws, including in
test, until independent review and explicit implementation authorization.
No answer content is interpreted by recon. N8/N9 are owner questions
only and are not acted upon. No assumptions invoked, no candidate chosen.

The source-only register uses TypeScript declaration identity to resolve
static imports, aliases, namespace access and reexports. The scanner
covers tracked and prospective package/app/script TS/JS source and
separates tests. Computed argument values are unknown. Dynamically
resolved/erased identities and code strings are outside static analysis;
review indirect calls separately. It does not execute source or establish
authorization. New offline gates and selftests use the aggregate check.

No AUD, F or G IDs closed. AUD-041/042 and AUD-050 remain open at the
existing protected code sites for A06c and A07c respectively; Q14 and Q03
remain unanswered. The API is delivered independently of these future
integrations. All 26 owner questions remain pending; no step of S86
requires an answer. No chain calls, devnet transaction evidence, keys,
funds, signing, sending, real data or money arithmetic involved. Tests
and copied-artifact mutations are offline and synthetic, not qualification
evidence. Code written and tests passing are not independent review or
production readiness.

## Verification

Baseline workspace/system counts from S85 (head 2692bae); focused package
baseline from original compiled tests. Selftests are separate from the
workspace runtime suite.

| Suite | Before registered / pass / TODO / fail | After registered / pass / TODO / fail |
| --- | --- | --- |
| Workspace runtime | 3,860 / 3,725 / 135 / 0 | 3,868 / 3,733 / 135 / 0 |
| System (included in workspace) | 76 / 76 / 0 / 0 | 76 / 76 / 0 / 0 |
| @bark/frontier | 6 / 5 / 1 / 0 | 14 / 13 / 1 / 0 |
| Recon fence register selftests | 0 / 0 / 0 / 0 | 3 / 3 / 0 / 0 |

After: 3868 registered, 3733 pass, 135 TODO, zero failures.

Focused package suite and register selftests pass. The corrected full
precommit check exited 0 on Node v22.23.5: clean install, build,
typecheck, both suites, 19/19 offline E2E steps and all 63 aggregate
gates passed. No skipped or cancelled tests in either suite.

Full precommit check:

```sh
npm ci && npm run build && npm run typecheck && npm test && npm run test:system && node scripts/e2e.mjs && npm run check
```

Item checks (offline):

```sh
node --test --test-reporter=tap packages/frontier/dist/test/*.test.js
node --test --test-reporter=tap scripts/recon-fence-sites.synthetic.test.mjs
node scripts/recon-decisions.mjs --check
node scripts/recon-fence-sites.mjs --check
```

Package index, counts, verification index, review-surface inventory,
assumptions, handoff index and frontier status regenerated through their
scripts; new source-only schema and build/inventory evidence reviewed
as nonstore in the privacy map. Frontier TODOs remain unchanged. Runner
owns the commit and independent postcommit verification.
