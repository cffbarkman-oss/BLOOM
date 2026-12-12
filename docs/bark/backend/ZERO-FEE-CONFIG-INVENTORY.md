# Zero-fee configuration inventory (bark-recon fee paths)

Queue item `fees-01-zero-fee-inventory`, written 8 Dec 2026. **Read-only; no fee code changed** in either repository (owner rule 7 Dec 2026 17:22, H17 / pt101u: "Do not change any fee code").

| Fact | Value |
| --- | --- |
| Source read | bark-recon `origin/frontier/round3b-2026-12` at `526347a97407f8c1c51bb9831b557cbf6c10688c` (local clone on netcup, not fetched, not checked out, not built) |
| Review finding cited | `CLAUDE-programs-008` from `docs/review/CLAUDE-programs.md` on bark-recon `review/claude-r3b-2026-12` (`ac91d411`) |
| Fee paths in the main table | **59** |
| Accept 0% cleanly | **50** |
| Accept 0% but need a small fix | **2** (Z12 risk flag, Z35 unknown shown as zero) |
| Reject 0% | **2** (Z03 exponential schedule, Z37 venue attribution check) |
| Unclear | **1** (Z05 legacy `launch.splitFee`, rate basis open as AUD-050) |
| No fee logic yet (frontier-pending stub) | **3** (Z26, Z27, Z31) |
| Blocked for a reason unrelated to the rate | **1** (Z54, fee-mint checks, programs-008) |
| Paths that divide by a fee rate | **0** (the divisors are `10_000 − rate` or the cliff of an exponential schedule, which validation keeps above zero) |
| 0.68% occurrences | **28** locations: 1 planning default, 14 test vectors or fixtures, 13 documentation |

How this was produced: `git grep` and `git show` against the SHA above. **No bark-recon test was run.** Every "accepts" or "rejects" below is a reading of the code ("as read"), not an observed run. This is same-model AI reading, not an audit. Nothing here clears anything for real funds, devnet signing or mainnet.

Line numbers are those at the SHA above. "Protected" means the path is sealed in bark-recon: either a whole-path seal (`wholePaths` in `docs/audit/protected-regions.json`, mirrored by `RECON_WHOLE_PATHS` and `ROUND3_WHOLE_PATHS` in `scripts/check-protected.mjs:26-38`) or a named region (`regions` in the same registry). Any change there needs an owner-approved entry in `docs/audit/protected-changes.md` (rule 7 Dec 23:15 Q3/Q4).

## 1. What "0%" means in this code

Bark-recon has three fee models, and they are not the same.

1. **Legacy launch model** (`packages/launch`, `packages/rewards`). Integer bps on each trade for protocol, creator and referral (`LaunchConfig`), plus a separate decaying `FeeSchedule` (cliff, floor, periods). Route bps are *shares of the fee* and must sum to 10,000.
2. **Frontier F1/F3 model** (`packages/curve`, `packages/frontier-curve`, `packages/frontier-fees`, `packages/quote`). Four Configuration A components (service, creator, restricted support, pool or venue) in bps of gross. The planning rates are 60 / 3 / 5 / 12. **60 + 3 + 5 = 68 bps is the "0.68% gross" figure** under review since 7 Dec. The 12 bps pool share comes on top.
3. **On-chain fixtures** (`programs/`). These hold no rate at all. They hold a fee *lot* (a claimable quantity of a fee mint) and move it.

"Zero-fee" below means every Bark-controlled rate is 0 in whichever model applies. Venue, LP and network costs are third-party and are covered in section 5.

## 2. Main table

Legend for the "0 accepted?" column:
- **yes**: accepted, and the result is zero.
- **yes, fix**: accepted, but something visible is wrong at 0%.
- **rejected**: a 0 rate is refused.
- **unclear**: accepted, but the semantics are undecided.
- **pending**: no fee logic exists yet.
- **blocked (asset)**: refused for a reason unrelated to the rate.

Protected column: **W** = whole-path seal, **R** = named region, **W+R** = both, **–** = not protected.

### 2.1 `packages/launch` (legacy launch model; whole-path sealed)

