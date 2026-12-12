# Zero-fee configuration: change plan

Companion to [SPEC.md](SPEC.md). Queue item `backend-01-zero-fee-config-spec`, written 8 Dec 2026. **This is a plan. No item here is queued or released by this document.** T3 adds the items to the queue and releases them. Paths are bark-recon paths at `765cf3f4`; after the import they are the same in BLOOM (I1).

## Rules for every item

- **Fee code.** Every item below that implements F1–F10 changes fee code. Each one ends as **one draft PR that needs Charlie's sign-off by merge** (F-all, 8 Dec 19:10). The PR body says so in its first line.
- **Model and review.**
  - Fable 5.2 implements. Opus 5.5 high is the fallback when Fable is limited (8 Dec 11:51).
  - Review is CRITICAL: two fresh sessions independent of the author (Fable, plus a second session), then CONTROL, then Charlie's merge.
  - Recorded as "same-model review plus owner sign-off, not an outside audit" (G1).
- **Separate money checks.** Each code item has a test-only check item, written by a session that did not implement the code item:

  | Code item | Separate check item |
  | --- | --- |
  | zf-01 (zero default config) | zf-12 |
  | zf-02 (`checkFee` accepts 0) | zf-12 |
  | zf-03 (Z12 wording) | zf-04 |
  | zf-05 (retire `splitFee`) | zf-13 |

  zf-06 and zf-08 change only test code (a property generator and test vectors) and need no extra check item. The other test-only items (zf-07a, zf-07b, zf-09, zf-10) prove that code nobody changes already accepts 0%.
- **No other rate change.** No item changes an amount, rate or split beyond what its row says. Every existing valid non-zero fixture keeps identical outputs; each item proves this with a before/after equality check.
- **0% accepted everywhere.** Every item that touches a validator or splitter adds this check: for each valid non-zero fixture in the touched test file, the same fixture with Bark rates set to 0 is also accepted and gives zero Bark amounts.
- **Protected paths.**
  - Items that touch a whole-path seal or a named region add exactly one row per changed region to `docs/audit/protected-changes.md`, or to the per-scope file once G2 lands. Digests are computed the way `scripts/check-protected.mjs` does. Existing rows and `docs/audit/protected-regions.json` are never edited. The one exception is zf-05, which must remove the region entries of the symbols and tests it retires (open question C8 in SPEC section 4).
  - Rows are added "Rebase and merge" (N4).
  - These items run one at a time on that file, in the order below. T3 releases the next one when the previous merges (N8).
- **bark-recon constraints.** Add checks inside existing top-level tests, and add no exported names, so the generated documents that open PRs #11/#12 also change stay byte for byte (7 Dec 23:15 Q2). The only exception is zf-05, which runs at the import.
- **Where.** bark-recon for items released before the import freeze; BLOOM with the same paths afterwards (C2). Before starting, check the queue and open PRs for overlapping files (claim rule, 7 Dec 20:18).

## Items

### A. Independent items: unprotected files; zf-01, zf-02, zf-06 and zf-08 can run in parallel, and zf-12 follows zf-01 and zf-02 (it shares `attribution.test.ts` with zf-02 only through `depends`)

| Id | Decision, rows | Areas (exact files) | Depends | Model |
| --- | --- | --- | --- | --- |
| `zf-01-config-a-zero-default` | F1 B, F2; Z38, Z39, Z56, O01, O02, O16 | `config/configuration-a.json`, `config/configuration-a.under-review.json` (new), `packages/curve/test/config.test.ts`, `docs/frontier/fees-and-consent.md` | Charlie's answer to C1 (`poolBps`); `fold-12-astra-round4` (also touches `docs/frontier/`) | Fable |
| `zf-02-checkfee-zero-attribution` | F3; Z37 | `packages/venues/src/attribution.ts`, `packages/venues/test/attribution.test.ts`, `docs/attribution.md` | – | Fable |
| `zf-12-zero-default-checks` | F1 B, F3 (test-only; separate check for zf-01 and zf-02); Z37, Z38 | `packages/venues/test/attribution.test.ts`, `packages/curve/test/hostile-input.synthetic.test.ts` | `zf-01`, `zf-02` | Fable |
| `zf-06-ledger-zero-fee-property` | F10; Z55 (and Z46 by property) | `packages/ledger/src/harness.ts` | – | Fable |
| `zf-08-quote-zero-sheet-vectors` | F1 B, F5; Z26, Z27, Z30, Z31, O06 | `packages/quote/test-kit/vectors.synthetic.ts`, `packages/quote/test/disclosure.test.ts` | – | Fable |

