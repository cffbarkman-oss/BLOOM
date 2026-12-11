# R4 independent review — G7b-r4 (A34, A35, A14c)

Date: 2026-12-07. Reviewer: **GPT-6.2 Sol**, different from
author GPT-6.2 Astra; both are GPT-family models. Reviewed the clean
lane-A HEAD `3cb1460` and its reachable source history only.
Introducing change: `self` (pending runner commit).

**Verdict: pass-with-conditions (model review)** for bounded static
and retained synthetic evidence and independently reproduced build
artifacts. Full runtime qualification is not reviewable: independent
execution, complete native evidence, authenticated rights and durable
recovery are missing. G7b-r4, G7 and G8 remain **pending external
reviewer**; no gate passed. No reviewed program changed.

## Scope and method

| Author change | Scope |
| --- | --- |
| `c875d19` A34 | `packages/frontier-migration/test/{handoff.localnet.mjs,coordinator-worker.localnet.mjs,fixtures/localnet/f7-f8.localnet.json}`, coordinator and F7 prefix verifier, supporting localnet harness |
| `5a757c2` A35 | `programs/bark-liquidity-controller/`, build pin and controller implementation; `packages/frontier-liquidity/src/controller.synthetic.ts`, seal tests and rehearsal; F7 audit packet, authority graph and deployment record |
| `7b1bfbd` A14c | All of `programs/bark-settlement/`, controller's conditional settlement CPI and shared token ABI, `packages/frontier-settlement/`, settlement driver and F10 bank trace, destination contract and onchain-settlement design |
| Earlier context | `3a1c4ce` A29 receipt-history repair, S94/S100 G7b review and R3 findings, A12b/A23c synthetic baseline; owner decisions relayed by runner |

Read INDEX, STATUS, OPEN, the three handoffs, the existing G7b review
and relevant source, trace and design artifacts. Separate source
invariant review from independent build comparison and author-recorded
execution. Use no network, native invocation, signing, sending or
security reproduction. Compare existing fixed vectors/conservation
projections, not production monetary algorithms. N8's independent
oracles at this HEAD are staged under `docs/oracles/staged/`; there
is no settlement program/receipt oracle or qualified native test
state in that corpus. Use the F10 closed-form fixture check instead.
The review does not treat absent fields as false, zero or safe.

## 1. A14c — segregated settlement

Read every dispatch branch in `settlement.localnet.c` and common
`entrypoint`/`process`, including the shared SPL helper `plain`
and controller's fixture-only CPI capability. Scope is ordinary
legacy SPL, one synthetic project and the fixed paired programs.

| Surface | Static assessment |
| --- | --- |
| Entry and common accounts | Fixed account count, duplicate-account encoding rejected, bounded instruction lengths; state owner/length/writability, paired controller owner/state labels, exact executable legacy token program. Seeded settlement state identity and derived vault signer checked; token account initialized, expected mint and owner, clean delegate/native/close flags. Labels do not by themselves authenticate chain identity. |
| Seal | Project state signer, initially unsealed state and empty vault; fixes project, mint, vault, journal and ordered commitment. No reseal opcode. F5 entitlement content is attested by the project fixture, not independently authenticated by the program. |
| Deposit | Fixed controller intake and expected derived signer, plain token account, positive bounded credit with checked u64 addition. Conditional controller branch is bounded by fixture fee allowance and uses fixed intake, not principal. Two CPI legs rely on atomic rollback. |
| Claim | Ordered commitment binds journal, state, exact destination/owner and cursor; checks expected cursor, positive amount, tracked allowance, actual vault balance and checked paid counter. Advances commitment/cursor and decrements tracked availability atomically with token CPI. Permanent on-chain cursor is a bounded fixture replay marker, not independent F5/F4 delivery identity. |
| Admin withdrawal | No generic withdrawal, sweep, reseal, delegate-change, close, or arbitrary token CPI dispatch identified. The paired controller's regular replacement preserves the position in equivalent restricted custody; the additional fee path is separate from principal. No production authority conclusion follows from the current synthetic ABI. |

Canonical address policy still needs a reviewed on-chain enforcement
argument (`R4-G7b-r4-001`): the fixture computes canonical PDA
derivations but the derivation validation is not itself proof of
canonical bump policy. F10 §5 invariant 8 explicitly requires it.
This is a static conformance gap, not a demonstrated misuse.

`localFeeDestination` defaults to deny without the localnet test
opt-in; its module and package root require pending owner decision
outside test. It compares a supplied synthetic receipt to a complete
expected fixture rights projection. F10-DESTINATION-CONTRACT describes
that receipt as trusted input: the adapter is not an independent
authenticator of ledger, funding, recipient or deployment facts.

