# Wave 4 — 142: Independent A31–A33 review (G7a-r4)

Date: 2026-12-07 (Stockholm). Starting HEAD `981c6e8`,
lane A `frontier/round4-sol-2026-12`, clean at entry.
GPT-6.2 Sol reviewing GPT-6.2 Astra code; introducing change `self`
(pending runner commit).

Disposition: pass-with-limitations — bounded model review corroborates the observed positions, evidence pack and lane separation; full research-brief review, portable populated-manifest test coverage, permitted native corpus and external qualification remain outstanding.

Gate: G7a-r4 — pending external reviewer. No gate approved.

## Steps and files

1. A31: independent offline tabulator/fixture join matched 36
   observations (18 positions in one distinct buy and one sell).
   No observed-inferred roles; two more distinct examples per
   direction needed before role inference even starts. Counterexamples
   and planner refusals checked. No planner change.
2. A32: independently verified pinned MIT archive evidence and all
   80 report rows against 318 existing held records. 711 occurrences:
   353 match both declarations, 358 neither; 70 named instructions
   unobserved. Source review of BR-016 still blocked; no evidence of
   forbidden program source in reviewed materials. No new source
   access or deployment binding.
3. A33: examined lane, provenance and profile boundaries; existing
   safe refusal tests pass. Both unchanged report entry points
   retain separate synthetic and recorded outputs with full native
   deficits. All 423 held observations independently checked via
   validator and both aggregate outputs; each path has zero admitted
   native cases and pairs. No evasive metadata or bypass experiment
   used. The full populated-manifest comparison passed manually;
   portable automated coverage remains missing.
4. S101 correction: zero **admitted in-tree** general corpus files,
   not zero captured observations. 423 are temporarily held outside
   Git; reviewed only in place, aggregate output, no new raw material
   retained. Native F2, F6 and F15 claims remain untested. See
   [review report](../audit/R4-REVIEW-G7a-r4.md) for methods,
   commands, results, findings and remaining sign-offs.

Files: the review report; `docs/audit/R4-FINDINGS.json`
(one open low coverage finding); `docs/audit/R4-RESOLUTIONS-SOL.json`
(four scoped open verdict rows); non-executed
`docs/audit/r4-repros/R4-G7a-r4-001.recorded.repro.md`;
this handoff and generated registers. No reviewed source or
existing planner/test changed. The existing S141 report-only
evidence checker and staged register consistency test were adjusted
solely for the appended rows (see below). No runtime package,
dependency, funds, keys, RPC reads, native transaction or signing.
All data labelled recorded or synthetic as appropriate.

## Blocked items and removal evidence

blocked: A31 role inference — need at least three distinct finalized buys and sells each, more independent pool/user variation, historical ownership, permitted derivations and deployment-specific privileges/effects. Planners remain disabled.

blocked: A32 BR-2026-12-01-016 source review — provide the complete owner-authorized brief and permitted licence/source conclusions; the checked MIT artifacts do not substitute for the missing text.

blocked: portable populated-manifest report regression — R4-G7a-r4-001 needs independently reviewed, non-qualifying test evidence so the in-place temporary-hold agreement is reproducible without restricted data. The reviewer leaves reviewed code read-only.

blocked: adversarial qualification-bypass trials and execution-level vulnerability reproductions — reviewed supported recorded inputs, existing refusal assertions and documented non-executed coverage specification instead. Evidence must come from independent safe diagnostic/contract tests, not from attempt to evade admission.

blocked: native F2/F6/F15 qualification and durable corpus admission — require permission-reviewed artifact, independent same-execution pinned historical pre/config/fee/intent and post-state plus attributable per-asset outcomes, full §5a partitions/modes/reset coverage, and timestamped bound quote/outcome pairs and independent F15 held-out evidence. No devnet sign/send or funding; evidence needing SOL is unavailable. Synthetic, recorded third-party and simulation data remain non-qualifying.

blocked: pending external reviewer — N5/N7 require independent reproduction, another model family and named qualified human ABI/authority/fund-moving/recovery review. Counsel's permission and licence/eligibility matrix approval remain held. Separate Charlie approvals for release, fee sheet, custody, mainnet execution, procurement and payments remain held. No approval inferred from this review.

IDs closed: none. IDs left open: R4-G7a-r4-001 (Astra); R3-G7a-001,
002, 003 (unchanged S141 verdict), 004 and R3-G11-009.
R4-ORACLE-001/002 remain open; no arithmetic verdict overwritten.
G7a-r4 and related critical gates stay pending external reviewer.

## Existing assertion change (register-only, not reviewed code)

The S141 report-only checker previously compared *all* R4 finding
IDs to the exact ten oracle report IDs. With an independent review
finding appended, it now compares the oracle namespace only to
the same exact list, preserving all ten evidence assertions. The
existing staged register consistency test previously expected exactly
five resolution IDs, all open and synthetic. It now requires exactly
those same five in their original order plus the four review IDs,
all open; the original five must still be synthetic, while the
new recorded-evidence reviews are explicitly non-synthetic with the
bounded verdict, self commit and report reference. The same test
requires global finding ID uniqueness and the exact additional
Astra-owned open coverage finding with a non-executed Markdown
specification. Thus the prior exact oracle assertions are retained
and the new rows are explicitly checked; no existing refusal,
planner or qualification assertion is changed. No new reproduction
is compiled or executed. No new test case or gate registered.

## Verification

Baseline S141; docs-only review plus direct register-assertion
extension, no changes in number of test cases.

| Suite | Before registered / pass / TODO / fail | After |
| --- | --- | --- |
| Workspace runtime | 4581 / 4440 / 141 / 0 | 4581 / 4440 / 141 / 0 |
| System (included in workspace) | 82 / 82 / 0 / 0 | 82 / 82 / 0 / 0 |
| Offline E2E steps | 19/19 | 19/19 |
| Aggregate gates | 73/73 | 73/73 |

Focused build and review tests: 52/52, no failures, TODO or skips.
All evidence commands are in the review report. Runner command (no
fetch per read-only Git override):

```sh
npm ci && npm run build && npm run typecheck && npm test && npm run test:system && node scripts/e2e.mjs && npm run check
```

**Full exact command: exit 0** on Node 22.23.5. Install, build and
typecheck passed. Workspace: 4,581 registered, 4,440 pass, 141 TODO,
zero fail, skip or cancellation. System: 82/82; offline E2E: 19/19.
All 73 aggregate gates passed, including the repeated workspace and
system suites. The runner owns the commit and post-commit check.