### B. Protected chain: one at a time, because each appends to `docs/audit/protected-changes.md`

| Order | Id | Decision, rows | Areas (exact files) | Depends | Model |
| --- | --- | --- | --- | --- | --- |
| 1 | `zf-03-risk-no-fee-sniper-wording` | F4 B, F9; Z12 | `packages/launch/src/risk.ts`, `packages/launch/test/risk.test.ts`, `docs/economic-risk.md`, `docs/audit/protected-changes.md` | `test-launch-02-rounding-properties` (chains through `prot-03`); `fold-12-astra-round4` (also touches `packages/launch/`; zf-04 follows through zf-03) | Fable |
| 2 | `zf-04-launch-zero-profile-checks` | F2, F4 B, F6, F9 (test-only; separate check for zf-03); Z01, Z02, Z04, Z06–Z11 | `packages/launch/test/launch.test.ts`, `packages/launch/test/risk.test.ts` (Z12 check; after zf-03), `packages/launch/test/routes.test.ts`, `packages/launch/test/migration.test.ts`, `packages/launch/test/claims.test.ts`, `docs/launch-parameters.md`, `docs/audit/protected-changes.md` | `zf-03` | Fable |
| 3 | `zf-09-rewards-zero-checks` | F8 (test-only); Z20–Z25 | `packages/rewards/test/rewards.test.ts`, `docs/audit/protected-changes.md` | `prot-04-rewards-cashback-basis`, `zf-04` | Fable |
| 4 | `zf-07a-curve-fees-zero-checks` | F1 B (test-only); Z13–Z19, Z41, Z42, O03–O13 counterparts | `packages/frontier-curve/test/engine.synthetic.test.ts`, `packages/frontier-fees/test/waterfall.synthetic.test.ts`, `packages/frontier-fees/test/store.synthetic.test.ts`, `docs/audit/protected-changes.md` | `test-curve-01-executable-history`, `test-fees-01-consent-terminal-matrix`, `fold-12-astra-round4`, `zf-09` | Fable |
| 5 | `zf-07b-ledger-e2e-zero-checks` | F10 (test-only); Z44–Z46 | `packages/frontier-ledger/test/accounting.test.ts`, `packages/frontier-e2e/test/flow.synthetic.test.ts`, `docs/audit/protected-changes.md` | `prot-09-frontier-journal-lows`, `test-ledger-01-carry-terminal-recovery` (also touches `accounting.test.ts`), `zf-07a` | Fable |
| 6 | `zf-10-jupiter-zero-attribution-checks` | F3, F5 (test-only); Z33–Z35 | `packages/venues/test/providers.test.ts` (not inside the protected test "parses a live V2 order with fees and expiry"), `packages/cli/test/order-display.synthetic.test.ts`, `docs/audit/protected-changes.md` (only if the gate asks for a row) | `prot-07-jupiter-v2-binding`, `rpc-01c-rpc-private-endpoint` (also touches `providers.test.ts`), `zf-07b` | Fable |

### C. At the import (BLOOM)

| Id | Decision, rows | Areas (exact files) | Depends | Model |
| --- | --- | --- | --- | --- |
| `zf-05-retire-legacy-splitfee` | F7; Z05, Z06, AUD-050 | `packages/launch/src/fees.ts`, `packages/launch/src/index.ts`, `packages/launch/test/launch.test.ts`, `packages/launch/test/fee-basis.synthetic.test.ts`, `packages/frontier-reconcile/test/jupiter.synthetic.test.ts`, the protected-changes file, `docs/audit/protected-regions.json` (removals only, per C8), the generated docs that list `@bark/launch` exports (`docs/package-index.md`, counts), one new AUD-050 disposition row (G1, G8) | import merged into BLOOM; `zf-04`; Charlie's answer to C8 | Fable |
| `zf-13-splitfee-retirement-checks` | F7 (test-only; separate check for zf-05); Z05 | `packages/launch/test/launch.test.ts`, `packages/frontier-fees/test/waterfall.synthetic.test.ts`, the protected-changes file | `zf-05`, `zf-07a` (shares `waterfall.synthetic.test.ts`) | Fable |

### D. Deferred, not queued

| Id | Rows | Waits for |
| --- | --- | --- |
| `zf-11-localnet-zero-fee-lot` | Z51–Z53 | The programs-008 fee-asset policy (Q11 a, decided with the venue-exact qualification) and `prot-10-localnet-harness-lows` |

### Already covered elsewhere (not duplicated)

