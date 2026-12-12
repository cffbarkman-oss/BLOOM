# All-in cost disclosure: consent-screen spec

Queue item `spec-all-in-cost-disclosure`, written 8 Dec 2026. **Spec only. No code, and no fee amount, rate or split is changed by this document** (owner, 7 Dec 2026 17:22). It specifies what the consent screen must show before a user approves a launch, buy, sell, claim or migrate, where every number comes from, and what happens when a number is not known.

It sits on top of the zero-fee configuration spec (`backend-01`, merged as #64): [../zero-fee/SPEC.md](../zero-fee/SPEC.md), whose section 3 sets the minimum this spec meets. It does not duplicate the F3 fee math; it cites it.

Same-model AI review is not an independent audit. Nothing in this document clears any path for devnet signing, mainnet or real funds. Devnet and localnet only.

## 0. Sources

Every row below cites one or more of these IDs. Recon artifacts were read with `git show` only on 8 Dec 2026, at `origin/frontier/round3b-2026-12` = `ed3e8facfdbf5a944b8d900c511bc6b9afdc2faa` (the head moved since backend-01 read `765cf3f4`; symbols cited here were re-read at `ed3e8fac`). **Nothing was built or run.** Every statement about recon behaviour is "as read", not an observed run.

| ID | Source | Where | Date / version | Status |
| --- | --- | --- | --- | --- |
| VIS | Bark vision, consent principle | `/home/bark/bark-context/VISION.md` (repo copy `docs/bark/context/VISION.md`) | 3 Dec 2026 wording | Owner-approved principles |
| DEC | Owner decisions log | `/home/bark/bark-context/DECISIONS.md` (live copy). The repo copy `docs/bark/context/DECISIONS.md` is current only through 7 Dec 23:15; the 8 Dec rows are cited from the live copy | 6–8 Dec 2026 rows, cited by date and pick | Binding; newest dated row wins |
| R11 | research-11 competitor/API docs survey | `/home/bark/code/bark-queue/reports/2026-12-08/research-11-competitor-api-docs-survey.md` (queue artifact, not in BLOOM) | 8 Dec 2026 | Findings F5/F6/F8 motivate this item; proposals until adopted |
| ZF | Zero-fee configuration spec + change plan | `docs/bark/engineering/zero-fee/SPEC.md`, `CHANGES.md` (#64) | 8 Dec 2026, recon read at `765cf3f4` | Merged spec; fee code changes still need Charlie's merge (F-all) |
| INV | Zero-fee configuration inventory (fees-01) | `docs/bark/backend/ZERO-FEE-CONFIG-INVENTORY.md` (#60) | 8 Dec 2026, recon read at `526347a9` | Read-only inventory; Z-rows cited by id |
| FEE | Trading-terminal fee comparison | `docs/product-decisions/2026-10-21/TRADING-TERMINAL-FEE-COMPARISON.md` | checked 22 Oct 2026; pump page updated 17 Oct 2026 | Dated observation; pump figures **unverified as of 2026-12-08** (R11 F5) |
| NUM | Numerical launch settings comparison | `docs/product-decisions/2026-10-21/NUMERICAL-LAUNCH-SETTINGS-COMPARISON.md` | 23 Oct 2026 | Provisional modeling baseline, not approved production settings |
| PUMP | Pinned pump.fun public docs | `phase-a/launchpad/research/sources/pump-fun__pump-public-docs/README.md.txt` | pinned; observed 25 Oct 2026 (R11) | Dated doc record, **unverified** against live chain |
| TPS | Token page spec, state semantics | `docs/TOKEN_PAGE_SPEC.md` §5, §6, §8 | 1 Oct 2026 revisions | Approved prototype spec; unknown vs unavailable definitions reused here |
| FC | F3 quote waterfall, fees and consent spec | bark-recon `docs/frontier/fees-and-consent.md` | as read at `ed3e8fac`, 8 Dec 2026 | Recon spec; Q03 still unanswered, effectful paths gated |
| QT | Quote disclosure contract | bark-recon `packages/quote/src/types.ts`, `disclosure.ts` | as read at `ed3e8fac`, 8 Dec 2026 | Contract shape; `computeWaterfall`/`consumeConsent` still pending F3 |
| EX | Execution policy and gates | bark-recon `packages/execution/src/policy.ts`, `gates.ts` | as read at `ed3e8fac`, 8 Dec 2026 | Clean-room model; `parsePolicy` slippage cap change is queued item prot-01 (N7) |
| WF | F3 waterfall and network cost | bark-recon `packages/frontier-fees/src/waterfall.ts` | as read at `ed3e8fac`, 8 Dec 2026 | `networkCost` returns `gas: "unknown"` when the message fee is null |
| MC | Synthetic migration model | bark-recon `packages/frontier-curve/src/model.synthetic.ts` | as read at `ed3e8fac`, 8 Dec 2026 | Synthetic fixture figures, **unverified** against any venue |
| CFG | Planning configs | bark-recon `config/configuration-a.json`, `config/ledger.json` | as read at `ed3e8fac`, 8 Dec 2026 | Marked "PREFERRED planning values, not final"; zero default arrives with zf-01 |
| JV | Jupiter Swap V2 venue binding | bark-recon `packages/venues/src/jupiter-swap-v2.ts` | as read at `ed3e8fac`, 8 Dec 2026 | `parseOrder` still has `feeBps: raw.feeBps ?? 0`; fix scoped in prot-07 (F5) |
| LM | Legacy migration config | bark-recon `packages/launch/src/migration.ts` | as read at `ed3e8fac`, 8 Dec 2026 | Surplus split and fee-key owner symbols |

Owner picks cited by id (DEC, 8 Dec 19:10): **F1 B** (0% default in every profile; 0.68% only as a named "under review" profile), **F2** (zero every Bark-controlled component; venue, LP and network fees disclosed, not zeroed), **F3** (`checkFee` treats 0 as valid), **F4 B** (keep the medium "no fee-based sniper protection" finding), **F5** (an unreported venue fee shows "unknown", never 0 bps), **F6** (migration surplus protocol 0% / creator 100%), **F8** (no referral/cashback programme runs), **F10** (claim charges 0, cap mechanism stays), **F11** (fee-asset policy unchanged), **N7** (slippage capped at 10,000 bps everywhere, `parsePolicy` included, inside prot-01). Also binding: 7 Dec 17:22 H17 (zero-fee goal, no fee code changes), 6 Dec #5 (rounding published, accrued claims preserved), 6 Dec #7 / N1 B (unknown outcome: "Outcome unknown. Don't retry."), 8 Dec R1–R5 (devnet rehearsal budget caps). Also binding, from the 8 Dec evening picks in the live `DECISIONS.md` (the repo copy is only current to 7 Dec): **pick B1** (no venue mode that takes custody of user funds, e.g. Jupiter Trigger V2), **pick B2** (a wallet that never answers: proof of non-landing and non-execution before any retry), **pick B3** (the default Jupiter route is the Router route with no platform fee; the Meta-Aggregator route only when the user nets more, fee shown), **pick A8** (an unknown pump.fun or PumpSwap layout pauses that venue on mainnet-read data). "Pick" marks an owner decision, so it is not confused with this spec's row IDs (B1, B2 and so on).

## 1. Consent header (every action)

Before consent, show the action, asset, recipient, total potential debit, costs, minimum receipt, expiry and cancellation/recovery conditions (VIS). The screen renders the immutable `Disclosure` contract (QT), not a summary that omits a fee or a recipient (FC §4.4). Required header fields:

| Field | Rule | Source |
| --- | --- | --- |
| Action | One of the contract's action labels. Launch renders as `create`. **Gap:** the contract has no `migrate` label today (QT `QuoteAction`); see section 10. | QT; FC §4.4 |
| Asset | Chain, asset id (mint), decimals. Amounts are integer base units with a display value in the asset's real decimals; where decimals are unknown, base units plus the mint. Never a display float. | QT `AssetIdentity`/`AssetAmount`; ZF §3.1; FC §4.3 |
| Recipient | Who receives the asset or the charge, with authority. "Unknown" if not known. | ZF §3.1; QT |
| Route | `curve`, `directPool`, `venue`, `bridge` or `other`, plus the route id (venue/pool identity). | QT `QuoteRoute` |
| Total potential debit | Per payer, **per asset**, the maximum outgoing debit across admitted outcome branches, including fees on failure, partial fills, network (the full message fee, which includes priority), tip and rent/reserve funding. Never one cross-asset scalar: the complete denominated schedule is the all-in disclosure. No credit for expected refunds, rebates or output. | FC §4.4; QT `totalPotentialDebit`; ZF §3.3 |
| Costs split | `actualCost` (fixed/committed expense if the stated path executes, with phase explicit; otherwise unknown), `potentialCost` (upper bound, inclusive of fixed expense, not a second charge), `recoverableReserve` (locked funds with proven recovery condition; still inside the maximum debit). | FC §4.4; QT `CostSplit` |
| Minimum receipt | The attempt-attributed net spendable credit at the named recipient after all output-side deductions. For buy/sell it is bound by the venue order or the transaction (slippage bound, capped at 10,000 bps, N7). A positive minimum receipt is required even when all Bark fees are zero (ZF Z19). | FC §4.4; QT; ZF §3.3; DEC N7 |
| Expiry | `expiresAt`, plus `quotedAt` and `lastValidBlockHeight` from the same qualified response. A stale quote or an expired blockhash refuses consent (gates `quote-stale`, `blockhash-expired`). Freshness may be "unknown"; then the effect is refused, not assumed fresh. | QT `QuoteExpiry`; EX gates; FC §3 |
| Cancellation / recovery | `cancellationConditions` and `recoveryConditions` text, including: an executed failure can still charge the network fee; submission acknowledgement is not execution; the RPC may retry submissions on its own. Unknown outcome shows **"Outcome unknown. Don't retry."**, proves it cannot still land AND did not already execute (expiry alone is not enough), shows remaining quantity and cost, and asks for fresh consent. | QT; FC §3 (S14); DEC 6 Dec #7 (N1 B); pick B2 (8 Dec evening) |
| Retry bound | `aggregateRetryBound`: `maxAttempts` and the aggregate debit cap across all attempts, per asset. Shown even for non-creation actions. A retry is never automatic spend: each attempt needs fresh review; an unknown first attempt holds the budget and refuses every replacement. | QT; FC §4.4, §4.6 |
| Idempotency / review binding | `idempotencyKey`; approval binds the reviewed disclosure version and the digest of the exact immutable served content. A re-quote, even with improved terms, is a distinct review. No pre-checked blanket consent. | QT; FC §4.4, §4.5 |
| Submission path | Path name (public RPC, private endpoint, bundle relay), its costs and its limits, per section 6. | R11 F6; EX; FC §3 |

For `create` (launch) the header additionally lists: every payer account (creator vs sponsor), setup minimums, the recoverable reserve and its conditions, and `graduationFunding`. Curve-only launch creation **cannot demand the future graduation net quote target upfront** or classify it as rent; curve graduation backing accrues from buyers over time (`buyers-over-time`). An optional creator buy is a separate reviewed action, never bundled into the launch consent. (FC §4.4 creation review; QT `CreationReserve`.)

## 2. Cost-row contract and states

### 2.1 Fields on every cost row

Per ZF §3.1, extended with the fee mode from FC §4.3:

| Field | Rule | Source |
| --- | --- | --- |
| Label | Plain name: "Bark fee", "Venue fee", "Pool (LP) fee", "Network fee", "Priority fee", "Tip / relay", "Rent deposit", "Venue migration fee", "Spread / impact (informational)". | ZF §3.1–3.2 |
| Recipient | Who receives it (Bark, the venue program, liquidity providers, validators, a relay). "Unknown" if not known. | ZF §3.1 |
| Payer | Always the user for trades; the creator or the buyer for launch costs; the explicit migration payer for migrate (section 3.5). | ZF §3.1 |
| Amount | Exact integer base units plus a display value in the asset's real decimals. The exact fractional charge is kept alongside; a rounded charge is never written back as the unrounded basis. | ZF §3.1; FC §4.3 |
| Rate and basis | bps and the basis (gross in, gross out, exact-in, exact-out, flat) where the cost is a rate. | ZF §3.1; FC §4.3 |
| Fee mode | One of: deduct-from-input, deduct-from-proceeds, additional debit, included suballocation, embedded economic effect. An included allocation partitions its parent; it is never a second wallet debit. | FC §4.3 |
| State | One of **observed**, **configured**, **unknown**, **unavailable** (section 2.2). | ZF §3.1; TPS §8 |
| Source | Venue response field, on-chain account, config file and version, built transaction, or "none". Per-field provenance: each row carries its own source, not one page-level label. | ZF §3.1; TPS §4.3 |
| Observed at | Time of the observation or quote; slot where available. | ZF §3.1 |
| In the total? | Whether the row is in the total potential debit (per asset), or reduces the receipt instead, or is informational only, or is itemised within another row (the priority fee inside the network fee; section 4 rule 1), which adds nothing. | ZF §3.1, §3.3 |
| Refundable | Rent/reserve rows only: refundable when the account closes, under which condition, and who controls closure. Until verified, recoverability is **unknown** and no refund is promised. | ZF §3.1; FC §3 |

### 2.2 States (kept distinct, never collapsed)

Reusing the TPS §8 semantics, with the two zero-fee states from ZF §3.1:

| State | Meaning | Example | Source |
| --- | --- | --- | --- |
| **observed** | Read from a venue response or an on-chain account at a stated time/slot. | A Jupiter order's reported `feeBps`; a pool's on-chain fee config. | ZF §3.1; TPS §5 |
| **configured** | Read from Bark's own loaded configuration, file and version named. A known 0 is "configured" (or "observed") with amount 0. | Bark fee 0 in the zero-fee profile. | ZF §3.1 |
| **unknown** | A check was made and the fact could not be resolved from the data available. | The venue did not report a fee (`feeBps` absent); `getFeeForMessage` returned null; `networkCost` gas is `"unknown"`. | TPS §8; DEC F5; WF; FC §3 |
| **unavailable** | There was no way to attempt an answer: no source, no integration, no methodology for this cost on this path. | Fee computation still frontier-pending (F3); claim charge not built (F5); transfer-restriction-style "analysis not integrated"; a pump layout unknown on mainnet-read data (pick A8). | TPS §8; ZF Z26, Z31, Z55; DEC 8 Dec pick A8 |

Hard rules:

- **A known zero is explicit.** 0 is shown only when a rule and evidence establish zero (a zero-rate configured component, an observed 0). An absent, empty or unreadable sheet is "unknown" and is refused; zero is never inferred from absent data. (ZF §1.1; FC §4.4; INV Z56.)
- **An unreported venue fee shows "unknown", never "0 bps"** (DEC F5; ZF Z35). Today `parseOrder` still coerces a missing `feeBps` to 0 (JV, as read); prot-07 owns that fix. Until it lands, the consent layer must treat a missing venue fee as unknown and must not render the coerced 0.
- **N/A is a proof, not a default.** A category is "not applicable" only when the route provably does not use it (e.g. bridge on a qualified non-bridge route, financing with no credit). Otherwise it is unknown or unavailable. (FC §4.3, §4.4.)
- **Missing evidence never reads as safety or as zero.** Unknown, unavailable and observed stay visually and semantically distinct; none may render as a clean result. Every mock or synthetic value is visibly labelled. (VIS; TPS §6; CLAUDE.md product honesty.)
- **Unknown actual with a proven bound.** A category whose actual cost is unknown but whose approved bound is proven may show "unknown actual" and the bound separately. An unbounded cost is never approved. (FC §4.4.)

### 2.3 Category coverage

The screen covers all nine `FeeWaterfall` categories (QT; FC §4.3): service, creator, restrictedSupport, venueOrLp, provider, gas, bridge, spreadOrImpact, financing. Mapping to plain rows:

- Service + creator + restrictedSupport = the Bark fee components (section 8).
- venueOrLp = venue/protocol fee and pool (LP) fee rows (a venue's creator charge is a venue fee, not Bark's creator component, unless a verified mapping exists; FC §4.3).
- provider = provider/routing/creation/migration/mint-transfer fees, one raw line per charge/recipient/asset.
- gas = the full `getFeeForMessage` amount (which already includes the priority fee; the priority fee is itemised on its own row, not added again) + separately approved tip/relay transfers.
- bridge, financing = explicit N/A on qualified non-bridge, non-credit routes; unknown/unavailable otherwise. No bridge or credit is enabled by this spec.
- spreadOrImpact = informational only, never a second debit (section 3.2, B9).

## 3. Rows per action

Tables list the cost rows. "Total" means: in the per-asset total potential debit; "receipt" means: reduces the minimum receipt instead; "info" means informational, no debit. Every number comes from the named source at consent time — never from a hardcoded schedule in this document.

### 3.1 Launch (`create`; Bark launchpad, creator consent)

Header extras: payer accounts, setup minimums, recoverable reserve, `graduationFunding: buyers-over-time` for a curve launch, optional creator buy as a separate action (section 1). The launched market's fee schedule is disclosed at launch whatever the rate (INV Z48); a 0% project still discloses its fees.

| # | Row | Number comes from | State (zero-fee profile) | Total? | Source |
| --- | --- | --- | --- | --- | --- |
| L1 | Bark service fee (schedule for the launched market) | Loaded Configuration A `serviceBps`, file + version | configured 0 after zf-01; until then the loaded planning rate, shown with its "PREFERRED planning values, not final" status | info at creation; trades debit it | ZF §1.1–1.2; CFG; FC §4.3 |
| L2 | Creator fee component | Loaded `creatorBps`; creator-set fees undecided (revenue model) | configured 0 by default | info at creation | ZF §1.2; DEC F2 |
| L3 | Restricted support component | Loaded `restrictedSupportBps` | configured 0; no programme runs | info at creation | ZF §1.2; DEC F2, F8 |
| L4 | Pool share on Bark's own curve | Loaded `poolBps`; open question C1 in ZF §4 (recommended 0) | configured per C1 answer; never silently 0 while undecided | info at creation | ZF §1.2, C1 |
| L5 | Network fee | Built transaction; `getFeeForMessage` on the exact message. Null result is unknown, not 0 | observed at build; unknown if null | total (full message fee, includes priority) | FC §3; WF `networkCost` |
| L6 | Priority fee | `ceil(CU limit × micro-lamports per CU / 1,000,000)` lamports, from the built message; never added on top of a full message fee | observed/configured preset; 0 allowed with the landing warning | within L5 (itemisation, not added again) | FC §3; WF; EX |
| L7 | Rent / account funding (mint, metadata, curve accounts, token accounts as created) | `getMinimumBalanceForRentExemption` per created account, at consent time; funder, owner/close authority and recovery recipient recorded | observed amounts; recoverability **unknown** until closure authority is verified; still in the maximum debit | total | FC §3 |
| L8 | Provider / venue creation charges (external launch routes only) | The venue's own published or observed creation charge. Pump's Oct-2026 record says no platform creation fee, network/account costs only — **unverified as of 2026-12-08** | observed if the venue reports it; otherwise unknown. N/A only on a route proven to have none | total | NUM (23 Oct 2026 observation); FEE; DEC F5 |
| L9 | Migration budget commitment | The separately disclosed migration budget that must be funded, or the curve/allocation equations recalibrated jointly to actual costs. Never collected as Q and then silently reduced | configured plan figure, labelled planning; actual venue migration costs disclosed at migrate (section 3.5) | info (commitment), not a hidden deduction | NUM "Fees and migration funding" |
| L10 | Risk findings, incl. `fee-does-not-decay` | The launch risk assessment. At a fully zero trading fee it keeps severity **medium** with the "no fee-based sniper protection" wording; never suppressed because the fee is zero | observed finding | info (mandatory warning) | ZF Z12; DEC F4 B |

### 3.2 Buy (`buy`; route curve, directPool or venue)

Header: minimum receipt bound by the order/transaction slippage (≤ 10,000 bps, N7); submission path and MEV mode (section 6); expiry and retry bound (section 1).

| # | Row | Number comes from | State (zero-fee profile) | Total? | Source |
| --- | --- | --- | --- | --- | --- |
| B1 | Bark fee (service + creator + restricted support) | On Bark's curve: the loaded profile's explicit rows, each with its recipient, even at 0. On an external venue: after zf-02, Bark attaches no attribution when `checkFee` returns 0 (F3). Today `checkFee` refuses 0 (section 8), so this rule is not yet in effect; no Bark fee is added on top | configured 0 after zf-01; explicit zero rows, never hidden, never "unknown" for a known 0 | total (curve, deduct-from-input per sheet) / N/A only after zf-02 (venue, no attribution); not proven today | ZF §1.1–1.2, Z13–Z19, Z37; FC §4.3; DEC F1 B, F2, F3 |
| B2 | Venue / protocol fee | The venue response's fee field (e.g. Jupiter `feeBps`) or the on-chain program's fee config, at quote time. **Unreported → "unknown", never 0 bps.** The reference schedules in section 5 never feed this number | observed; unknown when unreported | total or receipt, per the venue's fee mode | DEC F5; ZF Z35; JV; FC §4.3 |
| B3 | Pool (LP) fee | Pre-graduation Bark curve: `poolBps` from config (C1). After graduation or on an external pool: the pool's own on-chain fee config, with source. Not zeroed | configured (own curve) / observed (external) | per fee mode; never double-counted with B2 | ZF §3.2; DEC F2; INV Z50; FC §4.3 |
| B4 | Venue creator fee (e.g. pump creator fee) | On-chain curve/pool fee fields. On holder-rewards coins the creator fee is set aside for holders, not a creator wallet — the recipient row must reflect the observed `is_holder_reward` flag | observed; unknown if not readable; **unavailable: venue program changed** on an unknown layout (pick A8) | receipt or total per venue mode | PUMP (holder rewards, fee sweeps; pinned 25 Oct 2026, unverified); FEE |
| B5 | Network fee | Built transaction; `getFeeForMessage` on the exact message; null → unknown | observed / unknown | total (full message fee, includes priority) | FC §3; WF |
| B6 | Priority fee | CU limit × price from the built message; preset shown in lamports | observed/configured; 0 allowed with warning | within B5 (itemisation, not added again) | FC §3; EX |
| B7 | Tip / relay transfer | Only on a qualified bundle/relay path: amount, recipient, and the condition (e.g. included only if the bundle wins). Otherwise explicit N/A | observed/configured on a qualified path; N/A proven otherwise | total | EX `bribeSol` warnings; FC §3, §4.3 gas |
| B8 | Rent deposit (new token account, if created) | `getMinimumBalanceForRentExemption`; closure authority and recovery recipient | observed amount; recoverability unknown until verified; refundable on close under the stated condition | total | FC §3; ZF §3.1–3.2 |
| B9 | Spread / price impact | Adverse gap vs a time/size/side/asset-aligned fee-free reference, in output units and ratio. A missing, stale, misaligned or unqualified benchmark is **unknown, never zero or favourable**. Informational: not a second debit | observed / unknown | info | FC §4.3 spreadOrImpact |
| B10 | Token-2022 transfer-fee withholding (if the mint has the extension) | The mint's effective `TransferFeeConfig` and epoch; the recipient's credit can be lower than the transferred amount. Only verified supported mint/program combinations are accepted; no lossless-transfer assumption | observed on qualified mints; otherwise the route is refused/unavailable | receipt | FC §3 (S5) |
| B11 | Route choice under the zero-fee profile (pick B3, 8 Dec evening) | Default: Jupiter Router `/build`, which carries no Jupiter platform fee. The Meta-Aggregator route is offered only when the user's net receipt after its platform fee is higher than on the Router route; its fee row is then shown with amount, bps and basis. The chosen route is shown on the screen, never silently switched | observed from the quote; Router route: no Jupiter fee (vendor claim, unverified) | receipt (Meta-Aggregator fee only) | DEC 8 Dec pick B3; R11 (§5.2 here); JV |

Near-graduation note (pump venues): the last curve buy can be unbounded ("synthetic migration") — it buys the remainder at the pool's price and the pool opens where that buy stopped. A buy consent near the threshold must disclose that the fill can cross into migration pricing. (PUMP, pinned 25 Oct 2026, **unverified**; R11 F4.)

### 3.3 Sell (`sell`; route curve, directPool or venue)

Same header rules as buy; the minimum receipt is in the quote asset.

| # | Row | Number comes from | State (zero-fee profile) | Total? | Source |
| --- | --- | --- | --- | --- | --- |
| S1 | Bark fee | As B1. On Bark's curve, sell fees come from integer gross quote proceeds (floor output first per F1); explicit zero rows at 0% | configured 0 / N/A only after zf-02 (venue, no attribution); not proven today | receipt (deduct-from-proceeds) per sheet | ZF §1.2; FC §4.3; DEC F1 B, F3 |
| S2 | Venue / protocol fee | As B2: observed venue response or chain; unreported → unknown, never 0 | observed / unknown | usually receipt; mode shown | DEC F5; ZF Z35; FC §4.3 |
| S3 | Pool (LP) fee | As B3 | configured / observed | per fee mode | ZF §3.2; DEC F2 |
| S4 | Venue creator fee | As B4 | observed / unknown; unavailable on an unknown pump layout (pick A8) | per venue mode | PUMP; FEE |
| S5 | Network fee | As B5 | observed / unknown | total (full message fee, includes priority) | FC §3; WF |
| S6 | Priority fee | As B6 | observed/configured | within S5 (not added again) | FC §3; EX |
| S7 | Tip / relay | As B7 | qualified path or N/A proven | total | EX; FC §4.3 |
| S8 | Spread / price impact | As B9, in quote-output terms; informational | observed / unknown | info | FC §4.3 |
| S9 | Transfer-fee withholding | As B10, on the output leg | observed / route refused | receipt | FC §3 (S5) |
| S10 | Route choice (pick B3, 8 Dec evening) | As B11: Router route by default; Meta-Aggregator only when the user nets more after its fee, with the fee shown | observed from the quote; Router route: no Jupiter fee (vendor claim, unverified) | receipt | DEC 8 Dec pick B3; R11 (§5.2 here) |

A sell creates no new token account in the normal case; if the built transaction creates or closes accounts, rent/reserve rows appear with the same rules as B8 (observed amount, recoverability unknown until verified). (FC §3.)

### 3.4 Claim (`claim`)

Header: recipient = the claimant's authority; asset = the fee mint, which stays distinct from the principal mint (F11, Q11 a unchanged); accrued claims are preserved even when too small to pay out (DEC 6 Dec #5).

| # | Row | Number comes from | State (zero-fee profile) | Total? | Source |
| --- | --- | --- | --- | --- | --- |
| C1 | Accrued claimable amount | The claims ledger / fee-lot state. "Nothing earned" is a **proven zero**, distinct from unknown; a positive claim is refused when nothing is earned | observed (including proven 0) | info (this is a receipt, not a debit) | INV Z11, Z44–Z45; ZF §2.6; DEC 6 Dec #5 |
| C2 | Claim charge | The claim path's configured charge: **0 in the zero-fee profile**; the cap mechanism stays (`claimChargeCapBps` 200 in the planning ledger config is a ceiling, not a charge). The charge computation is still frontier-pending (F5) in the R1 claims view: until it is built, this row is **unavailable**, never an assumed 0, and effectful consent stays refused by the existing gates | configured 0 once built; unavailable while pending | total when charged | DEC F10; ZF Z55, C4; CFG `config/ledger.json`; INV Z55 |
| C3 | Claim threshold / planning limits | `config/ledger.json` planning values (e.g. `claimThresholdUsdCents` 500), shown with file + version and "planning, not final" status; any USD conversion needs an approved qualified rate, never assumed parity | configured (planning) | info | CFG; FC §4.3 (no assumed USD parity) |
| C4 | Network fee | Built transaction; `getFeeForMessage` on the exact message; null → unknown | observed / unknown | total (full message fee, includes priority) | FC §3; WF |
| C5 | Priority fee | CU limit × price; preset shown | observed/configured; 0 with warning | within C4 (not added again) | FC §3; EX |
| C6 | Rent / account funding (if the claim creates accounts) | `getMinimumBalanceForRentExemption`; recovery conditions | observed; recoverability unknown until verified | total | FC §3 |

### 3.5 Migrate

**Contract gap:** `QuoteAction` has no `migrate` value today (QT, as read). Migration consent must still meet every header rule in section 1; adding the action label is a recon code change for the F3/import implementer, not this spec (section 10). Until a reviewed `migrate` label exists, migration may appear only on a preview-only surface, and effectful migration consent is refused. A migration debit must never be shown under `create` or `swap` (FC §4.2, OPEN F3-O6: "do not hide such a debit under swap or create"). Migration keeps the protected rights fixed before the first deposit, including migration, claims and recovery (DEC 6 Dec #2).

| # | Row | Number comes from | State (zero-fee profile) | Total? | Source |
| --- | --- | --- | --- | --- | --- |
| M1 | Migration surplus destination | `surplusProtocolBps` / `surplusCreatorBps` from the migration config: **0 / 10,000** in the zero-fee profile (F6). This is an allocation of surplus, not a user debit; shown so the creator sees where overshoot goes | configured | info (allocation) | DEC F6; ZF §1.2, Z09–Z10; LM |
| M2 | Venue migration fee | The venue's own charge at migration time, observed from its response/chain. Reference figures, all **unverified**: the synthetic DBC→DAMM model charges 20 bps on each deposit side (`migrationBase/500`, `raised/500`); the launchlab-cpmm model path charges 0; pump's Oct-2026 record lists a 0.015 SOL graduation fee with payer rules depending on pairing/trigger. None of these numbers feeds consent; an unreported venue fee is unknown, never 0 | observed at migration; unknown if unreported; model figures labelled synthetic/unverified | total or deducted from migrated reserve, per venue mode — shown explicitly | MC (synthetic, unverified); ZF §3.2; NUM (23 Oct 2026); DEC F5 |
| M3 | Network fee | Built migration transaction(s); every independently effectful message is its own reviewed step under the shared operation bound | observed / unknown | total (full message fee, includes priority) | FC §3, §4.4 |
| M4 | Priority fee | CU limit × price per message | observed/configured | within M3 (not added again) | FC §3; EX |
| M5 | Rent / account funding (pool, LP position, fee accounts as created) | `getMinimumBalanceForRentExemption` per account; funder and close authority | observed; recoverability unknown until verified | total | FC §3 |
| M6 | Depth / impact change | The curve's ending pricing reserves are 4/3 of the actual pool reserves in the provisional model: the pool is shallower than the curve immediately before migration despite matched marginal price. The change in execution impact must be disclosed, with the model basis labelled | configured planning figure (provisional, not final); observed pool depth after migration | info | NUM (23 Oct 2026, provisional Option 2) |
| M7 | Migration payer and budget | Who pays each cost (creator, buyer, protocol or keeper), explicit per venue rule. Pump's payer rules depend on pairing/trigger (**unverified**, Oct-2026 record). Costs are never silently removed from the deposited pool quote Q: a separate disclosed budget is funded, or the equations are recalibrated jointly | configured plan + observed venue rule; unknown rule → refuse | total (per payer) | NUM "Fees and migration funding"; NUM (23 Oct 2026 observation); FC §4.4 |
| M8 | Fee key / authority verification | Migration, claims and recovery rights and the fee-key owner (`creator`/`platform`/`split`) verified before consent; upgrade keys and venue authorities checked | observed verification result; unverifiable → refuse | info (mandatory condition) | DEC 6 Dec #2; LM `feeKeyOwner`; ZF Z09 |

## 4. Totals, minimum receipt, unknowns and refusal

These are the minimum rules from ZF §3.3, aligned with FC §4.4:

1. **Per-asset totals.** The total potential debit sums, within one asset and verified decimals, every row marked "in the total": principal, additional debit fees, network (the full message fee, which already includes priority), tip, and rent/reserve funding. A priority-fee row is an itemisation within its network row, never a second addend. Amounts in different assets are never summed into one scalar; the screen shows the denominated schedule. Output-side deductions reduce the receipt and are never added to the input debit a second time; a parent charge and its allocations are counted once. (FC §4.3–4.4; QT.)
2. **Unknown in the total.** If any row in the total is unknown or unavailable, the total is shown as **"at most X"** only when the built transaction bounds it. Otherwise consent is **refused**, with the reason shown. FC's initial F3 recommendation is stricter: deny consumption if any applicable economic term needed to review the effect is unknown. That stricter reading is open (FC open items F3-O1 and F3-O9) and is not adopted here. This spec follows ZF §3.3: a proven bound, such as a `minOut` on a venue order, may carry an unknown output-side fee (rule 3). The final rule is set by the F3/Q03 implementation. Until then the existing gates refuse effectful consent (section 8), so this rule shapes what the screen shows, not an approval to spend. (ZF §3.3; FC §4.4.)
3. **Unknown venue fee and the receipt.** A venue fee taken from the swap output reduces the receipt. If it is unknown, the minimum receipt must still be bound by the venue order or the transaction (slippage bound, capped at 10,000 bps, N7). If neither binds it, consent is refused. (ZF §3.3; DEC F5, N7.)
4. **Failure and partial branches.** Executed failure can still incur the network fee; the outcome schedule lists success, failure-with-charged-gas, partial and pre-dispatch refusal branches, and the cap covers the worst admitted branch. Alternative branches are never summed as if all happen. A partial fill below the minimum never passes as ordinary success. (FC §3, §4.4.)
5. **Rent is a debit until proven recoverable.** Recoverable reserve stays inside the maximum debit; uncertain recoverability is labelled unknown; creation is denied if necessary recovery conditions cannot be established. No expected refund restores retry headroom. (FC §3, §4.4.)
6. **Gates refuse, not warn.** The execution gates refuse on: zero size, stale quote, expired blockhash, quoted output below the accepted floor, fee above the configured limit, size above limit, insufficient balance. A missing amount is unavailable evidence, never a pass. The screen shows the refusal reason. (EX gates, as read.)
7. **Unknown outcome.** "Outcome unknown. Don't retry." — prove it cannot still land AND did not already execute (pick B2, 8 Dec evening: "cannot still land" means the validity window has passed, checked at finality; "did not execute" means no matching transaction on the user's address in that window). Only then may the user close the attempt and place a new order. Show remaining quantity and cost; ask for fresh consent. An unknown first attempt holds the retry budget and refuses every replacement even if arithmetic headroom exists. (DEC 6 Dec #7; DEC 8 Dec pick B2; FC §4.4 retry vector.)

**Synthetic worked example (labelled synthetic; not a quote, not an approved schedule).** This example **assumes a future state**: zf-01 and zf-02 have merged and F3 consent (`computeWaterfall` / `consumeConsent`) is built. None of that is true today. Until then the venue-route Bark row is not proven (B1; section 8 `checkFee` row), the loaded config still holds the planning rates (section 8), and effectful consent is refused by the existing gates (rule 2; section 8 `computeWaterfall` row). A buy of 1 SOL gross (1,000,000,000 lamports) on an external venue: Bark row **N/A (no attribution attached, per `checkFee(v, 0)` after zf-02)**, not a configured 0 and not added to the total; venue fee unreported → unknown; network row 15,000 lamports, which is the full `getFeeForMessage` amount for the built message (observed) and includes the priority fee; the priority part is 10,000 lamports, itemised within the network row and not added again; rent 2,039,280 lamports for a new token account (observed exemption minimum; recoverability unknown until close authority verified). The venue fee is deduct-from-proceeds and the order carries a minOut bound at 500 bps slippage (≤ 10,000 cap). Then: total potential debit = 1,000,000,000 + 15,000 (network, including priority) + 2,039,280 = 1,002,054,280 lamports (one asset); the receipt is bound by minOut despite the unknown venue fee; in that assumed future state, consent may proceed with the venue-fee row visibly "unknown" (the ZF §3.3 rule, section 4 rule 2). If the order carried **no** minOut bound, consent is refused (rule 3). All lamport figures here are illustrative placeholders, not observations. (Rules: ZF §3.3, Z37; FC §4.4; DEC F3, F5, N7.)

## 5. External venue fee schedules — reference only, never consent numbers

Consent numbers come from the live venue response or on-chain state at quote time (rows B2–B4, S2–S4, M2). The tables below are dated reference records. They are **not** verified against live contracts, and they must never be rendered as the user's fee.

### 5.1 pump.fun fee schedule — **unverified as of 2026-12-08**

Status: the figures are the repo's Oct-2026 record (FEE, page updated 17 Oct 2026; NUM, checked 23 Oct 2026). The last verification attempt was **observed 2026-12-08**: `pump.fun/docs/fees` returns an age/terms clickwrap instead of content; it was not bypassed (R11). Vendor docs contradict the record: GMGN and BullX both state "PumpFun 1% protocol fee" (R11, live 2026-12-08, vendor claims). Neither figure can be re-verified today. **Bark picks neither vendor's number; an unreported pump fee shows "unknown" (F5).**

| Component | Figure (Oct-2026 record, unverified) | Original source / date |
| --- | --- | --- |
| Bonding curve protocol fee | 0.95% (95 bps) | FEE, pump page updated 17 Oct 2026 |
| Bonding curve creator fee | 0.30% (30 bps) | FEE, same |
| Bonding curve total | 1.25% | FEE, same |
| PumpSwap canonical SOL pool (98,240 SOL market-cap tier and above) | creator 0.05% + protocol 0.05% + LP 0.20% = 0.30% total | FEE, same |
| PumpSwap non-canonical pool | creator 0% + protocol 0.05% + LP 0.25% = 0.30% total | FEE, same |
| Web/mobile platform surcharge | 0.45%, or 0.40% with a referral, on top; third-party terminals excluded from that surcharge (their own charges can apply) | FEE, same |
| Graduation fee | 0.015 SOL; payer rules depend on pairing/trigger | NUM, checked 23 Oct 2026 |
| Creation | No platform creation fee; network/account costs | NUM, same |
| Conflicting vendor claim | "PumpFun 1% protocol fee" | R11: GMGN and BullX fee pages, live 2026-12-08 (vendor claims, unverified) |

Mechanics from the pinned public docs (PUMP, observed 25 Oct 2026, **unverified** against live chain) that change what an "observed" fee means:

- Fees accrue on the curve/pool and are paid out by permissionless `sweep_protocol_fee` / `sweep_creator_fee`; a trade's fee is not necessarily paid out on that trade.
- `virtual_quote_reserves` is signed and can be negative (since 30 Sep); quotes must use `effective_quote_reserves = pool_quote_token_account.amount + virtual_quote_reserves`. Unsigned or raw-vault quoting misprices (R11 F4).
- Synthetic migration: the last curve buy has no max size (section 3.2 note).
- Holder-rewards coins redirect the creator fee to holders; cashback mode is deprecated (existing cashback coins keep trading; accrued cashback stays claimable).
- Pick A8 (8 Dec evening): if a pump.fun or PumpSwap layout is unknown on mainnet-read data, that venue is paused and the screen shows "unavailable: venue program changed" until a reviewed decoder update lands. In tests and on devnet the unknown layout is counted and flagged, never rendered as a fee. This applies to rows B4 and S4.

### 5.2 Jupiter reference (vendor documentation claims, observed 2026-12-08)

From R11's live fetch of `developers.jup.ag/docs/swap` (8 Dec 2026; vendor claims, not chain-verified): Swap V2 Meta-Aggregator platform fee is pair-dependent — 0 bps pegged/JUP pairs, 2 bps SOL↔stable, 5 bps LST↔stable, 10 bps most pairs, **50 bps on tokens < 24 h old** (the category Bark trades). Per-quote machine-readable `feeBps`/`platformFee`/`feeMint` fields are the precedent for B2's observed source. Router `/build` path: no Jupiter fee. Referral 50–255 bps with Jupiter keeping 20% — Bark's zero-fee profile attaches no referral attribution (ZF Z33–Z34, F3). Pick B3 (8 Dec evening) sets the default: the Router `/build` route with no platform fee; the Meta-Aggregator route is offered only as row B11 describes. Trigger V2 has no integrator fee but holds funds in custodial Privy vaults. Pick B1 (8 Dec evening) bars any venue mode that takes custody of a user's funds, so Trigger V2 is never used (R11 F2/F9). Bark's keeper watches the condition and alerts; the order waits as "triggered" until the user signs or it expires, and Bark says plainly that a stop is not protection. Unattended execution without custody would need its own owner decision.

## 6. Submission path and MEV disclosure (R11 F6)

The header's submission-path block itemizes, before consent:

| Row | Rule | Source |
| --- | --- | --- |
| Path | Name the actual path: public RPC, private endpoint, or bundle relay. No path is implied by a mode name alone. | R11 F6; EX `MevMode` |
| Priority fee | Lamports from the built message, itemised within the network row (B5/S5/C4/M3; not added again). 0 is allowed with the warning that the transaction may not land on a congested block. | EX `parsePolicy` warning; FC §3 |
| Tip / bribe | Amount, recipient and condition on a qualified relay path (B7). 0 bribe on a Jito path carries the warning "included only if the bundle wins without one". | EX warnings; FC §4.3 gas |
| MEV mode and limits | `off` / `reduced` / `secure` with their real limits: "secure" waits for a whitelisted validator and can land later than "reduced"; high slippage with MEV off is sandwich bait (the policy's own warning). Unknown modes are refused, never coerced. | EX `parsePolicy` (as read) |
| No immunity claim | Bark makes **no MEV-immunity claim**. Vendor claims observed 2026-12-08 (R11, unverified marketing-grade): Jupiter "closes the most common MEV attack vector" (no audit evidence); GMGN "secure protection … with compensation" (terms undefined); BullX static +0.002 SOL MEV-mode surcharge and no BDN opt-out. These are competitor observations, never Bark promises. | R11 F6; VIS (missing evidence never safety) |
| Ack ≠ execution | Submission acknowledgement is not execution; the RPC may retry submissions when the retry parameter is omitted. Recovery conditions must account for provider-side retries; qualification covers the actual submission behaviour. | FC §3 (S14) |

## 7. Presets and caps (R11 F8; DEC N7)

1. **Slippage cap: 10,000 bps everywhere, `parsePolicy` included** (N7, inside prot-01). As read at `ed3e8fac`, `parsePolicy` still accepts 0–100,000 bps (EX); prot-01 owns the code change. Until it lands, the consent layer refuses any preset or entry above 10,000 bps and never displays one as valid. An over-cap value is refused, never silently clamped (FC §4.3).
2. **Minimum-receipt display is mandatory** on every buy/sell preset: expected out, min out, slippage bps and the total lamports preview (`orderEntryPreview`, QT). A preset without a bound receipt is not offered.
3. **No competitor defaults.** GMGN's 30–35% pending-order and 50%+ new-token slippage guidance, BullX's 500% example (max input 1000%), and Axiom's turnover-rewarding cashback tiers are recorded as competitor observations (R11 F8, live 2026-12-08) and are **not** copied into Bark presets.
4. **Recon's `DEFAULT_POLICY` is not an approved Bark preset.** As read: priority 0.001 SOL, bribe 0.001 SOL, slippage 50 bps, MEV "reduced" — a clean-room model of Axiom's documented settings (EX header comment). Preset defaults are an owner decision (section 10, Q1). Whatever defaults are approved, each preset shows its full cost rows and the resulting minimum receipt before consent.
5. **Priority and tip presets** show lamports/SOL amounts, recipients and conditions (section 6). Network/priority fee limits are enforced by the execution gates (`fee-above-limit`, EX); a preset that would exceed a configured limit is refused with the reason, not adjusted silently.
6. **Overtrading guards.** No preset auto-retries spend: the aggregate retry bound is shown, every attempt needs fresh consent, and an unknown outcome holds the budget (section 4, rules 4 and 7). No preset auto-raises slippage above the cap or re-quotes silently into a new consent (FC §4.4: a re-quote is a distinct review).
7. **Devnet rehearsal caps are rehearsal configuration, not user presets:** ≤ 1.5 SOL per run, ≤ 0.5 SOL per transaction, 2.0 SOL floor, 0% Bark fees as configuration only (DEC 8 Dec R1–R5). They bound the rehearsal plan; they are not rendered as trading limits.

## 8. How backend-01's fee configuration feeds the screen

The screen reads the **loaded** configuration; it never hardcodes a rate. Mapping (ZF; INV; recon symbols as read at `ed3e8fac`):

| Config / symbol | Screen row(s) | Rule |
| --- | --- | --- |
| `config/configuration-a.json` — `serviceBps`, `creatorBps`, `restrictedSupportBps`, `poolBps` | L1–L4, B1, S1 | Zero default 0/0/0/0 arrives with zf-01 (F1 B; `poolBps` per C1). **As read today the file still holds the planning rates 60/3/5/12** (CFG); until zf-01 merges, the screen shows the loaded rates with the file name, version and the unchanged "PREFERRED planning values, not final" status. It never hides them and never relabels them as approved pricing. |
| `config/configuration-a.under-review.json` (new, zf-01) | same rows | The 0.68% profile (60/3/5/12) loads only by explicit path, is named "under review" by file name, and the screen marks it as such. Nothing loads it by default. (ZF §1.1.) |
| Legacy `LaunchConfig` `protocolFeeBps` / `creatorFeeBps` / `referralFeeBps` + `feeSchedule` | L1–L4 (legacy launch model), B1/S1 on legacy routes | Zero-fee value set: 0/0/0 and `{fixed, 0, 0, 0}` (ZF §1.1–1.2, Z01–Z04). Route plans still name every recipient at 0 (Z07). |
| F3 waterfall explicit zero rows (`stageRate`, `waterfall`, `priceTerms`) | B1, S1 | A 0% sheet is explicit `0n` rows with named recipients; an empty or unreadable sheet is unknown and refused (Z13–Z17). Known zero is "configured", never "unknown" (Z26–Z27 rule). |
| `surplusProtocolBps` / `surplusCreatorBps` | M1 | 0 / 10,000 in the zero-fee profile (F6; Z09–Z10). |
| `config/ledger.json` `claimChargeCapBps` 200; claim charge default 0 when built | C2, C3 | F10: charge 0, cap mechanism stays; cap is a ceiling, not a charge (ZF C4). Charge computation pending F5 → unavailable until built (INV Z55). |
| `checkFee(v, 0)` (F3, zf-02). **Target after zf-02:** `{ ok: true, netBps: 0 }`. **Today, as read at `ed3e8fac`, it refuses 0 for every declared venue:** `packages/venues/src/attribution.ts` (`checkFee`, line 40 onward; the `link`, `referral` and `vault` cases reject 0); `packages/venues/test/attribution.test.ts` asserts `meteoraDbc 0 → ok:false` and `velocity 0 → ok:false` ("a vault has nothing to distribute at zero"). | B1, S1 on venue routes | After zf-02, 0 means "attach no attribution": the order carries no Bark referral fee (Z33–Z34, Z37). Until then, "no attribution" is not proven by this check and the screen must not present it as proven. Venue fees remain the venue's own, disclosed (F2). |
| `parseOrder` / `renderOrder` missing `feeBps` (prot-07) | B2, S2 | Unreported venue fee renders "unknown", never "0 bps" (F5, Z35). Until prot-07 lands, the consent layer overrides the coerced 0 (JV, as read). |
| `validateDisclosure` / `FeeAmount` | all rows | `"unknown"` stays separate from a `0n` amount (Z30, Z32); the nine waterfall categories are all present even when unknown (QT). |
| `networkCost(limit, microPrice, fullMessageFee)` | L5–L6, B5–B6, S5–S6, C4–C5, M3–M4 | Priority = bounded `CU limit × price / 1e6`; `gas` is `"unknown"` when the message fee is null — rendered unknown, never 0 (WF, as read). The network row is `fullMessageFee`, which already includes the priority part, so the priority row is an itemisation and is never added on top (FC §4.3). |
| `computeWaterfall` / `consumeConsent` (pending F3, Q03) | effectful consent on all actions | While pending, fee computation is **unavailable** and effectful consent is refused by the existing gates; the screen never substitutes a zero. "0% is accepted" in ZF never means "usable on devnet today" (ZF §2.10; INV §2.10). |
| `isConsentValid` | consent validation | All-zero fee rows with a positive minimum receipt are valid (Z19). |
| `ExecutionPolicy` / `parsePolicy` / gates | section 6, section 7 | Presets, warnings and refusals as read (EX); slippage cap change pending prot-01 (N7). |

Profile-switch note: earned carries are never dropped and never moved to protocol; a switch from a non-zero profile to zero needs its own item and Charlie's sign-off (ZF C3). The screen shows accrued claims as preserved (DEC 6 Dec #5).

## 9. Copy and honesty rules

- **"Zero fees" / "0% fee" refers to Bark's own fees only.** The screen must not let it read as if venue, pool, network, priority, tip or rent costs were zero. Exact copy is Charlie's call when the UI is built (UI comes later). (ZF §3.3.)
- The medium `fee-does-not-decay` finding with the "no fee-based sniper protection" wording is shown to buyers with the launch's risk findings, never suppressed because the fee is zero (F4 B; ZF Z12). Missing protection never reads as safety.
- No "rug-free", "safe", "approved means safe" or MEV-immunity claims; no aggregate safety score; unknown/unavailable never styled as clean (VIS; TPS §4.4; R11 F6/F7).
- Every mock, synthetic or planning figure is visibly labelled with its source and date (VIS; CLAUDE.md product honesty). The reference tables in section 5 and the synthetic model figures (M2, M6) carry their unverified status wherever they are shown.
- A 0% project still discloses its fees (INV Z48); a zero row is shown, not hidden (ZF §3.2).

## 10. Gaps and open questions

**Engineering gaps (for the recon/import implementers; no code in this item):**

| Gap | As read at `ed3e8fac` (8 Dec 2026) | Owner |
| --- | --- | --- |
| No `migrate` action label in `QuoteAction` | QT `types.ts` | F3/import implementer. Meanwhile: preview-only migrate surface; effectful migration consent refused. Never hide a migration debit under `create` or `swap` (FC §4.2; OPEN F3-O6) |
| `parseOrder` coerces missing `feeBps` to 0 | JV | prot-07 (F5); consent layer treats missing as unknown until then |
| `parsePolicy` accepts slippage to 100,000 bps | EX | prot-01 (N7); consent layer refuses > 10,000 until then |
| `computeWaterfall` / `consumeConsent` pending F3 (Q03) | QT stubs; ZF §2.10 | F3 implementation after Q03; effectful consent refused meanwhile |
| Claim charge pending F5 | INV Z55; R1 claims view | F5 build; row unavailable until then |

**Open questions for Charlie (genuine decisions only):**

| # | Question | Recommendation |
| --- | --- | --- |
| Q1 | Approve v1 preset defaults (slippage, priority fee, tip), or ship per-order explicit entry with no defaults? Recon's `DEFAULT_POLICY` (50 bps / 0.001 SOL / 0.001 SOL / "reduced") is a model, not an approved preset. | Explicit entry with conservative suggested values, each shown with its full cost rows and minimum receipt; no auto-applied tip. The 10,000 bps cap is already decided (N7). |
| Q2 | Which submission paths are qualified for v1: public RPC only, private endpoint (rpc-01c is queued), and/or a bundle relay with tips? The disclosure rows in section 6 exist for whichever paths are admitted; a tip row is N/A until a relay path is qualified. | Decide with the order-contract/venue-adapter item. Pick B1 (8 Dec evening) already closes custodial venue modes, so only submission paths are open here. No path is adopted by this spec. |

`poolBps` on Bark's own curve stays open as C1 in ZF §4; it is not re-asked here. The revenue model stays open; nothing here proposes one.

## 11. Scope limits

- Docs only, under `docs/bark/engineering/cost-disclosure/`. No fee code, no rate, amount or split changed (7 Dec 17:22; F-all: implementing F1–F10 still needs Charlie's sign-off by merge).
- bark-recon was read with `git show` only; nothing was built, run or modified. No mainnet interaction, no keys, no secrets, no sign-ups.
- Same-model AI review only; this is not an independent audit. Nothing in this document clears any path for devnet signing, mainnet or real funds.