| # | file:line | What it does | 0 accepted? | Code that decides | Protected |
| --- | --- | --- | --- | --- | --- |
| Z01 | `packages/launch/src/config.ts:105-121` | Validates protocol, creator and referral trade bps | yes | `fees.some((bps) => bps < 0)` (106); `> BOUNDS.maxFeeBps` (109); `total > BOUNDS.maxTotalFeeBps` (116). No minimum. | W+R (`LaunchConfig`, `validateLaunchConfig`) |
| Z02 | `packages/launch/src/config.ts:123-138` | Validates the fee schedule, fixed or linear | yes | `cliffBps < 0 \|\| cliffBps > BPS` (124); `floorBps < 0 \|\| floorBps > cliffBps` (127); fixed needs `periods === 0` (136). `{fixed, 0, 0, 0}` and `{linear, 0, 0, n}` pass. | W+R |
| Z03 | `packages/launch/src/config.ts:139-144`; `fee-schedule.ts:23-24` | Validates an exponential schedule | **rejected** | `mode === "exponential" && floorBps === 0`. Because `floor ≤ cliff`, a zero-cliff exponential schedule is always refused. This is intentional (it avoids 0/0 at `fee-schedule.ts:57`). | W+R |
| Z04 | `packages/launch/src/fee-schedule.ts:40-83` | `feeAtPeriod`, `isMonotonic`, `scheduleTable` | yes | Fixed returns `cliffBps` (44-46). Linear `gap = 0` returns 0 (49-52). The division `floorBps / cliffBps` (57) runs only for exponential, which Z03 keeps away from 0. | W+R |
| Z05 | `packages/launch/src/fees.ts:29-48` | `splitFee`: divides a gross fee into protocol, creator and referral | **unclear** | Zero rates are accepted, but `dust = gross − creator − referral − protocolBase` (39) goes to protocol (43). With all rates 0, **any gross > 0 is paid 100% to protocol**. The protected test `launch.test.ts:96-103` asserts exactly this. The rate basis is open as AUD-050 (`fee-basis.synthetic.test.ts:8-19`). Outside the test profile, `requireOwnerDecision("Q03")` (30) refuses the call. | W+R (`splitFee`, `FeeSplit`, `assertSplitBalances`, tests) |
| Z06 | `packages/launch/src/fees.ts:65-67` | `totalPlatformFeeBps` | yes | Plain sum, so it returns 0 | W+R |
| Z07 | `packages/launch/src/routes.ts:53-101` | `validateRoutes`: who owns each share of the fee | yes | Only `route.bps < 0` is refused (64). A full plan is still required at 0%: `total !== BPS` (90) and `!seen.has("protocol")` (96). The rule is documented in `docs/fee-routes.md:24`. | W |
| Z08 | `packages/launch/src/routes.ts:121-138` | `routePayout` | yes | Only `fee < 0n` is refused (122). A fee of `0n` gives every route `0n`. | W |
| Z09 | `packages/launch/src/migration.ts:54-77` | Validates the migration surplus split and the fee-key owner | yes (independent of the trade fee) | Split must equal 10,000 (58). A split fee key needs `surplusCreatorBps ≠ 0` (70). Neither check reads a trade-fee rate. | W+R |
| Z10 | `packages/launch/src/migration.ts:104-148` | `splitSurplus` and `planMigration` | yes (independent) | The threshold and surplus come from config and the reserve, not from fees | W+R |
| Z11 | `packages/launch/src/claims.ts:53-100` | `ClaimLedger.accrue` and `claim` | yes | `accrue(0n)` is allowed: only `amount < 0n` throws (55). A claim of 0 returns `non-positive-amount` (92), which is correct because nothing is owed. | W |
| Z12 | `packages/launch/src/risk.ts:37-47` | `assessLaunchRisk` fee findings | **yes, fix** | `decays = mode !== "fixed" && floorBps < cliffBps` (38) is false at 0%. Every zero-fee launch therefore gets the medium finding `fee-does-not-decay` with sniper wording (41-45), which is misleading when there is no fee. `creator-fee-at-ceiling` (91-98) does not fire at 0. | W |

### 2.2 `packages/frontier-fees` (F3 waterfall and consent; whole-path sealed)

| # | file:line | What it does | 0 accepted? | Code that decides | Protected |
| --- | --- | --- | --- | --- | --- |
| Z13 | `packages/frontier-fees/src/waterfall.ts:15-25` | `stageRate` and sheet validation | yes | `amount(r.bps)` needs `≥ 0n` (17); `sum < denominator` (18). **The rows must be present:** `stage.length > 0` (16). A 0% sheet is explicit `0n` rows, never an empty sheet. | W |
| Z14 | `packages/frontier-fees/src/waterfall.ts:27-51` | `waterfall` | yes | `charged = ceil(basis * 0, D) = 0` (32), so the dust loop does nothing | W |
| Z15 | `packages/frontier-fees/src/waterfall.ts:53-57` | `minimumGross` (exact-out inverse) | yes | Divides by `denominator − stageRate(stage)`, which is 10,000 at 0%, never by a rate | W |
| Z16 | `packages/frontier-fees/src/waterfall.ts:59-64` | `boundedCharge` | yes | `numerator = 0` gives `raw = 0`. Payable is 0 unless the caller passes `min > 0`. | W |
| Z17 | `packages/frontier-fees/src/terms.ts:17-33` | `priceTerms`: maps the sheet to quote waterfall rows | yes | All four categories and `terms.recipients[k]?.trim()` (22) are still required at 0 bps. A zero row still names its destination. | W |
| Z18 | `packages/frontier-fees/src/quote.ts:42-61` | `reconstructReview` | yes | Fee check is `numerator >= 0n` (48). `gross.some(v => v.units > 0n)` (60) is about the principal debit, not the fee. The existing test `store.synthetic.test.ts:193-203` reviews an all-`0n` sheet. | W |
| Z19 | `packages/frontier-fees/src/consent.ts:12-38` | `isConsentValid` | yes | Fee amounts `>= 0n` and `numerator >= 0n` (25). `minimumReceipt.units <= 0n` (26) is about the receipt, not the fee. | W |

