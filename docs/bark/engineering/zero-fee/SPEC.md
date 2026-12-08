# Zero-fee configuration: implementable spec

Queue item `backend-01-zero-fee-config-spec`, written 8 Dec 2026. **Spec only. No fee code is changed by this document** in BLOOM or bark-recon. The queue-sized change plan is in [CHANGES.md](CHANGES.md).

| Fact | Value |
| --- | --- |
| Input inventory | BLOOM `docs/bark/backend/ZERO-FEE-CONFIG-INVENTORY.md` (#60, `fees-01`). The item prompt names `docs/bark/recon-import/`; the file actually merged under `docs/bark/backend/`. |
| Inventory source | bark-recon `frontier/round3b-2026-12` at `526347a9` |
| Re-read for this spec | bark-recon `origin/frontier/round3b-2026-12` at `765cf3f4` (8 Dec 2026), with `git show` only. Nothing was built or run. |
| Owner decisions applied | 7 Dec 17:22 H17 (zero-fee goal); 7 Dec 23:15 Q4, Q6, Q11, Q13; 8 Dec 11:27 (no duplicate work); 8 Dec 19:10 picks F1 B, F2, F3, F4 B, F5–F11, F-all, N4, N6, N8, G1, G2, I1, I7 |
| Rows covered | All 59 rows Z01–Z59 and all 28 occurrences O01–O28. None is left out. |

Every statement below about recon behaviour is **as read at `765cf3f4`, not run**, unless it is marked otherwise. Same-model AI reading is not an audit. Nothing here clears a path for devnet signing, mainnet or real funds.

## 0. What changed in recon since the inventory

Between `526347a9` and `765cf3f4`, 40 files on fee paths changed (rf-ledger-curve, cli-01, and other merges). Line numbers in the inventory are stale for these files, so this spec cites **symbols**, not lines. As read, the changes keep 0% accepted on every row they touch. They also add one new fact that matters for zero fees:

- **Carries.** `routePayout` (`packages/launch/src/routes.ts`), `splitReferral` (`packages/rewards/src/referral.ts`) and `waterfall` (`packages/frontier-fees/src/waterfall.ts`) now take a carry of earned fractions between calls.
  - `routePayout` and `splitReferral` cap each payout at the current fee, so with a fee of `0n` a non-zero carry is kept but never paid.
  - `waterfall` refuses a non-zero carry on a zero-rate row (`carried`: `bps > 0n || value === 0n`, "invalid fee carry").
  - Both behaviours are fail-safe for a configuration that starts at 0%. They matter only if a non-zero profile ever runs first and is then switched to zero. See open question C3.
- `waterfall` `validate` still accepts only `profile === "test"`, `synthetic` and `provisional` sheets. A production zero-fee sheet therefore still needs the Q03 decision, which stays unanswered (8 Dec D3).

## 1. Target configuration (F1–F11)

### 1.1 Profiles

| Profile | Where | Rates | Status |
| --- | --- | --- | --- |
| **Zero-fee default** (every profile: test, localnet, devnet) | `config/configuration-a.json` | `serviceBps 0`, `creatorBps 0`, `restrictedSupportBps 0`, `poolBps 0` (see C1) | Default (F1 B). Loaded by `loadConfigurationA()` with no argument. |
| **Under review: 0.68%** | New file `config/configuration-a.under-review.json` | `60 / 3 / 5 / 12`, a byte-for-byte copy of today's file | Named profile only (F1 B). Loaded only by passing its path explicitly. It is marked "under review" by its **file name** and by the note in `docs/frontier/fees-and-consent.md`, not by its `status` field. |

**The `status` field does not change in either file.** `parseConfigurationA` accepts only the exact string `"PREFERRED planning values, not final"` (`packages/curve/src/config.ts`, the `status` check in `parseConfigurationA` and the `ConfigurationA.status` type; the same constant is in `docs/cli-schemas/common.schema.json`), as read at `765cf3f4`. Any other text would make the file fail to load. Changing the parser is outside this plan.

Rules:

- **Nothing loads the under-review profile by default.** No code path, CLI default or harness default selects it. Loading it needs an explicit path.
- **Test vectors are not profiles.** The 0.68% vectors and fixtures (O02–O15) stay as they are, because they prove that non-zero math is right. Every place that has a non-zero vector also gets a zero-rate vector (section 2, "0% accepted everywhere").
- **A zero is always explicit.** A 0% configuration is a set of explicit `0` / `0n` rows that still name their recipients (Z13, Z17). An absent, empty or unreadable sheet is "unknown" and is refused. A zero is never inferred from absent data (`docs/frontier/fees-and-consent.md`, "never infer b=0 from absent data").
- **The legacy launch model has no default config object.** Callers build `LaunchConfig` and `MigrationConfig` themselves; the only non-zero values are test fixtures and `scripts/e2e.mjs`. The zero-fee profile for that model is therefore a **documented value set**, proved by tests. A new exported constant is not added until a caller needs one (this keeps the generated package index unchanged).

### 1.2 Zero-fee value set, by component

| Component | Zero-fee profile value | Decision |
| --- | --- | --- |
| Service (Configuration A) | 0 | F2 |
| Restricted support (Configuration A) | 0 | F2 |
| Creator (Configuration A and legacy `creatorFeeBps`) | 0 by default. Creator-set fees are decided with the revenue model. | F2 |
| Pool share on Bark's own curve (`poolBps`) | 0 (recommended; see C1) | F2 reading |
| Legacy `protocolFeeBps`, `referralFeeBps` | 0 | F2 |
| Legacy fee schedule | `{ mode: "fixed", cliffBps: 0, floorBps: 0, periods: 0 }` | F9 (no decaying fee in v1) |
| Referral programme | No programme runs. A valid programme with `maxTotalBps: 0` and zero levels is allowed. No treasury backfill. | F8 |
| Cashback programme | No programme runs. `maxCashbackBps: 0` and zero tiers are valid. | F8 |
| Migration surplus | `surplusProtocolBps: 0`, `surplusCreatorBps: 10000` | F6 |
| Claim charge | 0. The cap mechanism (`claimChargeCapBps`) stays. | F10 |
| Frontend attribution on a venue (`checkFee`) | `requestedBps: 0` means "attach no attribution" and is accepted | F3 |
| Fee asset for on-chain fee lots | Unchanged; Q11 (a) stands | F11 |
| Venue, LP, network, priority and rent costs | **Not zeroed. Disclosed** (section 3) | F2 |

## 2. Row-by-row spec

Columns:
- **Target** is the behaviour under F1–F11.
- **Change** names the recon file and symbol. After the import the paths are the same in BLOOM (root-level merge, I1).
- **Proof** is the test that shows it, including "0% is accepted everywhere a valid non-zero fee is".
- **Prot.**: W = whole-path seal, R = named region, – = not protected. A change to W or R needs one new row in `docs/audit/protected-changes.md` (or the per-scope file once G2 lands).
- **Item** is the change-plan id in [CHANGES.md](CHANGES.md). "none" means no code change.

### 2.1 Legacy launch model (`packages/launch`, whole path sealed)

| Z | Today (as read) | Target | Change | Proof | Prot. | Item |
| --- | --- | --- | --- | --- | --- | --- |
| Z01 | `validateLaunchConfig` accepts 0 for protocol, creator and referral. | Same. 0/0/0 is the documented zero-fee value set. | none | Zero config validates. For every valid non-zero fixture, the same fixture with all three rates set to 0 also validates. | W+R | zf-04 (test-launch-02 already adds the all-zero config) |
| Z02 | Fixed and linear schedules accept 0. | Zero-fee schedule is `fixed 0/0/0`. | none | Fixed 0/0/0 validates. `feeAtPeriod` returns 0 at periods 0, 1 and 10^6. | W+R | zf-04 |
| Z03 | An exponential schedule with `floorBps 0` is refused (avoids 0/0). | **Keep the refusal.** A decaying fee is non-zero by definition and F9 excludes it in v1. | none | Existing refusal unchanged. | W+R | none |
| Z04 | `feeAtPeriod`, `isMonotonic` and `scheduleTable` return 0 for a zero fixed or linear schedule. | Same. | none | Covered by Z02 proof. | W+R | zf-04 |
| Z05 | `splitFee` sends the whole gross to protocol as "dust" when all rates are 0. Gated by `requireOwnerDecision("Q03")` outside test. AUD-050 open. | **Retire `launch.splitFee`** (F7). The F3 waterfall is the single fee path. | Remove `splitFee`, `FeeSplit` and `assertSplitBalances` from `packages/launch/src/fees.ts` and from the `@bark/launch` export. Move or delete their callers: `packages/launch/test/launch.test.ts`, `fee-basis.synthetic.test.ts`, `packages/frontier-reconcile/test/jupiter.synthetic.test.ts`. Record AUD-050 as closed by retirement (G1, G8). | No code imports `splitFee` from `@bark/launch` (`git grep`; the frontier-curve engine's own internal `splitFee`, Z42, is a different symbol and stays). The protected tests that pinned it are retired with their own protected-change rows, and their region entries are removed from `docs/audit/protected-regions.json` (see C8). `totalPlatformFeeBps` and its protected test stay (Z06, C8). Separate check: zf-13. | W+R | zf-05 (BLOOM, during the import), zf-13 |
| Z06 | `totalPlatformFeeBps` is a plain sum; returns 0. | Same. Kept: F7 retires `splitFee`, not the sum. | none. zf-05 keeps the function and its protected test `packages/launch/test/launch.test.ts#total platform fee is the sum of the three takes` (at `765cf3f4` that test is its only caller; a test caller counts). zf-05 edits only the shared import line of `launch.test.ts` to drop `splitFee` and `assertSplitBalances`. | Sum of a zero config is 0. | W+R | zf-04, zf-05 |
| Z07 | `validateRoutes` refuses only negative bps. A full plan summing to 10,000 with a `protocol` route is still required. | Same. A zero fee still needs a complete route plan, so every zero row names its owner. | none | A valid plan with fee 0 validates. | W | zf-04 |
| Z08 | `routePayout(0n)` pays every route `0n`. A non-zero carry is kept, not paid. | Same. A carry earned earlier is never dropped and never moved to protocol. | none | `routePayout(0n, plan)` gives all `0n` and carries `0n`. With a non-zero carry, `routePayout(0n, plan, carry)` pays 0 and returns the same carry (characterization). | W | zf-04 |
| Z09 | `validateMigrationConfig` needs the split to equal 10,000; a split fee key needs `surplusCreatorBps ≠ 0`. | Zero-fee profile uses protocol 0 / creator 10,000 (F6). | none | `{surplusCreatorBps 10000, surplusProtocolBps 0}` validates with `feeKeyOwner` `creator` and `split`. | W+R | zf-04 |
| Z10 | `splitSurplus` and `planMigration` do not read trade fees. | Same; surplus goes 100% to creator in the zero-fee profile. | none | With creator 10,000: protocol surplus is `0n`, `planBalances` is true. | W+R | zf-04 |
| Z11 | `ClaimLedger.accrue(0n)` allowed; claim of 0 returns `non-positive-amount`. | Same. "Nothing earned" is a proven zero, not unknown. | none | Accrue 0, then claim: `non-positive-amount`; balance `0n`. | W | zf-04 |
| Z12 | A zero-fee launch gets the medium finding `fee-does-not-decay` with sniper wording about a flat fee. | **Keep a medium finding** (F4 B). Keep the id `fee-does-not-decay`. Use the new text, which says there is no trading fee and **no fee-based sniper protection**, only when the launch has no trading fee at all: `feeSchedule.cliffBps === 0` **and** `protocolFeeBps`, `creatorFeeBps` and `referralFeeBps` are all 0. The schedule is validated separately from the three takes (`validateLaunchConfig` in `packages/launch/src/config.ts`), so a zero schedule alone does not prove a zero fee. Every other non-decaying launch keeps today's text. | `assessLaunchRisk` in `packages/launch/src/risk.ts`; matching line in `docs/economic-risk.md` | Zero config (schedule fixed 0/0/0, takes 0/0/0): the finding is present, severity `medium`, text matches `/no fee-based sniper protection/`, and `worstFinding` is not `null`. **Mixed cases keep today's text and never say "no trading fee":** schedule fixed 0/0/0 with any take non-zero (for example protocol 100); takes 0/0/0 with a fixed 300 bps schedule. Fixed 300 bps with non-zero takes: today's assertions are unchanged. | W | zf-03 |

### 2.2 F3 waterfall and consent (`packages/frontier-fees`, whole path sealed)

| Z | Today (as read) | Target | Change | Proof | Prot. | Item |
| --- | --- | --- | --- | --- | --- | --- |
| Z13 | `stageRate` needs a non-empty stage and non-negative rows. | Same. A 0% sheet is explicit `0n` rows, never an empty sheet. | none | All-`0n` sheet validates. Empty stage is refused. | W | zf-07a |
| Z14 | `waterfall` charges `ceil(basis × 0) = 0`. Zero-rate rows must carry 0. | Same. | none | All-`0n` rows at gross 0, 1, 10,000 and 2^64−1: `total 0n`, `net = gross`, every row `0n`, carry all `0n`, `roundUps` all `0n`. A non-zero carry on a zero row is refused. | W | zf-07a |
| Z15 | `minimumGross` divides by `denominator − rate`, which is 10,000 at 0%. | Same. | none | `minimumGross(t, zero) = t` for the same grosses. | W | zf-07a |
| Z16 | `boundedCharge` with numerator 0 gives 0 unless `min > 0`. | Same. | none | `boundedCharge(b, 0n, d, 0n, max).payable === 0n`. | W | zf-07a |
| Z17 | `priceTerms` needs all four categories and named recipients, even at 0 bps. | Same. | none | Zero sheet maps to four zero rows, each with its recipient. | W | zf-07a |
| Z18 | `reconstructReview` accepts an all-`0n` sheet. | Same. | none | Existing `store.synthetic.test.ts` case; extend to the zero default. | W | zf-07a |
| Z19 | `isConsentValid` accepts fee amounts `>= 0n`. | Same. | none | Consent with all-zero fee rows and a positive minimum receipt is valid. | W | zf-07a |

### 2.3 Rewards (`packages/rewards`, whole path sealed)

| Z | Today (as read) | Target | Change | Proof | Prot. | Item |
| --- | --- | --- | --- | --- | --- | --- |
| Z20 | Cashback programme with zero ceiling and zero tiers validates. | Same. Code kept; no programme runs (F8). | none | Zero programme validates. | W | zf-09 |
| Z21 | `cashbackLamports(0n)` gives 0. | Same. | none | Fee 0 gives 0 for every tier. | W | zf-09 |
| Z22 | `cashbackLamportsPrecise` gives 0 at fee 0. Rate is not validated at use (prot-04 fixes that). | Same. | none (prot-04 owns the rate check) | Fee 0 gives 0. | W | zf-09 |
| Z23 | Referral programme with `maxTotalBps 0` and zero levels validates. | Same. Code kept; no programme runs (F8). | none | Zero programme validates. | W | zf-09 |
| Z24 | `splitReferral(0n)` gives levels 0 and dust 0. A non-zero carry is kept, not paid. | Same. | none | Fee 0: levels `0n`, total `0n`, dust `0n`. | W | zf-09 |
| Z25 | An all-zero milestone schedule is valid. A raised creator rate can never return to 0. | Same. Creator milestones stay unused until creator-set fees are decided (F2). | none | All-zero schedule validates. | W | zf-09 |

### 2.4 API, quote, CLI and venues

| Z | Today (as read) | Target | Change | Proof | Prot. | Item |
| --- | --- | --- | --- | --- | --- | --- |
| Z26 | R1-04 quote view: every fee field is `pending("F3")`. | When F3 is implemented, explicit zero rows with a source, never "unknown" for a known zero. | none now | Rule for the F3 implementer; vectors from zf-08. | – | zf-08 (vectors only) |
| Z27 | Studio fee disclosure is `pending("F3")`. | Same rule as Z26. | none now | As Z26. | – | zf-08 (vectors only) |
| Z28 | Route-preview `feeBps` accepts 0. | Same. | none | – (already accepted) | – | none |
| Z29 | Wire schemas accept a 0 numerator and `platformFeeBps 0`. | Same. | none | – | – | none |
| Z30 | `validateDisclosure` keeps `"unknown"` separate from a `0n` amount. | Same. | none | Disclosure with a `0n` Bark fee and an `"unknown"` venue fee validates, and the two stay distinct. | – | zf-08 |
| Z31 | `computeWaterfall` throws `FrontierPendingError` (Q03). | When implemented, must return explicit zero rows for the zero sheet. | none now | zf-08 adds the zero-sheet and unknown-sheet vectors any future implementation must pass. | – | zf-08 |
| Z32 | `FeeAmount` can hold a zero amount or `"unknown"`. | Same. | none | – | – | none |
| Z33 | CLI `quote` calls Jupiter with no `referralAccount` or `referralFee`. | Same. In the zero-fee profile Bark sets no attribution. | none | A Jupiter order request built by the CLI has no referral fields. | R | zf-10 |
| Z34 | `JupiterSwapV2Venue.order` sends the referral fee only when defined. | Same. | none | Order without referral fields sends no `referralFee` query parameter. | R | zf-10 |
| Z35 | `parseOrder` sets `feeBps: raw.feeBps ?? 0`; `renderOrder` prints "platform fee 0 bps" for an unreported fee. | **An unreported venue fee shows "unknown", never 0 bps** (F5). | `parseOrder` (`packages/venues/src/jupiter-swap-v2.ts`) and `renderOrder` (`packages/cli/src/providers.ts`). **Already scoped in queued item `prot-07-jupiter-v2-binding`** ("keep unknown fees unknown"); not duplicated here. | Missing `feeBps` renders `unknown`; `feeBps: 0` renders `0 bps`. | R | prot-07; zf-10 checks it |
| Z36 | CLI shows observed pump.fun and PumpSwap fees. | Same. Venue fees are disclosed, not zeroed (F2). | none | – | – | none |
| Z37 | `checkFee` refuses 0 on all five venues. | `requestedBps === 0` returns `{ ok: true, netBps: 0 }` (F3), meaning "attach no attribution". The integer check and the unknown-venue refusal stay first. Every non-zero rule is unchanged. | `checkFee` in `packages/venues/src/attribution.ts`; `docs/attribution.md` | `checkFee(v, 0)` is ok with `netBps 0` for jupiter, raydiumLaunchLab, meteoraDbc, velocity and pumpfun. `checkFee("unknownVenue", 0)` is still refused. Existing non-zero cases unchanged (`checkFee("pumpfun", 100)` refused, `jupiter 10` refused, `raydiumLaunchLab 50` refused). **Two existing assertions flip on purpose:** in `packages/venues/test/attribution.test.ts`, test "a vault has nothing to distribute at zero, and a builder fee needs approval", `checkFee("meteoraDbc", 0).ok` and `checkFee("velocity", 0).ok` change from `false` to `true`. This is F3, not a weakened test. The separate check is zf-12. | – | zf-02, zf-12 |

### 2.5 Curve (F1) and Configuration A

| Z | Today (as read) | Target | Change | Proof | Prot. | Item |
| --- | --- | --- | --- | --- | --- | --- |
| Z38 | `config/configuration-a.json` holds 60 / 3 / 5 / 12 and is the default for `loadConfigurationA()`. `packages/curve/test/config.test.ts` pins it. | **Default is 0 / 0 / 0 / 0** (F1 B; pool per C1). The 60 / 3 / 5 / 12 file becomes the named under-review profile. | `config/configuration-a.json`; new `config/configuration-a.under-review.json`; `packages/curve/test/config.test.ts`; one note in `docs/frontier/fees-and-consent.md` | `loadConfigurationA()` returns zero rates. `loadConfigurationA(<under-review path>)` returns 60 / 3 / 5 / 12 with the unchanged planning status and every other field equal to the default. Harness config `planning: "configuration-a"` now gets zero rates and its tests still pass. Separate check: zf-12. | – | zf-01, zf-12 |
| Z39 | `parseConfigurationA` accepts 0 per component. | Same. | none | Covered by zf-01. | – | zf-01 |
| Z40 | `curve/src/harness.ts` accepts rates `>= 0`. | Same. | none | – | – | none |
| Z41 | `createTestEngine` takes the `ASSUME-Q03-ZERO-FEE-PLANNING` branch when all rates are 0; that assumption is catalogued for test, localnet and devnet. | Same. This is the path the zero default uses. | none | All-zero rates: `budget(opening)` equals required principal; buy exact-in has `fees.total === 0n`; sell `amountOut === gross`; graduation lands on `netQuoteTarget`. | W | zf-07a |
| Z42 | Engine `splitFee` never gives dust to a zero-rate component. | Same. | none | All components `0n` after any sequence of zero-rate trades. | W | zf-07a |
| Z43 | Synthetic migration model needs the zero-fee assumption; DBC→DAMM 0.2% migration fee is a venue fee. | Same. The venue migration fee is disclosed (section 3). | none | – | W | none |

### 2.6 Claims ledger, settlement, programs, disclosure

| Z | Today (as read) | Target | Change | Proof | Prot. | Item |
| --- | --- | --- | --- | --- | --- | --- |
| Z44 | A zero amount creates no lot and no journal row. | Same. | none | Zero-fee session: no lots, no journal rows. | W | zf-07b |
| Z45 | Claim planning needs `amount > 0n`. | Same. | none | Positive claim refused when nothing is earned. Status reports a proven zero, distinct from unknown. | W | zf-07b |
| Z46 | `chargeCapacity` accepts `capBps >= 0n`. | Same. Claim charge is 0 in the zero-fee profile; the cap stays (F10). | none | `chargeCapacity(p, 0n)` is `0n`; the 200 bps cap still bounds a non-zero charge. | W | zf-07b |
| Z47 | `verifyPrefixes` accepts `accrued >= 0n`; still needs a distinct fee mint. | Same (F11). | none | – | W | none |
| Z48 | A project must disclose its fees whatever the rate. | Same. A 0% project still discloses its fees. | none | – | – | none |
| Z49 | Server projection drops `"unknown"` and keeps a zero amount. | Same. | none | – | – | none |
| Z50 | Market venue fee observation accepts 0. | Same. | none | – | – | none |
| Z51 | Controller `initialize` admits a fee lot of 0. | Same. | none now | Localnet check deferred (section 2.8). | W | deferred |
| Z52 | `claim_fees` at `remaining = 0` returns 8. | Same. | none now | Deferred. | W | deferred |
| Z53 | Settlement deposit and payout refuse 0. At 0% nothing is deposited. | Same. | none now | Deferred. | W | deferred |
| Z54 | Fee-asset checks refuse wSOL and USDC at any rate (programs-008). | **Unchanged** (F11, Q11 a). Not a zero-fee item. | none | – | W | none |
| Z55 | `config/ledger.json` `claimChargeCapBps 200`; parser accepts 0..10,000. | Keep the cap value and mechanism (F10; see C4). No claim charge exists yet (`claimCharge` is pending F5 in `packages/api/src/views/r1/claims.ts`); when it is built, its default is 0. | none now | The ledger property generator in `packages/ledger/src/harness.ts` (`runLedgerProperties`) draws `serviceFee` and `restrictedFee` from `min: 1n`, so 0 is never tested. Widen to `min: 0n`. | – | zf-06 |

### 2.7 Specification, venue models, display

| Z | Today (as read) | Target | Change | Proof | Prot. | Item |
| --- | --- | --- | --- | --- | --- | --- |
| Z56 | `fees-and-consent.md` requires explicit zero vs unknown. | Same. Section 1 line on planning rates gets a one-line note pointing to the under-review profile. | Note only, in zf-01 | – | – | zf-01 |
| Z57 | `docs/fee-routes.md`: routes sum to 10,000 bps of the fee. | Same. | none | – | – | none |
| Z58 | pump.fun-style simulator accepts 0. External venue model. | Same. | none | – | – | none |
| Z59 | Chart markers: a fixed schedule produces none. | Same. | none | – | – | none |

### 2.8 Deferred: localnet program checks (Z51–Z53)

A localnet test of a zero fee lot (`initialize` with `remaining = 0`, `claim_fees` qty 1 returns 8, settlement seals with no deposit) is blocked by Z54 today: admission fails for either assumed fee asset at any rate. It is **not queued**. It is added after the programs-008 fee-asset policy is decided (Q11 a) and after `prot-10-localnet-harness-lows` merges. Until then, these rows are "accepts 0% as read", not "proven on localnet".

### 2.9 The 0.68% occurrences (O01–O28)

| O | Target | Item |
| --- | --- | --- |
| O01 | Becomes the named under-review profile file. The default file goes to zero. | zf-01 |
| O02 | `config.test.ts` asserts the zero default and, separately, the under-review profile. | zf-01 |
| O03–O13 | Test vectors stay unchanged. Each test kit that has them gets a zero-rate counterpart. | zf-07a, zf-08 |
| O14–O15 | `apps/web` fixture text stays. UI comes later; `apps/web/` is whole-path sealed. | none |
| O16–O26 | Recon docs stay. One note is added to `fees-and-consent.md` section 1 (zf-01). | zf-01 (O16 note only) |
| O27 | Stays (sheet ids in a docs index). | none |
| O28 | `docs/audit/R3-REVIEW-G2.md` is a delivered review record and stays byte for byte. | none |

### 2.10 Gates that refuse any fee configuration outside test

These stay unchanged. They do not read the rate:

- `requireOwnerDecision("Q03", "launch.splitFee")` goes away with zf-05.
- `requireDecision("Q03")` in `frontier-fees` and `requireDecision("Q01")` in `frontier-curve` stay.
- `computeWaterfall` and `consumeConsent` keep throwing.

"0% is accepted" in this spec never means "usable on devnet today". The devnet rehearsal (R1–R11) runs its 0% fees as configuration only.

## 3. Disclosure requirements (consent screen)

Source: VISION principles ("before consent, show the action, asset, recipient, total potential debit, costs, minimum receipt, expiry and cancellation/recovery conditions"; "missing evidence never implies safety"), F2 and F5. The full per-action screen spec is the queued item `spec-all-in-cost-disclosure`, which depends on this one. This section sets the minimum it must meet.

### 3.1 Every cost row carries these fields

| Field | Rule |
| --- | --- |
| Label | Plain name: "Bark fee", "Venue fee", "Pool (LP) fee", "Network fee", "Priority fee", "Rent deposit", "Venue migration fee" |
| Recipient | Who receives it (Bark, the venue program, liquidity providers, validators). "Unknown" if not known. |
| Payer | Always the user for trades; the creator or the buyer for launch costs. |
| Amount | Exact base units plus a display value in the asset's real decimals. Where decimals are unknown, base units plus the mint. |
| Rate and basis | bps and the basis (gross in, gross out, exact-in, exact-out) where the cost is a rate |
| State | One of: **observed**, **configured** (Bark's own config), **unknown**, **unavailable**. A known 0 is "observed" or "configured" with amount 0. It is never shown for an unknown. |
| Source | Venue response field, on-chain account, config file and version, or "none" |
| Observed at | Time of the observation or quote; slot where available |
| In the total? | Whether the row is in the total potential debit, or reduces the receipt instead |
| Refundable | For rent deposits only: refundable when the account closes, and under which condition |

### 3.2 Rows per cost type

| Cost | Rule in the zero-fee profile |
| --- | --- |
| **Bark fee** | Always shown, even at 0. Shown as "Bark fee: 0" with state "configured" and source = profile file and version. Never hidden because it is zero. |
| **Venue fee** (for example a Jupiter platform fee, pump.fun protocol and creator fees) | Shown as observed from the venue response or the chain. If the venue does not report it: **"unknown"**, never "0 bps" (F5, Z35). |
| **Pool (LP) fee** | Pre-graduation Bark curve: shown as `poolBps` from config (0 if C1 is accepted). After graduation, or on an external pool: the pool's own fee from its on-chain config, with its source. Not zeroed (F2). |
| **Venue migration fee** | For example the DBC→DAMM migration fee in `packages/frontier-curve/src/model.synthetic.ts`. Shown when the action triggers migration. The 0.2% value is a synthetic model figure, **unverified** against the venue (source: recon `model.synthetic.ts` at `765cf3f4`, read 8 Dec 2026). |
| **Network fee** | Signature fee in lamports, from the built transaction. |
| **Priority fee** | Compute-unit limit × micro-lamport price (`networkCost` in `frontier-fees/src/waterfall.ts`). A priority fee of 0 is allowed with a warning that landing may be slower (`packages/execution` gates, as read). |
| **Rent deposit** | Accounts created (for example a token account), amount, and whether it is refunded on close |

### 3.3 Totals and unknowns

- The **total potential debit** is the sum of every row marked "in the total", including network, priority and rent.
- If any row in the total is "unknown" or "unavailable", the total is shown as **"at most X"** only when the built transaction bounds it. Otherwise consent is **refused**, with the reason shown.
- A venue fee taken from the swap output reduces the receipt. If it is unknown, the **minimum receipt** must still be bound by the venue order or the transaction (slippage bound, capped at 10,000 bps, N7). If neither binds it, consent is refused.
- **Product copy.** "Zero fees" or "0% fee" refers to Bark's own fees only. The screen must not let it read as if venue, pool, network, priority or rent costs were zero. Exact copy is Charlie's call when the UI is built (UI comes later).
- **Sniper finding.** The medium `fee-does-not-decay` finding with the "no fee-based sniper protection" wording (Z12) is shown to buyers with the launch's risk findings, never suppressed because the fee is zero (F4 B).

## 4. Open questions for Charlie

The revenue model stays open. Nothing here proposes one, and no item below depends on it, except where stated.

| # | Question | Recommendation |
| --- | --- | --- |
| C1 | `poolBps` on Bark's own pre-graduation curve: is it a Bark-controlled component (zero it under F2) or an LP fee (disclose, keep 12)? The recon spec calls it "venue or LP: 12 bps synthetic curve example". | **Zero it in the default.** Before graduation there is no third-party LP on Bark's own curve, so Bark sets this rate. Real pool fees after graduation are disclosed, not zeroed. If Charlie picks "keep 12", the default sheet is 0 / 0 / 0 / 12 and the engine leaves the zero-fee branch (Z41), which needs `ASSUME-Q03-SYNTHETIC-FEE-SHEET` instead. |
| C2 | Where do the code items run: bark-recon now, or BLOOM after the import? | **bark-recon for items released before the import freeze, BLOOM afterwards with the same paths** (8 Dec 11:27; I1 root-level merge keeps paths). **zf-05 runs in BLOOM during the import**, as F7 says. |
| C3 | Earned carries at a profile switch. `routePayout` and `splitReferral` keep a carry that a 0 fee never pays. `waterfall` refuses a non-zero carry on a zero row. | **No code now.** With 0% as the default from day one there is nothing to switch from. If the under-review profile ever runs and is switched off, the outstanding carries become recorded accrued claims (6 Dec #5: preserved even when too small to pay), never dropped and never moved to protocol. That switch needs its own item and Charlie's sign-off. |
| C4 | Keep `claimChargeCapBps: 200` in `config/ledger.json`? | **Keep it.** It is a ceiling, not a charge; F10 keeps the cap mechanism. The charge itself defaults to 0 when it is built. |
| C5 | Should v1 validation refuse decaying schedules outright (F9), or is the zero default enough? | **The zero default is enough.** Any non-zero schedule is already outside the zero-fee profile and would need Charlie's sign-off. No validator change. |
| C6 | Creator-set fees (F2: "decided with the revenue model") | Stays open with the revenue model. Until then the creator component is 0 by default. Non-zero creator rates appear only in test vectors and the under-review profile. |
| C7 | Revenue model (non-fee alternative) | Open item. No work until Charlie assigns it. |
| C8 | zf-05 must edit `docs/audit/protected-regions.json`. The protected gate needs every selector there to match exactly one region and fails with "expected one region, found 0" otherwise (`scripts/check-protected.mjs`, as read at `765cf3f4`). Removing `splitFee`, `FeeSplit`, `assertSplitBalances` and the two pinned tests leaves their selectors matching nothing. Allow this one exception to "regions are never edited"? | **Yes, as a recorded one-off.** zf-05 removes exactly the region entries for the symbols and tests it retires: `packages/launch/src/fees.ts#splitFee`, `#FeeSplit`, `#assertSplitBalances`, `packages/launch/test/launch.test.ts#fee splitting is exact for awkward amounts` and `#rounding dust is assigned to the protocol, never lost`. `packages/launch/src/fees.ts#totalPlatformFeeBps` and `packages/launch/test/launch.test.ts#total platform fee is the sum of the three takes` stay, because zf-05 keeps that function and its test (Z06), so their region entries stay. Nothing else in the file changes. Each removal gets its own protected-change row naming the region. Charlie answers this when zf-05 is released; his merge of zf-05 is the sign-off. |

Same-model review only; this is not an independent audit. Nothing in this document clears any path for devnet signing, mainnet or real funds.
