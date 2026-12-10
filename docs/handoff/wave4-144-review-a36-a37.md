# Wave 4 — 144: Independent A36 and A37 review (G8-r4)

Date: 2026-12-07 (Stockholm). Starting HEAD `6eba077a`, clean at
entry, lane A `frontier/round4-sol-2026-12`. Reviewer GPT-6.2 Sol,
author GPT-6.2 Astra; introducing change `self` (pending runner commit).

Disposition: pass-with-limitations — bounded non-vacuity and torn-frame review, independent synthetic durability run and static wallet review completed; full selected-store continuity, wallet runtime/retention and external qualification remain outstanding.

Gate: G8-r4 — pending external reviewer. G3, G5 and G8 also pending
external reviewer. No gate passed.

## Steps and files

1. A36 (`4c90368`): reviewed the read barrier, partial-stage and
   post-publication/pre-ack checkpoints, actual SIGKILL exit requirement,
   fresh recovery of F3 checkpoint and F5 deltas. Exact batch inventory,
   replacement-worker replay and nonzero hold/receipt/rights witnesses
   rule out ordinary completion or only old parent-store state as
   the asserted result. Independent staged F3 capacity oracle agrees
   with the 65/66/60/40 fixture and independent F5 closed-form totals
   agree for both runs. Limits: one contention domain, parent-held
   acknowledged prefix, not operational database or power-loss proof.
2. Torn records: all six sampled offsets per run require refusal;
   complete frame recovery rechecks the original digest. Static
   terminating-LF argument covers strict prefixes of this encoder,
   not executed exhaustive byte/group-integrity coverage. Default workspace run: 4 processes per round, 200 operations,
   both checkpoint phases and six sampled refusals; passed. Long
   stress: 16 processes per round, 20,000 logical operations, two
   deterministic logical crash windows, six refused sampled offsets;
   exit 0. Not native evidence.
3. A37 (`812b4da`): reviewed complete-message and reconstructed review
   hash binding, exact returned bytes/signature, stage/identity/scope
   gates, refusal of devnet genesis before local wallet handoff, slot
   replay markers, in-memory ephemeral signer closure and normal
   teardown. Independently ran existing focused offline tests (79/79).
   Author A37 opt-in run has eight passing TAP entries, confirmed
   synthetic bank checks, four prompts/one transaction sign/one
   simulation/one host send; not independently repeated, not finalized
   settlement or proof of network-once delivery. No key material
   inspected or copied; no validator started, signing, send or RPC
   call for the opt-in review. Independent receipt-program build-only
   check agrees with the pinned ELF and wallet parser digest; scratch
   output removed, no deployment claim.
4. R3-G8-002 remains open: A36 F3/F5 test adapter does not integrate
   A37 F9 fixture reservation with shared durable F3/F4 consent,
   physical budget/obligation and exposure/finality reconciliation.
   R3-G8-001, R3-G3-002 and R3-G5-004 gain bounded review but remain
   open; related R3-G7b-006 unchanged.

Files: [review report](../audit/R4-REVIEW-G8-r4.md),
`docs/audit/R4-FINDINGS.json` (three new Astra-owned open findings),
`docs/audit/R4-RESOLUTIONS-SOL.json` (four new verdict rows, all open),
three non-executed Markdown defensive acceptance notes under
`docs/audit/r4-repros/`, this handoff, generated registers and the
register assertion expansion below. Reviewed code unchanged. No new
runtime dependency, money path, native execution, new test registered,
allowlist change or gate to register after rebase.

## Blocked items and removal evidence

blocked: independently durable acknowledged-head and selected-store qualification — R4-G8-r4-001 and R3-G3-002/R3-G5-004 require Q08 operational database selection, independent monotone authenticated acknowledgment evidence across full restart, selected-store isolation/atomicity and full race/fault and reference prefix matrix. Parent-observed hashes and a file-journal process-kill result do not qualify these.

blocked: exhaustive representative torn-record/group-integrity coverage — R4-G8-r4-002 requires design-specified full checkpoint-state and prefix/integrity coverage, explicit refusal/restore and selected-store evidence. Six sampled refusals per run and the static terminator argument are bounded evidence, not the complete F5 design matrix.

blocked: independent A37 runtime wallet evidence and vulnerability reproduction — the existing opt-in localnet suite signs/sends; no new security repro or native execution. A separately authorized qualified reviewer must supply exact landed-byte, denial/counter, scoped bank and host/device conformance evidence. Devnet transaction evidence unavailable (no funded signer or SOL); no qualification claimed. Non-executed defensive acceptance notes supplied instead.

