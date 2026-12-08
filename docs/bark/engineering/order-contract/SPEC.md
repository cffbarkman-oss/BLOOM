# Bark order contract and venue mapping

Status: design proposal, 2026-12-08. Docs only. It changes no code, adopts no venue and sets no fee. Nothing here is cleared for real funds.

Implementation happens in bark-recon, not BLOOM (owner, 8 Dec 11:27).

## 0. Sources and evidence marks

| Key | Source | Date |
| --- | --- | --- |
| BR | bark-recon `origin/frontier/round3b-2026-12` at `765cf3f47f51385c09d1f620fd9fd9e5d159d8cb`. Paths below are relative to it. | read 2026-12-08 |
| R11 | `/home/bark/code/bark-queue/reports/2026-12-08/research-11-competitor-api-docs-survey.md` (netcup, not in git). §1 order types, §2 fees, §3 quotes, §4 safety. | 2026-12-08 |
| JD | `/home/bark/code/bark-queue/reports/2026-12-08/res-jupiter-v2-delta.md` (netcup, not in git) | 2026-12-08 |
| PD | `phase-a/launchpad/research/sources/pump-fun__pump-public-docs/` in this repo | pinned 2026-10-25, not re-checked |
| DEC | Bark owner decisions (`DECISIONS.md` in the context pack) | as dated |

Marks on venue facts:

- **observed-doc**: read in vendor documentation on the date given. It is a vendor claim. No behaviour was tested.
- **observed-capture**: recorded in BR from mainnet bytes on the date given. It can be out of date.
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
  kind: Kind;
}

type Kind =
  | { type: "market" }
  | { type: "limit"; limitPrice: Fraction }            // quote per asset
  | { type: "conditional"; trigger: Trigger }
  | { type: "migration-wait" };

type Trigger =
  | { on: "price"; op: "above" | "below"; price: Fraction; maxAgeSeconds: number }
  | { on: "market-cap"; op: "above" | "below"; target: Atomic; unit: "quote-atomic" | "usd-micro";
      supplyBasis: "circulating" | "fdv"; maxAgeSeconds: number }
  | { on: "trailing"; distanceBps: number /* 1..10000, sell only */; maxAgeSeconds: number }
  | { on: "time"; at: number };