- **Z35 / F5** (unknown Jupiter fee shows "unknown") is scoped in `prot-07-jupiter-v2-binding`. `zf-10` only checks the result.
- **All-zero legacy launch config** (Z01) is in `test-launch-02-rounding-properties`. `zf-04` does not repeat it.
- **Cashback rate validation** (Z22) is in `prot-04-rewards-cashback-basis`.

## Item details

### zf-01-config-a-zero-default

1. Copy today's `config/configuration-a.json` byte for byte into `config/configuration-a.under-review.json`. Change nothing in the copy, **including `status`**. `parseConfigurationA` accepts only `"PREFERRED planning values, not final"` (SPEC 1.1), and `packages/curve/src/config.ts` is not in this item's areas. The profile is marked "under review" by its file name and by the note in step 4.
2. In `config/configuration-a.json`, set `serviceBps`, `creatorBps` and `restrictedSupportBps` to 0, and `poolBps` per C1 (recommended 0). No other field changes; `status` stays as it is.
3. In `packages/curve/test/config.test.ts`, make these changes and no others (as read at `765cf3f4`):
   - **"Configuration A loader reads the preferred planning values and exact strings":** the four rate assertions become 0 / 0 / 0 / 0 (`poolBps` per C1). In the same test, load the under-review file through `loadConfigurationA(<path>)` and assert 60 / 3 / 5 / 12, the unchanged status, and every other field equal to the default.
   - **"Configuration A accepts null-prototype data records and returns a detached frozen snapshot":** today it sets `source.serviceBps = 0` and asserts `parsed.serviceBps === 60`. With a zero default that no longer proves detachment. Set `source.serviceBps = 1` and assert `parsed.serviceBps === 0`.
   - **"Configuration A loader rejects numeric literals that round a fractional value to an integer":** today it builds its inputs by replacing the text `"serviceBps":60` in the default file. With the default at 0 both replacements change nothing, so the `assert.throws` case fails and the "exact" `deepEqual` case no longer tests a rewritten literal. Load the **under-review** file as the base `config` in this test, so the `serviceBps` 60 cases keep their meaning. Also assert that every `.replace` actually changed the text, so a no-op replacement can never pass silently again.
   - The other tests are unaffected as read: they copy whatever the default holds, or (the accessor test) throw whatever the getter returns.
4. Add one note under the Configuration A line in `docs/frontier/fees-and-consent.md` section 1: 60 / 3 / 5 / 12 is now the named under-review profile in `config/configuration-a.under-review.json`, and the default is 0 (F1 B).
5. Proof:
   - `npm run check` passes.
   - `config/configuration-a.under-review.json` is byte-identical to `git show <base>:config/configuration-a.json`.
   - Harness tests still pass with `planning: "configuration-a"` (they read `maxSupply`, not rates, as read).
   - If a new config file changes any generated inventory, stop and report.

### zf-02-checkfee-zero-attribution

In `checkFee`, after the integer check and the unknown-venue lookup, return `{ ok: true, netBps: 0 }` when `requestedBps === 0`. Update `docs/attribution.md`: 0 means "attach no attribution".

In `attribution.test.ts`, flip exactly two assertions, on purpose (F3), in the test "a vault has nothing to distribute at zero, and a builder fee needs approval": `checkFee("meteoraDbc", 0).ok` and `checkFee("velocity", 0).ok` go from `false` to `true`. Keep the test title, so generated test inventories do not change. Name both flips in the PR body so reviewers do not read them as a weakened test. Make no other test change; the full proof is zf-12's job.

Proof: every existing non-zero case is unchanged; `scripts/e2e.mjs` still passes.

### zf-12-zero-default-checks

Test-only. Written by a session that implemented neither zf-01 nor zf-02. Add the checks inside existing top-level tests.

- In `packages/venues/test/attribution.test.ts` (separate check for zf-02, SPEC Z37):
  - `checkFee(v, 0)` returns `{ ok: true, netBps: 0 }` for jupiter, raydiumLaunchLab, meteoraDbc, velocity and pumpfun;
  - an unknown venue is still refused at 0;
  - `-1` and a non-integer are still refused before the venue is consulted;
  - the existing non-zero refusals still hold (`pumpfun 100`, `jupiter 10`, `raydiumLaunchLab 50`).
- In `packages/curve/test/hostile-input.synthetic.test.ts` (separate check for zf-01, SPEC Z38):
  - `loadConfigurationA()` returns 0 for all four rates (`poolBps` per C1);
  - the under-review file loads 60 / 3 / 5 / 12 with the planning status;
  - both files are equal in every non-rate field.