### 2.3 `packages/rewards` (cashback, referral, milestones; whole-path sealed)

| # | file:line | What it does | 0 accepted? | Code that decides | Protected |
| --- | --- | --- | --- | --- | --- |
| Z20 | `packages/rewards/src/cashback.ts:40-66` | Validates the cashback programme | yes | `maxCashbackBps < 0` (46) and tier `cashbackBps < 0` (57) are refused. A zero ceiling and zero tiers pass. | W |
| Z21 | `packages/rewards/src/cashback.ts:80-89` | `cashbackLamports` | yes | `fee * bps / 10_000`, capped at the fee (87-88). A fee of 0 gives 0. | W |
| Z22 | `packages/rewards/src/cashback-precise.ts:31-67` | Centi-bps cashback | yes | Same as Z21 (65-66). Separately, `maxCashbackCentiBps` has no lower-bound check (37). That gap is not about zero and is noted only. | W |
| Z23 | `packages/rewards/src/referral.ts:36-64` | Validates the referral programme | yes | `maxTotalBps < 0 \|\| >= BPS` (48); level `share < 0` (52). A zero ceiling with zero levels passes. | W |
| Z24 | `packages/rewards/src/referral.ts:76-87` | `splitReferral` | yes | A fee of 0 gives levels 0 and dust 0 | W |
| Z25 | `packages/rewards/src/milestones.ts:45-98` | Creator-fee milestone schedule | yes | An all-zero schedule is valid (51, 67). `rate-decreases` (73) means a creator rate, once raised, can never return to 0. | W |

### 2.4 `packages/api` (quote and fee views; not protected)

| # | file:line | What it does | 0 accepted? | Code that decides | Protected |
| --- | --- | --- | --- | --- | --- |
| Z26 | `packages/api/src/views/r1/quote.ts:10-21` | R1-04 quote view | **pending** | Every waterfall, cost and `feeSheet` field is `pending("F3")`. No rate is read. | – |
| Z27 | `packages/api/src/views/r1/studio.ts:46-55` | Studio fee disclosure | **pending** | `fees: pending("F3")` | – |
| Z28 | `packages/api/src/views/r2/market.ts:45,148,275` | Route-preview `feeBps` observation | yes | `bps = count(n) <= 10_000`, and `count` accepts 0 (45) | – |
| Z29 | `packages/api/src/wire-launchpad.ts:20`; `wire-legacy.ts:50` | Wire schemas for fee amounts and `platformFeeBps` | yes | `decimal` numerator; `platformFeeBps: nonnegative` | – |

### 2.5 `packages/quote` (not protected)

| # | file:line | What it does | 0 accepted? | Code that decides | Protected |
| --- | --- | --- | --- | --- | --- |
| Z30 | `packages/quote/src/disclosure.ts:71-113` | `validateDisclosure`, the shape of the fee waterfall | yes | Checks the `bigint` type only (71-73). `"unknown"` is a separate state (79-81), so a known 0 stays distinct from unknown. | – |
| Z31 | `packages/quote/src/stubs.ts:10-12` | `computeWaterfall` | **pending** | Throws `FrontierPendingError("F3", …, "Q03")` for every input | – |
| Z32 | `packages/quote/src/types.ts:24-40` | `FeeAmount` and `FeeWaterfall` types | yes | `FeeAmount = "unknown" \| { amount, exactUnits }`, so a zero amount can be represented | – |

### 2.6 CLI and venues

There is no CLI command that sets a Bark fee rate or launches a token at this SHA (command list: `packages/cli/src/main.ts:33-62`). The CLI paths that touch fees are below.

| # | file:line | What it does | 0 accepted? | Code that decides | Protected |
| --- | --- | --- | --- | --- | --- |
| Z33 | `packages/cli/src/main.ts:135-167` | `quote` command (`runQuote`) | yes | Calls Jupiter `order` with no `referralAccount` or `referralFee`, so the CLI adds no Bark fee today | R (`runQuote`, `quote-dispatch`) |
| Z34 | `packages/venues/src/jupiter-swap-v2.ts:175-188` | `JupiterSwapV2Venue.order` | yes | The referral fee is sent only when it is defined (183-188) | R |
| Z35 | `packages/venues/src/jupiter-swap-v2.ts:259`; `packages/cli/src/providers.ts:26` | `parseOrder` and `renderOrder`: platform-fee display | **yes, fix** | `feeBps: raw.feeBps ?? 0` turns a fee the venue did not report into a displayed "platform fee 0 bps". This breaks "missing evidence is never zero", and it matters more once 0 is a real, intended value. | R (`parseOrder`, `renderOrder`) |
| Z36 | `packages/cli/src/render.ts:63-65`; `packages/cli/src/pool.ts:32-36` | Displays observed pump.fun and PumpSwap fees | yes | Display only. The values are venue constants, not Bark config. | – |
| Z37 | `packages/venues/src/attribution.ts:40-78` | `checkFee`: can a venue carry a Bark frontend fee? | **rejected** | Zero is refused on all five venues. Jupiter: `requestedBps < minBps` with min 50 (25, 60). Raydium LaunchLab: only exactly 10 (26, 56). Meteora DBC: `requestedBps === 0` refused (71). Velocity: `=== 0` refused (75). pump.fun: always refused (50-54). The function has no "no attribution" answer. | – |

