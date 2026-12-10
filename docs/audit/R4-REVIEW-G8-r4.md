# R4 independent review — G8-r4 (A36 and A37)

Date: 2026-12-07. Reviewer: **GPT-6.2 Sol**, independent of the author
GPT-6.2 Astra, but in the same model family. Reviewed lane-A HEAD
`6eba077a` (clean at entry), accessible history only. Introducing
change: `self` (pending runner commit).

**Verdict: pass-with-conditions (model review)** for the bounded
synthetic file-journal process-death contract and the static and
historical scripted-wallet evidence. Operational persistence and actual
wallet qualification are **not reviewable: selected-store and independent
wallet/runtime evidence missing**. G8-r4 and G3, G5, G8 remain
**pending external reviewer**. No gate passed, no production readiness
or change of authority inferred.

## Scope and method

| Author change | Scope |
| --- | --- |
| `4c90368` A36 | `docs/frontier/STORE-DURABILITY.md`, `scripts/frontier/store-durability.synthetic{,.test}.mjs`, `scripts/frontier/store-worker.synthetic.mjs`, exercised F3 checkpoint and F5 journal/history interfaces and fixture workloads |
| `812b4da` A37 | `docs/frontier/wallet-signing.md` A37 section, `packages/frontier-localnet/{src/harness.localnet.ts,test/signing.localnet.mjs,test/wallet.localnet.mjs}`, `packages/frontier-wallet/src/{gate,transaction,reservation,proof,session,connection}.ts`, receipt program and build pin |
| Earlier context | A11 wallet `e19abe0`, A03b/A05b reference stores, R3 G3/G5/G8 reviews and findings, S143 localnet retention review, shared profile/cluster/test signer guards and existing offline wallet tests |

Read INDEX, STATUS, OPEN, both author handoffs, source and prior audit
contracts by symbol. Compare existing test assertions to the F3 §5a,
F5 §5a vector 12 and F9 §4.4/§5a contracts; distinguish observed
results from static reasoning and missing evidence. N8 test-only
independent oracles are staged in `docs/oracles/staged` at this HEAD;
use `f3-retry::sharedCapacity` for the fixture bounds and F5 literal
closed forms for the simple single-beneficiary case (the staged F5
oracle is not a file-journal/driver durability oracle). No new runtime
code, native transactions, mainnet data, devnet sign/send or security
reproduction. All new worksheets are non-executed defensive evidence
and acceptance notes, not executable vulnerability reproductions.

## 1. A36 — non-vacuity and process recovery

| Question | Static review |
| --- | --- |
| Are the two intended checkpoints real? | `transact` waits at the partial-stage checkpoint between completed staged-write calls, before sync/publication; the published checkpoint follows a successful atomic link and precedes normal cleanup/acknowledgment. Worker waits on IPC at the checkpoint instead of continuing on a delay. `wave` releases workers after the read barrier and requires both a successful kill request and SIGKILL exit. A normal successful exit cannot satisfy the victim assertion. These are deterministic logical process checkpoints, not arbitrary CPU instruction, syscall-interruption or host-power-loss injection. The parent relies on the reviewed worker checkpoint implementation; no independent staged-byte/flush-state witness accompanies the phase report. |
| Does recovery read the parent's old store? | `recover` opens numbered frames from disk, verifies sequence, parent, checksum, unique batch IDs and labels, initializes a new F3 store and restores the tail checkpoint against its anchor; F5 is restored by replay of accumulated journal deltas against the tail history head. The parent has expected IDs/sizes and observed hashes, not the worker's live state. Separate replacement workers reopen persisted data. Before/after verification asserts the expected published batch set and unchanged observed prefix; a published victim is recovered without a second commit. |
| Do invariants have a nonzero witness? | `verify` requires precisely one nonzero winning grant, exact grant ID/gross vector, opening-resource bounds, expected per-batch operation totals and actual replay/refusal witnesses; F5 has exact settled claim-key inventory, receipt amounts, bounded lot rights, nonnegative available/reserved movement balances and aggregate earned, remaining and locked rights. Recovered checkpoint, snapshot and hashes contribute to the repeat-recovery digest. Nontrivial witnesses are recovered from files, not merely worker completion counters. |

F3 independent synthetic oracle check, using the existing compiled
`sharedCapacity` on the literal fixture constants: each resource opens
at 65; the oversized requirement of 66 is refused; 60 and 40 each fit
an empty resource; another equal requirement does not fit after its
respective hold. Results false / [true,true] / [false,false] agree
with the intended nonzero one-winner contention case. This is a closed
fixture comparison, not a qualified spend budget or real quote.

F5 fixed-vector check independent of implementation code: for B batch
IDs and E even IDs the specified earned amount is 5B, settled 2E,
remaining 5B−2E, locked 2(B−E), available 5B−2E−2(B−E).

| Synthetic run | B / E | Earned / paid / remaining | Locked / available |
| --- | --- | --- | --- |
| default | 8 / 4 | 40 / 8 / 32 | 8 / 24 |
| long | 32 / 16 | 160 / 32 / 128 | 32 / 96 |

