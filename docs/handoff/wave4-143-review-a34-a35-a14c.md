# Wave 4 — 143: Independent A34, A35, A14c review (G7b-r4)

Date: 2026-12-07 (Stockholm). Starting HEAD `3cb1460`, clean at
entry, lane A `frontier/round4-sol-2026-12`. Reviewer GPT-6.2 Sol,
author GPT-6.2 Astra; introducing change `self` (pending runner commit).

Disposition: pass-with-limitations — bounded static and retained synthetic evidence review and independent binary rebuild completed; runtime replay, authoritative custody/funding/recovery evidence, complete provenance and external qualification remain outstanding.

Gate: G7b-r4 — pending external reviewer. G7 and G8 also pending
external reviewer; no gate approved.

## Steps and files

1. A14c: read all settlement instructions, common account decoding,
   paired controller CPI and destination port. Checked seal, deposit,
   claim and replay controls and lack of admin debit path. Independent
   conservation check agrees across eight retained bank rows: 10
   fixture fee units, 6 paid and 4 remaining; 100 protected principal.
   Five author-recorded instruction-error observations. Canonical
   PDA policy needs explicit reviewed enforcement; no misuse demonstrated.
2. A35: two independent clean standalone controller builds compare
   byte-for-byte and match the historical ELF digest. Two independent
   clean paired builds also compare byte-for-byte and match both
   distinct pinned outputs. The historical source hash matches
   historical Git content, not today's header/conditional variant.
   Reviewed verifier and authority graph; need complete paired
   source, deployment and authority inventory.
3. A34: offline normalization of existing external capture (no public
   locators copied) matches all ten retained signature digests and
   normalized in-tree summary. Four instruction-error observations,
   eleven restart/dispatch observations. Curve explicitly
   simulated-curve; synthetic=true, localnet/test, partial. Explicit
   denial-finality and portable rollback evidence incomplete;
   single surviving relay is not durable process/host recovery.
4. Localnet harness: read repo-built custom-program path rules,
   paired build handling, signer closure, cleanup and genesis
   safeguards. Cached validator hash agrees. No validator started:
   opt-in suite signs/sends and runs adversarial cases; no runtime
   replay claimed. Validator-infrastructure temporary retention and
   complete session-wide provenance remain distinct open issues.

Files: [review report](../audit/R4-REVIEW-G7b-r4.md),
`docs/audit/R4-FINDINGS.json` (three new Astra-owned open findings),
`docs/audit/R4-RESOLUTIONS-SOL.json` (seven verdict rows, all open),
three non-executed Markdown evidence/acceptance notes under
`docs/audit/r4-repros/`, this handoff, generated registers and the
docs-only staged register assertion update below. No reviewed source
edited, no runtime package changes, no new runtime dependency, funds,
keys, RPC reads, sign/send, native execution or new test registered.
No gate to register after rebase.

## Blocked items and removal evidence

blocked: transaction replay and execution-level vulnerability reproductions — the opt-in localnet suite signs/sends and includes adversarial execution; reviewed the pre-existing traces and source checks instead, with non-executed defensive acceptance notes. A separately authorized qualified reviewer must provide independently observed exact-binary runtime refusal, rollback, replay, boundary and cleanup evidence. No devnet SOL or signing; no native qualification inferred.

blocked: canonical PDA policy — R4-G7b-r4-001 needs independently reviewed canonical derivation enforcement or explicitly reviewed equivalent immutable identity policy, covering the exact paired programs and existing fail-closed authority boundaries.

blocked: A34 portable finalized refusal/rollback evidence — R4-G7b-r4-002 needs explicit finality and independently authenticated coherent scoped account proof; full external signature-bearing evidence remains temporary and unadmitted (needs per-line human allowlist approval). No allowlist edited.

blocked: paired source, exact deployment and authority manifest — R4-G7b-r4-003 needs complete current source/tool/runtime provenance and separate deployed-payload and transitive authority evidence for both paired executables; R3-G7b-003 also requires session-wide admitted program/effect provenance.

blocked: native custody and earned-fee funding — R3-G7b-002 and R3-G8-003 need independently sourced native F2/F4/F5/F6/F7/F8/F9/F10 finalized two-asset all-prefix history, immutable pre-deposit protection, attributable provider fees and disjoint backing, approved authorization/rights and delivery evidence. N4 selects immutable per funded launch and 11/89; Option 3 primary, Option 2 dormant. Fee sheet unapproved.

blocked: durable recovery and per-prefix post-effect rights — R3-G7b-004/005 need selected durable store (Q08 has not selected a database), persistent relay/exposure fencing, multi-writer/process-loss and consumer evidence, complete independently authenticated F4/F7/F10 rights history. Unknown outcome remains fenced.

blocked: infrastructure ephemeral-key retention — R3-G7b-006 needs scope-specific key inventory, diagnostic restrictions, isolation and abnormal-exit recovery/cleanup assurance, not just app closure and normal teardown.

blocked: pending external reviewer — N7 requires another model family and named qualified humans for fund-moving, authority and recovery; N5 named human sign-off plus independent G7 reproduction, external F7/F10 audit of exact deployments. Counsel matrix approval, procurement, public release, custody, mainnet execution and payments approval remain held; named payments owner and independent approver absent. No gate passed.

IDs closed: none. IDs left open: R4-G7b-r4-001, 002, 003 (Astra);
R3-G7b-001 through 006 and R3-G8-003. Prior R3/R4 rows unchanged.
Bounded model verdict pass-with-conditions; missing complete runtime
and native evidence is not reviewable. No other gate verdict changed.

## Existing assertion change (register-only, under docs)

In `docs/oracles/staged/test/round4-diff.test.ts`, the old exact
resolution ID assertion was oracle IDs + four G7a IDs; the new
assertion preserves this prefix and adds the seven exact G7b/G8
IDs. Previous G7a metadata checks still cover all four G7a rows.
New exact verdicts, synthetic labels, open status, self reference,
review evidence are asserted for the seven added rows. The old
review finding assertion required only R4-G7a-r4-001; new assertion
requires that same ID plus the three G7b-r4 IDs in order. All
prior uniqueness, owner, open-status and Markdown evidence checks
remain; existing coverage-gap kind unchanged, with explicit
design-gap for 001 only in the new G7b namespace. Necessary to
append scoped report rows without weakening prior assertions.
No program, test scenario, existing refusal/qualification assertion,
or test count changed. The new Markdown notes are not executed.

## Verification

Baseline from S142; no added test cases. Counts verified by the
general repository check.

| Suite | Before registered / pass / TODO / fail | After registered / pass / TODO / fail |
| --- | --- | --- |
| Workspace runtime | 4581 / 4440 / 141 / 0 | 4581 / 4440 / 141 / 0 |
| System (included in workspace) | 82 / 82 / 0 / 0 | 82 / 82 / 0 / 0 |
| Offline E2E steps | 19/19 | 19/19 |
| Aggregate gates | 73/73 | 73/73 |

Build-only check, two standalone builds: exit 0. Separate paired
build and byte comparisons: exit 0. Offline recorded-data checks:
ten A34 locators and eight A14c bank rows agree. No localnet replay.

Full runner command (no fetch per read-only Git override):

```sh
npm ci && npm run build && npm run typecheck && npm test && npm run test:system && node scripts/e2e.mjs && npm run check
```

**Full exact command: exit 0**. Install, build and typecheck passed.
Workspace: 4,581 registered, 4,440 pass, 141 TODO, zero failures,
skips or cancellations. System: 82/82; offline E2E: 19/19.
All 73 aggregate gates passed, including repeated workspace and
system suites. Runner owns commit and independent post-commit check.