### 2.7 Curve (F1) and Configuration A

| # | file:line | What it does | 0 accepted? | Code that decides | Protected |
| --- | --- | --- | --- | --- | --- |
| Z38 | `config/configuration-a.json:8-11` | Planning **default** rates: 60 / 3 / 5 / 12 | n/a (this file is the default) | Marked `"PREFERRED planning values, not final"` (2). It is loaded by default from `loadConfigurationA` (`packages/curve/src/config.ts:128-129`) and pinned by `packages/curve/test/config.test.ts:18-21`. | – |
| Z39 | `packages/curve/src/config.ts:117-120` | `parseConfigurationA` | yes | `integer(…, 0, 10_000)` for each component. There is no aggregate check here; the engine does it (Z41). | – |
| Z40 | `packages/curve/src/harness.ts:26-32` | Structural check of `feeRates` | yes | `Number.isSafeInteger(value) && value >= 0` | – |
| Z41 | `packages/frontier-curve/src/engine.ts:90-99` | `createTestEngine` rate intake | yes | `rate < 0` is refused (92) and `retained <= 0n` is refused (96). **All zero takes the explicit branch** `retained === D` → `requireAssumption("ASSUME-Q03-ZERO-FEE-PLANNING")` (97). `grossForNet` divides by `retained` (99), which is 10,000 at 0%. | W |
| Z42 | `packages/frontier-curve/src/engine.ts:55-65` | Engine `splitFee` (largest remainder) | yes | Residual is at most the number of non-zero remainders, so a zero-rate component never receives dust (as `fees-and-consent.md:300` requires). | W |
| Z43 | `packages/frontier-curve/src/model.synthetic.ts:7,63-64` | Synthetic migration model | yes | Requires `ASSUME-Q03-ZERO-FEE-PLANNING` (7). The DBC→DAMM migration fee `/ 500n` (0.2%, 63-64) is a venue fee and does not depend on the Bark rate. | W |

### 2.8 Claims ledger, settlement fixtures and disclosure

| # | file:line | What it does | 0 accepted? | Code that decides | Protected |
| --- | --- | --- | --- | --- | --- |
| Z44 | `packages/frontier-ledger/src/session.ts:196-199` | Earned lots and journal moves | yes | `if (amount.numerator)` and `if (units > 0n)`: a zero creates no lot and no journal row | W |
| Z45 | `packages/frontier-ledger/src/session.ts:268` | Claim planning | yes | Requires `r.amount > 0n`. At 0% there is nothing to claim, which is correct. | W |
| Z46 | `packages/frontier-ledger/src/bounds.ts:4-7` | `chargeCapacity` (cap on the claim charge) | yes | `capBps >= 0n` | W |
| Z47 | `packages/frontier-liquidity/src/controller.synthetic.ts:56-58` | `verifyPrefixes`: controller binding | yes | `b.accrued >= 0n`. A fee mint distinct from the principal mint is still required. | W |
| Z48 | `packages/project/src/validate.ts:288-292` | Required fee disclosure on a project | yes | A fee disclosure (sheet reference and description evidence) is required whatever the rate, so a 0% project still has to disclose its fees | – |
| Z49 | `packages/server/src/routes/launchpad/view.ts:109-119` | Server fee projection | yes | `"unknown"` becomes absent; a zero amount stays present | – |
| Z50 | `packages/market/src/routes.ts:73-78,148-153` | Venue fee observation for the market | yes | `basisPoints = count(value) && value <= 10_000` accepts 0; `units` accepts `0n` | – |
| Z51 | `programs/bark-liquidity-controller/controller.localnet.c:22-37` | `initialize` (admission) | yes | Fee lot `s->remaining = word(d+3)` (33) is not checked, so 0 is admitted. A fee mint, fee reserve (zero balance, 26) and intake are still required (24-27). | W |
| Z52 | `programs/bark-liquidity-controller/controller.localnet.c:39-45` | `claim_fees` | yes | `!qty \|\| qty > s->remaining` returns 8. At `remaining = 0` every claim fails, which is correct because nothing is owed. | W |
| Z53 | `programs/bark-settlement/settlement.localnet.c:28-55` | Seal, deposit, payout | yes | Seal needs an empty vault (29). Deposit refuses `!qty` (42) and payout refuses `!qty` (48). At 0% nothing is deposited. | W |
| Z54 | `programs/bark-liquidity-controller/token.localnet.h:38-46` | `fixed_mint` and `plain` fee-asset checks | **blocked (asset)** | CLAUDE-programs-008: wSOL accounts have `is_native` set and USDC has both authorities, so admission returns 7 for either assumed fee asset, **at any rate including 0%**. Decided 7 Dec 23:15 Q11 (a): document now and decide with the venue-exact qualification. | W |
| Z55 | `config/ledger.json:7`; `packages/ledger/src/config.ts:69` | Planning claim-charge cap (200 bps) | yes | `integer(raw.claimChargeCapBps, …, 0, 10_000)` | – |

