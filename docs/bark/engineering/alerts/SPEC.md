# First-party informational alerts: spec

Queue item `spec-alerts-first-party`, written 9 Dec 2026. **Spec only. No code changes here, in BLOOM or in bark-recon.** BLOOM gets docs only until the bark-recon import (8 Dec 11:27). The code this spec describes is built later: in BLOOM after the import (7 Dec 23:15 Q6 b), on the recon package paths that the root-level import keeps (8 Dec I1).

| Fact | Value |
| --- | --- |
| Owner decision this rests on | 6 Dec #14: first-party informational alerts are allowed ("your transaction finalized", "your claim is available"). Third-party wallet-following alerts, copy/sniper execution and perps are deferred. |
| Other decisions applied | 6 Dec #5, #7, #10, #12, #17, #18, #21; 7 Dec 17:22 H17; 7 Dec 23:15 Q6; 8 Dec 11:27; 8 Dec F-all, F10; 8 Dec evening B1, B2, B11; 9 Dec O6; VISION principles |
| Input report | `~/code/bark-queue/reports/2026-12-08/res-launchpad-readiness-gaps.md`, gaps G1 and G9 |
| Code read | bark-recon `origin/frontier/round3b-2026-12` at `31f73c49` (8 Dec 2026 23:21), read with `git archive` into a temp folder. Nothing was built or run. |

Every `path:line` below is a bark-recon path **as read at `31f73c49`, not run**. Same-model AI reading is not an audit. Nothing here clears anything for devnet signing, mainnet or real funds.

In this document, "**new: needs Charlie**" marks a requirement that no dated owner decision covers yet. Each one is listed in section 7 with three options and a recommendation.

## 0. What exists today in bark-recon

- **Engine.** `packages/notify` has 8 closed categories (`packages/notify/src/types.ts:2-4`) and 4 channels (`types.ts:6`). Copy is fixed and neutral. Amounts, post text and case history are never rendered (`packages/notify/src/engine.ts:11-31`). The English copy is "Claims status changed.", "Lifecycle status changed.", "Support case status changed." and "Moderation status changed." (`packages/i18n/locales/en.json:187,191,195,199`).
- **Inbox.** In-app pull only: `GET /notifications/inbox` and an ack route (`packages/server/src/routes/notify/http.ts:112,123`; `docs/notifications.md:143-146`). Email, push and webhook rows are permanently `state: "disabled"` (`types.ts:84-96`; `packages/notify/src/delivery.ts:10`).
- **Preferences.** Per user, category and channel. A missing preference is not opt-in (`engine.ts:158-162`, `engine.ts:266-269`). Quiet hours and a daily digest set when a row becomes visible (`packages/notify/src/preferences.ts:146-163`). The inbox hides a row until that time (`engine.ts:331`).
- **Replay and dedupe.** A source event ID is a hash of the source identity (`packages/notify/src/sources.ts:78`). Replay identity is (user, event) (`engine.ts:262-263`). Dedupe suppresses a second event with the same (user, category, subject, channel) inside the window (`engine.ts:286-287`).
- **Durability.** None. The engine is "a bounded, single-process synthetic store" with no durable store (`engine.ts:81-84`; `docs/notifications.md:90-92`). Release status is `unavailable` / `frontier-pending` (`engine.ts:361-363`).
- **Source adapters that exist:** finalized launch/stage fixture records (`sources.ts:89-97`); lifecycle log records (`sources.ts:101-107`); claim record presence (`sources.ts:114-123`); support status changes and staff replies (`sources.ts:130-137`); social moderation actions, reversals and appeal decisions for the affected user only (`sources.ts:170-199`).
- **Source adapters that are missing** (report G1): nothing feeds order state (`packages/execution`), conditional orders (`packages/orders`), claim availability, listing moderation or project-chat moderation into the engine.
- **Wallet-following** (`wallet-activity`) is default-off and needs a trusted host binding (`engine.ts:106-109`).

## 1. Scope

### 1.1 In scope: first-party alert kinds for the launchpad (module A)

"First-party" here means: the alert is about the recipient's **own** order, claim, launch, support case or moderation case. It is never about another person's wallet.

