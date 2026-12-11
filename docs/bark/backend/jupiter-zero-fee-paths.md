# Jupiter zero-Bark-fee routing and venue-fee disclosure

Queue item `spec-jupiter-zero-fee-paths`, written 9 Dec 2026. **Spec only. No code, and no fee amount, rate or split is changed here** (7 Dec 2026 17:22 H17; 8 Dec 2026 F-all).

This spec implements owner pick **B3** (8 Dec 2026 evening): "Jupiter under zero fees: default to the route with no platform fee (Router build). Offer the Meta-Aggregator route only when the user receives more after its fee, with the fee shown." It also covers **B4** (rate limits within the free tier, no spend).

Same-model review only; not an audit; nothing here is cleared for real funds.

## 0. Sources and status

| Source | What it gives | Read on |
| --- | --- | --- |
| https://developers.jup.ag/docs/swap/build | Router `/build`: Metis only; "Jupiter does not charge swap fees on `/build`"; `platformFeeBps` default `0`; `feeAccount`; `slippageBps` default 50; `blockhashSlotsToExpiry` default 150; "`/build` transactions cannot use `/execute`"; Router vs Meta-Aggregator table | 2026-12-09 |
| https://developers.jup.ag/docs/swap/order-and-execute | Meta-Aggregator `/order` + `/execute`; platform-fee schedule; total `feeBps` vs `platformFee.feeBps`; fee-mint priority (SOL, then stablecoins, LSTs, bluechips, others); referral rules and fallback; `/order` and `/execute` error codes; routing impact matrix; validity (`lastValidBlockHeight`, `expireAt`) | 2026-12-09 |
| https://developers.jup.ag/docs/api-reference/swap/order | `/order` response schema: `otherAmountThreshold`, `signatureFeeLamports`, `prioritizationFeeLamports` ("includes priority fees and tips"), `rentFeeLamports`, the three `*Payer` fields, `gasless`, `platformFee`; `slippageBps` 0-10000; route steps carry no LP-fee field | 2026-12-09 |
| https://developers.jup.ag/docs/swap/advanced/gasless | Gasless paths; recoup raises total `feeBps`; opt-out check `signatureFeePayer == taker` | 2026-12-09 |
| https://developers.jup.ag/docs/transaction/submit | `/submit` needs a Jupiter tip of at least 0.001 SOL; the tip is flat | 2026-12-09 |
| https://developers.jup.ag/docs/portal/rate-limits | Keyless 0.5 RPS, Free 1 RPS (key), paid tiers; per organisation; `/swap/v2/execute` has its own bucket; `x-ratelimit-*` headers; 60 s sliding window | 2026-12-09 |
| `/home/bark/code/bark-queue/reports/2026-12-08/res-jupiter-v2-delta.md` (D4, D5, D6) | The research finding this item rests on | report dated 2026-12-08 |
| `docs/bark/backend/ZERO-FEE-CONFIG-INVENTORY.md:108-112` (Z33-Z37) on BLOOM `2ec567a4` | Current Jupiter fee code paths in bark-recon (as read at bark-recon `526347a9`) | 2026-12-09 |
| `docs/bark/engineering/zero-fee/SPEC.md` and `CHANGES.md` on BLOOM `2ec567a4` | Zero-fee rules: explicit zeros, "unknown" is never 0; `zf-10`, `prot-07` scoping | 2026-12-09 |
| bark-recon `packages/venues/src/jupiter-swap-v2.ts` and `packages/venues/src/attribution.ts` at `09031a4f` (local clone `origin/main`, not fetched, read with `git show`) | Current adapter behaviour cited in sections 3 and 6 | 2026-12-09 |

All Jupiter facts are **vendor documentation claims**, fetched as public pages with no key and no API calls. They are **unverified** against live API behaviour. The pages carry "agent instruction" banners; those were treated as untrusted text and not acted on.

