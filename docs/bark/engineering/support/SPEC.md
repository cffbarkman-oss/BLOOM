# Support trail wiring (module G): spec

Queue item `spec-support-trail-wiring`, written 9 Dec 2026. **Spec only. No code changes, in BLOOM or in bark-recon.** It changes no money-path design and no fee amount, rate or split (7 Dec 17:22 H17; 8 Dec 19:10 F-all).

| Fact | Value |
| --- | --- |
| Why | VISION module G: "One support trail for uncertain funding, trades, migration and claims." Gap G7 in `bark-queue/reports/2026-12-08/res-launchpad-readiness-gaps.md`: the support package exists, but nothing wires order, claim, funding or migration records into a case. |
| Code read | bark-recon `origin/frontier/round3b-2026-12` at `31f73c49` (9 Dec 2026 00:05), with `git show` / `git grep` only. Nothing was built or run. Every `path:line` below is a bark-recon path at that commit. |
| Where the code goes | Code this spec implies is built in BLOOM after the bark-recon import (7 Dec 23:15 Q6 b; 8 Dec 11:27). Paths stay the same after the import (8 Dec 19:10 I1). |
| Owner decisions applied | 6 Dec #4, #7, #9, #10, #12, #14, #18; 7 Dec 16:44 #2; 7 Dec 17:22 H17; 7 Dec 23:15 Q6, Q7; 8 Dec 11:27; 8 Dec 19:10 F-all, D7, R6; 8 Dec 23:10 A8, B1, B2, B9; 9 Dec 00:16 O6. |

Same-model AI reading is not an audit. Nothing here is cleared for devnet signing, mainnet or real funds.

## 0. What exists today (as read at `31f73c49`)

**The support package is a complete offline journal.**

- Five case categories: `trading`, `launch`, `claims`, `moderation`, `account` (`packages/support/src/types.ts:8`).
- Ten reference kinds: receipt, quote, consent, reconciliation, claim, moderation, appeal, project, account, evidence (`types.ts:21-31`). References are IDs only; linking copies nothing and grants no rights (`types.ts:20`).
- Evidence has three separate states: `unknown`, `unavailable`, `observed` (`types.ts:33`).
- The journal is append-only. There is no update or delete entry, and no entry stands for trading consent (`types.ts:115`).
- Four roles: `requester`, `support-agent`, `reviewer`, `system` (`types.ts:11`). There is no AI role. Roles are host-supplied facts, not permission checks (`docs/support.md:13-16`).

**Resolution is gated, and money cases cannot resolve yet.**

- A case with `financialImpact: "unknown"` cannot resolve (`packages/support/src/case.ts:22`).
- A money case needs at least one linked reconciliation, and every linked reconciliation must be observed `matched` (`case.ts:26-34`).
- Even then, a money case refuses with `unresolved: frontier-pending (F10/F15)` (`case.ts:35-37`).
- Money history sticks: once a case was money-related, relabelling does not lift the gate (`case.ts:43-48`).
- Reopening keeps the earlier resolution in history (`case.ts:120-128`). A resolved case that gains an unresolved link fails replay (`case.ts:160-162`).
- Payment approval and execution throw `FrontierPendingError("F15", …, "Q06")` (`packages/support/src/payments.ts:11-26`).
- Reconciliation facts are supplied observations, "not a live reconciliation calculation or provider lookup" (`case.ts:50-52`). The lifecycle `reconcile()` itself throws F4 / Q01 (`packages/lifecycle/src/reconciliation.ts:21-24`).

**Staffing, retention and deletion are placeholders.**

- The preferred SLA policy has staffing, tooling and escalation all `unknown` (`packages/support/src/sla.ts:26-34`).
- Retention is a reporting window only; deletion is fixed to `frontier-pending` (`packages/support/src/export.ts:21-27`, `:69-88`).
- Retention policy rows carry `basis: "decision-needed: Q05"` (`packages/support/src/retention-policy.ts:10`); real retention needs Q05 and Q08 (`packages/support/src/retention-job.ts:78-79`).
- Export is redacted metadata only, for the case owner or a host-granted admin (`export.ts:103-119`).
- The recon assumption register still lists Q05 as "deny effectful use until counsel approves" and Q06 as `unassigned` (`docs/frontier/ASSUMPTIONS.md:16-17`). gates-01 is queued to record the 6–8 Dec answers.