### 2.9 Specification, venue models and display

| # | file:line | What it does | 0 accepted? | Code that decides | Protected |
| --- | --- | --- | --- | --- | --- |
| Z56 | `docs/frontier/fees-and-consent.md:298-302,314,698` | The F3 fee specification | yes | "No zero-rate component receives dust" (300). "Keep a known zero amount only when rule and evidence establish zero" (314). "For group b=0, F=0 and net=G … Test explicit no-charge policy vs unknown fee, never infer b=0 from absent data" (698). | – |
| Z57 | `docs/fee-routes.md:24` | Route-plan rule | yes | Routes sum to 10,000 bps of the fee, which is consistent with Z07 | – |
| Z58 | `packages/pumpfun/src/launch.ts:77-85` | pump.fun-style launch simulator (external venue model) | yes | Refuses only negative rates or sums of 100% or more; 0 passes | – |
| Z59 | `packages/chart/src/markers.ts:30-37` | Fee-change chart markers | yes | A fixed schedule produces no markers | – |

Out of scope and not counted: `packages/execution/src/gates.ts:90` and `policy.ts:42-52` cap the **network** fee and priority fee, not a platform fee (a 0 priority fee is allowed with a warning). PumpSwap `DEFAULT_AMM_FEES` and the pump.fun, Bags and venue decoders read venue fees from the chain. Bark cannot set those to zero.

### 2.10 Gates that refuse *any* fee configuration (0% included) outside test

None of these looks at the rate. They are listed so nobody reads "accepts 0%" as "usable on devnet today".

| Gate | Effect |
| --- | --- |
| `packages/launch/src/fees.ts:30` | `requireOwnerDecision("Q03", "launch.splitFee")` unless `BARK_FRONTIER_PROFILE === "test"` |
| `packages/frontier-fees/src/guard.ts:4-6`; `index.ts:7` | `requireDecision("Q03")` outside test; requires `ASSUME-Q03-SYNTHETIC-FEE-SHEET` and `ASSUME-Q05-DENY-EFFECTFUL` |
| `packages/frontier-curve/src/engine.ts:7-9,97-98` | `requireDecision("Q01")` outside test. Zero rates need `ASSUME-Q03-ZERO-FEE-PLANNING`; non-zero rates need `ASSUME-Q03-SYNTHETIC-FEE-SHEET`. Both are catalogued for test, localnet and devnet, with "consent refused outside test and devnet" (`docs/frontier/assumptions.json`). |
| `packages/quote/src/stubs.ts:10-34` | `computeWaterfall` and `consumeConsent` throw; `isConsentValid` returns false |

## 3. Every 0.68% occurrence

No source file holds `0.68`, `0.0068` or a `68` bps constant. The 0.68% figure is always 60 + 3 + 5 bps (service + creator + restricted support), usually shown next to a 12 bps pool share (0.80% total on a common base, 0.799184% when applied in sequence).

| # | Location | Kind |
| --- | --- | --- |
| O01 | `config/configuration-a.json:8-11` (60 / 3 / 5, plus pool 12) | **Default** (planning, "not final"), loaded by default by `loadConfigurationA` |
| O02 | `packages/curve/test/config.test.ts:18-21` | Test asserting that default |
| O03 | `packages/curve/test-kit/vectors.synthetic.ts:36` | Test vector |
| O04 | `packages/frontier-fees/test/fee-sheet.synthetic.json:3` (split 68 then 12 by `fixtures.synthetic.ts:27`) | Test fixture |
| O05 | `packages/frontier-fees/test/vectors.synthetic.ts:16-17` | Test vector |
| O06 | `packages/quote/test-kit/vectors.synthetic.ts:44-60` | Test vector |
| O07 | `packages/quote/test-kit/vectors.synthetic.ts:79` (sheet id `synthetic-f3-sequential-68-12`) | Test vector id |
| O08 | `scripts/frontier-fees-kit.synthetic.mjs:15` | Test vector id |
| O09 | `packages/frontier-curve/test/engine.synthetic.test.ts:97` | Test vector |
| O10 | `packages/frontier-curve/test/review.synthetic.test.ts:153` | Test vector |
| O11 | `packages/frontier-curve/test/review.synthetic.test.ts:189-193` | Test vector |
| O12 | `packages/frontier-curve/test/review.synthetic.test.ts:218` | Test vector |
| O13 | `packages/frontier-curve/test/review.synthetic.test.ts:237` | Test vector |
| O14 | `apps/web/fixtures/f3-transfer.synthetic.json:50` | UI fixture text ("60 bps of gross to service") |
| O15 | `apps/web/fixtures/f3-transfer.synthetic.json:198` | UI fixture text |
| O16 | `docs/frontier/fees-and-consent.md:11` | Documentation (the Configuration A planning rates) |
| O17 | `docs/frontier/fees-and-consent.md:287` | Documentation |
| O18 | `docs/frontier/fees-and-consent.md:321-330` (the "0.68%" table) | Documentation, illustrative |
| O19 | `docs/frontier/fees-and-consent.md:617` | Documentation of a test vector |
| O20 | `docs/frontier/fees-and-consent.md:647` | Documentation of a test vector |
| O21 | `docs/frontier/fees-and-consent.md:680-693` | Documentation of test vectors |
| O22 | `docs/frontier/fees-and-consent.md:716` | Documentation, derived 0.68% |
| O23 | `docs/frontier/curve-engine-and-final-fill.md:259` | Documentation |
| O24 | `docs/frontier/curve-engine-and-final-fill.md:298` | Documentation of a test vector |
| O25 | `docs/frontier/curve-engine-and-final-fill.md:370` | Documentation of a test vector |
| O26 | `docs/frontier/curve-engine-and-final-fill.md:395` | Documentation of a test vector |
| O27 | `docs/frontier-contract-kits.md:109` | Documentation of sheet ids |
| O28 | `docs/audit/R3-REVIEW-G2.md:57` | Documentation (review record) |

