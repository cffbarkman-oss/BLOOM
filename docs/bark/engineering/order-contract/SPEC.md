# Bark order contract and venue mapping

Status: design proposal, 2026-12-08. Docs only. It changes no code, adopts no venue and sets no fee. Nothing here is cleared for real funds.

Updated 2026-12-09: owner picks B1 (no custody) and B2 (wallet never answers), 8 Dec 2026 23:10, are applied in §1.4 and §3. Both are decided and no longer open. New points that need Charlie are listed in §7.

Implementation happens in bark-recon, not BLOOM (owner, 8 Dec 11:27).

## 0. Sources and evidence marks

| Key | Source | Date |
| --- | --- | --- |
| BR | bark-recon `origin/frontier/round3b-2026-12` at `765cf3f47f51385c09d1f620fd9fd9e5d159d8cb`. Paths and line numbers below are for this commit. bark-recon #21 merged later the same day (`ed3e8fac`); where that changes a fact, the text says so. Re-check line numbers at your own base. | read 2026-12-08 |
| R11 | `/home/bark/code/bark-queue/reports/2026-12-08/research-11-competitor-api-docs-survey.md` (netcup, not in git). §1 order types, §2 fees, §3 quotes, §4 safety. | 2026-12-08 |
| JD | `/home/bark/code/bark-queue/reports/2026-12-08/res-jupiter-v2-delta.md` (netcup, not in git) | 2026-12-08 |
| PD | `phase-a/launchpad/research/sources/pump-fun__pump-public-docs/` in this repo | pinned 2026-10-25, not re-checked |
| DEC | Bark owner decisions (`DECISIONS.md` in the context pack) | as dated |

Marks on venue facts:

- **observed-doc**: read in vendor documentation on the date given. It is a vendor claim. No behaviour was tested.
- **observed-capture**: recorded in BR from mainnet bytes on the date given. It can be out of date.
- **IDL**: taken from the vendor SDK's IDL (4.3.1) as carried in BR. It names an instruction or field. It is not an observation of behaviour.
- **unverified**: not established. The source and date say what was looked at. Unverified never means "works" or "safe".

## 1. Order contract

### 1.1 Types

A sketch, not code. All amounts are integers in atomic units. Prices are exact fractions, never floating point.

```ts
type Atomic = bigint;
type Mint = string;
type Fraction = { num: bigint; den: bigint };          // den > 0

type Observed<T> =                                     // three separate states (VISION)
  | { status: "observed"; value: T; source: string; observedAt: number; slot?: number }
  | { status: "unknown" | "unavailable"; reason: string; checkedAt: number };

interface OrderTerms {                                 // frozen at consent
  orderId: string;
  owner: string;              // wallet that holds the funds and signs
  recipient: string;          // v1: must equal owner
  inputMint: Mint;
  outputMint: Mint;
  assetMint: Mint;            // the token the order is about: input or output
  quoteMint: Mint;            // the other one
  amount:
    | { basis: "exact-in"; inAtomic: Atomic }
    | { basis: "exact-out"; outAtomic: Atomic; maxInAtomic: Atomic };
  minimumReceiptAtomic: Atomic;                        // > 0, in outputMint
  slippageBps: number;                                 // integer 0..10000
  maxTotalDebit: { mint: Mint; atomic: Atomic }[];     // hard bound, all costs included
  maxPriorityFeeLamports: Atomic;
  maxTipLamports: Atomic;
  allowedVenues: string[];
  createdAt: number;
  expiresAt?: number;                                  // required for every standing order
  cancellation: { until: "wallet-handoff" };           // v1 has one value (§1.4)
  recovery: { unknownOutcome: "reconcile-no-retry"; replacement: "none" };   // v1 (§1.4)
  kind: Kind;
}

type Kind =
  | { type: "market" }
  | { type: "limit"; limitPrice: Fraction }            // quote per asset
  | { type: "conditional"; trigger: Trigger }
  | { type: "migration-wait" };

type UsdBasis = { source: string; maxUsdAgeSeconds: number };   // named at consent
type Op = "above" | "below";

type Trigger =
  | { on: "price"; op: Op; unit: "quote-per-asset"; price: Fraction; maxAgeSeconds: number }
  | { on: "price"; op: Op; unit: "usd-micro-per-asset"; price: Fraction /* per atomic unit */; usd: UsdBasis;
      maxAgeSeconds: number }
  | { on: "market-cap"; op: Op; unit: "quote-atomic"; target: Atomic;
      supplyBasis: "circulating" | "fdv"; maxAgeSeconds: number }
  | { on: "market-cap"; op: Op; unit: "usd-micro"; target: Atomic; usd: UsdBasis;
      supplyBasis: "circulating" | "fdv"; maxAgeSeconds: number }
  | { on: "trailing"; distanceBps: number /* 1..10000, sell only */; maxAgeSeconds: number }
  | { on: "time"; at: number };

// What a keeper evaluates. Every observation is bound to a mint (§1.3 invariant 1).
// USD per atomic asset = price × the USD rate of the quote mint.
type KeeperObservation =
  | { type: "price"; mint: Mint; quoteMint: Mint; venue: string; pool: string;
      price: Observed<Fraction> }                       // quote per asset
  | { type: "supply"; mint: Mint; basis: "circulating" | "fdv";
      supply: Observed<{ atomic: Atomic; mintAuthority: "revoked" | "active" }> }
  | { type: "usd-rate"; mint: Mint /* the quote mint */;
      microUsdPerAtomic: Observed<Fraction> }
  | { type: "migration"; mint: Mint; quoteMint: Mint;
      migration: Observed<{ pool: string; at: number }> };
```