**Routing uses different categories.** Routing has `wallet`, `fees`, `claims`, `account`, `abuse` (`packages/support/src/routing.ts:7`), not the five case categories.

**The source records exist, but nothing opens a case from them.**

- Orders: `unknown-pending-reconciliation` is a state (`packages/execution/src/order-state.ts:25-34`). An order enters it when chain status is missing or not usable (`order-state.ts:236-239`), or when a signed order passes its block height (`order-state.ts:267-283`). Such an order is marked `replaceable: false` (`order-state.ts:179`), and "absence after submission requires a separate owner-approved receipt" (`order-state.ts:45`).
- Settlement: `filled`, `shortfall`, `partial`, `empty`, `excess-input` (`packages/execution/src/settlement.ts:34`).
- Funding and migration: the lifecycle reconciliation record carries `launchId`, `stepId` and a `matched | mismatched | unresolved` verdict (`reconciliation.ts:4-17`). The synthetic migration coordinator reports `paused` / `unknown` availability (`packages/frontier-migration/src/coordinator.synthetic.ts:53`) and a `failed` outcome (`coordinator.synthetic.ts:185`).
- Claims: `ClaimRequest` and `ClaimReceipt` exist (`packages/ledger/src/types.ts:101-122`). No "claim failed" record was found in `packages/ledger/src`. **Unverified** whether another package carries one.
- Wallet delivery: the wallet gate throws "Wallet outcome unknown" and "Delivery outcome unknown" (`packages/frontier-wallet/src/gate.ts:164`, `:174`).
- `git grep -nE 'support|caseId'` over `packages/execution/src`, `packages/ledger/src`, `packages/frontier-migration/src` and `packages/frontier-reconcile/src` finds no support wiring.

The package is an honest boundary, not a defect. What is missing is the wiring in sections 1–3 and the owner and legal inputs in sections 2, 4 and 6.

## 1. Case lifecycle, end to end

### 1.1 Which record opens a case

A **case opener** is a small adapter that reads one source record and appends one `opened` entry. It never writes to the source record.

| # | Source record (trigger) | Category | `financialImpact` at open | References linked at open | Rests on |
| --- | --- | --- | --- | --- | --- |
| O-1 | An order in `unknown-pending-reconciliation` ("Outcome unknown. Don't retry.") | `trading` | see C1 (recommended: `money-related`) | `quote`, `consent`, `receipt` (if any), `reconciliation` (placeholder ID), `account` | 6 Dec #7; 8 Dec evening B2 |
| O-1b | A wallet attempt that committed the `handoff` stage (`gate.ts:155`) and did not complete `dispatch` successfully (see the note below the table). This covers every way such an attempt can end: `Wallet outcome unknown`, `Delivery outcome unknown`, and every refusal after the hand-off (for example `Blockhash no longer valid`, `Network fee unobserved or outside consent`, a cluster refusal, or `Simulation unqualified`). It applies whatever the order record later shows, including `expired`. | `trading` | as O-1 | as O-1 | 6 Dec #7; 8 Dec evening B2; VISION (missing evidence is never safe) |
| O-2 | An order that is `landed` with settlement `shortfall`, `partial`, `empty` or `excess-input` | `trading` | `money-related` | `quote`, `consent`, `receipt`, `reconciliation`, `account` | VISION module G; product honesty |
| O-3 | A launch funding step whose reconciliation is not observed `matched` | `launch` | `money-related` | `project`, `reconciliation`, `receipt` (if any) | VISION module G ("uncertain funding") |
| O-4 | A migration step that is `failed`, `paused`/`unknown`, or whose reconciliation is `mismatched` / `unresolved` | `launch` | `money-related` | `project`, `reconciliation`, `evidence` | VISION module G; 6 Dec #2 (migration, claims and recovery kept) |
| O-5 | A claim that did not complete: a `ClaimRequest` with no `ClaimReceipt`, or a claim transaction whose outcome is unknown | `claims` | `money-related` | `claim`, `receipt` (if any), `reconciliation`, `account` | VISION module G; 6 Dec #5 (earned claims preserved) |
| O-6 | A venue paused as "unavailable: venue program changed" while the user has an order in flight on it | `trading` | `money-related` | as O-1 | 8 Dec evening A8 |
| O-7 | A user asks for help (any category) | by the user's choice | `unknown` until a person classifies it | whatever the user links | existing package behaviour |