One correction to the research wording: D4 says the Meta-Aggregator "always charges the platform fee". The schedule has 0 bps rows (buying JUP/JLP/jupSOL with SOL or a stable; pegged pairs). So: the Meta-Aggregator charges its scheduled platform fee, which is 0 only for those pairs and 10 to 50 bps for memecoins.

## 1. The two paths and the comparison rule

### 1.1 Path R: Router (`GET /swap/v2/build`) — the default

| Fee component | Value on Path R | Source / rule |
| --- | --- | --- |
| Bark fee | **0**. Bark sends `platformFeeBps=0` (or omits it; the default is 0) and **never sends `feeAccount`**. | 8 Dec F1 (B), F2 |
| Jupiter swap fee | **0** ("Jupiter does not charge swap fees on `/build`") | Jupiter build page, read 2026-12-09 |
| Pool / LP fees of the DEXes on the route | Taken inside the pools and already in the quoted `outAmount`. Jupiter reports no per-step fee. | 8 Dec F2 (disclosed, not zeroed), F5 ("unknown") |
| Network: signature fee | Paid by the user's wallet (fee payer). Bark computes it from the signature count. | Solana fee rules; derived, not reported by Jupiter |
| Network: priority fee | Compute-unit price from the response times the simulated limit. Bark caps the price before signing (Jupiter build page, "Cap the compute unit price"). | derived |
| Rent | New token accounts created by `setupInstructions` (for example the output token account) | derived from the instructions |
| Landing tip | 0 when Bark lands through its own RPC. At least 0.001 SOL when it uses `/submit`. See Q3. | Jupiter submit page |

Path R is Metis only. It never uses `/execute`, so it has no `requestId`.

### 1.2 Path M: Meta-Aggregator (`GET /swap/v2/order` + `POST /swap/v2/execute`)

| Fee component | Value on Path M | Source / rule |
| --- | --- | --- |
| Bark fee | **0**. Bark **never sends `referralAccount` or `referralFee`**. | 8 Dec F1 (B), F2 |
| Jupiter platform fee | Per Jupiter's schedule, from the response: `platformFee.feeBps`, `platformFee.amount`, `feeMint`. Schedule today: 0 (JUP buys, pegged pairs), 2 (SOL-stable), 5 (LST-stable), 10 (everything else), **50 for tokens under 24 hours old**. The fee token follows Jupiter's fee-mint priority (SOL first), so on a SOL buy it is the input mint and on a SOL sell it is the output mint. It is a venue fee from Bark's view. | 8 Dec F2 (disclosed, not zeroed) |
| Gasless recoup | Top-level `feeBps` minus `platformFee.feeBps`. Present when Jupiter or a market maker pays gas and recoups it from the swap. Counted in the comparison only under C5g. | Jupiter order and gasless pages; 8 Dec F2 |
| Pool / LP fees | Inside the quoted `outAmount`, not itemised (same as Path R) | 8 Dec F2, F5 |
| Network fees and rent | `signatureFeeLamports`, `prioritizationFeeLamports` (includes Jito/Nozomi tips), `rentFeeLamports`. Each counts as a user cost **only** when its `*Payer` field equals the taker. | Jupiter order API reference |

### 1.3 The comparison rule: net amount received after every fee

Rule C1 (8 Dec B3): Bark asks both paths for the **same** input mint, output mint, input amount, taker and slippage. It then compares what the user ends up with after every fee. Path R is shown by default. Path M is offered **only** when it is strictly better under C2. A tie goes to Path R.

Rule C2 (how "better" is measured; the exact meaning of "receives more" is Q1 below, recommended option shown here):

1. `OUT_P` is the expected output the user's wallet receives on path P, after every fee taken in the output mint. Path M: `outAmount` from `/order` (Jupiter says the platform fee is "included in the quote"; whether `outAmount` is always net of an output-mint fee is **unverified**, see C5). Path R: `outAmount` from `/build`.
2. `MIN_P` is the minimum output after slippage: `otherAmountThreshold` on both paths.
3. `SOL_P` is the lamports the user's wallet pays outside the swap amount: signature, priority, tips and rent, counting only rows where the user is the payer.
4. Convert `SOL_P` into output units:
   - output mint is SOL: no conversion;
   - input mint is SOL: use Path R's own rate (`OUT_R / amount`), rounded **up** (cost overstated, never understated);
   - neither mint is SOL: if `SOL_M = SOL_R`, compare outputs directly; otherwise the comparison is **unknown**.