### 1.2 Meaning of the four kinds

| Kind | Meaning | Closest thing in BR today |
| --- | --- | --- |
| market | Execute once, now, within the floor. | `Trigger {kind:"immediate"}`, `packages/orders/src/orders.ts:15-19` |
| limit | Execute only at the limit price or better. Slippage never widens the limit. | None. BR's `price` trigger starts a market-style order. R11 §1 asks for this distinction. |
| conditional | A met condition lets a market-style attempt start, bounded by the floor and slippage. | `price`, `time`, `trailing` (`orders.ts:15-45`, `keeper.ts:52-74`). No market-cap trigger. |
| migration-wait | Execute once, after the token's verified migration to its AMM pool. | `{kind:"event", event:"migration"}` (`orders.ts:136-149`) |

### 1.3 Invariants

1. **Mint binding.** `assetMint` is one of `inputMint` or `outputMint`. An observation is used only if its mint matches the order: price and migration observations match `assetMint` and `quoteMint`; supply matches `assetMint`; a USD rate matches `quoteMint` and comes from the source the order names. On a mismatch nothing fires and no state changes, including the trailing high-water mark. A price or migration read from a pool counts for a mint only after the pool identity check (§2.5).
   - Gap today: `Order` has a `mint` (`orders.ts:32`) but `Market` has none, and neither does its `lastEvent` (`orders.ts:47-55`). `tick` applies one snapshot to all orders (`keeper.ts:37`). This is finding **execution-003**. It is **open**. Its fix is queued as `exec-01-keeper-market-mint` (owner N3, N5) and it is not closed until that merges.
2. **Slippage** is an integer from 0 to 10,000 bps, everywhere (owner N7). Gap today: `parsePolicy` accepts up to 100,000 (`packages/execution/src/policy.ts:48`). The fix is assigned to `prot-01` (N7).
3. **Minimum receipt** is above zero and is enforced inside the transaction, not only in Bark. `OrderEntry` already refuses `minOut <= 0` (`packages/orderentry/src/entry.ts:96-101`). So 10,000 bps never produces a zero floor. The floor must hold for what the user receives, after fees. Until that is qualified for a venue path and side (§2.1), refuse consent for it.
4. **Floor at execution** = the higher of the consented `minimumReceiptAtomic` and the fresh quote less `slippageBps`. A later quote never lowers the consented floor. For a stop, this means a fast fall can stop the exit from executing. Say so before consent. For exact-out, the receipt is `outAtomic`; slippage bounds the input and never lifts it above `maxInAtomic`.
5. **Limit floor.** `limitPrice` is atomic quote per atomic asset. For exact-in: buy `minimumReceipt >= ceil(in × den / num)`; sell `minimumReceipt >= ceil(in × num / den)`. Round up. For exact-out: buy `maxInAtomic <= floor(out × num / den)`; sell `maxInAtomic <= floor(out × den / num)`. So a fill is never worse than the limit.
6. **Evidence.** Missing, stale or invalid price, supply, migration or block height means wait or refuse. Never fire. BR already waits on an unusable price (`orders.ts:72-79`, `127-128`) and refuses unavailable gate values (`packages/execution/src/gates.ts:60-98`).
7. **One attempt at a time.** The order is persisted as `triggered` before the user is alerted, and as `fired` before a transaction is built. The attempt is persisted as `handed-off` before the transaction is given to a wallet (§1.4). Today the keeper is pure and a still-open order fires again on every tick unless the caller marks it (`keeper.ts:37-87`).
8. **Terms are immutable.** A change is a cancel plus a new consent.

### 1.4 States

Two levels. The **order** is the user's standing instruction. An **attempt** is one transaction. It uses `OrderState` from `packages/execution/src/order-state.ts:22-31` and adds two states, `handed-off` and `closed-not-executed` (new work).

Order states:

| State | Meaning | Leaves to |
| --- | --- | --- |
| draft | Not consented | open (standing), fired (market), cancelled |
| open | Consented, waiting for the condition | triggered, cancelled (user), expired (`expiresAt`) |
| triggered | Condition met and user alerted. No quote and no attempt. Waits for the user's signature (owner pick B1, §3). The user sees "Triggered: waiting for your signature." | fired (user opens it), cancelled (user), expired (`expiresAt`) |
| fired | One attempt exists | done, needs-consent; triggered, cancelled or expired only if nothing was signed (below) |
| needs-consent | Attempt ended without a full fill. Nothing more happens by itself. | a new order, or closed by the user |
| done | Settlement shows a full fill | final |
| cancelled, expired | Nothing was signed or sent | final |

BR's `OrderStatus` has `open`, `fired`, `cancelled`, `expired` (`orders.ts:21`). `draft`, `triggered`, `needs-consent` and `done` are new.

Waiting for the user (standing orders):

- A `triggered` order has no quote, so nothing runs out while the user is away. It waits until the user acts or `expiresAt`.
- When the user opens it, show the current price, whether the condition still holds, and the disclosures with a fresh quote. The user decides. The consented floor still applies. If evidence is missing, build nothing; the order stays `triggered`.
- Leaving `fired` for `triggered`, `cancelled` or `expired` needs proof that nothing was signed: the transaction was never handed to a wallet, or the wallet definitely reported that it did not sign. If the quote runs out before any handoff, a standing order returns to `triggered`.
- A user cancel works only before the handoff. It makes the attempt `rejected` and the order `cancelled`.

Wallet handoff (`handed-off`):