Totals: 1 default (O01), 14 test vectors or fixtures (O02-O15), 13 documentation (O16-O28).

Other non-zero fixtures that are not 0.68%: the legacy launch tests and `scripts/e2e.mjs:99,150-153,208` use protocol 95 / creator 30 / referral 10 (1.35%). The ledger planning config uses a claim-charge cap of 200 bps (Z55).

## 4. Paths that do not cleanly accept 0%: smallest change, approver and proof

None of these changes is made here. Each one is a proposal for Charlie.

| Path | Smallest change that would accept 0% | Who must approve | Proposed proof (synthetic, test profile) |
| --- | --- | --- | --- |
| Z03 exponential schedule | **No change recommended.** A zero-fee launch uses `{mode: "fixed", cliffBps: 0, floorBps: 0, periods: 0}`. A decaying fee is non-zero by definition. | – | Test that the fixed all-zero schedule validates, and that `feeAtPeriod` returns 0 for periods 0, 1 and 10⁶ |
| Z05 legacy `launch.splitFee` | Do not patch the splitter. Either retire the legacy splitter in favour of the F3 waterfall during the BLOOM import, or (if it is kept) require `gross === 0n` whenever all three rates are 0, so that no gross can become protocol dust. This also settles AUD-050. | Protected (whole path plus the `splitFee` region and protected test `launch.test.ts:96-103`) → owner approval; money path → Charlie's sign-off; CRITICAL review | `splitFee(0n, zero)` gives all zeros. `splitFee(1n, zero)` throws (or is unreachable after retirement). `assertSplitBalances` still holds. |
| Z12 `assessLaunchRisk` | Skip `fee-does-not-decay` when `cliffBps === 0`, or replace it there with a low-severity note ("no trading fee; there is no fee-based anti-sniper decay"). | Protected (`packages/launch/` whole path) → owner approval. This is a disclosure-honesty change, so STANDARD review at least. | A zero config gives no `fee-does-not-decay`. A fixed 100 bps config still does. |
| Z35 Jupiter `feeBps ?? 0` | Keep `feeBps` as `number \| null` (or `"unknown"`) when the venue omits it, and have `renderOrder` print "platform fee unknown". | Protected regions `parseOrder` and `renderOrder` → owner approval. Display of an observation, not money movement. | A fixture order without `feeBps` renders "unknown". A fixture with `feeBps: 0` renders "0 bps". |
| Z37 `checkFee` | Before the `switch`, return `{ ok: true, netBps: 0 }` for `requestedBps === 0` (meaning "attach no attribution"). Keep every non-zero rule. | Not protected, but it decides what Bark may charge → money path → Charlie's sign-off | `checkFee(v, 0)` is ok for all five venues. Existing non-zero cases are unchanged (for example `checkFee("pumpfun", 100)` is still refused, as in `scripts/e2e.mjs:289-293`). |
| Z38 Configuration A default | Only if Charlie decides 0% is the default: set `serviceBps`, `creatorBps` and `restrictedSupportBps` to 0 (and `poolBps` per decision D2 below), and update `config.test.ts:18-21`. | Fee default → Charlie's sign-off (money path); file not protected | `loadConfigurationA()` returns the zero rates, and the F1 engine runs through the `ZERO-FEE-PLANNING` branch |
| Z54 programs-008 | No change for 0%: the limit is about the fee *asset*, not the rate. Follow Q11 (a). | On-chain program, whole-path sealed → owner approval; Fable review; outside audit before real funds | – |
| Z26, Z27, Z31 pending | When F3 is implemented, require an explicit zero-rate sheet vector set alongside 60/3/5/12 | Q03 owner decision (already a gate) | See T5 below |