Both agree with the author report's fixed totals. These sums and
receipt identities are meaningful, not exhaustive independent per-lot,
per-beneficiary or every-prefix projections. The tested contention
domain is one shared F3 grant pair and one F5 fixture policy; 200/20,000
logical operations do not equal that many independent crash schedules
or distinct authorization histories. The F3 and F5 design matrices
also call for broader race/fault populations and complete reference
prefix comparisons. Existing R3-G3-002 and R3-G5-004 remain open.

Acknowledged prefix continuity is checked against the parent's
previously observed hashes. The adapter does not establish a separately
durable trusted acknowledged-head witness across loss of the entire
harness or restoration of aged storage; the worker's startup has no
independently supplied acknowledged anchor. F3 checkpoint and F5 head
integrity within the recovered frames are not independent durability
of the latest acknowledged state. R4-G8-r4-001 records this acceptance
gap, not a demonstrated exploitation. File sync and hard-link
publication establish the tested process boundary only; directory
publication across host power loss, operational database isolation,
replicas and independently authenticated recovery need separate evidence.
Q08 chose repository placement, not a database.

## 2. Torn-record evidence

`transact` uses one JSON envelope plus one final LF. `recover` checks
that last byte before JSON parsing; the outer JSON encoding escapes
embedded newlines. Therefore every strict prefix of that exact encoded
frame lacks its terminating LF and is refused by this guard. Complete
frames are also subject to checksum, sequence/parent and replay checks.
This is a static argument for the well-formed frame encoding, not a
proof of arbitrary damaged data or all storage formats.

The existing test actually samples three offsets per round: zero,
one seeded interior offset, and the final byte omitted. Both rounds
require `torn frame` rejection at each sampled point and equality of
the recovered digest after restoration. Missing acknowledged-frame
refusal is a separate assertion with the observed prefix; it is not
proof of detecting all lost-tail cases. No sampled offset is accepted
by the test. F5 vector 12 and §5a call for exhaustive representative
prefix tests and additional group-integrity cases; the sampled offsets
are not the full coverage matrix (R4-G8-r4-002). The existing default run (seed 20261205, 4 workers per round,
200 operations) passed in the workspace suite; the long run (seed
20261206, 16 workers per round, 20,000 operations) passed separately.
Both recorded the two intended checkpoint phases and six sampled
refusals. No new fault or security reproduction was executed.

## 3. A37 — exact display, scope, network, replay and keys

| Control | Reviewed evidence and its limits |
| --- | --- |
| Display equals sign | `rehearse` copies the candidate, parses the closed receipt-transfer variant, binds the digest of the complete message, reconstructs `receiptReview` from parsed amount and consent, and checks review digest, recipient, amount, exact debit and fee. `scriptedWallet` consumes the pending approval, copies the wire and checks the stored review hash and whole message digest before its transaction-sign operation. `exactReturn` checks exact returned message and the selected address's Ed25519 signature before subsequent exposure. A37 has negative assertions for candidate/display/boundary mismatch; its positive path checks landed message bytes and digest, success log for the fixed receipt program, actual fee and independent payer/recipient account reads at or after the transaction slot. Scripted approval is not a human-visible independent device review or a qualified provider/host interface; the summary is narrower than the full F9 human-review contract (for example, block height is displayed but wall-clock expiry is not). R3-G8-001 improves but is not closed. |
| Scope | `current` checks F14 hook and eligibility, selected account/wallet identity, current `WalletSession` scope, wallet address/public association, chain, feature/version, time and height; `advance` requires these before each stage. A37's wrong-session case asserts unchanged prompt/sign/simulation/send counts. Existing offline tests cover proof, disconnect/recovery, wrong principal, expiry, capabilities and returned-message verification. This is not a proof of a qualified external identity, independent exit or physical-device custody. |
| Devnet genesis refused before signing | `advance` calls `requireCluster` before stage permission; local mode refuses devnet and testnet genesis, and the harness derives the local pin independently from freshly bootstrapped genesis and uses loopback RPC. A37 supplies a devnet-labelled observation in the local mode refusal case and requires unchanged counters. No devnet RPC or transaction needed for that assertion. `current` and non-test gates remain fail-closed. |
| Replay | `FixtureReservation.advance` checks binding and predecessor markers, uses exclusive directory creation and sync; the author test checks same-slot retry after denial and after positive delivery preserves counters. Final actor counts: four prompts, one transaction sign, one signed simulation and one host send. Separate login proof is not included in transaction-sign counts. This is one fixture slot, not general transport exactly-once, multi-authorization fencing or on-chain finality. Confirmation is not finalized settlement; host send count is not validator/relay retry count. |
| Test key retention | `generateTestSigner` is test-only; fresh Ed25519 keypair in a closure with public-only export and transient signing method. `scriptedWallet` retains that closure in memory; reservation persists binding digest/stage names only, fixture files contain public account fields. No wallet-private key export or persistence identified in the reviewed application source. Harness temporary validator ledger and HOME are outside the repo, normal stop and SIGINT/SIGTERM cleanup remove scratch artifacts. The author diagnostic has only synthetic context and counters/amounts/program info, not signed wire or a signing credential. This static source observation does not prove retention absence at runtime, especially abnormal exits (R4-G8-r4-003; related R3-G7b-006). No signing artifact or key material accessed, copied or persisted by the reviewer. Ordinary offline repository tests exercise existing ephemeral synthetic fakes. |