5. `NET_P = OUT_P − cost(SOL_P)` and `NETMIN_P = MIN_P − cost(SOL_P)`.
6. Offer Path M only if `NET_M > NET_R` **and** `NETMIN_M ≥ NETMIN_R`.

Rule C3 (VISION "missing evidence never implies safety"; 8 Dec F5): an unknown is never a win. Path M is **not** offered when any of these is true: the comparison is unknown (C2 step 4); any of `feeBps`, `platformFee`, `feeMint`, `outAmount`, `otherAmountThreshold`, a lamport field or its payer field is missing; or `requestId` is missing (section 3.3); or the quote is gasless and C5g step 1 still applies.

Rule C4 (8 Dec N7; Jupiter order API reference): both requests carry the user's own `slippageBps`, capped at 10,000. Bark does not let `/order` pick its own slippage for this comparison. This puts `/order` in `mode: "manual"`. The routing impact matrix lists no router that `slippageBps` disables (**unverified** beyond the published matrix).

Rule C5 (VISION "missing evidence never implies safety"; 8 Dec F5; a test rule, not a new decision): before Path M is ever offered, a synthetic fixture test and later a recorded quote check confirm how `outAmount` relates to `platformFee.amount` for input-mint and output-mint fees. Until that is confirmed, the adapter computes `OUT_M` conservatively: if `feeMint` is the output mint and Jupiter's docs cannot show `outAmount` is net, subtract `platformFee.amount` once more from both `OUT_M` and `MIN_M` (overstate cost). For a fee in the input mint (SOL on a SOL buy), the same check confirms that the fee comes out of `amount`, so the user's debit stays `amount` and `outAmount` is the output of the smaller routed input; no extra subtraction applies (**unverified** until that check passes).

Rule C5g (gasless recoup; same basis as C5): Jupiter's top-level `feeBps` is the total fee rate including the gasless recoup, but its docs say only that the platform fee is "included in the quote". Whether the recoup is already taken out of `outAmount` is **unverified**. So:

1. Until the C5 fixture and recorded check also confirm how the recoup relates to `outAmount`, a **gasless Path M quote is not offered**. A quote is gasless when `feeBps > platformFee.feeBps`, or when `signatureFeePayer` is not the taker. This follows Jupiter's own advice on the gasless page ("Drop any quote where [signatureFeePayer and taker] differ").
2. After that check, the recoup is counted **exactly once**:
   - if the check shows the recoup is already out of `outAmount`: no extra subtraction; the recoup row is shown for disclosure only;
   - if the check shows it is not: `RECOUP = ceil((feeBps − platformFee.feeBps) × BASE / 10,000)` in `feeMint`, where `BASE` is the gross amount the platform fee applies to (`outAmount + platformFee.amount` for an output-mint fee; `amount` for an input-mint fee). Convert `RECOUP` to output units as in C2 step 4 (rounded up), and subtract it once from both `OUT_M` and `MIN_M`.
3. A gasless quote's lamport rows paid by someone other than the taker stay out of `SOL_M` (section 1.2). The recoup is how the user pays for them, so it is never also counted as a network fee.

Rule C6 (8 Dec B3, "with the fee shown"): when Path M is offered, the consent screen shows its Jupiter platform fee (bps and amount in `feeMint`), any gasless recoup as its own row, and the net difference versus Path R ("you receive about N more after Jupiter's fee"). Path R stays visible and stays the default selection.