Proposed end-to-end proof that 0% works (synthetic only; localnet for T8; no devnet signing needed):

- **T1 launch config.** `validateLaunchConfig` accepts `{protocol 0, creator 0, referral 0, fixed 0/0/0}`. `assessLaunchRisk` gives no fee finding (after the Z12 fix).
- **T2 launch money flow.** `routePayout(0n, routes)` gives all `0n`. `ClaimLedger.accrue(b, 0n)` then `claim` gives `non-positive-amount`. `planMigration` balances (`planBalances` is true) with fee-independent surplus.
- **T3 F1 engine.** All-zero `feeRates`: `budget(opening)` equals the required principal (gross = net). A buy exact-in has `fees.total === 0n`. A sell gives `amountOut === gross`. Graduation lands on `netQuoteTarget`. Existing coverage to extend rather than duplicate: `packages/frontier-curve/test/review.synthetic.test.ts:198`, `test/fixtures/f1.synthetic.ts:13`, `packages/frontier-e2e/test/flow.synthetic.test.ts:60`.
- **T4 F3 waterfall.** All-`0n` rows at gross 0, 1, 10,000 and 2⁶⁴−1 give `total 0n`, `net = gross`, and `minimumGross(t) = t`. `priceTerms` gives zero rows that still name their recipients. A missing or empty sheet is still refused, so 0 is never inferred from absence (`fees-and-consent.md:698`). Existing coverage: `store.synthetic.test.ts:193-203`.
- **T5 quote test kit.** Add a zero-rate sheet vector set to `packages/quote/test-kit/vectors.synthetic.ts`, so any future `computeWaterfall` must return explicit zero rows, plus an `"unknown"` sheet case that must not come back as zero.
- **T6 rewards.** Cashback, referral and milestones with a fee of 0 give 0 everywhere. A referral programme with `maxTotalBps: 0` is valid.
- **T7 claims ledger.** A zero-fee session creates no lots, refuses positive claims, and reports a proven zero distinctly from unknown (claims-ledger test 20, `read_status_unknown_is_not_zero_or_authority`). The ledger property generator `packages/ledger/src/harness.ts:243` draws `serviceFee` and `restrictedFee` from `min: 1n`, so it never exercises 0. Widen it to `0n`.
- **T8 localnet programs.** The controller `initialize` with `remaining = 0` is admitted once the fee asset passes Z54. `claim_fees` with qty 1 returns 8. Settlement seals with no deposit. No transfers happen. Localnet only.
- **T9 venues.** `checkFee(v, 0)` is ok for every venue (after the Z37 fix). A Jupiter order without referral fields sends no `referralFee` parameter.
- **T10 synthetic end to end.** The `frontier-e2e` zero-rate flow also asserts that the receipt and disclosure show explicit `0` fee rows with a source (never `unknown`), that claims show zero, and that migration balances.

## 5. What 0% means for fee-dependent flows

- **Claims.** Nothing accrues. The legacy ledger and the frontier ledger both accept a zero accrual and refuse a zero claim (Z11, Z44, Z45). The UI must show "nothing earned" as a proven zero, not as unknown (VISION principle; `fees-and-consent.md:314`).
- **Creator and beneficiary buckets.** The creator share is one of the four components, so at 0% the creator bucket is empty. Venue LP fees on the graduated, locked position still accrue to whoever owns the fee key (`migration.ts:38-39`). The 7 Dec revenue note lists "creator fees" as a possible non-fee alternative; whether the creator component counts as part of "zero" is decision D2 below. The 6 Dec #5 rule that "accrued creator and beneficiary claims are preserved, even when too small to pay out" still applies to any non-zero bucket.
  - **Correction (12 Dec 2026).** The sentence above on venue LP fees holds for Meteora DBC only. **DBC:** in a zero-partner config the migrated liquidity becomes DAMM v2 positions owned by the creator, at least 10% locked, and the locked positions keep earning LP fees. **Raydium LaunchLab:** since its 2026-08-17 upgrade `creator_scale` must be 0, so a zero-Bark config is a full burn `(0, 0, 1_000_000)` with **no fee key**; the LP fees stay in the pool and nobody can claim them. After a LaunchLab graduation the CPMM creator fee (0.05% gross on `AmmConfig` idx 0) goes to the launch creator only while `platform_cp_creator` is left at the default; setting it to a Bark key would make it a Bark fee (C3). Venue cost tables: `reports/2026-12-09/res-launch-venue-fee-config.md` section 3 and `reports/2026-12-10/res-venue-fee-mainnet-read.md` section 6 (queue reports on netcup). Owner decisions since 8 Dec: Money 1 (A) makes DBC the default launch venue; Money 12 (A) sets the post-graduation pool to DAMM v2 Customizable at 0.10%. Docs only; no fee code, amount, rate or split changed.