- Save `handed-off` before Bark gives the transaction to a wallet. If the save fails, do not hand it over.
- A signature moves it to `signed`. A definite decline moves it to `rejected`.
- A timeout, an unclear wallet error, a restart or a passed block height moves it to `unknown-pending-reconciliation`. It never becomes `expired`. `expireStale` must treat it as it treats `signed` since bark-recon #21.
- While the wallet request is open, show "Waiting for your wallet. Don't retry." After that, show **"Outcome unknown. Don't retry."**
- A late answer for the same request still counts. A late signature is recorded on the unknown attempt, which stays unknown until chain status resolves it. A late definite decline moves it to `rejected`.
- With no late answer there is no signature to look up. That case follows the B2 flow below (decided: owner pick B2, 8 Dec 2026 23:10).
- BR today: `OrderEntry` keeps a `signing` status when the wallet does not answer (`packages/orderentry/src/entry.ts:113-129`, `141-149`), in memory only. The reconciler has no equivalent. Such an attempt is still `quoted`, so `expireStale` closes it as `expired`, and a later chain status is ignored (`order-state.ts:232-234`, `267-288` at `ed3e8fac`). Saving the handoff is new work (§5, `attempt-wallet-handoff`). No wallet signing path may use this contract before it exists.
- A new state name also fails closed on rollback: an older store refuses a state it does not know, instead of expiring the attempt (`order-store.ts:35-52` at `ed3e8fac`).