Rule C7 (6 Dec #7, 8 Dec B2): switching paths, or a new comparison after a stale quote, needs fresh consent. A consent given for one path never carries over to the other.

### 1.4 Worked examples (synthetic, made-up round numbers)

All numbers below are **synthetic**, chosen for easy arithmetic. They are not quotes, not observations, and not fee decisions. Units are shown as whole tokens and SOL for reading; the implementation works in atomic units (integers).

On a SOL buy, Jupiter takes its fee in SOL, the input mint (fee-mint priority, SOL first). S1 and S2 follow that: the fee comes out of the 1 SOL input, the user's debit stays 1 SOL, and `outAmount` is the output of the smaller routed input (C5, input-mint case). On a SOL sell the fee is in SOL, the output mint, so C5's conservative subtraction applies (S4).

**Example S1 (synthetic). Buy a token under 24 hours old with 1 SOL. Path R wins.**

| | Path R | Path M |
| --- | --- | --- |
| Jupiter platform fee (`feeMint` = SOL, the input mint) | 0 | 50 bps = 0.005 SOL |
| SOL routed after the fee | 1 SOL | 0.995 SOL |
| Route rate (TKN per SOL routed) | 1,000,000 | 1,003,000 |
| `OUT_P` (`outAmount`) | 1,000,000 TKN | 997,985 TKN |
| User lamports: signature 0.000005 + priority 0.0001 + rent 0.002 | 0.002105 SOL | 0.002105 SOL |
| `cost(SOL_P)` at Path R's rate (1,000,000 TKN per SOL) | 2,105 TKN | 2,105 TKN |
| `NET_P` | **997,895** | 995,880 |

Path M's route rate is 0.3% better, but its 0.5% fee is larger. Bark shows Path R only.

**Example S2 (synthetic). Buy an older token with 1 SOL, slippage 100 bps. Path M is offered.**

| | Path R | Path M |
| --- | --- | --- |
| Jupiter platform fee (`feeMint` = SOL, the input mint) | 0 | 10 bps = 0.001 SOL |
| SOL routed after the fee | 1 SOL | 0.999 SOL |
| Route rate (TKN per SOL routed) | 1,000,000 | 1,010,000 |
| `OUT_P` (`outAmount`) | 1,000,000 TKN | 1,008,990 TKN |
| `MIN_P` (`otherAmountThreshold`, 100 bps slippage, rounded down) | 990,000 | 998,900 |
| `cost(SOL_P)` | 2,105 TKN | 2,105 TKN |
| `NET_P` / `NETMIN_P` | 997,895 / 987,895 | **1,006,885 / 996,795** |

Both conditions of C2 hold. Bark shows Path R as the default and offers Path M beside it: "Jupiter fee 0.10% (0.001 SOL). You receive about 8,990 TKN more after this fee." The user picks.

**Example S3 (synthetic). Sell 1,000,000 TKN for SOL; Path M's response has no `platformFee`.**

Path R: `OUT_R` 0.9900 SOL, user lamports 0.000105 SOL, `NET_R` 0.989895 SOL. Path M: `outAmount` 0.9950 SOL, `feeBps` 10, but `platformFee` is absent. Under C3 the fee split is unknown, so Path M is **not** offered, even though its headline number is higher. Bark shows Path R only.

**Example S4 (synthetic). Sell 1,000,000 TKN of an older token for SOL, slippage 100 bps; fee in the output mint (C5).**

Path R: `OUT_R` 0.990000 SOL, `MIN_R` 0.980100, user lamports 0.000105 SOL, so `NET_R` 0.989895 and `NETMIN_R` 0.979995. Path M response: `outAmount` 0.990500 SOL, `otherAmountThreshold` 0.980595, `platformFee` 10 bps = 0.000991 SOL, `feeMint` = SOL (the output mint), user lamports 0.000105 SOL. The output is SOL, so no conversion.

| Path M under | `OUT_M` / `MIN_M` | `NET_M` / `NETMIN_M` | Result |
| --- | --- | --- | --- |
| (a) C5 not yet confirmed: subtract 0.000991 once more | 0.989509 / 0.979604 | 0.989404 / 0.979499 | `NET_M` < `NET_R`: Path M **not** offered |
| (b) C5 confirmed that `outAmount` is net | 0.990500 / 0.980595 | **0.990395 / 0.980490** | Both C2 conditions hold: offered, "Jupiter fee 0.10% (0.000991 SOL). You receive about 0.0005 SOL more after this fee." |

## 2. Disclosure inputs for the consent screen

These rows feed the all-in cost disclosure (queued item `spec-all-in-cost-disclosure`, `docs/bark/engineering/cost-disclosure/`). That item owns the screen. This section only fixes what the Jupiter paths hand to it. Owner rules: VISION consent principle (action, asset, recipient, total potential debit, costs, minimum receipt, expiry); 8 Dec F1 (B), F2, F5; `docs/bark/engineering/zero-fee/SPEC.md:40` ("a zero is always explicit").

| Row | Path R value | Path M value | Unknown / unavailable handling |
| --- | --- | --- | --- |
| Bark fee | `0`, source "Bark zero-fee profile" (an explicit zero, never "unknown") | same | If the active profile is not zero (the named "under review" profile), this spec does not apply; refuse the Jupiter path. |
| Jupiter fee | `0`, source "Router: Jupiter charges no swap fee (docs read 2026-12-09)" | `platformFee.feeBps` bps and `platformFee.amount` in `feeMint` | Missing field: "unknown", and Path M is not offered (C3). Never shown as 0 (F5; zero-fee inventory Z35). |
| Gasless recoup | not applicable (Bark builds the transaction) | `feeBps − platformFee.feeBps`, shown only when > 0 | Either field missing: "unknown" (C3). |
| Pool / LP fees | "Included in the price. Amount not reported by Jupiter." | same | This row is always "unknown" as an amount. It is never 0 and never hidden (F2, F5). Route labels (`routePlan[].swapInfo.label`) name the pools. |
| Token transfer fee (Token-2022 transfer-fee mints) | Read from the mint, if read | same | Not reported by Jupiter. Until Bark reads the mint extension: "unknown" (F5). |
| Network: signature, priority, tip, rent | Derived by Bark from the built transaction | From the response, with payer | A row whose payer is not the user is shown as "paid by <payer>", not as 0. A missing lamport field is "unknown". |
| Minimum receipt | `otherAmountThreshold` | `otherAmountThreshold` | Missing: refuse to show a consent screen (no minimum, no consent). |
| Expiry | `blockhashWithMetadata.lastValidBlockHeight` | `lastValidBlockHeight` (aggregator) or `expireAt` (RFQ) | Missing: refuse (section 3.2). |
| Route | "Jupiter Router (Metis)" | "Jupiter Meta-Aggregator", plus `router` | – |
| Price impact | Not in the `/build` schema as read (**unverified**); "unavailable" | `priceImpact` (percentage points) | Missing: "unknown". |
| Net difference | – | `NET_M − NET_R` (C6) | Shown only when Path M is offered. |

The three states stay separate in every row: **observed** (a value from the response or the chain, with its source), **unknown** (the source did not report it), **unavailable** (the source could not be reached). A proven zero is shown as `0` with its source.

## 3. Failure cases and what the user sees

Unknown-outcome wording and the "cannot land and did not execute" proof come from 6 Dec #7 and 8 Dec B2.

### 3.1 Referral account missing

- Under the zero-fee default (F1 B), Bark sends no referral, so this case should not arise.
- Jupiter documents a trap: if a `referralTokenAccount` for the `feeMint` is not initialised, "the order still returns but executes without your fees". The response then "falls back to the default platform fee". The user pays Jupiter's fee (50 bps on new tokens) and Bark earns nothing. Zero Bark revenue is not zero user cost.
- Requirement J1 (F1 B, F2): a Path M response that carries a `referralAccount`, or whose fee fields do not match a no-referral order, is refused under the zero profile. The user sees: "This route came back with an unexpected fee. We did not use it." Path R is still shown.
- Requirement J2 (F2, F5): the consent screen always shows the fee fields from the response actually returned, never a configured rate.
- Path R has a matching trap: `platformFeeBps` above 0 needs a `feeAccount`. Bark never sends either under the zero profile. A built swap instruction that carries a fee account is refused. How to detect that from the instruction is **unverified** and belongs to `prot-07-jupiter-v2-binding`.

### 3.2 Quote expired

- Before signing. Path R: current block height past `lastValidBlockHeight` (blockhash default 150 slots). Path M: past `lastValidBlockHeight`, or past `expireAt` for an RFQ quote. The user sees: "This quote expired. Get a new quote." Bark runs a new comparison and asks for fresh consent (C7).
- At `/execute`. Codes `-1005` (aggregator: expired before it landed) and `-2003` (RFQ: quote expired). Jupiter calls these failures, but Bark treats them as an **unknown outcome** until it proves the transaction cannot land and did not execute. The user sees: "Outcome unknown. Don't retry." Only after the proof may they close the attempt and place a new order with fresh consent (6 Dec #7, 8 Dec B2).
- Missing expiry. Today `parseOrder` turns a missing `lastValidBlockHeight` into `0n` (`packages/venues/src/jupiter-swap-v2.ts:223` at bark-recon `09031a4f`). `isExpired` then returns false for ever (`:229-231`): a missing expiry reads as "never expires". `expireAt` is not parsed at all (no match in that file). Requirement J3 (VISION; 6 Dec #7): a missing expiry is "unknown", and Bark does not ask the user to sign.

### 3.3 `requestId` missing

- Path M only. `/execute` requires `requestId`. Code `-1` means "missing cached order (requestId not found or expired)".
- Today `parseOrder` turns a missing `requestId` into `""` (`jupiter-swap-v2.ts:224` at `09031a4f`). `execute` leaves it out of the body when it is `undefined` (`:164-173`).
- Requirement J4 (C3): a Path M quote without `requestId` is not offered. The user sees only Path R, with no extra message.
- Requirement J5 (6 Dec #7, 8 Dec B2): if `/execute` answers `-1` after the user signed, the signed transaction is discarded and never re-sent by Bark. The user sees "Outcome unknown. Don't retry." until the validity window has passed and Bark has checked that nothing executed. Jupiter's "not found" is a vendor claim, not proof.

### 3.4 Other failures that change the comparison

| Case | User sees | Rule |
| --- | --- | --- |
| `/order` returns `transaction: ""` with `errorCode` | Path M not offered. Path R shown if available. | C3 |
| `/build` fails or Path R is unavailable | See Q2 (recommended: no Jupiter route; "Quotes unavailable. Try again shortly.") | B3 |
| Rate limited (`429`) on either path | "Quotes are busy. Try again in N s." (N from `x-ratelimit-reset`) | B4, section 4 |
| Gasless order (`signatureFeePayer` is not the taker, or `feeBps > platformFee.feeBps`) | Path M not offered until the C5g check passes; after it, the recoup row is shown and counted once | C5g, C6 |

## 4. Rate limits within the free tier (B4)

Facts (Jupiter rate-limits page, read 2026-12-09): Keyless 0.5 RPS (30 per minute); Free 1 RPS (60 per minute, needs an API key); limits apply **per organisation**, not per key; `/swap/v2/execute` has its own bucket (Keyless 20, Free 50 RPS); 60 s sliding window; `x-ratelimit-remaining`, `-current`, `-reset` headers on `200` and `429`.

One firm comparison costs **two** main-bucket calls (`/build` and `/order`). So at Keyless Bark can run at most 15 firm comparisons a minute for all users together; at Free, 30.

Requirements (8 Dec B4: pooled quotes, caching, backoff; no spend):

- RL1. **One shared budget.** All Jupiter calls go through one process-wide limiter set to the tier's rate. No per-user or per-tab polling.
- RL2. **Two stages.** Indicative prices for browsing come from a pooled, cached quote per pair and size band. A firm comparison (both paths, with the user as taker) runs only when the user opens the review step. *Note:* `/build` requires `taker`, so a pooled Path R price is **unverified**; if a quote without the user's wallet is not possible, the indicative price comes from `/order` without `taker` and is labelled "indicative, Meta-Aggregator, fees included".
- RL3. **Short cache.** A cached indicative quote lives at most a few seconds and never past its own expiry. A firm quote is never cached or reused for another user. (The exact TTL is an implementation value, chosen with numbers from tests; not a decision.)
- RL4. **Backoff.** On `429`, wait until `x-ratelimit-reset`; if the header is absent, wait 1 s and double up to a cap, with jitter. Slow down when `x-ratelimit-remaining` ≤ 1. No retry storms.
- RL5. **No fallback to a fee route because of load.** If the Path R call is rate-limited, Bark does not offer Path M alone (C3, Q2).
- RL6. **No spend.** Paid tiers are new spend and need Charlie's approval with the amount (CLAUDE.md money rule). Whether to use a free key is Q4.

## 5. Fee code and sign-off

- Implementing this spec **changes fee code**: route selection, the fee fields read and shown, and the refusal rules all sit on the money path. Under 8 Dec F-all it needs **Charlie's merge as sign-off**, with CRITICAL review (two fresh sessions from different Claude models, test-only money checks written separately; 8 Dec evening C).
- **This spec changes no amount, rate or split.** Bark's fee is already 0 by default (8 Dec F1 B). Jupiter's fees are disclosed, not zeroed (F2). The 0.68% profile stays "under review" and untouched.
- Code goes to bark-recon, or to BLOOM after the import (8 Dec 11:27 "no duplicate work"; 7 Dec 23:15 Q6 b). Nothing is built in BLOOM now.
- **Network boundary.** Jupiter's Swap API is mainnet only. Until the outside audit and Charlie's approval, Bark sends no `/execute`, no `/submit` and signs no Jupiter transaction (7 Dec 16:44 #2; CLAUDE.md). Development uses synthetic fixtures. Any live quote call is a public read-only call behind the `BARK_MAINNET_READ` opt-in (6 Dec #4; 7 Dec 23:15 Q8 a). Whether a quote call with a real `taker` counts as such a read is **unverified**; the safe default is quote-only (no `taker`) and synthetic `/build` fixtures.

## 6. What the implementation needs (for the later item; no code here)

Current code, as read at bark-recon `09031a4f` (local `origin/main`, not fetched; the inventory read `526347a9`, so line numbers differ):

| Gap | Evidence | Owner rule | Where it is already scoped |
| --- | --- | --- | --- |
| No Router `/build` adapter exists | `git grep "swap/v2/build"` over `packages/` at `09031a4f`: no match | B3 | new: part of the item that implements this spec |
| Missing `feeBps` becomes `0` | `jupiter-swap-v2.ts:215` (`raw.feeBps ?? 0`) | F5 | `prot-07-jupiter-v2-binding` (Z35, `docs/bark/engineering/zero-fee/CHANGES.md:69`) |
| `platformFee` and the `*Payer` fields are not parsed | no `platformFee` match in `jupiter-swap-v2.ts`; lamport fields at `:196-198`, `:217-220` | F2, F5, C2 | new: same item, after prot-07 |
| Missing lamport fields become `0n` | `jupiter-swap-v2.ts:196-198` | F5 | new: same item |
| Missing `requestId` becomes `""`; `execute` omits it | `jupiter-swap-v2.ts:224`, `:164-173` | C3, J4 | `prot-07` (binding) |
| Missing expiry reads as "never expires"; `expireAt` not parsed | `jupiter-swap-v2.ts:223`, `:229-231` | J3, 6 Dec #7 | `prot-07` (binding) |
| `checkFee("jupiter", 0)` is refused (min 50) | `packages/venues/src/attribution.ts:59-66`, `VENUE_ATTRIBUTION.jupiter` at `:25` | F3 | `zf-10` / CHANGES.md Z37 change (`docs/bark/engineering/zero-fee/CHANGES.md:93`) |

Proposed checks (synthetic only, test profile):

- S1 to S4 above as fixtures: R wins with an input-mint (SOL) fee; M offered with the fee shown; M refused on a missing field; an output-mint (SOL) fee refused under C5's conservative rule (S4 a) and offered only once C5 is confirmed (S4 b).
- A tie gives Path R. A missing `requestId`, expiry, `platformFee` or payer field each refuses Path M.
- A Path M fixture with `referralAccount` set is refused under the zero profile (J1).
- Gasless fixtures (C5g; synthetic). Sell 1,000,000 TKN for SOL, `feeMint` = SOL (the output mint), `feeBps` 12, `platformFee.feeBps` 5, `platformFee.amount` 500,000 lamports, `outAmount` 999,500,000 lamports, `otherAmountThreshold` 989,505,000 lamports, `signatureFeePayer` not the taker. The recoup row shows 7 bps in every case.
  - (i) C5g check not yet passed: Path M is **not** offered, whatever its `outAmount`.
  - (ii) Check passed, platform fee confirmed net in `outAmount`, recoup confirmed **not** in it: `BASE` = 999,500,000 + 500,000 = 1,000,000,000; `RECOUP` = ceil(7 × 1,000,000,000 / 10,000) = 700,000 lamports; `OUT_M` = 999,500,000 − 700,000 = 998,800,000; `MIN_M` = 989,505,000 − 700,000 = 988,805,000. The signature lamports paid by Jupiter are not in `SOL_M`.
  - (iii) Check passed, recoup confirmed already in `outAmount`: `OUT_M` = 999,500,000 and `MIN_M` = 989,505,000, with no extra subtraction. The recoup is subtracted at most once in every case.
- The limiter never exceeds the configured rate in a simulated burst, and honours `x-ratelimit-reset`.
- A Path R request never carries `platformFeeBps` > 0 or `feeAccount`; a Path M request never carries `referralAccount` or `referralFee`.

## 7. Questions for Charlie

Everything else above rests on a dated owner decision. These four points are **new: needs Charlie**.

**Q1. What does "receives more" mean in B3?**
- (a) Expected net output only (`NET_M > NET_R`).
- (b) Expected net higher **and** the minimum after slippage not lower (`NET_M > NET_R` and `NETMIN_M ≥ NETMIN_R`).
- (c) Minimum after slippage only.
- **Recommendation: (b).** It stops a route that looks better on average but gives weaker protection. With the same slippage on both paths it rarely differs from (a).

**Q2. What if Path R cannot be compared (Router down, rate-limited, or the comparison is unknown)?**
- (a) Strict: show no Jupiter route; "Quotes unavailable. Try again shortly."
- (b) Offer Path M alone, labelled "Router comparison not available; this route charges a Jupiter fee of X".
- (c) Retry Path R once after backoff, then (b).
- **Recommendation: (a)** for now. It is the literal reading of B3 (offer M only when the user receives more), and an unknown is never a win. Revisit with private-alpha numbers, as B4 does for rate limits.

**Q3. How does Bark land Path R transactions?**
- (a) Bark's own RPC (Helius is already approved); no Jupiter tip.
- (b) Jupiter `/submit` with its flat 0.001 SOL minimum tip, disclosed as a cost row.
- (c) Both; the tip is counted in `SOL_R` so the comparison decides.
- **Recommendation: (a).** It adds no user cost and no new service. The tip would come straight out of the zero-fee promise on small trades.

**Q4. Which Jupiter API tier?**
- (a) Keyless only (0.5 RPS, 15 firm comparisons a minute for all users).
- (b) Free key (1 RPS, 30 a minute). Charlie creates the account; no spend; the key is stored like the Helius key, never in the repo.
- (c) A paid tier (spend; needs an amount).
- **Recommendation: (a)** until trading leaves devnet, then **(b)** for the private alpha. Revisit (c) only with alpha numbers (B4).