blocked: actual wallet display and retention assurance — R3-G8-001/R4-G8-r4-003 and related R3-G7b-006 need approved independent human/device display, accessible review, user-controlled exit/recovery, wallet/host and infrastructure lifecycle/retention and diagnostic audit including abnormal exit. Source in-memory closure is not runtime retention proof. Q02 external-wallet pilot direction is not approval of procurement, custody, embedded activation or public release.

blocked: shared durable wallet consent and recovery — R3-G8-002 needs selected durable shared F3/F4 consent, canonical physical budget and obligation linkage, lost-ack/unknown-exposure and multi-host recovery proof. Same-slot replay is bounded; no replacement authorization or operational qualification.

blocked: pending external reviewer — N7 critical work requires another model family and named qualified humans for fund-moving, authority and recovery; Sol+Astra count as one reviewer at most. Approved fee sheet, named payments owner and independent approver, counsel matrix approval, custody, procurement, public release and mainnet execution remain held. No gate passed.

IDs closed: none. New IDs left open: R4-G8-r4-001, 002, 003 (Astra).
Existing R3-G3-002, R3-G5-004, R3-G8-001, R3-G8-002 stay open;
R3-G7b-006 remains open with its prior resolution. Prior findings
and resolution rows unchanged. Bounded verdict pass-with-conditions
(model review); missing independent runtime/operational evidence is
not reviewable. No broader gate verdict changed.

## Existing assertion change (register-only, under docs)

`docs/oracles/staged/test/round4-diff.test.ts`: the old resolution
ID equality required five oracle IDs, four G7a review IDs and seven
G7b IDs; the new exact equality preserves this prefix and appends
R3-G3-002, R3-G5-004, R3-G8-001, R3-G8-002, in that order. The old
G7b metadata loop over the suffix now covers exactly those same
seven rows, with unchanged checks, and the new four rows have exact
verdicts, synthetic label, `self` and report-anchor assertions. The
old non-oracle finding ID equality required R4-G7a-r4-001 plus the
three G7b-r4 IDs; the new exact equality preserves them and appends
the three G8-r4 IDs in order. Existing uniqueness, owner, open
status, kind, self reference, Markdown evidence and coverage checks
remain; new rows are checked by the same policies. Necessary direct
consequence of appending the prompt's audit records, at least as
fail-closed as before. No reviewed test changed, test count unchanged;
new notes are not executable or test-discovered.

## Verification

Baseline from S143; no added test cases.

| Suite | Before registered / pass / TODO / fail | After registered / pass / TODO / fail |
| --- | --- | --- |
| Workspace runtime | 4581 / 4440 / 141 / 0 | 4581 / 4440 / 141 / 0 |
| System (included in workspace) | 82 / 82 / 0 / 0 | 82 / 82 / 0 / 0 |
| Offline E2E steps | 19/19 | 19/19 |
| Aggregate gates | 73/73 | 73/73 |

Focused `npm run build` then `node --test packages/frontier-wallet/dist/test/*.test.js packages/frontier-localnet/dist/test/*.test.js packages/frontier-fees/dist/test/*.test.js packages/frontier-ledger/dist/test/*.test.js`: exit 0, 79/79, no fail/TODO/skip/cancel. `BARK_LONG_DURABILITY=1 node --test scripts/frontier/store-durability.synthetic.test.mjs`: exit 0, 1/1, seed 20261206, both checkpoint phases and six sampled torn-record refusals. Independent literal F3 `sharedCapacity` oracle produced false / [true,true] / [false,false]; F5 closed forms agree with recorded default and long results. `bash programs/bark-wallet-receipt/build.localnet.sh <temporary-output-directory>`: exit 0, independently compared SHA-256 with the receipt ELF pin and wallet parser constant. Temporary build directory removed.

Full runner command (no fetch per read-only Git override):

```sh
npm ci && npm run build && npm run typecheck && npm test && npm run test:system && node scripts/e2e.mjs && npm run check
```

**Full exact command: exit 0.** Clean install, build and typecheck
passed. Workspace: 4,581 registered, 4,440 passed, 141 TODO, zero
failures, cancellations or skips. System: 82/82; offline E2E: 19/19.
All 73 aggregate gates passed, including repeated workspace and system
suites. The handoff index, frontier status/assumptions, audit status
and R3 audit status generators were run with `--write`; only the
handoff index changed. Other generated inventories remained current
under the aggregate checks. The runner owns the commit and independent
post-commit verification.