If a check fails, stop and report. Do not change code in this item.

### zf-06-ledger-zero-fee-property

In `runLedgerProperties`, draw `serviceFee` and `restrictedFee` from `min: 0n`. Add no exported name and change no seed. Proof: the ledger property suite passes, and it now includes zero-fee scenarios. Run it with the existing seed and with two new fixed seeds. If an adapter fails at 0, stop and report under "Needs Charlie's decision"; do not change ledger code.

### zf-08-quote-zero-sheet-vectors

Add to the quote test kit:
- a zero-rate sheet vector set next to the `synthetic-f3-*` ids, with explicit `0n` rows and named recipients;
- one `"unknown"` sheet case that must never come back as a zero amount.

Any future `computeWaterfall` must pass both. In `disclosure.test.ts`, check that a `0n` Bark fee and an `"unknown"` venue fee validate and stay distinct.

### zf-03-risk-no-fee-sniper-wording

In `assessLaunchRisk`, keep the finding id `fee-does-not-decay` and severity `medium`. When the launch has no trading fee at all, that is `feeSchedule.cliffBps === 0` **and** `protocolFeeBps === 0`, `creatorFeeBps === 0` and `referralFeeBps === 0`, use:
- question: "is there anything that makes sniping cost more than buying later?"
- finding: "there is no trading fee, so there is no fee-based sniper protection; snipers pay the same as later buyers"

The schedule and the three takes are validated separately (`validateLaunchConfig`), so a zero schedule alone must not trigger the "no trading fee" text. Every other non-decaying launch keeps today's text, including the mixed cases (zero schedule with a non-zero take; zero takes with a non-zero schedule). Update the row in `docs/economic-risk.md`. Proof as SPEC Z12, including both mixed cases. Add one protected-change row for `whole:packages/launch/`.

### zf-04-launch-zero-profile-checks

Test-only, written by a session that did not implement zf-03. The proofs for Z02, Z04 and Z06–Z11 in SPEC section 2.1, plus the separate check for zf-03:
- Z12: the zero-fee launch gets the new wording at `medium`; both mixed cases (zero schedule with a non-zero take; zero takes with a non-zero schedule) keep today's text and never say "no trading fee";
- fixed 0/0/0 schedule;
- `routePayout(0n)` with and without a carry;
- migration with protocol 0 / creator 10,000 under `feeKeyOwner` `creator` and `split`, with `planBalances` true;
- accrue 0 then claim.

Document the zero-fee value set from SPEC 1.2 in `docs/launch-parameters.md`. One protected-change row.

### zf-09-rewards-zero-checks

Test-only. The Z20–Z25 proofs: zero cashback and referral programmes are valid; fee 0 gives 0 everywhere, and with a carry too; an all-zero milestone schedule is valid. One protected-change row.

### zf-07a-curve-fees-zero-checks

Test-only. These proofs:
- **Z41 / Z42**, all-zero engine:
  - budget equals principal;
  - `fees.total === 0n`;
  - sell `amountOut === gross`;
  - graduation on `netQuoteTarget`;
  - no dust to any component.
- **Z13–Z19**, all-zero sheet at gross 0, 1, 10,000 and 2^64−1:
  - `total 0n`, `net = gross`;
  - `minimumGross(t) = t`;
  - a non-zero carry on a zero row is refused;
  - an empty sheet is refused;
  - zero rows keep their recipients;
  - consent is valid.

Extend the existing zero-rate fixtures (`test/fixtures/f1.synthetic.ts`) rather than duplicating them. One protected-change row per sealed package touched.

### zf-07b-ledger-e2e-zero-checks

Test-only. Z44–Z46 checks:
- a zero-fee session has no lots and no journal rows;
- a positive claim is refused;
- a proven zero is reported distinctly from unknown;
- `chargeCapacity(p, 0n)`.

`frontier-e2e` zero-rate flow: the receipt and disclosure show explicit `0` Bark fee rows with a source (never `unknown`), claims show zero, and migration balances. One protected-change row per sealed package.

### zf-10-jupiter-zero-attribution-checks

Test-only, after `prot-07`. These checks:
- an order request built in the zero-fee profile sends no `referralAccount` or `referralFee`;
- a v2 order without `feeBps` renders `unknown`;
- `feeBps: 0` renders `0 bps`.

If `prot-07` did not deliver "unknown", stop and report. The fix then becomes its own protected item; it is not done inside a test item.

### zf-05-retire-legacy-splitfee

Runs in BLOOM during the import (F7).