| ID | Kind | Who receives it | Engine category | Status |
| --- | --- | --- | --- | --- |
| O1 | `order-finalized` | The user who placed the order | `orders` (new) | Needs a finality source (section 2.1) |
| O2 | `order-reverted` | The user who placed the order | `orders` (new) | Needs a finality source (section 2.1) |
| O3 | `order-outcome-unknown` | The user who placed the order | `orders` (new) | Source state exists |
| O4 | `order-attempt-closable` | The user who placed the order | `orders` (new) | **Blocked**: no B2 proof record exists yet |
| O5 | `order-triggered` | The owner of the conditional order | `orders` (new) | Source exists (`fired`); B1 "triggered" state missing |
| O6 | `order-trigger-expired` | The owner of the conditional order | `orders` (new) | Source exists |
| C1 | `claim-available` | The beneficiary | `claims` | **Blocked on F5** (claimability not computed) |
| C2 | `claim-record-updated` | The beneficiary | `claims` | Exists (presence only) |
| L1 | `launch-stage-recorded` | The launch creator | `lifecycle` | Exists (neutral copy) |
| L2 | `launch-graduated` | The launch creator | `lifecycle` | Needs a finality check on the step |
| L3 | `launch-needs-review` | The launch creator | `lifecycle` | Source events exist |
| S1 | `support-reply` | The case requester | `support` | Exists |
| S2 | `support-status-changed` | The case requester | `support` | Exists |
| M1 | `moderation-action` | The affected user only | `moderation` | Exists for social; missing for project chat |
| M2 | `moderation-decision` (reversal or appeal decision) | The affected user only | `moderation` | Exists for social |
| M3 | `listing-moderation` | The launch creator | `moderation` | Missing adapter |

Why each group is in scope:

- **O1–O3** are the 6 Dec #14 example "your transaction finalized", plus the two other ends a placed order can reach. O3 carries the 6 Dec #7 wording. A user who sees only "finalized" alerts would read silence as success. That breaks the VISION rule that missing evidence never implies safety.
- **O4** is the B2 (8 Dec evening) step that lets a user close a stuck attempt.
- **O5–O6** follow B1 (8 Dec evening): the keeper "watches the condition and alerts", and the order waits as "triggered" until the user signs or it expires.
- **C1** is the 6 Dec #14 example "your claim is available". **C2** is today's neutral notice and stays as it is.
- **L1–L3** tell a creator about their own launch: publication, graduation, migration, and stops that need review (VISION module A; module G "one support trail for uncertain funding, trades, migration and claims").
- **S1–S2** are module G support status, already built.
- **M1–M3** tell the affected user that a moderation action or decision touched them, so they can open Moderation and see their options. Appeal rights come from the moderation rules, not from the alert: 6 Dec #12 gives listing moderation (M3) one free independent appeal; B11 keeps lasting penalties appealable and says nothing about protective actions. So only M3 mentions the free appeal.

### 1.2 Out of scope

| Not covered | Reason |
| --- | --- |
| Third-party wallet-following alerts (`wallet-activity`) | Deferred by 6 Dec #14. The category stays default-off (`engine.ts:106-109`). No alert kind in this spec matches by wallet address or holder identity (`sources.ts:83-88`). |
| Copy-trading and sniper execution alerts (`packages/execution/src/copy-trade.ts`, `sniper.ts`) | Deferred by 6 Dec #14. |
| Perps | Deferred by 6 Dec #14. |
| Alerts to token holders about someone else's launch | Needs a holder-to-user match, which is wallet inference. See question Q2. |
| Market alerts (price, liquidity, spread, sentiment: `packages/alerts`, category `market-alert`) | Observed market data, not the recipient's own status. A separate surface, gated by the publication check (`engine.ts:45`). This spec does not change it. |
| Launch promotion ("new launch") | Promotion, not information. Gated by the promotion check (`engine.ts:44`). |
| Social notices (follows, posts, friendships) | Module E, later. Unchanged. |
| Amounts, prices, token names or fee figures inside an alert | The engine never renders financial fields (`engine.ts:11-12`). Keeping it so avoids a spoofed token name in an alert and keeps every fee rule out of this path (7 Dec 17:22 H17; 8 Dec F-all). |
| Any alert that trades, signs, retries or pre-fills a transaction | VISION: a notice grants no trading authority. B1: the user must sign. |
| Email, push, webhook, Telegram | Not for the private alpha. See section 4 and question Q4. |

## 2. Sources: which state change produces which alert

The trusted host binds each source record to its recipients. An adapter never looks up a wallet owner, a follower or a holder (`docs/notifications.md:18-20`; `sources.ts:11-21`). That keeps 6 Dec #14's deferral of wallet-following.