- **Referral splits.** These are shares *of the fee* (`referral.ts:16`; `routes.ts:31`). At 0% every level is 0. A referral programme has nothing to pay out unless it is funded from somewhere other than fees, which is a revenue-model question.
- **Cashback rebates.** These are capped at the fee that funded them (`cashback.ts:88`). At 0% every rebate is 0, so tiers have no effect.
- **Restricted support and programme funds.** The 5 bps restricted-support component, and anything that draws on it (the ledger boost cap uses `eligibleProgrammeFundsBps` 500 of programme funds, `config/ledger.json:11`), has no fee funding at 0%.
- **Migration thresholds.** These do not depend on the fee rate. The legacy `targetLamports` minimum is 24 SOL (`config.ts:76`), and the F1 `netQuoteTarget` is a net figure. At 0%, gross equals net, so buyers reach graduation with less gross spend (`engine.ts:99,131`). Surplus splitting (Z09, Z10) is unaffected, but `surplusProtocolBps` is a Bark take on migration overshoot that is not a trading fee (decision D6).
- **Rounding residue (6 Dec #5).** At 0% every fee-residue path produces zero: the F3 waterfall (Z14), the F1 engine (Z42), referral dust (Z24) and route remainders (Z08). The one exception is the legacy `launch.splitFee` (Z05), where a non-zero gross with zero rates becomes 100% protocol "dust". The "disclosed residual within Bark's allocation" question disappears for a 0% configuration, but it stays open for any non-zero component.
- **On-chain fee-mint checks (CLAUDE-programs-008).** These are independent of the rate. Even at 0%, the controller requires a fee mint, an empty fee reserve and an intake at admission (Z51). The venue's LP fee stream on the locked position still needs a fee asset. Today the checks refuse both assumed assets (wSOL, USDC) (Z54), so a 0% launch is blocked on localnet admission exactly as a 0.68% launch is. Q11 (a) stands: document now, decide the policy with the venue-exact qualification.
- **Third-party costs stay.** Network signature, priority and rent fees, venue and LP pool fees, and venue migration fees (for example DBC→DAMM 0.2% in `model.synthetic.ts:63-64`) are not Bark's to zero. They must stay disclosed before consent (VISION principle). "Zero-fee" in product copy must not imply that they are zero.

## 6. Owner decisions needed

The revenue model is an open owner item. Each decision below depends on it only where stated, and none of them proposes a revenue model.

| # | Decision | Recommended default |
| --- | --- | --- |
| D1 | Should 0% be the **default** configuration, or only a **supported** one, while the revenue model is open? | **Supported and tested now, and the default only in devnet and localnet rehearsal configuration** (this is already decided for the devnet E2E rehearsal, 7 Dec 23:15 Q13). Do not change `config/configuration-a.json` until the revenue model is decided. Then flip it in one reviewed PR, so there is a single, deliberate change to the default. |
| D2 | Which components does "zero" cover: service, restricted support, creator, referral, and venue/LP pool? | Zero for every **Bark-controlled** component (service, restricted support, and referral, since referral is paid from service). Creator fee default 0, with creator-selectable fees deferred to the revenue-model decision. Venue/LP pool and network fees are third-party: disclosed, not zeroed. |
| D3 | Approve the Z37 `checkFee` change (0 means "no attribution")? | **Yes.** Without it, the order-entry check refuses the zero-fee configuration on every venue. |
| D4 | Approve the Z12 risk-finding change for zero-fee launches? | **Yes.** Show a low-severity "no trading fee, so no fee-based anti-sniper decay" note instead of the medium sniper finding. |
| D5 | Approve the Z35 change (an unreported venue fee shows as "unknown", not 0 bps)? | **Yes.** This is a honesty fix that matters more once 0 is a real value. |
| D6 | In the zero-fee configuration, is the protocol share of migration surplus a fee? | Treat it as a Bark take: `surplusProtocolBps: 0`, `surplusCreatorBps: 10000` in the zero-fee profile. Revisit with the revenue model. |
| D7 | What happens to the legacy `launch.splitFee` and AUD-050? | **Retire the legacy splitter during the BLOOM import** and use the F3 waterfall as the single fee path. Do not patch it in place. |
| D8 | Referral, cashback and restricted-support programmes at 0% | **Keep the code, run no programme** (no treasury backfill) until the revenue model names a funding source |
| D9 | Is a decaying anti-sniper fee (non-zero at open, falling to 0) compatible with "zero-fee from day one"? | **No for v1** (zero means zero). Decide sniper protection separately if it is needed. |
| D10 | Claim charges (planning cap 200 bps, `config/ledger.json:7`) under the zero-fee goal | **0 claim charge** in the zero-fee profile. Keep the cap mechanism. |
| D11 | Does the zero-fee goal change the programs-008 fee-asset policy? | **No.** Keep Q11 (a). The fee asset is still needed for venue LP fees on the locked position. |

Same-model review only; this is not an independent audit. Nothing in this document clears any path for devnet signing, mainnet or real funds.