interface MarketObservation {                          // what a keeper evaluates
  mint: Mint;                                          // required
  quoteMint: Mint;
  venue: string;
  pool: string;
  price: Observed<Fraction>;
}
```

### 1.2 Meaning of the four kinds

| Kind | Meaning | Closest thing in BR today |
| --- | --- | --- |
| market | Execute once, now, within the floor. | `Trigger {kind:"immediate"}`, `packages/orders/src/orders.ts:15-19` |
| limit | Execute only at the limit price or better. Slippage never widens the limit. | None. BR's `price` trigger starts a market-style order. R11 §1 asks for this distinction. |
| conditional | A condition starts a market-style attempt, bounded by the floor and slippage. | `price`, `time`, `trailing` (`orders.ts:15-45`, `keeper.ts:52-74`). No market-cap trigger. |
| migration-wait | Execute once, after the token's verified migration to its AMM pool. | `{kind:"event", event:"migration"}` (`orders.ts:136-149`) |

### 1.3 Invariants

1. **Mint binding.** `assetMint` is one of `inputMint` or `outputMint`. An observation is used only if its `mint` and `quoteMint` match the order. On a mismatch nothing fires and no state changes, including the trailing high-water mark.
   - Gap today: `Order` has a `mint` (`orders.ts:32`) but `Market` has none (`orders.ts:47-55`). `tick` applies one snapshot to all orders (`keeper.ts:37`). This is finding **execution-003**. It is **open**. Its fix is queued as `exec-01-keeper-market-mint` (owner N3, N5) and it is not closed until that merges.
2. **Slippage** is an integer from 0 to 10,000 bps, everywhere (owner N7). Gap today: `parsePolicy` accepts up to 100,000 (`packages/execution/src/policy.ts:48`). The fix is assigned to `prot-01` (N7).
3. **Minimum receipt** is above zero and is enforced inside the transaction, not only in Bark. `OrderEntry` already refuses `minOut <= 0` (`packages/orderentry/src/entry.ts:96-101`). So 10,000 bps never produces a zero floor.
4. **Floor at execution** = the higher of the consented `minimumReceiptAtomic` and the fresh quote less `slippageBps`. A later quote never lowers the consented floor. For a stop, this means a fast fall can stop the exit from executing. Say so before consent. For exact-out, the receipt is `outAtomic`; slippage bounds the input and never lifts it above `maxInAtomic`.
5. **Limit floor.** `limitPrice` is atomic quote per atomic asset. For exact-in: buy `minimumReceipt >= ceil(in × den / num)`; sell `minimumReceipt >= ceil(in × num / den)`. Round up. For exact-out: buy `maxInAtomic <= floor(out × num / den)`; sell `maxInAtomic <= floor(out × den / num)`. So a fill is never worse than the limit.
6. **Evidence.** Missing, stale or invalid price, supply, migration or block height means wait or refuse. Never fire. BR already waits on an unusable price (`orders.ts:72-79`, `127-128`) and refuses unavailable gate values (`packages/execution/src/gates.ts:60-98`).
7. **One attempt at a time.** The order is persisted as fired before any external effect. Today the keeper is pure and a still-open order fires again on every tick unless the caller marks it (`keeper.ts:37-87`).
8. **Terms are immutable.** A change is a cancel plus a new consent.

### 1.4 States

Two levels. The **order** is the user's standing instruction. An **attempt** is one transaction, using `OrderState` from `packages/execution/src/order-state.ts:22-31` unchanged.

Order states:

| State | Meaning | Leaves to |
| --- | --- | --- |
| draft | Not consented | open (standing), fired (market), cancelled |
| open | Consented, waiting | fired, cancelled (user), expired (`expiresAt`) |
| fired | One attempt exists | done, needs-consent |
| needs-consent | Attempt ended without a full fill. Nothing more happens by itself. | a new order, or closed by the user |
| done | Settlement shows a full fill | final |
| cancelled, expired | Never fired | final |

BR's `OrderStatus` has `open`, `fired`, `cancelled`, `expired` (`orders.ts:21`). `draft`, `needs-consent` and `done` are new.

Attempt states and what the order does:

| Attempt state | User sees | Order |
| --- | --- | --- |
| quoted | Quote ready, not signed | fired |
| signed, submitted, pending | In progress | fired |
| unknown-pending-reconciliation | **"Outcome unknown. Don't retry."** | stays fired |
| landed | Confirmed. Fill result comes from settlement. | done only if settlement is `filled` |
| failed | Landed and reverted. Show fees paid. | needs-consent |
| rejected | Refused before it was sent | needs-consent |
| expired | Quote expired unsigned. Nothing was sent. | needs-consent |

Settlement is separate from "landed" (`packages/execution/src/settlement.ts:34-124`). `partial` goes to needs-consent with the remaining amount. `shortfall`, `excess-input` and `empty` go to needs-consent and are raised as faults, never shown as a normal fill.

Rules for unknown outcomes (AUD-006; DEC 6 Dec #7):

- **Expiry alone never resolves it.** Neither the block height nor the order's `expiresAt` does. A missing chain status stays unknown (`order-state.ts:229-233`).
- A replacement needs all of: proof it cannot still land; proof it did not already execute; the remaining quantity and cost shown; fresh consent. BR has no replacement path today (`replaceable: false`, `order-state.ts:42-43`, `172`). Keep it that way until the proof rule is built.
- Cancel and order expiry only stop new attempts. They do not change an attempt that may be on chain.
- A signature may have been broadcast even if no send was recorded. On the BR trunk, `expireStale` still expires `signed` records by height alone (`order-state.ts:254-272`). Open PR bark-recon #21 moves them to unknown instead. **This contract requires the #21 behaviour. It was not merged on 2026-12-08.**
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
| Cancellation | "You can cancel until you sign. After signing, Bark cannot cancel it." (`entry.ts:141-162`) | state |
| Recovery | What "Outcome unknown. Don't retry." means and how to check the signature | §1.4 |
| Execution path | Venue, who submits, custody (§3), and that the order may never execute. No claim of MEV protection (R11 §4). | `allowedVenues` |

If the total debit cannot be bounded, or the price or units are missing, consent is disabled. No invented all-in total (`docs/frontier/UI-SPEC.md:327` in BR).

BR's chat confirmation binds only chat, user, wallet, mint, side and amount (`packages/execution/src/confirmation.ts:12-21`). That is not enough consent for this contract.

## 2. Venue mapping

### 2.1 What each venue can express

**N** = native. **K** = Bark keeper must emulate it. **X** = not expressible. **U** = unverified.

A **K** row means Bark watches and then asks the user to sign. A keeper holds no funds and no key. Unattended execution is **not** available under this spec (§3).

| Need | Jupiter Swap V2 | Jupiter Trigger V2 | pump.fun curve | PumpSwap |
| --- | --- | --- | --- | --- |
| Market, exact-in | N | X (price, trailing and DCA orders only) | N | N |
| Market, exact-out | U | X | N | N |
| Floor enforced in the transaction | N | X (output not guaranteed) | N | N |
| Resting limit at the limit price or better | K | X (a trigger, not a guaranteed price) | K | K |
| Price trigger in quote units | K | X (USD only) | K | K |
| Price trigger in USD | K, with a named USD source | N, custodial | K | K |
| Market-cap trigger | K (§2.6) | X natively (§2.6) | K | K |
| Trailing stop | K | N, custodial | K | K |
| Time trigger, one shot | K | U | K | K |
| Migration-wait | K | U (none documented) | X (the curve closes) | K |
| Order expiry in days | K | U | K (the transaction only has its blockhash) | K |
| Cancel before execution | N (do not sign) | N, two steps from the vault | N (do not sign) | N (do not sign) |

Sources: R11 §1; JD "Delta" table; PD; BR paths in §2.2 to §2.5.

### 2.2 Jupiter Swap V2 (immediate swaps)

| Contract | Venue | Mark and source |
| --- | --- | --- |
| path | `/order` + `/execute` (managed, transaction not modifiable) or `/build` (raw instructions, Metis only, no `/execute`) | observed-doc 2026-12-08 (R11 §1, JD) |
| `inputMint`, `outputMint`, `owner` | `inputMint`, `outputMint`, `taker` | observed-capture 2026-11-08, `packages/venues/src/jupiter-swap-v2.ts:174-190` |
| `amount` | `amount` + `swapMode` | `ExactIn` observed-capture as above. `ExactOut` support on current paths unverified (BR type only, 2026-12-08). |
| floor | `slippageBps` in, `otherAmountThreshold` back | observed-capture as above. Bark must check the returned threshold is at least the floor of §1.3, and bind the reply to the request. |
| attempt expiry | `lastValidBlockHeight`; RFQ quotes also carry `expireAt` | observed-doc 2026-12-08 (JD) |
| `recipient` other than owner | `receiver`; it disables the Dflow and OKX routers | observed-doc 2026-12-08 (JD) |
| quote engines | Metis, JupiterZ (RFQ, market maker has last look), Dflow, OKX | observed-doc 2026-12-08 (R11 §1, §3; JD) |
| venue fee | `/order`: 0, 2, 5 or 10 bps by pair, **50 bps for tokens under 24 h old**. `feeBps` is the total including gasless recoup; `platformFee.feeBps` is Jupiter's rate. `/build`: no Jupiter swap fee. | observed-doc 2026-12-08 (R11 §2; JD) |
| limit, trigger, migration | none | observed-doc 2026-12-08 (R11 §1) |
| rate limit | keyless 0.5 requests per second, per organisation | observed-doc 2026-12-08 (JD) |

Gaps in BR: `parseOrder` turns a missing `feeBps`, slippage, threshold and network fees into zero (`jupiter-swap-v2.ts:240-263`). That breaks §4 and invariant 6. `execute` is fenced behind owner decision N1 (`jupiter-swap-v2.ts:200-203`). The fence stays.

### 2.3 Jupiter Trigger V2 (standing orders)

Mapping only. **Not adopted.** See §3.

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

Jupiter Trigger **V1** keeps orders on chain, with buy-below and sell-above only and no partial fills (observed-doc 2026-12-08, R11 §1). Who controls the escrowed funds, and what floor it enforces, are unverified (2026-12-08). It is not mapped here and not adopted.

### 2.4 pump.fun bonding curve

| Contract | Instruction | Mark and source |
| --- | --- | --- |
| buy, exact-out | `buy_v2` / `buy_v3` (`amount`, `maxSolCost`) | `_v3` layouts from SDK IDL 4.3.1, `packages/pumpfun/src/v3.ts:53-69`. Not exercised. `_v2` argument layouts unverified here (2026-12-08). |
| buy, exact-in | `buy_exact_quote_in_v2` / `_v3` (`spendableQuoteIn`, `minTokensOut`) | same |
| sell, exact-in | `sell_v2` / `sell_v3` (`amount`, `minSolOutput`) | same |
| sell, exact-out | none found | unverified (PD, BR, 2026-12-08) |
| floor | `minTokensOut`, `minSolOutput`, `maxSolCost` | PD `docs/PUMP_PROGRAM_README.md.txt:187-191` for the older `buy`/`sell`. Whether `maxSolCost` and `spendableQuoteIn` include all fees in the v2/v3 forms is **unverified** (2026-12-08). Needed before `maxTotalDebit` can rely on them. |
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
| buy, exact-out | `buy` / `buy_v2` (base out, max quote in) | names and discriminators observed-capture 2026-11-08, `packages/pumpswap/src/programs.ts:20-46`; argument meaning inferred from event fields (`events.ts`), **unverified** for instructions. `buy_v2`: PD, pinned 2026-10-25. |
| buy, exact-in | `buy_exact_quote_in` / `_v2` (quote in, min base out) | same |
| sell, exact-in | `sell` / `sell_v2` (base in, min quote out) | same |
| expiry, limit, trigger | none known | R11 §1, 2026-12-08 |
| quoting | price on `vault amount + virtual_quote_reserves`, **signed**, may be negative | PD `README.md.txt` "September 30"; `packages/pumpswap/src/math.ts:34-59` |
| pool identity | Check owner program, `baseMint` and `quoteMint` (`pool.ts:46-76`). pump and PumpSwap share instruction discriminators, so the program ID decides (`programs.ts:10-15`). | observed-capture 2026-11-08 |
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

## 3. Owner decision ask: custody

**Not decided. Nothing is adopted.**

Facts (R11 finding F2; JD; observed-doc 2026-12-08): Jupiter Trigger V2 holds the user's funds in a custodial Privy vault, does not guarantee output, defaults to 20% slippage on stop-loss and buy-above orders, and accepts only USD price triggers. VISION says the user keeps control and an independent exit, and sees a minimum receipt before consent.

**Question for Charlie: may Bark ever use a venue mode that takes custody of a user's funds to run an order (today: Jupiter Trigger V2)?**

| Option | Meaning | Cost |
| --- | --- | --- |
| **A. Never** | No custodial trigger modes. Bark's keeper watches the condition and asks the user to sign. | **Orders do not execute while the user is away.** Alerts can be late or missed. A stop is not protection. |
| **B. Allow, opt-in** | Offered per order, off by default, behind a custody disclosure: who holds the funds, no guaranteed output, the slippage used, how to withdraw and what happens if the provider fails. | Conflicts with the VISION user-control principle and cannot show a minimum receipt. Needs legal review and a recovery design first. |
| **C. Defer** | Define the types only. Offer no triggered orders until decided. | No stop or limit product in v1. |

**Recommendation: A.** It keeps the VISION principles. It must be sold honestly as "alert, then you sign", never as an automatic stop.

Unattended execution without custody (for example a pre-signed durable-nonce transaction, or an on-chain delegation) would give Bark or a keeper standing authority to move funds. It is not designed, not verified and **not** part of option A. It would need its own design and owner decision.

## 4. Fees and costs

- **Bark fee: 0%.** 0% is the default in every profile; 0.68% survives only as a named "under review" profile (owner F1). This contract has no field that adds a Bark fee, and Bark sends no referral fee to a venue (owner F2).
- **Venue, LP and network fees are disclosed, never zeroed** (owner F2). A venue's creator fee is a venue fee.
- **An unreported venue fee shows as "unknown", never as 0 bps** (owner F5). Unknown rates are acceptable only if `maxTotalDebit` is still a hard bound enforced on chain. Otherwise refuse consent.
- Itemise: platform, protocol, creator, LP, signature, priority, tip, rent, and any MEV surcharge. A headline rate is not the all-in cost (R11 §2, finding F5).
- Path matters. Jupiter `/order` charges Jupiter's own fee even with no Bark fee (50 bps under 24 h). `/build` has no Jupiter swap fee and `platformFeeBps` defaults to 0 (observed-doc 2026-12-08, JD). This spec does not choose a path.
- This section changes no amount, rate or split. Changing fee code needs Charlie's sign-off (F-all).

## 5. Proposed follow-up queue items (bark-recon)

Proposals only. Nothing is queued by this document. All touch execution or money paths: **Fable 5.2**. Protected files need a row in `docs/audit/protected-changes.md`, one item at a time.

Already queued, do not duplicate: `rf-execution` (PR #21), `exec-01-keeper-market-mint` (execution-003), `prot-01` (slippage cap), `prot-07-jupiter-v2-binding` (reply binding and unknown fees).

| id | areas | model | depends on |
| --- | --- | --- | --- |
| order-contract-types | `packages/orders/src/`, `packages/orders/test/` (terms, validation, order states) | Fable 5.2 | rf-execution, exec-01, prot-01 |
| order-contract-consent | `packages/orderentry/`, `packages/execution/src/confirmation.ts` and its test (disclosures, hard debit bound) | Fable 5.2 | order-contract-types, prot-07 |
| order-contract-market-cap | `packages/orders/`, `packages/runner/src/market.ts` (supply evidence, never fire on unknown) | Fable 5.2 | order-contract-types; approval of §2.6 definitions |
| pump-order-qualification | new test-only checks for `packages/pumpfun/`, `packages/pumpswap/` (argument meaning, fee inclusion, synthetic migration, canonical pool); devnet or localnet | Fable 5.2 | none |
| pump-order-adapter | `packages/txbuilder/`, `packages/pumpfun/`, `packages/pumpswap/` (unsigned instruction building only) | Fable 5.2 | order-contract-types, pump-order-qualification |
| migration-observer | `packages/runner/`, `packages/pumpswap/` (verified migration event) | Fable 5.2 | exec-01, pump-order-qualification |
| keeper-alert-and-sign | `packages/orders/src/keeper.ts`, `packages/runner/` | Fable 5.2 | order-contract-consent; **owner answer to §3 (option A)** |

## 6. Not covered

OCO/OTOCO legs, DCA, partial-fill continuation, copy or sniper execution (deferred, DEC 6 Dec #14), multi-hop pump swaps, cross-chain orders, and any screen design.