**Owner binding is missing for orders.** `OrderRecord` has no owner or account field (`packages/execution/src/order-state.ts:42-54`). The conditional `Order` has none either (`packages/orders/src/orders.ts:30-45`). The host must bind the order to the account that placed it at order entry. It must not derive the recipient from the signing wallet. (Rests on 6 Dec #14: no wallet-following.)

### 2.1 Orders (`packages/execution`, `packages/orderentry`)

The order states are `quoted`, `signed`, `submitted`, `unknown-pending-reconciliation`, `pending`, `landed`, `failed`, `expired` and `rejected` (`order-state.ts:25-34`). `landed`, `failed`, `expired` and `rejected` are terminal (`order-state.ts:73-78`).

| Source change | Alert | Notes |
| --- | --- | --- |
| A chain status with `confirmationStatus: "finalized"` and `err: null` is observed for the order's signature | O1 `order-finalized` | `landed` alone is **not** enough. `applyChainStatus` sets `landed` for `confirmed` **or** `finalized` (`order-state.ts:242,250-253`). The record does not keep which one it saw. Worse, once an order is `landed`, a later status is ignored (`order-state.ts:232-234`), so the record can never move from confirmed to finalized. A finality source is therefore needed: either the reconciler records the observed commitment level, or a separate finality check feeds the adapter. The implementation item picks one. |
| A chain status with `confirmationStatus: "finalized"` and a non-null `err` | O2 `order-reverted` | `failed` means "landed and reverted" (`order-state.ts:9`, `243-247`). As with O1, the record does not say whether it was confirmed or finalized. |
| The order is in `unknown-pending-reconciliation` **and** an observed block height is above its `lastValidBlockHeight` (`order-state.ts:50`) | O3 `order-outcome-unknown` | Two paths reach this: a signed order passes its block height (`expireStale`, `order-state.ts:275-282`), or a null or malformed status is seen for an order whose block height has already passed (`order-state.ts:236-239`). The order is marked `replaceable: false` (`order-state.ts:179`). Order entry refuses to cancel while signing, signed or submitted, citing "Outcome unknown. Don't retry." (`packages/orderentry/src/entry.ts:151-162`). `applyChainStatus` ignores its block-height argument (`order-state.ts:224`), so the adapter compares the poller's observed height with `lastValidBlockHeight` itself. O3 is a warning, never a B2 proof (O4). |
| A null or malformed status while the block height has **not** passed | none | A signature status is normally null for a short time right after sending, and any null status moves a `submitted` or `pending` order to `unknown-pending-reconciliation` (`order-state.ts:236-239`). Alerting then would raise "Outcome unknown. Don't retry." on most ordinary orders and weaken the warning. The order view shows "unknown" with the same wording, so nothing is hidden. If the order is still unresolved once the height passes, O3 is sent then. |
| A B2 proof record: the transaction can no longer land (validity window passed, checked at finality) **and** did not execute (no matching transaction on the user's address in that window) | O4 `order-attempt-closable` | **No such record exists at `31f73c49`.** `replaceable?: false` notes that "absence after submission requires a separate owner-approved receipt" (`order-state.ts:45-46`). O4 is emitted only from that receipt, never from a timer, an expiry or a missing status. |
| `pending` (processed, not confirmed) | none | Shown in the order view, not alerted. |
| `landed` or `failed` seen only at `confirmed` | none | Shown in the order view as "confirmed, not final". No alert, because 6 Dec #14's example is "finalized". |
| `expired` (an unsigned quote) or `rejected` (refused before flight) | none | The user is present at order entry when these happen (`order-state.ts:210-215`, `284`). |
| Wallet declined to sign | none | `markSigningDeclined` (`entry.ts:141-149`). The user did this themselves. |

Settlement is separate. `landed` is "not did what you were told" (`packages/execution/src/settlement.ts:4-7`). O1 says the transaction finalized. It never says the order filled, and it never states an amount. The order view shows the settlement report (`settlement.ts:34`). (Rests on VISION: keep fact and interpretation apart.)

### 2.2 Conditional orders (`packages/orders`)

| Source change | Alert | Notes |
| --- | --- | --- |
| `tick` returns the order in `fired` (`packages/orders/src/keeper.ts:37`, `65`, `81-82`) | O5 `order-triggered` | Under B1 a fired order does not trade. It waits as "triggered" until the user signs or it expires. `OrderStatus` today is `open`, `fired`, `cancelled`, `expired` (`orders.ts:21`). There is no "triggered, waiting for signature" status and no expiry for that wait. The implementation item adds them (CRITICAL, see section 5). |
| `tick` returns the order in `expired` (`keeper.ts:19-24`; `orders.ts:119-121`) | O6 `order-trigger-expired` | Nothing was traded. |
| A triggered order's signing window ends with no signature | O6 `order-trigger-expired` | Needs the new status above. |
| `evaluate` returns `wait` because no usable price exists (`orders.ts:128`) or migration cannot be observed (`orders.ts:137-138`) | none | A missing price is not a condition. No alert says "your condition was not met". |

### 2.3 Claims (`packages/ledger`, `packages/api`)

| Source change | Alert | Notes |
| --- | --- | --- |
| A computed, authorised "claimable now" amount above zero for this beneficiary | C1 `claim-available` | **Blocked on F5.** `canClaim` always returns `false` (`packages/ledger/src/stubs.ts:48-51`). The R1 claims view keeps `claimable`, `eligibility` and `payout` as F5 pending (`packages/api/src/views/r1/claims.ts:8-16`). `claimStatus` reports record presence only (`packages/ledger/src/status.ts:1`, `9-10`, `12-32`). Until F5 ships, C1 is never emitted. |
| An observed journal entry or claim receipt for this beneficiary | C2 `claim-record-updated` | Exists (`sources.ts:114-123`). Keeps today's neutral copy "Claims status changed." It must never be reworded to "available". |

Under the zero-fee default (8 Dec F1 B, F2, F10) many launches may accrue nothing. C1 is then simply never emitted. A claim that is accrued but too small to pay out is preserved (6 Dec #5) but is not "available", so it does not produce C1.

### 2.4 Launch lifecycle and migration (`packages/lifecycle`)

Lifecycle event types are listed at `packages/lifecycle/src/events.ts:4-9`. The adapter today turns any accepted log record into "Lifecycle status changed." It uses the log clock `recordedAt`, not chain time (`sources.ts:99-107`; `events.ts:42-46`). A log record is "a status-record update only, not a proved or completed lifecycle effect" (`sources.ts:99-100`).

| Source event type | Alert | Notes |
| --- | --- | --- |
| `publication-observed`, `curve-trading-observed`, `graduation-pending-observed`, `migration-started` | L1 `launch-stage-recorded` | Neutral copy as today. |
| `graduation-observed` or `direct-pool-observed`, **and** the step's `finality` evidence is `observed` with value `finalized` | L2 `launch-graduated` | Confirmation does not establish finality (`packages/lifecycle/src/states.ts:53-55`). If finality is `unknown` or `unavailable` (`packages/project/src/types.ts:29-32`), the event produces L1 only. |
| `incomplete-recorded`, `failure-recorded`, `reconciliation-required` | L3 `launch-needs-review` | The only next steps are review actions, "never authority to initiate or repeat an effect" (`states.ts:23-26`). The alert says do not retry. |
| `validation-recorded`, `funding-started`, `creator-departure-recorded` | none | The creator caused these, or they are not about the creator's own status. |

### 2.5 Support (`packages/support`)

| Source change | Alert | Notes |
| --- | --- | --- |
| `response-recorded` by staff (`packages/support/src/types.ts:120`) | S1 `support-reply` | Exists (`sources.ts:130-137`). Requester entries and the actor are excluded. |
| `status-changed` to `in-progress`, `waiting-on-user` or `resolved` (`types.ts:12-13`, `124-125`) | S2 `support-status-changed` | Exists. The case view shows the status. Resolution text is never copied into the alert. |

### 2.6 Moderation (`packages/community`, `packages/messaging`)

| Source change | Alert | Notes |
| --- | --- | --- |
| A social moderation action on the user (`packages/community/src/moderation-rules.ts:12`) | M1 `moderation-action` | Exists (`sources.ts:170-180`). Affected user only, never the reporter or moderator. |
| A project-chat moderation action on the user (`packages/messaging/src/moderation.ts`) | M1 `moderation-action` | **Missing adapter.** `packages/messaging/src` has no notify wiring. |
| A reversal or appeal decision (`moderation-rules.ts:13`, `15`) | M2 `moderation-decision` | Exists (`sources.ts:182-193`). |
| A listing decision `remove-from-listing` or `label` on the creator's launch (`packages/community/src/moderation-workspace.ts:13`) | M3 `listing-moderation` | **Missing adapter.** The listing policy is still `TODO(frontier: F14)` (`moderation-workspace.ts:203`). M3 follows that policy and is emitted only for a recorded decision, never for a report or an escalation. |

## 3. Honesty rules

Each rule applies to every alert kind.

| ID | Rule | Rests on |
| --- | --- | --- |
| H1 | **No unobserved finality.** An alert says "finalized" only when a `finalized` commitment was observed for that exact signature or step. `confirmed`, `landed`, a log record, a timer or an expiry never counts as finality. | 6 Dec #14; VISION (keep fact and interpretation apart) |
| H2 | **Unknown stays unknown.** O3 says "Outcome unknown. Don't retry." word for word. No alert says "failed", "expired", "cancelled" or "nothing happened" for an order in `unknown-pending-reconciliation`. A source that is `unknown` or `unavailable` produces no success alert. | 6 Dec #7; VISION (unknown, unavailable and observed are separate) |
| H3 | **A missing alert means nothing.** The inbox page states that alerts are informational and that a missing alert does not mean nothing happened. The order, claim and launch views remain the record. | VISION (missing evidence never implies safety) |
| H4 | **No authority.** An alert carries a link to a view and nothing else. It has no "sign", "retry", "buy", "sell" or "claim now" action. A link never opens a pre-filled signable transaction. Reading or acknowledging an alert grants nothing (`docs/notifications.md:30-32`). | VISION (a notice grants no trading authority); 6 Dec #16 (user's own wallet signs) |
| H5 | **Triggered is not traded.** O5 says that nothing has been traded, that the user must review and sign to trade, and that a stop is not protection. | 8 Dec evening B1 |
| H6 | **Closing needs proof and fresh consent.** O4 is sent only from a B2 proof. It says the attempt can no longer land and did not execute. Placing a new order needs fresh consent in the order view. | 8 Dec evening B2; 6 Dec #7 |
| H7 | **Claims are not money until F5.** C2 never says a claim is payable, a balance exists or an amount is due (`docs/notifications.md:21-23`). C1 stays off until F5 computes claimability. | 6 Dec #14; 6 Dec #5 |
| H8 | **No amounts, prices, token names or fees** in alert text. The view shows them with their source and time. | VISION (show source, time, coverage); 7 Dec 17:22 H17 and 8 Dec F-all (this path never touches fee figures) |
| H9 | **Label test data.** Every alert from devnet, localnet or a synthetic source carries a visible label: "Devnet test. Not real funds." or "Synthetic". | VISION (label synthetic data); CLAUDE.md "Product honesty" |
| H10 | **Latest state wins.** A newer state for the same order, claim, launch or case is never hidden by dedupe. It replaces the older alert. If O3 is followed by O1, the user sees O1, and O3 is marked "superseded". | 6 Dec #7; VISION (recover the state of the transaction) |

### 3.1 Exact English copy

The copy is fixed text with no inserted values. Swedish is drafted later and needs human review (`docs/notifications.md:64-65`).

| ID | Title | Body |
| --- | --- | --- |
| O1 | Transaction finalized | Your transaction is finalized on chain. Open the order to see the result. |
| O2 | Transaction failed on chain | Your transaction is finalized on chain, but it failed. The trade did not happen. Network costs may still apply. Open the order for details. |
| O3 | Outcome unknown. Don't retry. | We cannot yet tell whether your transaction landed. Do not place it again. We keep checking. Open the order for its status. |
| O4 | Earlier order can be closed | Your earlier order can no longer land, and it did not execute. You can close it. A new order needs your fresh confirmation. |
| O5 | Your order's condition was met | Nothing has been traded. To trade, review the order and sign it in your wallet before it expires. A stop is not protection: the price may have moved past your level. |
| O6 | Order expired | Your order expired. Nothing was traded. |
| C1 | Claim available | A claim is available for you. Open Claims to review it. |
| C2 | Claims status changed | Claims status changed. |
| L1 | Launch status changed | Lifecycle status changed. |
| L2 | Launch graduated | Your launch's graduation is finalized on chain. Open the launch for details. |
| L3 | Launch needs review | A step of your launch needs review. Do not retry it. Open the launch to see what is known. |
| S1 | Support replied | Support case status changed. |
| S2 | Support case updated | Support case status changed. |
| M1 | Moderation action | Moderation status changed. Open Moderation to see your options. |
| M2 | Moderation decision | Moderation status changed. |
| M3 | Listing moderation | A moderation decision affects your launch's listing. You can appeal once for free. |

O2 mentions network costs because a reverted transaction still pays them (`order-state.ts:9`, "funds moved, the trade did not happen"). It states no amount (H8). M3 mentions the free appeal, which 6 Dec #12 grants for listing moderation. M1 covers social and project-chat moderation, where no free appeal has been granted, so it promises none. S1 and S2 keep today's copy, because case text is never rendered (`sources.ts:125-129`).

## 4. Delivery for the private alpha

| ID | Requirement | Rests on |
| --- | --- | --- |
| D1 | **In-app pull only.** The inbox is read through `GET /notifications/inbox` and acknowledged through the ack route. No email, push, webhook or Telegram. The disabled outbox rows stay disabled. A queued row is never described as sent. | **new: needs Charlie** (Q4). Matches the current code (`delivery.ts:10`; `docs/notifications.md:25-27`) and the report's G9. |
| D2 | **Opt-in.** A user turns each category on. A missing preference is not opt-in (`engine.ts:266-269`). | 6 Dec #14; 6 Dec #10 (Q05 privacy with the legal team) |
| D3 | **Safety kinds and preferences.** Proposal: O3, O4 and O5 are visible in the inbox even without a saved preference, and a user cannot turn them off; turning off the `orders` category hides only O1, O2 and O6. This overrides the engine rule that a missing preference is not permission (`engine.ts:158-162`, `engine.ts:266-269`). 6 Dec #7, B1 and B2 decide what the order view shows, not notification consent. Until Charlie answers, the engine's current opt-in rule applies to O3, O4 and O5 too, and the order view stays the record. | **new: needs Charlie** (Q5) |
| D4 | **Durable inbox.** An alert that is not yet acknowledged survives a process restart and a deploy. Its replay identity also survives, so a restart never shows one occurrence twice or loses it. The engine today keeps everything in memory (`engine.ts:81-84`). | **new: needs Charlie** (Q1) |
| D5 | **Dedupe per kind and occurrence.** Today's dedupe key is (user, category, subject, channel) (`engine.ts:286`). For orders that would hide O1 if it came within the window after O3 on the same order. The key must include the alert kind, and a newer state replaces an older one (H10). Two distinct orders never mute each other: the subject is the order's request ID, not the token or project. | 6 Dec #7; VISION |
| D6 | **Stable identity and time.** The event ID is a hash of the source identity: request ID, alert kind and signature for orders (`sources.ts:78`). `observedAt` is the original observation time in whole seconds. Order records keep milliseconds (`order-state.ts:109`, `Date.now()`), so the adapter divides by 1000 and rounds down. Retry time is never used (`types.ts:10-11`). | Existing engine contract |
| D7 | **Quiet hours and safety kinds.** Proposal: O3, O4 and O5 are visible at once, even inside quiet hours or with a daily digest. Today the inbox hides a row until its quiet hours end (`engine.ts:331`). Reason: a user who opens the app at night should still see "Outcome unknown. Don't retry." before placing a new order. Until Charlie answers, the engine's current quiet-hour rule applies. | **new: needs Charlie** (Q5; see also Q3) |
| D8 | **Quiet hours for other kinds.** For the in-app inbox, quiet hours and the digest do not apply. They apply only to interruptive channels, which are off for the alpha. | **new: needs Charlie** (Q3) |
| D9 | **Retention.** The retention period is a Q05 legal question. The synthetic 7-day value is not a policy (`docs/notifications.md:12-17`). An alert expires no earlier than its source state is resolved: O3 and O5 stay until superseded or acknowledged. | 6 Dec #10 (legal team, now); 6 Dec #7 |
| D10 | **Account scope.** A user sees only alerts bound to them. A foreign or unavailable item returns the same 404 (`docs/notifications.md:148-149`). | Existing engine contract; 6 Dec #21 / 9 Dec O6 (private alpha access) |

## 5. Acceptance criteria

Every test runs offline on synthetic or localnet records. Each test is written separately from the implementer session where it touches order state (CRITICAL; see the review tier below).

### O1 `order-finalized`
1. A `finalized` status with `err: null` for the order's signature produces exactly one O1 for the bound user.
2. A `confirmed` status alone produces no O1. The order view shows "confirmed, not final".
3. A `confirmed` status, then a `finalized` status for the same signature, produces O1. This test fails today because of `order-state.ts:232-234`.
4. Replaying the same finalized observation, or restarting the process and replaying it, produces no second O1.
5. O1 contains no amount and no token name. It links to the order view.

### O2 `order-reverted`
1. A `finalized` status with a non-null `err` produces O2 and no O1.
2. O2 says the trade did not happen and states no amount.

### O3 `order-outcome-unknown`
1. A signed order past its block height (`expireStale`, `order-state.ts:275-282`) produces O3. A `null` or malformed status seen for an order whose observed block height is above its `lastValidBlockHeight` produces O3 (`order-state.ts:236-239`).
2. A `null` or malformed status seen **before** the order's block height passes produces no O3. The order view shows "unknown". If the order is still unresolved when a later poll observes a height above `lastValidBlockHeight`, exactly one O3 is produced then.
3. O3's title is exactly "Outcome unknown. Don't retry."
4. Visibility without a saved preference and during quiet hours follows Charlie's answer to Q5 (D3, D7). Until then, the engine's current preference and quiet-hour rules apply.
5. O3 followed by O1 within the dedupe window shows O1. O3 is marked superseded, not deleted silently (H10, D5).
6. O3 has no action other than a link to the order view (H4).

### O4 `order-attempt-closable`
1. With no B2 proof record, nothing produces O4: not block height, not a timeout, not a missing status, not a wallet timeout.
2. A B2 proof record with both parts observed (cannot land, checked at finality; and no matching transaction in the window) produces O4.
3. A proof with either part `unknown` or `unavailable` produces no O4.
4. O4's link opens the order view. It does not open a new order with pre-filled values.

### O5 `order-triggered`
1. A keeper `fired` result produces O5 for the order's owner, and the order moves to "triggered, waiting for signature". No transaction is built, signed or sent by the keeper.
2. O5's body contains "Nothing has been traded" and "A stop is not protection".
3. An order that waits because no usable price exists produces no alert.
4. O5's visibility during quiet hours follows Charlie's answer to Q5 (D7).

### O6 `order-trigger-expired`
1. A keeper `expired` result produces O6.
2. A triggered order whose signing window ends with no signature produces O6, and the order can no longer be signed.

### C1 `claim-available`
1. With F5 pending (`canClaim` returns `false`), no input produces C1.
2. Once F5 ships: a computed claimable amount above zero produces C1; zero, `unknown` or `unavailable` does not.
3. An accrued amount that is too small to pay out produces no C1 and stays preserved (6 Dec #5).

### C2 `claim-record-updated`
1. An observed journal entry or receipt for the bound beneficiary produces C2 with the copy "Claims status changed."
2. A record for a different beneficiary or project, or with `unknown` beneficiary evidence, produces nothing (`sources.ts:115-120`).

### L1–L3 launch lifecycle
1. Each event type in section 2.4 produces the listed kind for the launch creator only.
2. `graduation-observed` with `finality` `unknown` produces L1, not L2.
3. `graduation-observed` with `finality` observed as `finalized` produces L2.
4. `reconciliation-required` produces L3, whose body contains "Do not retry it".
5. No lifecycle alert goes to a token holder (Q2 default).

### S1–S2 support
1. A staff reply produces S1 for the requester. A requester's own entry produces nothing.
2. A status change produces S2. No case text is in the alert.

### M1–M3 moderation
1. A social or project-chat action on a user produces M1 for that user only. The reporter and the moderator get nothing.
2. A reversal or appeal decision produces M2 for the affected user only.
3. A recorded `remove-from-listing` or `label` decision produces M3 for the launch creator. A report or an escalation produces nothing.
4. M3's body mentions the free appeal. M1's body promises no appeal.

### All kinds
1. Every devnet, localnet or synthetic alert shows the H9 label.
2. The inbox page shows the H3 sentence.
3. After a process restart, every unacknowledged alert is still listed once (D4).
4. A user cannot list or acknowledge another user's alert (D10).
5. No alert text contains a number taken from the source record.

### Review tier

- Changes to `packages/execution` and `packages/orders` (finality recording, the B1 triggered status and expiry, the B2 proof record) are **CRITICAL**: money, settlement and order state. Two fresh reviewers from different Claude models, separately written test-only checks, CONTROL, and Charlie's merge as sign-off (CLAUDE.md "Models and review"; 8 Dec evening C). `packages/execution` is a protected folder and follows the one-at-a-time rule (9 Dec O1).
- Changes inside `packages/notify`, `packages/i18n` and the source adapters only are **STANDARD**.

## 6. Files a later implementation item would touch (proposal only)

Paths are bark-recon paths at `31f73c49`. The root-level import keeps them (8 Dec I1). Nothing below is changed by this spec.

| File | Change | Tier |
| --- | --- | --- |
| `packages/notify/src/types.ts` | Add the `orders` category and an alert `kind` field on `NotificationEvent` and `InboxItem`. | STANDARD |
| `packages/notify/src/engine.ts` | Rules per kind; dedupe key with the kind; "latest state wins" supersede (H10, D5); safety-kind visibility without preference and during quiet hours as Charlie decides in Q5 (D3, D7). | STANDARD |
| `packages/notify/src/sources.ts` | New adapters: `orderNotificationEvent`, `conditionalOrderNotificationEvent`, `claimAvailabilityNotificationEvent` (off until F5), `listingModerationNotificationEvent`, `chatModerationNotificationEvent`. Per-type mapping in `lifecycleNotificationEvent` with the finality check (L2). | STANDARD |
| `packages/notify/src/store.ts` (new) | Durable inbox and replay store (D4), if Q1 is answered (a). | STANDARD |
| `packages/i18n/locales/en.json`, `sv.json` | Copy from section 3.1. | STANDARD |
| `packages/execution/src/order-state.ts` | Record the observed commitment level so a `landed` order can later be marked finalized (section 2.1). Or: leave it and add a finality check that feeds the adapter. | CRITICAL |
| `packages/orders/src/orders.ts`, `keeper.ts` | B1 "triggered, waiting for signature" status and its expiry. | CRITICAL |
| New B2 proof record (place to be chosen by its own item) | "Cannot land and did not execute" receipt (B2). | CRITICAL |
| `packages/server/src/routes/notify/http.ts` | Return the `kind` and the superseded flag. No new route. | STANDARD |
| `docs/notifications.md` | Document the kinds, safety defaults and durability. | STANDARD |
| `packages/notify/test/*.synthetic.test.ts` | Tests for section 5. | STANDARD (CRITICAL parts written separately) |

Suggested split into queue items, one PR each: (1) notify kinds, copy, dedupe, safety defaults and the existing adapters (STANDARD); (2) durable store (after Q1); (3) order finality source and O1–O3 adapter (CRITICAL); (4) B1 triggered status and O5–O6 (CRITICAL); (5) B2 proof record and O4 (CRITICAL); (6) listing and chat moderation adapters (STANDARD, after the F14 listing policy); (7) C1, after F5.

## 7. Questions for Charlie

### Q1. Must the alpha inbox survive a restart?

The engine keeps alerts in memory only (`engine.ts:81-84`). A restart loses every unacknowledged alert, including "Outcome unknown. Don't retry."

- (a) Yes. Build a durable inbox and replay store before the private alpha (D4).
- (b) No. Keep it in memory for the alpha and show "Alerts may be lost after maintenance" on the inbox.
- (c) No inbox for the alpha. Users see status only in the order, claim and launch views.

**Recommendation: (a).** The order store already persists for the same reason ("we lost your order" is the worst sentence, `packages/execution/src/order-store.ts:4-6`). An alert that warns against a second trade should not vanish on a deploy.

### Q2. Who hears about a launch's graduation or migration?

- (a) The creator only, for the alpha.
- (b) The creator, plus users who press "follow this launch" on the launch page (an explicit opt-in, no wallet lookup).
- (c) The creator plus every holder, matched from linked wallets.

**Recommendation: (a) for the alpha, (b) later.** (c) needs a wallet-to-user match, which is close to the wallet-following that 6 Dec #14 defers. Holders still get O5 if they set a graduation or migration order.

### Q3. Do quiet hours apply to the in-app inbox?

Q5 decides whether safety kinds O3, O4 and O5 bypass quiet hours (D7). This question is about the other kinds.

- (a) No. The in-app inbox is pull-only and does not interrupt anyone, so every item shows at once. Quiet hours apply only to interruptive channels later.
- (b) Yes, as the engine does today: rows stay hidden until quiet hours end.
- (c) Remove quiet hours and the digest from the alpha entirely.

**Recommendation: (a).** Hiding a row the user is actively looking for helps no one. Keeping the setting for later channels costs nothing.

### Q4. Which delivery channels does the private alpha use?

- (a) In-app pull only. Email, push, webhook and Telegram stay off.
- (b) In-app, plus opt-in email after the legal team answers the Q05 privacy questions (6 Dec #10).
- (c) In-app, plus Telegram through the existing `packages/alerts` sender.

**Recommendation: (a).** It matches the code today (`delivery.ts:10`) and needs no new legal answer, provider or spend. Revisit with numbers from the first alpha cohort (9 Dec O6).

### Q5. Can a user turn off the safety alerts O3, O4 and O5, and do they bypass quiet hours?

The engine treats a missing preference as no permission (`engine.ts:158-162`, `engine.ts:266-269`), and its privacy questions are still with the legal team (6 Dec #10; `docs/notifications.md:14-16`). 6 Dec #7, B1 and B2 decide what Bark shows about an order, not whether an alert about it is sent. D3 and D7 wait for this answer.

- (a) Always on. O3, O4 and O5 show without a saved preference, cannot be turned off, and ignore quiet hours and the digest.
- (b) On by default. O3, O4 and O5 show without a saved preference and ignore quiet hours, but a user can turn them off. The order view stays the record either way.
- (c) Opt-in like every other category. No safety exception; quiet hours apply as for other kinds. The order view is the record.

**Recommendation: (b).** These alerts are about the user's own order, shown only inside the app, so they reveal nothing the order view does not already show. Showing them by default protects a user who never visited the settings from placing a second trade. Letting the user turn them off keeps the engine's consent model, and the legal team can confirm the default with the other Q05 privacy answers.

---

Same-model review only; not an audit; nothing here is cleared for real funds.