Read `docs/frontier/F10-SETTLEMENT.localnet.json` as author-recorded
synthetic localnet data only. The retained bank rows (8) all satisfy
the fixed fixture conservation equation: reserve + intake + backing
+ recipient = 10; protected principal = 100; tracked available equals
vault units, paid equals recipient units. End: 4 available/vault, 6
paid/recipient, cursor 1. This independently checks the recorded
amounts against 10 − 6 = 4, not against new chain state. All five
reported denial stages have instruction errors; author test compares
affected account bytes. No newly witnessed error, delivery, rollback
or finality claimed. R3-G8-003 gains an executable fixture and bounded
evidence, but independent authority, economically attributed source
lots, approved rights and durable exposure/replay remain open.

## 2. A35 — build reproducibility and authority closure

Executed the existing build-only script, no validator:

```sh
bash programs/bark-liquidity-controller/build.localnet.sh --check
```

Exit 0. Two fresh scratch builds passed the compiler/linker and ELF
pins and byte comparison. The standalone controller's digest agrees
with A35 and A34, including the author deployment record:
`167d25210bcfa3b6cba387c3b1906b6b544cc0e7c86a8833eb773f605b8622e4`.
Also independently ran `bash programs/bark-settlement/build.localnet.sh`
into each of two fresh temporary build directories and compared the
two outputs of each kind using cmp and sha256sum; exit 0, all checked
pins match, directories removed. Distinct paired-controller ELF
(8,864 bytes) and settlement ELF (7,928 bytes) match their respective
rows in `programs/bark-settlement/elf.localnet.sha256`. Standalone
and paired builds must not be conflated. No tool installation,
deployment or signing. Existing cached Agave 2.3.13 executable hash
matches the author records (checked by sha256sum).

The historical A35 controller source checksum matches its Git blob,
not the current refactored source. The new shared `token.localnet.h`
and conditional settlement build expand the current source inventory;
the original packet remains historical A35 evidence. The pair has
separate byte pins, but a current complete paired source and authority
manifest and deployment record bound to both ELFs are needed
(`R4-G7b-r4-003`). Two matching builds do not establish transitive
compiler/runtime provenance or an audit.

`verifySealedProgram` checks unique expected loader account rows,
loader ownership and executable bits, derived ProgramData linkage,
state tags, absence of authority and digest of the entire ELF payload.
`verifyPrefixes` checks fixture custody and intake identities,
position/mint/role bindings, monotonic claims, expected snapshot count
and retired vault balance; returns partial coverage. It cannot
authenticate the observation producer or prove native history.

Standalone controller `process` verifies program-owned state,
immutable loader linkage, restricted PDA, fixed legacy mint and
token controls, state signer where needed, bounded fee allowance and
equivalent successor custody. The authority graph's immutable
alternative supports the fixture argument under exact runtime/SPL
semantics. Time-delay or quorum does not itself extinguish upgrade
authority. Owner N4 now selects immutable **per funded launch** with
rights fixed before first deposit, 11/89 retained; that is a policy
direction, not authorization of this executable or of any deposit.
The A35 JSON records same built/deployed digest, absent authority
and a local slot. This is author-reported bank evidence; no fresh
deployment attestation. R3-G7b-002/003 remain open.

## 3. A34 — recorded refusals and simulated curve

Read-only offline comparison of the named A34 external capture at
its existing temporary location (mode 0600) against the in-tree
trace: normalized public locator digests matched **10/10**, and the
whole normalized capture matched the committed summary after digest
representation normalization. No raw locators, payload or signing
material printed or copied or admitted into Git. The signature-bearing
artifact is still outside the repository and not durable portable
review evidence. No allowlist edited.

Both traces identify synthetic=true, cluster=localnet, profile=test,
curve=simulated-curve, coverage=partial. Ten transaction observations,
four distinct non-null instruction errors (slots 75–78); consistent
with two SPL refusals, one loader refusal and one controller refusal.
Not merely host boolean denial: `submit` asserts bank signature
status error and the driver compares affected account snapshots.
However, the general refusal observation accepts **confirmed or
finalized**, and the retained rows lack explicit commitment and
before/after account proof digests. Thus the observed error rows
corroborate author evidence, but cannot certify finalized refusal or
independently reproduce rollback. No claim that the fees were
unchanged; transaction fees are outside the account comparison.
R4-G7b-r4-002 records this evidence gap, and R3-G7b-001 stays open.