The A37 handoff's eight TAP entries and confirmed bank comparisons
are author-reported localnet/test synthetic evidence. The opt-in
localnet suite contains signing/send calls and is not independently
executed here. The fixed program is a small repo-built receipt
fixture, not a qualified wallet provider or native trading plan.
Independently executed its existing build-only script into a scratch
directory: the ELF digest matches both the pinned checksum and the
wallet parser constant, and the scratch directory was removed.
This is not deployed payload or runtime evidence.
No new localnet or devnet observation; no funded devnet key or SOL.
Owner Q02 selects external wallet first for pilot, keeps both linked
and embedded options for public release; this is not procurement,
custody, embedded activation or public-release permission. The embedded
entry/non-test effect path still denies. External actual device/host
conformance, user-controlled recovery and exit, actual accessible
review and consent, safe diagnostics, and qualified chain/transport
semantics remain required.

## 4. R3-G8-002 — single fixture reservation

**Still open, not reviewable: shared durable wallet authorization and
recovery evidence.** A36 demonstrates synthetic file-journal
process recovery for F3/F5 and A37 stages the single F9 fixture slot.
Neither connects the wallet reservation to a selected shared durable
F3/F4 consumed-grant, canonical physical-resource and obligation store.
A37 creates separate per-request fixture directories, not an operational
shared budget. Same-slot stage replay refusal is useful but does not
qualify lost-ack, unknown-exposure, finality or multi-host recovery.
The original R3-G8-002 requirement remains unchanged; no store or
money path enabled. Q08 still lacks a selected operational database.

## Findings and verdict

New findings are Astra-owned and open. Each link is a **non-executed**
defensive acceptance note; not an attack or executable reproduction.

| ID | Severity | Finding | Required follow-up |
| --- | --- | --- | --- |
| [R4-G8-r4-001](r4-repros/R4-G8-r4-001.synthetic.repro.md) | medium | No independently durable acknowledged-head witness across complete harness restart | Selected-store durable independently authenticated head and full restart evidence |
| [R4-G8-r4-002](r4-repros/R4-G8-r4-002.synthetic.repro.md) | low | Sampled torn-frame coverage is not the full F5 representative prefix/integrity matrix | Independently reviewed checkpoint-state, comprehensive prefix and group-integrity coverage inventory; retain sampled refusal and restore assertions |
| [R4-G8-r4-003](r4-repros/R4-G8-r4-003.synthetic.repro.md) | medium | A37 wallet key retention is source-supported but lacks independent runtime artifact/cleanup assurance | Qualified wallet/host and isolated runtime retention audit, including abnormal termination and diagnostics |

Prior R3-G3-002, R3-G5-004, R3-G8-001 and R3-G8-002 verdicts are
recorded in R4-RESOLUTIONS-SOL only; all stay open. Related R3-G7b-006
remains open as recorded in S143. No finding or gate closed. Model
review accepts only the bounded evidence, not operational qualification.

## Commands and results

Read-only Git/source inspection and F3 independent fixture oracle
check completed. Build-only `bash programs/bark-wallet-receipt/build.localnet.sh <temporary-output-directory>` exited 0 and the receipt pin agrees. Focused ordinary repository suites and the existing
A36 long durability stress command are documented with results in the
[handoff](../handoff/wave4-144-review-a36-a37.md), as are the full
runner command and exact test counts. Focused tests passed 79/79;
long durability passed 1/1. Full command exited 0: 4,581 registered,
4,440 passed, 141 TODO, zero failures, 82/82 system and 19/19 offline
E2E steps, all 73 aggregate gates green. No new executable reproduction,
no opt-in signing/localnet program execution, no devnet or mainnet
request. No changed reviewed code or runtime test expectation.

## Remaining sign-offs

N7: all critical G3/G5/G8 work remains **pending external reviewer**;
Sol+Astra count as one reviewer at most. A non-GPT independent reviewer
and named qualified humans for fund-moving, authority and recovery
must review the exact released scope. Require Q08 selected operational
store and isolation/durability evidence, independently authenticated
latest-head continuity, complete prefix/reference-model contract,
F3/F4/F5/F9/F10 durable authorization and matched delivery/reconciliation
boundaries, actual wallet/host/device and recovery/exit/custody audit,
safe retention policy and separately authorized qualification evidence.
Approved fee sheet (0.68% gross provisional), counsel-approved
eligibility matrix, named payments owner and independent approver,
procurement, custody, payments, mainnet execution and public release
remain held. No gate passes from this model review or a green suite.