**Why O-1b is needed.** When a wallet attempt stops after the hand-off (for example, the wallet never answers), O-1 alone misses the case:

- The wallet gate commits the stage before it calls the wallet or the network (`packages/frontier-wallet/src/gate.ts:148-154`; `Reservation.advance` at `gate.ts:29-34`). It commits `handoff` (`gate.ts:155`), then asks the wallet to sign. Any wallet failure or silence becomes `Wallet outcome unknown` (`gate.ts:158-165`). Later it commits `dispatch` (`gate.ts:172`); a failed send becomes `Delivery outcome unknown` (`gate.ts:174`).
- Between those two points the gate can also stop after the wallet has returned a valid signed transaction. Each later `advance` (`gate.ts:166`, `:167`, `:172`) re-runs the cluster check (`gate.ts:149`), the local blockhash check (`Blockhash no longer valid`, `gate.ts:150`) and the fee check (`Network fee unobserved or outside consent`, `gate.ts:143-147`, called at `:151`). A failed or refused simulation becomes `Simulation unqualified` (`gate.ts:170-171`). In each of these cases a signed transaction exists that Bark did not send. Bark cannot prove the wallet or anyone else did not send it, so this is missing evidence too.
- A failure inside `advance("handoff")` itself happens before the stage is committed (`gate.ts:149-153`). Then no hand-off was recorded, and B1 below applies.
- After a hand-off with no answer, no signature has come back, so the order is not recorded as `signed`. Past its block height, `expireStale` moves a `quoted` order to `expired`, and only a `signed` order to `unknown-pending-reconciliation` (`packages/execution/src/order-state.ts:267-284`).
- So the order record alone would show `expired`, and no case would open. But the wallet was asked to sign and may have signed and sent the transaction itself. That is missing evidence, not proof that nothing can land.
- O-1b keys on the wallet attempt (`ConsumedConsent.attempt`, `gate.ts:11`). No link from a wallet attempt to an execution order `requestId` was found in `packages/frontier-wallet/src` at `31f73c49` (`git grep requestId` finds nothing). **Unverified** how the two will be joined; the code item must record that link. The `Reservation` store records only the committed stage (`gate.ts:29-34`); the gate reports the end of an attempt by throwing or returning. **Unverified** where "dispatch completed successfully" will be recorded; S-1 must record it, and until it is recorded the attempt counts as not completed.

Rules for openers:

- **One case per source record.** The opener derives the case ID from the source record ID, so a retry or a replay cannot open a second case. Engineering rule: no duplicate trail for one event (product honesty).
- **When O-5 opens is open: C4 (new: needs Charlie).** A claim must not look failed when it is only slow, and a stuck claim must not go unseen.
- **B1 (8 Dec evening).** A keeper-triggered order that waits for the user's signature and then expires opens **no** case by itself, but only when **no signing hand-off was recorded for this attempt** (no committed `handoff` stage, `gate.ts:155`). Then the wallet was never asked to sign, so nothing can land. If a hand-off was recorded and `dispatch` did not complete successfully, O-1b applies, whatever error ended the attempt, even if the wallet never answered and the order shows `expired`. If the user signed it, O-1 applies.
- **Openers never retry, cancel, sign or send anything.** A case grants no trading authority or consent (`docs/support.md:71-72`; VISION principles).
- **Missing evidence is never safe.** If the opener cannot read a reference, it links it with state `unknown` or `unavailable`, never leaves it out and never marks it `observed`.

**Note for the code item (non-normative, not a requirement).** The case's `requester` should be the account that owns the source record. Today the workspace only accepts cases whose first entry has role `requester` (`packages/support/src/workspace.ts:112-113`). S-1 must either open the case as that account's `requester` entry recorded by the host, or widen that check. Reviewers of S-1 may pick either. Neither changes a money rule.