Wallet never answers (**decided: owner pick B2, 8 Dec 2026 23:10**; builds on DEC 6 Dec #7):

The attempt is `unknown-pending-reconciliation` and has no signature. Bark may let the user close it only when two proofs both hold. Until then there is no retry, no replacement and no close.

- **Proof 1: it can no longer land.** The validity window has passed, checked at finality: the block height read at `finalized` commitment is above the attempt's `lastValidBlockHeight` (B2).
  - Evidence: the RPC source, the commitment level, the block height and slot read, and the time, all saved with the attempt.
  - The proof counts only for a transaction whose validity window Bark knows. Bark knows it if a late answer returned the signed transaction, or if the wallet path is qualified as never changing the blockhash. Whether any wallet changes the blockhash is **unverified** (2026-12-08). Until a path is qualified, proof 1 is not available, and the attempt stays unknown. This reading is **new: needs Charlie** (§7 Q1).
  - Bark never builds a durable-nonce transaction for an order. Such a transaction has no validity window, so proof 1 could never hold (B1, B2).
- **Proof 2: it did not execute.** No matching transaction from the user's address landed in the window (B2).
  - The window starts at the slot of the blockhash Bark used and ends at the finalized slot where proof 1 was read.
  - Evidence: a complete list of finalized signatures for `owner` across the whole window, read page by page from a named RPC, with the slot range covered, the number of signatures and the time. Each candidate is saved with the reason it did or did not match.
  - A **matching transaction** is any finalized transaction in the window that `owner` signed and that either raised the owner's `outputMint` balance or called a program of a venue in `allowedVenues` with `assetMint`. A transaction Bark cannot parse counts as a match. This definition is **new: needs Charlie** (§7 Q2).
  - If a page fails, or the source's history does not reach the start of the window, proof 2 is `unavailable`. It is never treated as "nothing found".
- Both proofs are re-read at the moment the user closes. Missing, failed or stale evidence means the attempt stays unknown (VISION: missing evidence never implies safety).

States and transitions:

| From | Event | To |
| --- | --- | --- |
| unknown-pending-reconciliation | Proof 1 not yet, or its evidence is missing | stays unknown |
| unknown-pending-reconciliation | Proof 2 finds the exact transaction Bark built (same message) | record its signature; chain status decides (landed, failed) |
| unknown-pending-reconciliation | Proof 2 finds another matching transaction | stays unknown; the match is shown to the user |
| unknown-pending-reconciliation | Proof 2 is `unavailable` | stays unknown |
| unknown-pending-reconciliation | Both proofs hold, and the user chooses to close | `closed-not-executed` (new). The order goes to `needs-consent`. |
| any state above | A late signature or signed transaction arrives | record it; chain status decides |
| closed-not-executed | A late signature arrives | record it, raise a fault, check chain status and tell the user |

After the close, the user sees the remaining quantity (the whole amount of this attempt, since nothing executed) and a fresh quote with all costs. A new order needs fresh consent (DEC 6 Dec #7, B2). Nothing is placed by itself. Whether other orders for the same asset may be placed while an attempt is unknown is **new: needs Charlie** (§7 Q3).

What the user sees:

| Situation | Wording |
| --- | --- |
| Proofs not yet complete | **"Outcome unknown. Don't retry."** "Bark is checking whether this transaction can still go through." |
| Evidence unavailable | **"Outcome unknown. Don't retry."** "Bark cannot check right now. It will try again." |
| A matching transaction found | **"Outcome unknown. Don't retry."** "A transaction from your wallet touched this token while this order was waiting. Bark cannot tell whether it was this order. Check your wallet history." The transaction signature is shown. |
| Both proofs hold | "This transaction can no longer go through. Bark found no matching transaction from your wallet between <start> and <end>, checked at finality (source: <rpc>). You can close it. A new order needs your consent again." |
| After close | "Closed. Nothing was executed." Then the remaining quantity, the fresh quote and its costs. |

Attempt states and what the order does:

| Attempt state | User sees | Order |
| --- | --- | --- |
| quoted | Quote ready, not yet sent to a wallet | fired |
| handed-off (new) | "Waiting for your wallet. Don't retry." | fired |
| signed, submitted, pending | In progress | fired |
| unknown-pending-reconciliation | **"Outcome unknown. Don't retry."** | stays fired |
| closed-not-executed (new) | "Closed. Nothing was executed." Reached only by the B2 flow above. | needs-consent |
| landed | Confirmed. Fill result comes from settlement. | done only if settlement is `filled` |
| failed | Landed and reverted. Show fees paid. | needs-consent |
| rejected | Never signed: stopped before the handoff, or declined in the wallet | needs-consent. If the user declined in the wallet, a standing order goes back to triggered. If the user cancelled, cancelled. |
| expired | Quote expired before any wallet handoff. Nothing was sent. | standing: triggered. market: needs-consent |

Settlement is separate from "landed" (`packages/execution/src/settlement.ts:34-124`). `partial` goes to needs-consent with the remaining amount. `shortfall`, `excess-input` and `empty` go to needs-consent and are raised as faults, never shown as a normal fill.

Rules for unknown outcomes (AUD-006; DEC 6 Dec #7):

- **Expiry alone never resolves it.** Neither the block height nor the order's `expiresAt` does. A missing chain status stays unknown (`order-state.ts:229-233`).
- A replacement needs all of: proof it cannot still land; proof it did not already execute; the remaining quantity and cost shown; fresh consent. The proofs are the B2 flow above. BR has no replacement path today (`replaceable: false`, `order-state.ts:42-43`, `172`). Keep it that way until the B2 proofs are built.
- Cancel and order expiry only stop new attempts. They do not change an attempt that may be on chain.
- A signature may have been broadcast even if no send was recorded, so block height must not expire a signed attempt. bark-recon #21 (merged 2026-12-08 19:45 UTC, `ed3e8fac`) does this: `expireStale` moves `signed` records past their height to unknown, not to expired (`order-state.ts:260-288` at `ed3e8fac`). This contract requires that behaviour.
- `rejected` is only for an attempt with no signature. BR's `markRejected` also accepts `signed` records (`order-state.ts:204-208`). The contract does not allow that: a sender's refusal does not prove the signature was not sent another way. A refused signed attempt goes to unknown and needs the replacement proofs above.
- `applyChainStatus` has no guard against pre-submission states (`order-state.ts:215-251`; test-gap report `research-02`, F2, 2026-12-08). The contract allows a chain status only for an attempt that has a signature.
- BR treats `confirmed` as terminal (`order-state.ts:235-246`). Record and show which commitment level was seen. Do not call `confirmed` "finalized".

### 1.5 Disclosures before consent (VISION)

All are shown before the user consents. For a standing order they are shown when it is created, and again with the fresh quote when it is signed.

| Field | Content | Source in the contract |
| --- | --- | --- |
| Action | Kind, side, trigger in words | `kind` |
| Asset | Mint address and token program for both sides. A name or symbol is never the identity. | `inputMint`, `outputMint` |
| Recipient | Address | `recipient` |
| Total potential debit | The hard upper bound per asset | `maxTotalDebit` |
| Costs | Bark fee, venue platform, protocol, creator and LP fees, signature fee, priority fee, tip, rent. Each is a value or "unknown", with source and time. | §4 |
| Minimum receipt | Atomic amount and display amount | `minimumReceiptAtomic` |
| Expiry | Order expiry and, once quoted, the transaction's last valid block | `expiresAt` |
| Cancellation | "You can cancel until Bark sends the transaction to your wallet. After that Bark cannot cancel it; you can still decline in the wallet." (`entry.ts:151-162`: `cancel()` refuses from `signing`) | `cancellation`, state |
| Recovery | What "Outcome unknown. Don't retry." means, how to check the signature, and that without a signature Bark can let the user close the attempt only after the two B2 proofs, which may never complete | `recovery`, §1.4 |
| Execution path | Venue, who submits, custody (§3), and that the order may never execute. No claim of MEV protection (R11 §4). | `allowedVenues` |

If the total debit cannot be bounded, or the price or units are missing, consent is disabled. No invented all-in total (`docs/frontier/UI-SPEC.md:327` in BR).

BR's chat confirmation binds only chat, user, wallet, mint, side and amount (`packages/execution/src/confirmation.ts:12-21`). That is not enough consent for this contract.

## 2. Venue mapping

### 2.1 What each venue can express

**N** = native. **K** = Bark keeper must emulate it. **X** = not expressible. **U** = unverified.

The letter in brackets is the evidence for the cell:

- **(d)** observed-doc, R11 or JD, 2026-12-08.
- **(p)** vendor documentation pinned in PD, 2026-10-25, not re-checked.
- **(c)** observed-capture in BR, 2026-11-08.
- **(i)** IDL only. Not exercised.
- **(u)** unverified: looked on 2026-12-08, not established. For a **K** cell: no native form is known.
- **(s)** follows from signing: nothing can land without the user's signature.

A **K** row means Bark watches, alerts the user and waits for the user to open the order and sign (§1.4). A keeper holds no funds and no key. Unattended execution is **not** available under this spec (§3).

| Need | Jupiter Swap V2 | Jupiter Trigger V2 | pump.fun curve | PumpSwap |
| --- | --- | --- | --- | --- |
| Market buy, exact-in | N (c) | X (d) price, trailing and DCA orders only | N (i) | U (u) |
| Market sell, exact-in | N (c) | X (d) | N (p) | U (u) |
| Market buy, exact-out | U (u) | X (d) | N (p) | U (u) |
| Market sell, exact-out | U (u) | X (d) | U (u) none found | U (u) none found |
| Buy: minimum out or maximum cost checked in the transaction | U (u) | X (d) output not guaranteed | N (p), (i) | U (u) |
| Buy: that bound includes all fees | U (u) | X (d) | U (u) | U (u) |
| Sell: minimum out checked in the transaction | U (u) | X (d) | N (p) | U (u) |
| Sell: that minimum is net of fees | U (u) | X (d) | U (u) | U (u) |
| Resting limit at the limit price or better | K (d) | X (d) a trigger, not a guaranteed price | K (i) | K (u) |
| Price trigger in quote units | K (d) | X (d) USD only | K (i) | K (u) |
| Price trigger in USD, named USD source | K (d) | N (d) custodial | K (i) | K (u) |
| Market-cap trigger (§2.6) | K (d) | X (d) not native | K (i) | K (u) |
| Trailing stop | K (d) | N (d) custodial | K (i) | K (u) |
| Time trigger, one shot | K (d) | U (u) | K (i) | K (u) |
| Migration-wait | K (d) | U (u) none documented | X (p) the curve closes | K (u) |
| Order expiry in days | K (d) | U (u) | K (i) only the blockhash | K (u) |
| Cancel before execution | N (s) do not sign | N (d) two steps from the vault | N (s) do not sign | N (s) do not sign |

**No path in this table is qualified for consent today.** Each has at least one unverified bound that §1.3 or §4 needs.

Sources: R11 §1; JD "Delta" table; PD; BR paths in §2.2 to §2.5.

### 2.2 Jupiter Swap V2 (immediate swaps)

| Contract | Venue | Mark and source |
| --- | --- | --- |
| path | `/order` + `/execute` (managed, transaction not modifiable) or `/build` (raw instructions, Metis only, no `/execute`) | observed-doc 2026-12-08 (R11 §1, JD) |
| `inputMint`, `outputMint`, `owner` | `inputMint`, `outputMint`, `taker` | observed-capture 2026-11-08, `packages/venues/src/jupiter-swap-v2.ts:174-190` |
| `amount` | `amount` + `swapMode` | `ExactIn` observed-capture as above. `ExactOut` support on current paths unverified (BR type only, 2026-12-08). |
| floor | `slippageBps` in, `otherAmountThreshold` back | The fields: observed-capture as above. That the transaction enforces the threshold, and whether it is net of venue fees, is **unverified** (2026-12-08). Bark must check the returned threshold is at least the floor of §1.3, and bind the reply to the request. |
| attempt expiry | `lastValidBlockHeight`; RFQ quotes also carry `expireAt` | observed-doc 2026-12-08 (JD) |
| `recipient` other than owner | `receiver`; it disables the Dflow and OKX routers | observed-doc 2026-12-08 (JD) |
| quote engines | Metis, JupiterZ (RFQ, market maker has last look), Dflow, OKX | observed-doc 2026-12-08 (R11 §1, §3; JD) |
| venue fee | `/order`: 0, 2, 5 or 10 bps by pair, **50 bps for tokens under 24 h old**. `feeBps` is the total including gasless recoup; `platformFee.feeBps` is Jupiter's rate. `/build`: no Jupiter swap fee. | observed-doc 2026-12-08 (R11 §2; JD) |
| limit, trigger, migration | none | observed-doc 2026-12-08 (R11 §1) |
| rate limit | keyless 0.5 requests per second, per organisation | observed-doc 2026-12-08 (JD) |

Gaps in BR: `parseOrder` turns a missing `feeBps`, slippage, threshold and network fees into zero (`jupiter-swap-v2.ts:240-263`). That breaks §4 and invariant 6. `execute` is fenced behind owner decision N1 (`jupiter-swap-v2.ts:200-203`). The fence stays.

### 2.3 Jupiter Trigger V2 (standing orders)

Mapping only. **Not used: it takes custody** (decided: owner pick B1, 8 Dec 2026 23:10). See §3.

| Contract | Venue | Mark and source |
| --- | --- | --- |
| `owner`, funds | Deposit into a **custodial Privy vault**, one per wallet; cancel is two steps | observed-doc 2026-12-08 (R11 §1, §4; JD) |
| price condition | `triggerPriceUsd` only | observed-doc 2026-12-08 (JD) |
| order families | limit/stop, trailing stop, TP/SL OCO, OTOCO, DCA; partial fills; price orders editable | observed-doc 2026-12-08 (R11 §1) |
| `minimumReceiptAtomic` | **Cannot be expressed.** Output is not guaranteed. | observed-doc 2026-12-08 (R11 §1) |
| `slippageBps` | Stop-loss and buy-above default to **20%**; take-profit and buy-below use automatic slippage; DCA slippage is set by the venue's keeper | observed-doc 2026-12-08 (JD). Request field names and limits unverified (subpages not fetched). |
| amount | at least $10 per order or DCA round | observed-doc 2026-12-08 (R11 §1) |
| token support | Token-2022 mints with transfer fee or transfer hook are excluded unless whitelisted | observed-doc 2026-12-08 (JD). Effect on pump mints, which use Token-2022 (`packages/pumpfun/src/programs.ts:26-27`), is unverified. |
| Bark fee | no integrator fees, no timeline | observed-doc 2026-12-08 (R11 §1, §2) |
| tokens still on the bonding curve | unverified (not stated in R11 or JD, 2026-12-08) | |

Jupiter Trigger **V1** keeps orders on chain, with buy-below and sell-above only and no partial fills (observed-doc 2026-12-08, R11 §1). Who controls the escrowed funds, and what floor it enforces, are unverified (2026-12-08). It is not mapped here and not used. Until evidence shows it does not take custody, treat it as custodial (B1; VISION: missing evidence never implies safety).

### 2.4 pump.fun bonding curve

| Contract | Instruction | Mark and source |
| --- | --- | --- |
| buy, exact-out | `buy_v2` / `buy_v3` (`amount`, `maxSolCost`) | `_v3` layouts: IDL, `packages/pumpfun/src/v3.ts:53-69`. `_v2` argument layouts unverified here (2026-12-08). |
| buy, exact-in | `buy_exact_quote_in_v2` / `_v3` (`spendableQuoteIn`, `minTokensOut`) | same |
| sell, exact-in | `sell_v2` / `sell_v3` (`amount`, `minSolOutput`) | same |
| sell, exact-out | none found | unverified (PD, BR, 2026-12-08) |
| floor | `minTokensOut`, `minSolOutput`, `maxSolCost` | observed-doc (pinned) for the older `buy`/`sell`: PD `docs/PUMP_PROGRAM_README.md.txt:187-191`. v2/v3 field names: IDL for v3, unverified for v2. |
| fees and the floor | same fields | **Unverified** (2026-12-08): whether `maxSolCost` and `spendableQuoteIn` include all fees, and whether `min_sol_output` / `minSolOutput` is checked **net** of fees. Fees come out of sale proceeds (`curve.ts:261-266`), so a gross check would let the user receive less than the consented minimum. |
| partial-fill flag on v3 buys | an option byte of unknown encoding | unverified, `v3.ts:7-9` |
| expiry, limit, trigger | none in these instructions; only the blockhash | R11 §1; `v3.ts:53-58` |
| quoting | constant product on virtual reserves; fees on top of a buy, out of a sell | observed-capture 2026-11-08, `packages/pumpfun/src/curve.ts:3-23`, `212-302` |
| last buy | v3 buy that empties the curve has no maximum size; the rest is priced as the future pool. No curve trades until migration. | PD `README.md.txt` "Synthetic migration", pinned 2026-10-25 |
| quote asset | not always SOL: stable and pump-coin quotes exist | PD `README.md.txt`, pinned 2026-10-25 |
| migration | `migrate` is permissionless and idempotent | PD `PUMP_PROGRAM_README.md.txt:196-199` |
| venue fees | read from the fee config and events, never from a default constant | `v3.ts:80-142`; rates of 95 and 30 bps in `curve.ts:50-58` are one capture, 2026-11-08. Current schedule **unverified**: the fee page was behind a consent wall (R11 §2, 2026-12-08). |

`quoteBuy` does not apply the first-slot ("Block 0") tax yet (`curve.ts:221`, frontier F11). A quote for a token's creation slot is incomplete. Show the cost as unknown and refuse consent.

### 2.5 PumpSwap AMM

| Contract | Instruction | Mark and source |
| --- | --- | --- |
| buy, exact-out | `buy` / `buy_v2` (base out, max quote in) | IDL: names and discriminators (`packages/pumpswap/src/programs.ts:6-8`, `20-46`). BR checked the IDL against one live pool and one live swap (2026-11-08), not each instruction; no buy was observed (`events.ts:7-11`). Argument meaning **unverified** (2026-12-08). `_v2` names also in PD, pinned 2026-10-25. |
| buy, exact-in | `buy_exact_quote_in` / `_v2` (quote in, min base out) | same |
| sell, exact-in | `sell` / `sell_v2` (base in, min quote out) | same |
| sell, exact-out | none found | unverified (PD, BR, 2026-12-08) |
| fees and the floor | minimum quote out, maximum quote in | **Unverified** (2026-12-08): whether the bound is checked net of fees. The sell event carries the minimum, the gross and the net amount (`events.ts:15-42`), not which one is compared. |
| expiry, limit, trigger | none known | R11 §1, 2026-12-08 |
| quoting | price on `vault amount + virtual_quote_reserves`, **signed**, may be negative | PD `README.md.txt` "September 30"; `packages/pumpswap/src/math.ts:34-59` |
| pool identity | **Required:** the account owner is the PumpSwap program, and `baseMint` and `quoteMint` match the order. pump and PumpSwap share instruction discriminators, so the program ID decides. | **Binding to the order is new work.** `decodePool` checks only the 8-byte discriminator (`pool.ts:46-79`); it takes no owner and no expected mints. The CLI read path checks the owner (`packages/cli/src/commands/pool.ts:32-35`, `packages/solana/src/account-data.ts:34-37`) and checks the vault mints against the pool's own mints (`pool.ts:44-45` in the same CLI file). No check against an order's mints was found (2026-12-08). The shared discriminators: IDL (`programs.ts:10-15`). |
| venue fees | LP, protocol and coin-creator fees, read per pool and trade | 20 / 5 / 75 bps in `math.ts:50-54` is one capture, not a current schedule |

BR decodes pump and PumpSwap data. No builder for their trade instructions was found in `packages/txbuilder/src` (search, 2026-12-08).

**Migration-wait.** It fires on a verified **migration** (the pool for `assetMint` exists), not on **graduation** (the curve is complete). The event must be after `createdAt` (`orders.ts:143-148`). How to prove a pool is the canonical migration pool is **unverified** (2026-12-08). Today the runner always reports `migrationSupport: "unsupported"` (`packages/runner/src/market.ts:21`, `39`), so such an order would wait forever (`orders.ts:137-138`). Refuse to create it until a qualified observer exists.

### 2.6 Market-cap triggers: supply basis

R11 finding F3: Jupiter's API takes a USD price only. Its frontend turns a market cap into a price by dividing by **total supply** (observed-doc 2026-12-08, R11 §1; JD). Bark does not copy that silently.

1. The order names its basis: `circulating` or `fdv`. There is no default.
2. **fdv** (proposed definition) = price × current on-chain mint supply, only while the mint authority is revoked. With an active mint authority, supply is not fixed: treat as unknown.
3. **circulating** needs a written list of excluded accounts (for example curve, pool, burn, locked). Bark has no such definition yet. Do not accept `circulating` orders until one is approved.
4. Show the basis, the supply value, its source, its slot and observation time, and the price it implies, before consent.
5. Supply and price must be for the order's mint and both fresh at the moment of firing. **Never fire when supply is unknown, unavailable or stale.** Never fall back from one basis to the other.
6. A USD target also needs a named USD price source with its own age limit.

`marketCapQuote` in BR is a fully diluted value from curve reserves in quote units (`curve.ts:144-147`). It covers the curve only.

## 3. Custody

**Decided: owner pick B1, 8 Dec 2026 23:10.** Bark never uses a venue mode that takes custody of a user's funds (for example Jupiter Trigger V2). Bark's keeper watches the condition and alerts. The order waits as "triggered" until the user signs or it expires. Bark says plainly that a stop is not protection. Unattended execution without custody would need its own decision.

Facts (R11 finding F2; JD; observed-doc 2026-12-08): Jupiter Trigger V2 holds the user's funds in a custodial Privy vault, does not guarantee output, defaults to 20% slippage on stop-loss and buy-above orders, and accepts only USD price triggers. VISION says the user keeps control and an independent exit, and sees a minimum receipt before consent.

Rules:

1. **No custodial venue mode** on any path: today that rules out Jupiter Trigger V2 (§2.3). Jupiter Trigger V1 is treated as custodial until evidence shows otherwise (§2.3) (B1).
2. **The keeper holds nothing.** No funds, no key, no signed transaction, no delegation or token approval. It reads observations, decides whether the condition is met, saves `triggered` and alerts (B1; §1.3 invariant 7).
3. **Triggered means waiting for the user's signature.** The order stays `triggered` until the user opens it and signs, cancels, or `expiresAt` passes. The keeper does not fire again or build a transaction by itself (B1).
4. **Expiry.** Every standing order has `expiresAt` (§1.1). It ends an `open` or `triggered` order as `expired`: nothing was signed or sent. Once a transaction is handed to a wallet, order expiry does not change the attempt (§1.4) (B1, DEC 6 Dec #7).
5. **No unattended execution.** No pre-signed durable-nonce transaction, no on-chain delegation, no standing authority for Bark or a keeper. Any such design needs its own owner decision first (B1).
6. **Plain wording.** Bark never calls a stop, trailing stop or limit "protection", "guaranteed" or "automatic" (B1).

What B1 means for each order family:

| Family | What the keeper does | What the user must know |
| --- | --- | --- |
| market | Nothing. The user signs at once. | No change. It never routes through a custodial mode. |
| limit | Watches the price for `assetMint` (§1.3 invariant 1). When the limit is reached it saves `triggered` and alerts. | A limit order is not a resting order at a venue. It is not filled while you are away. When you sign, the fill is still never worse than the limit (§1.3 invariant 5), so it may not execute at all. |
| conditional: price (quote or USD) | Same, on the named unit and USD source. | The price can move past the trigger before you sign. |
| conditional: market cap | Same, with the supply evidence of §2.6. | As for price. Unknown supply means no alert. |
| conditional: trailing (sell only) | Tracks the high-water mark and alerts on the distance. | **A stop is not protection.** The price can fall far past the stop before you sign, and your minimum receipt may then stop the sale. |
| conditional: time | Alerts at the time. | Nothing trades at that time unless you sign. |
| migration-wait | Alerts on a verified migration (§2.5). | Nothing trades at migration unless you sign. |

Wording before consent for every standing order (B1):

> "Bark does not trade for you. When your condition is met, Bark alerts you and the order waits for your signature. Nothing happens until you sign. Alerts can be late or missed. A stop is not protection: the price can move past your stop before you sign, and your minimum receipt can then stop the trade. This order ends at <expiresAt> if you have not signed."

Wording in the triggered state: "Triggered: waiting for your signature. Expires <expiresAt>." When it expires: "Expired. Nothing was signed or sent."

## 4. Fees and costs

- **Bark fee: 0%.** 0% is the default in every profile; 0.68% survives only as a named "under review" profile (owner F1). This contract has no field that adds a Bark fee, and Bark sets no integrator or referral fee on any venue path (owner F1, F2).
- **Venue, LP and network fees are disclosed, never zeroed** (owner F2). A venue's creator fee is a venue fee.
- **An unreported venue fee shows as "unknown", never as 0 bps** (owner F5). Unknown rates are acceptable only if `maxTotalDebit` is still a hard bound enforced on chain. Otherwise refuse consent.
- Itemise: platform, protocol, creator, LP, signature, priority, tip, rent, and any MEV surcharge. A headline rate is not the all-in cost (R11 §2, finding F5).
- Path matters. Jupiter `/order` charges Jupiter's own fee even with no Bark fee (50 bps under 24 h). `/build` has no Jupiter swap fee and `platformFeeBps` defaults to 0 (observed-doc 2026-12-08, JD). This spec does not choose a path.
- This section changes no amount, rate or split. Changing fee code needs Charlie's sign-off (F-all).

## 5. Proposed follow-up queue items (bark-recon)

Proposals only. Nothing is queued by this document. All touch execution or money paths: **Fable 5.2**. Protected files need a row in `docs/audit/protected-changes.md`, one item at a time.

Already queued, do not duplicate: `exec-01-keeper-market-mint` (execution-003), `prot-01` (slippage cap), `prot-07-jupiter-v2-binding` (reply binding and unknown fees). `rf-execution` (PR #21) is merged.

| id | repo | areas | model | depends on |
| --- | --- | --- | --- | --- |
| attempt-wallet-handoff | bark-recon | `packages/execution/src/order-state.ts`, `order-store.ts`, `order-record.ts`, `packages/execution/test/`, `docs/audit/protected-changes.md` (`handed-off` state, never expired; late signature or decline; no `rejected` after a signature) | Fable 5.2 | prot-01, test-exec-01 (same files) |
| order-contract-types | bark-recon | `packages/orders/src/`, `packages/orders/test/` (terms, validation, observations, order states) | Fable 5.2 | exec-01, prot-01 |
| order-contract-consent | bark-recon | `packages/orderentry/`, `packages/execution/src/confirmation.ts` and its test (disclosures, hard debit bound, save the handoff before calling a wallet) | Fable 5.2 | order-contract-types, attempt-wallet-handoff, prot-07 |
| order-contract-market-cap | bark-recon | `packages/orders/`, `packages/runner/src/market.ts` (supply evidence, never fire on unknown) | Fable 5.2 | order-contract-types; approval of §2.6 definitions |
| jupiter-order-qualification | bark-recon | new test-only checks for `packages/venues/` (floor enforced, net of fees); unsigned transactions only, no signing or send | Fable 5.2 | prot-07 |
| pump-order-qualification | bark-recon | new test-only checks for `packages/pumpfun/`, `packages/pumpswap/` (argument meaning, fee inclusion, net sell floor, synthetic migration, canonical pool); devnet or localnet | Fable 5.2 | none |
| pump-order-adapter | bark-recon | `packages/txbuilder/`, `packages/pumpfun/`, `packages/pumpswap/` (unsigned instruction building only; pool owner and mint binding, §2.5) | Fable 5.2 | order-contract-types, pump-order-qualification |
| migration-observer | bark-recon | `packages/runner/`, `packages/pumpswap/` (verified migration event) | Fable 5.2 | exec-01, pump-order-qualification, pump-order-adapter (pool binding) |
| keeper-alert-and-sign | bark-recon | `packages/orders/src/keeper.ts`, `packages/runner/` (B1 rules of §3: alert, wait as `triggered`, expiry, no custody) | Fable 5.2 | order-contract-consent |
| attempt-close-proof | bark-recon | `packages/execution/src/` (the two B2 proofs and the `closed-not-executed` state), `packages/execution/test/`, `docs/audit/protected-changes.md`; reads only, no signing or send | Fable 5.2 | attempt-wallet-handoff; Charlie's answers to §7 Q1 and Q2 |

## 6. Not covered

OCO/OTOCO legs, DCA, partial-fill continuation, copy or sniper execution (deferred, DEC 6 Dec #14), multi-hop pump swaps, cross-chain orders, and any screen design.

## 7. Questions for Charlie

Custody (B1) and the wallet that never answers (B2) are decided and are not asked again. These three points are new details of the B2 flow (§1.4). Until they are answered, the strictest option applies: proof 1 needs a known window (Q1 A), matches are broad (Q2 A), and no other order for the same asset and side is offered while an attempt is unknown (Q3 A).

**Q1. When does Bark know the validity window, if a wallet may change the transaction?**

| Option | Meaning | Cost |
| --- | --- | --- |
| **A. Known only** | Proof 1 counts only if a late answer returned the signed transaction, or the wallet path is qualified as never changing the blockhash. Otherwise the attempt stays unknown. | Strict. Some attempts may stay unknown for good on unqualified wallets. Needs a wallet qualification item. |
| B. Bark's window plus a wait | Also accept Bark's own `lastValidBlockHeight` after a fixed wait (for example 24 hours) with the proof 2 scan run up to the time of closing. | Closes more attempts, but rests on an assumption about wallets that is not verified. |
| C. User accepts the risk | Let the user close after a warning that the old transaction might still go through. | Weakest. Close to "expiry alone resolves it", which 6 Dec #7 rules out. |

**Recommendation: A.** It follows B2 as written and never treats missing evidence as safety.

**Q2. What counts as a "matching transaction" for proof 2?**

| Option | Meaning | Cost |
| --- | --- | --- |
| **A. Broad (as in §1.4)** | Any finalized transaction the owner signed in the window that raised the owner's `outputMint` balance or called an allowed venue with `assetMint`. Unparsed counts as a match. | Safe. The user's own other trades in that token in the window block the close. |
| B. Exact only | Only a transaction with the exact message Bark built. | Misses a transaction the wallet changed (fees, blockhash). Could allow a double trade. |
| C. Broad, then the user decides | As A, but the user may mark each listed match as "not this order" and then close. | Faster for active traders. It rests on the user's word, not on chain evidence. |

**Recommendation: A.** C could follow later with Charlie's approval if A blocks too often in the private alpha.

**Q3. While an attempt is unknown, may the user place other orders for the same asset?**

| Option | Meaning | Cost |
| --- | --- | --- |
| A. Block | No new order for the same asset and side until the attempt is resolved or closed. | Safest against a double trade. May lock a user out of a token for a long time. |
| **B. Warn and bound** | Allow it, with the warning "An earlier order for this token may still go through", and count the unknown attempt's `maxTotalDebit` as already spent when checking the balance. | The user can act, and the worst case stays bounded and shown. |
| C. Allow freely | No link between orders. | The user may not see that both can execute. |

**Recommendation: B.** B2 limits replacing the unknown order, not every other order. B keeps the user in control and shows the worst case.