Eleven restart/dispatch observations include nine interruption
points. The worker recreates its in-memory journal. Finalized
observations bind the same synthetic intent to one handoff, fee and
slot; relay retains one envelope throughout, and does not demonstrate
survival of relay/host loss. `verifyPrefixes` remains partial.
A29's receipt-bound post-effect proof/history is present; A34 adds
bank-backed bounded observations and a synthetic completion
projection. No native rights, all-prefix chain lineage, persistent
reservation, concurrent recovery, or durable consumer deduplication.
R3-G7b-004/005 remain open. No generic replacement/outbox retry
authorization; N1 unknown outcomes remain fenced.

## 4. Localnet program provenance and retention

The harness confines genesis custom-program arguments to freshly
repo-built fixture paths and expected fixture types/IDs. Reviewed
programs are the standalone controller, paired controller/settlement,
and the separate wallet-receipt fixture; validator-bundled programs
are part of the runtime, not built from this repo. Build hashes and
loopback genesis checks improve provenance; they are not a full
session-wide admission or transitive runtime/effect attestation.
R3-G7b-003 remains open. The fixture app signer closure keeps private
signing objects in memory; raw signed messages are not stored in the
reviewed trace. Normal stop and interrupt/termination cleanup removes
external temporary ledger and build directories. Prior S94 recorded
validator-infrastructure temporary signer filenames; this is distinct
from application keys, and abrupt failure/diagnostic retention is
not demonstrated safe. R3-G7b-006 remains open. No signer files or
contents accessed during this review.

The installed validator exists, but the opt-in suite includes local
signing, transaction sends, and runtime adversarial scenarios.
**Not run** under the no-sign/send and non-executed-reproduction
constraints. Build-only checks and static analysis of pre-existing
trace evidence are the available independent evidence. No validator
started. No devnet SOL or transaction evidence. A qualified
independent runtime reviewer operating under separately authorized
test-chain constraints must establish exact program provenance,
runtime error/rollback coverage and cleanup.

## Findings and verdict

All new findings open, owner Astra. Each link is a non-executed
defensive evidence/acceptance note, not an executable reproduction.

| ID | Severity | Finding | Required evidence |
| --- | --- | --- | --- |
| [R4-G7b-r4-001](r4-repros/R4-G7b-r4-001.synthetic.repro.md) | medium | Canonical PDA-policy conformance is not fully established by the on-chain checks | Reviewed canonical derivation enforcement and full authority contract for the exact pair |
| [R4-G7b-r4-002](r4-repros/R4-G7b-r4-002.synthetic.repro.md) | medium | A34 retained denial evidence omits explicit finality and portable rollback proof | Independently authenticated finalized failure and scoped coherent before/after proof, without qualification from synthetic data |
| [R4-G7b-r4-003](r4-repros/R4-G7b-r4-003.synthetic.repro.md) | medium | Historical standalone F7 packet does not cover the complete paired source/authority/deployment manifest | Separate current complete pinned input and authority manifest and deployment evidence for both paired ELFs |

Existing finding disposition rows are appended to R4-RESOLUTIONS-SOL
only; R3-FINDINGS is unchanged. R3-G7b-001, 002, 003, 004, 005, 006
and R3-G8-003 all stay open. The bounded improvements are not closure
evidence. G7b-r4 and all critical dependencies are pending external
reviewer.

## Commands and outstanding sign-offs

Read-only git log/show/status and source/trace inspection, offline
JSON aggregate/digest comparison, fixed-vector integer sanity check,
pinned build-only checks (above) completed. No new executable
reproduction, no program/harness edit. General repository
verification counts and command status in [handoff](../handoff/wave4-143-review-a34-a35-a14c.md).

N7 requires two independent critical reviewers, with a different
model family represented; two GPT models count as one reviewer at
most. Qualified named humans must review fund movement, authority
and recovery. N5 requires independent G7 reproduction plus named
human sign-off. External F7/F10 audit must cover the exact binaries,
runtime provenance, deployed transitive authority graph and
pre-deposit rights. F2/F4/F5/F6/F7/F8/F9/F10 native evidence,
F10 approved fee and beneficiary entitlements, a selected durable
store (Q08), permission and licence review and counsel's eligibility
matrix approval remain necessary. Owner selects Option 3 primary,
Option 2 dormant; fee sheet remains unapproved (0.68% provisional);
named payments owner and independent approver absent. Custody,
procurement, public release and mainnet execution approvals
remain held. Neither model review nor a green repository check
authorizes any money path.