### 1.2 Category to routing queue (non-normative note for S-4)

This subsection is a starting point for code item S-4, not a requirement. No owner decision sets it, and S-4's reviewers may change it. The table is data only:

| Case category | Routing category |
| --- | --- |
| `trading` | `wallet` |
| `launch` | `wallet` |
| `claims` | `claims` |
| `account` | `account` |
| `moderation` | `abuse` |

`fees` stays reachable by a person rerouting a case by hand. No opener routes to `fees` automatically, because no opener is triggered by a fee record.

### 1.3 How reconciliation evidence moves a case

1. The opener links a `reconciliation` reference. If the reconciliation record has no stable ID yet, the host binds an opaque ID (`types.ts:15-18`, TODO Q08).
2. Each new observation is appended as `reconciliation-recorded` with `unknown`, `unavailable` or `observed` + verdict. The latest one per ID counts; all stay in history (`case.ts:107-112`).
3. Evidence from a venue in the A8 "unavailable" state is recorded as `unavailable`. That blocks resolution. **Rests on 8 Dec evening A8.**
4. Mainnet-read evidence keeps signature or program ID, slot, finality and observation date, and nothing else from the wallet's history. **Rests on 6 Dec #4.**
5. A `mismatched` verdict keeps the case open and moves it to `in-progress`. It never becomes a payment. Any payment or compensation stays an F15 item (`payments.ts:8-26`).

### 1.4 Who may resolve or close a case

| Case kind | Who may resolve | Rests on |
| --- | --- | --- |
| Money-related (any of O-1 to O-6, or any case with money history) | Nobody yet: the gate refuses until F10 and F15 qualify (`case.ts:35-37`). After that, only a **named human** in the `reviewer` role who is not the requester. | 6 Dec #9; 7 Dec 16:44 #2 |
| Not money-related, financial impact known | A named human in the `support-agent` or `reviewer` role, with linked evidence (`validate.ts:153-160` requires non-empty evidence). | 6 Dec #9 |
| Moderation appeal | An independent reviewer, as the community package already enforces. One free appeal. | 6 Dec #12; 8 Dec evening B11 |
| Any case | Never an AI assistant, never `system`, never the requester alone. | 6 Dec #9; VISION principles |

Today `status-changed` to `resolved` has no role check (`validate.ts:153-161`). The code item adds one: resolution entries must come from a human-bound `support-agent` or `reviewer` actor, and from a `reviewer` for money cases. **Rests on 6 Dec #9.**

Reopening is always allowed and keeps history (`case.ts:120-128`).

## 2. Named-human coverage and the AI assistant

### 2.1 Coverage