1. Remove `splitFee`, `FeeSplit` and `assertSplitBalances` from `fees.ts` and from the package export.
2. Keep `totalPlatformFeeBps` and its protected test "total platform fee is the sum of the three takes" (Z06). F7 retires `splitFee`, not the sum. At `765cf3f4` that test is the function's only caller; a call from a test counts as a caller. In `launch.test.ts`, edit only the shared import line to drop `splitFee` and `assertSplitBalances`.
3. Retire the protected tests "fee splitting is exact for awkward amounts" and "rounding dust is assigned to the protocol, never lost". Give each its own protected-change row.
4. In `docs/audit/protected-regions.json`, remove exactly the region entries whose selectors would now match nothing, and nothing else (C8). The gate otherwise fails with "expected one region, found 0" (`scripts/check-protected.mjs`). As read at `765cf3f4`, these are:
   - `packages/launch/src/fees.ts#splitFee`
   - `packages/launch/src/fees.ts#FeeSplit`
   - `packages/launch/src/fees.ts#assertSplitBalances`
   - `packages/launch/test/launch.test.ts#fee splitting is exact for awkward amounts`
   - `packages/launch/test/launch.test.ts#rounding dust is assigned to the protocol, never lost`

   Not removed (kept by step 2): `packages/launch/src/fees.ts#totalPlatformFeeBps` and `packages/launch/test/launch.test.ts#total platform fee is the sum of the three takes`.

   Re-list them from the file at the import head before editing. Each removal gets its own protected-change row naming the region id. The PR body records this as the C8 one-off exception to "regions are never edited".
5. Replace the `frontier-reconcile` Jupiter test's use of `splitFee` with the F3 waterfall, or delete that assertion if it only pinned the legacy split. Record which, with the reason.
6. Regenerate the export inventories as part of the import's generated-docs step. This needs the Q2 no-touch rule lifted at the import (Q2 b, revisited after #11/#12).
7. Add a new AUD-050 disposition row naming the merged PR (G1, G8).

Proof: no source imports `splitFee` from `@bark/launch`; all gates green, including `scripts/check-protected.mjs`. The separate check is zf-13.

### zf-13-splitfee-retirement-checks

Test-only, after zf-05 merges. Written by a session that did not implement zf-05. Add the checks inside existing top-level tests.

- In `packages/launch/test/launch.test.ts`: the `@bark/launch` module namespace has no `splitFee` and no `assertSplitBalances` export. The frontier-curve engine's own internal `splitFee` (Z42) is a different symbol and is not affected.
- In `packages/frontier-fees/test/waterfall.synthetic.test.ts`, waterfall parity for the cases the retired legacy tests covered (the awkward gross amounts and the gross of `101n`, with the same three rates written as a test sheet):
  - the waterfall conserves the gross exactly: the rows plus net equal the gross;
  - the total charged equals `ceil(basis × stage rate)`, and for every row the units allocated plus the returned carry equal its exact share (the invariant documented on `waterfall`, as read at `765cf3f4`);
  - the all-zero sheet gives every row `0n` and net equal to gross.

  The legacy rule (all dust to protocol) differs from the waterfall's rounding by design. Record any per-row difference from the legacy outputs in the PR body; do not assert the two are equal.
- One protected-change row per sealed package touched (`packages/launch/`, `packages/frontier-fees/`).

If a check fails, stop and report. Do not change code in this item.

## Order at a glance

```text
parallel now:     zf-01 (after C1, fold-12)   zf-02   zf-06   zf-08
then:             zf-01 + zf-02 → zf-12
protected chain:  (test-launch-02, fold-12) zf-03 → zf-04 → (prot-04) zf-09 → (test-curve-01, test-fees-01, fold-12) zf-07a → (prot-09, test-ledger-01) zf-07b → (prot-07, rpc-01c) zf-10
at the import:    zf-04 + import merged + C8 → zf-05 → (zf-07a) zf-13
deferred:         zf-11 (Q11 policy, prot-10)
```

No two items touch the same file at the same time. Every file a zf item shares, with another zf item or with another queued item, is ordered by `depends`. The queued items checked for overlap on 8 Dec 2026 were `fold-12-astra-round4` (`docs/frontier/`, `packages/launch/`), `test-ledger-01-carry-terminal-recovery` (`accounting.test.ts`) and `rpc-01c-rpc-private-endpoint` (`providers.test.ts`). T3 re-checks the queue for new overlaps when it adds these items (claim rule, 7 Dec 20:18).

Same-model review only; this is not an independent audit. Nothing in this plan clears any path for devnet signing, mainnet or real funds.