- **Up to devnet, Charlie is the named human reviewer and payments owner** (7 Dec 16:44 #2). Whether that makes him the default assignee for every money-related case is not in that decision: **new: needs Charlie (C2)**.
- **No agent may be the only on-call backup** (6 Dec #9). A queue that has only agents on it reports staffing as `unavailable`, not `observed`.
- **Before live operations**, a payments owner plus an independent approver are needed (6 Dec #9). Live operations also need the outside audit (7 Dec 16:44 #2). This spec does not change that.
- The staffing selection in the SLA policy (`sla.ts:8-10`) points at a roster entry for a named human. While nobody is named, it stays `unknown`, and response targets stay labelled "target, not guarantee" (`sla.ts:42`).
- Who covers when Charlie is away is open: **C2**.

### 2.2 What an AI assistant may and may not do

Rests on VISION principles ("Neither Bark personnel nor an AI may reconstruct a user key, impersonate the user, or override a mandate"; "a support case … grants no trading authority") and 6 Dec #9.

**May:**

- Read the case and its linked references within the case owner's scope.
- Write `note` entries under its own actor ID, marked as AI (see code item S-2).
- Summarise evidence, draft a reply for a human, and point out missing or `unknown` evidence.
- Explain to the user the "Outcome unknown. Don't retry." state and what proof is still missing.

**May not:**

- Write `response-recorded`. Today only the `support-agent` role may (`validate.ts:133`), and an AI is never that role. Whether an AI may send any user-visible reply is open: **C3**.
- Resolve, reopen, reclassify financial impact, or record a correction, compensation or payment instruction.
- Ask for, read, store or reconstruct a key, seed phrase or signature secret. The journal already refuses secret-shaped input (`case.ts:54`, `:184`).
- Act as the user: sign, consent, place, retry or cancel an order, or claim.
- Override a mandate, a moderation decision or an appeal outcome.
- Mark missing evidence as safe, or turn `unknown` / `unavailable` into `observed`.

## 3. "Wallet never answers": the B2 close flow, as support sees it

Rests on 6 Dec #7 and 8 Dec evening B2. The proof logic belongs to the order side (recovery-01). Support only shows it and keeps the trail.

| Step | Support-visible state | What must be true to move on |
| --- | --- | --- |
| 1 | **Outcome unknown. Don't retry.** Case open (O-1 or O-1b). No retry action is offered. Remaining quantity and cost are shown. | Either the order is in `unknown-pending-reconciliation` (`order-state.ts:25-34`), or a wallet attempt committed `handoff` and did not complete `dispatch` successfully, whatever error it ended with (`gate.ts:155-174`). In the second case the order may show `expired` (`order-state.ts:284`); that does not skip step 2 or 3. |
| 2 | **Waiting: can it still land?** | Proof A: the validity window has passed, **checked at finality**. The finalized block height is above the order's `lastValidBlockHeight` (`order-state.ts:50`). A processed or confirmed height does not count. |
| 3 | **Waiting: did it already execute?** | Proof B: no matching transaction on the user's address in that window. Both the signature (if known) and the address history for the window are checked. |
| 4 | **Proven not executed. You may place a new order.** | Proof A and proof B are both linked as `evidence` with state `observed`. If either is `unknown` or `unavailable`, the case stays at step 2 or 3. |
| 5 | **New order needs fresh consent.** | The new order has a new quote and a new consent. The old consent is never reused. The case links the new `quote` and `consent` IDs for the trail. |

Rules:

- **Expiry alone is not enough** (6 Dec #7). Step 2 without step 3 never reaches step 4. An order state of `expired` after a recorded hand-off is expiry alone.
- If proof B finds a matching transaction, the order leaves the B2 flow and is reconciled as landed or failed. The case stays open as O-2 if settlement is not `filled`.
- Closing the **attempt** (step 4) is separate from resolving the **case**. Step 4 unlocks a new order. Whether the case itself may resolve before F10/F15 is **C1**.
- Today an order in this state can only be cleared by "a separate owner-approved receipt" (`order-state.ts:45`). The B2 proof is the content of that receipt. Building it is recovery-01 (section 5).

## 4. Retention, export and deletion: questions for the legal team

Rests on 6 Dec #10 (use the existing legal team now) and 8 Dec 19:10 D7 (Q05 is answered in part; open parts stay open). Per 8 Dec evening B9, Charlie sends legal questions. **Nothing below is decided.** Until answers arrive, deletion stays `frontier-pending` (`export.ts:24-27`) and retention rows stay `decision-needed: Q05` (`retention-policy.ts:10`).

1. **Retention period.** How long may each store be kept: the case journal, attachment metadata, routing data and exports? Does the clock start at the last entry (today's basis, `export.ts:30`) or at resolution?
2. **Money records.** Must money-related case history (receipts, claims, reconciliation references) be kept for a minimum period under financial record-keeping law? Does that override an erasure request?
3. **Erasure in an append-only journal.** Is erasure by a redaction entry plus destruction of linked personal fields acceptable, or must whole entries be removed? Earned claims and receipts cannot be deleted through support today (`docs/support.md:69-71`).
4. **Legal hold.** What starts and ends a hold, and who may set it?
5. **Access export.** What must a user's export contain: today's redacted metadata (`export.ts:103-119`), or full text? In what format and by when? How is the requester's identity checked?
6. **Jurisdiction.** Which jurisdictions' rules apply to cases from the private alpha onward?
7. **Wallet addresses.** Is a public wallet address linked to a case personal data? Does 6 Dec #4 (minimise unrelated wallet history) cover case evidence too?
8. **Third-party data.** What happens when an attachment or note holds another person's personal data?
9. **AI processing.** Is AI summarising of case content allowed, on what basis, and what must the user be told?
10. **Moderation and appeal cases.** Do appeal records (6 Dec #12) need a different retention period from support cases?

## 5. Dependencies

| Depends on | Status | Why it matters here |
| --- | --- | --- |
| **recovery-01-task004-fixtures** | Held. Approved, Fable, after rf-execution merges, built in BLOOM after the import (7 Dec 23:15 Q6 b, Q7 a). The queue prompt also waits on a new Charlie message for Task 004 / #34 and on a commit class. | Pins 6 Dec #7 as tested fixtures: "Outcome unknown. Don't retry.", expiry without proof stays unknown, proof of both gives fresh consent. Section 3 steps 2–4 are not buildable until it lands. |
| gates-01 (decisions register) | Queued. | Records the 6–8 Dec answers so the recon gates stop treating Q05/Q06 as unanswered (`ASSUMPTIONS.md:16-17`). |
| F4 reconciliation | Frontier-pending (`reconciliation.ts:21-24`). | Real `matched` verdicts for O-3, O-4, O-5. Until then observations are supplied facts. |
| F10 settlement, F15 payments | Frontier-pending (`case.ts:35-37`; `payments.ts:8-26`). | Money cases cannot resolve, and no compensation can be paid, until both qualify. |
| F14 retention and compliance | Frontier-pending (`retention-job.ts:78-79`). | Real retention and deletion jobs, after the section 4 answers. |
| Q08 stable reconciliation IDs | Open (`types.ts:15-18`). | Openers need a stable ID to link. |
| Q02 identity and recovery provider | Open (`types.ts:156-159`). | Binding a requester to an account. |
| Q14 first-party alerts (gap G1) | Allowed (6 Dec #14); not wired. | "Your case was updated" is a first-party informational alert, sent through `notification-intended` (`types.ts:100-103`). |
| The import | Planned (8 Dec 19:10 I1–I10). | All code below lands in BLOOM after it (8 Dec 11:27). |

### Proposed code items (for T3 to queue later; none is queued by this document)

| Id | What | Risk class | Depends |
| --- | --- | --- | --- |
| S-1 | Case openers O-1, O-1b and O-2 to O-7, one case per source record, read-only on sources. | CRITICAL (money-adjacent recovery semantics) | import; gates-01; recovery-01 for O-1 and O-1b; C4 for O-5 |
| S-2 | AI actor marking and guard: AI actors may write `note` only. | CRITICAL (auth/security) | import |
| S-3 | Resolution role check (section 1.4). | CRITICAL (auth) | import |
| S-4 | Category-to-routing table (section 1.2). | STANDARD | import |
| S-5 | Staffing roster reference with a named human (section 2.1). | STANDARD | import; C2 |
| S-6 | B2 support states (section 3), reading recovery-01's proof records. | CRITICAL | recovery-01 |

Review classes follow the root rules: CRITICAL means two fresh reviewer sessions, separate test-only checks, CONTROL and Charlie's merge.

## 6. Acceptance criteria (for the code items, not for this document)

1. Each of O-1, O-1b and O-2 to O-6 opens exactly one case per source record, even when the opener runs twice or the journal is replayed.
2. No opener writes to an order, claim, ledger, funding or migration record.
3. An opener that cannot read a reference links it as `unknown` or `unavailable`. A test proves no `observed` state is ever invented.
4. A money-related case still refuses resolution with `unresolved: frontier-pending (F10/F15)` after the wiring lands. The existing gate tests stay green, byte for byte.
5. A resolution entry from an AI actor, from `system`, or from the requester alone is refused. A money case resolution from anyone but a named-human `reviewer` is refused.
6. An AI actor can write only `note` entries. A test tries every other entry type and expects a refusal.
7. B2: expiry with proof B `unknown` stays at "waiting". Proof A checked at `confirmed` (not finalized) does not count. Both proofs `observed` unlock a new order only with a new quote and a new consent ID.
8. B2 from a wallet attempt: a wallet attempt that committed `handoff` and did not complete `dispatch` successfully, on an order that later shows `expired`, still opens one case (O-1b) and must pass proof A and proof B before a new order is unlocked. One test per post-hand-off failure path: `Wallet outcome unknown` (`gate.ts:164`); the cluster, blockhash and fee refusals at `advance("verified")`, `advance("simulation")` and `advance("dispatch")` (`gate.ts:149-151`, `:166`, `:167`, `:172`); `Simulation unqualified` (`gate.ts:171`); and `Delivery outcome unknown` (`gate.ts:174`). An attempt that fails inside `advance("handoff")` before the stage is committed, and an expired keeper-triggered order with no recorded hand-off, open no case (B1).
9. A paused venue (A8) yields `unavailable` evidence and blocks resolution.
10. No secret-shaped value reaches the journal (existing `assertNoSecrets` paths stay in force).
11. Deletion stays `frontier-pending` and no export carries raw text until the section 4 answers land.
12. No fee amount, rate or split changes (F-all). The zero-fee default stays valid on every touched path (8 Dec 19:10 N6 criterion, applied here).
13. All fixtures are labelled synthetic. Devnet and localnet only.

## Questions for Charlie

### C1. May a proven "not executed" trade case resolve before settlement qualifies?

Section 3, step 4 proves nothing moved. Today the case can resolve only if it was never money-related, and money cases are blocked until F10/F15 (`case.ts:35-48`).

- **A. Open O-1 cases as `money-related`.** They stay open until F10/F15 qualify. The user can still place a new order after step 4. No code change to the gate.
- B. Open O-1 cases as `unknown`. After both proofs are `observed`, a named human may relabel the case `not-money-related` and resolve it.
- C. Add a new case outcome, "closed: proven not executed", that is neither resolved nor open. This changes the support state model.

**Recommendation: A.** It keeps the money gate as it is, needs no new state, and the user is not blocked, because closing the attempt is separate from resolving the case. B lets a person relabel a case that may have moved funds, which is the move `hasMoneyHistory` exists to prevent.

### C2. Who is assigned money cases, and who covers support when Charlie is not available?

6 Dec #9: no agent may be the only on-call backup. Up to devnet, Charlie is the only named human (7 Dec 16:44 #2). That decision names him reviewer and payments owner; it does not say he is assigned every money-related case. Both parts are new: needs Charlie.

- **A. Up to devnet, Charlie is the default assignee for every money-related case. Name a second human before the private alpha opens.** Until then, devnet cases wait for Charlie, with targets labelled "not a guarantee".
- B. Charlie is the default assignee. No second human for the alpha. Money cases pause while Charlie is away, and the alpha says so to users.
- C. Money cases go to a shared queue with no default assignee. An outside support contractor is the second human.

**Recommendation: A.** It matches his role under 7 Dec 16:44 #2 and meets 6 Dec #9 without new spend. B leaves users without cover. C needs spend and a new paid service, which needs separate approval with an amount, and a shared queue with no named owner hides who is accountable.

### C3. May an AI assistant send a reply the user sees?

- **A. No. The AI drafts; a named human sends.** Only `support-agent` entries reach the user.
- B. Yes, for information only (for example, explaining "Outcome unknown. Don't retry."), labelled as AI. Never on money decisions, resolution or appeals.
- C. No AI in support for v1.

**Recommendation: A** for the private alpha. It keeps a human on every user-facing word in a money case, and matches the current code (`validate.ts:133`). B can follow once there are real case numbers (in line with 9 Dec O6: targets after the first cohort).

### C4. When does a claim that has not completed open a case (O-5)?

No owner decision sets this (new: needs Charlie). A claim must not look failed when it is only slow, and a stuck claim must not go unseen. 6 Dec #5 keeps earned claims preserved; it does not set a timing.

- **A. Open the case at once, labelled "Claim not yet confirmed", not "failed".** The claim reference is linked as `unknown` until a receipt or reconciliation is observed.
- B. Open the case only after a fixed, published wait (for example, a number of blocks). The wait is a target, not a guarantee (`packages/support/src/sla.ts:14-16`).
- C. Open no case automatically. The user opens one through O-7.

**Recommendation: A.** It shows the true state at once and keeps missing evidence as `unknown`, so no number needs choosing. B leaves a window where a stuck claim is invisible and needs a wait length nobody has measured. C puts the burden on the user and breaks "one support trail" (VISION module G).
