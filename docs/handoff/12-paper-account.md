# 12 — Paper account

**Result: DONE — code written and tests passing (state 2 of 4).**
Independent review and production readiness are not claimed.

Date: 2026-12-03. Prompt reference baseline: `23e37ada`, 1,071
passing tests. Actual starting HEAD: `ffd1ca4` (runner commit of
prompt 11), 45 workspace packages, on branch
`build/recon-goal-loop-2026-12`. The branch is unchanged. No staging,
commit, branch creation/switch or push attempted; the runner owns those
operations.

## Numbered steps completed in order

1. **Scaffold and reuse.** Created MIT `@bark/paper` following the
   launch manifest/compiler pattern. Root build/clean/test/typecheck,
   offline workspace installation, lockfile and generated index wired.
   All named prerequisite packages existed; inspected the actual
   exports rather than assuming the described functions existed.
2. **Types and mode separation.** Added paper account/order/fill/
   performance records, separate namespaced IDs, fictional quote asset,
   tagged observations and canonical seed/model disclosure. Reused
   project paper mode and creator vocabulary, orderentry quote reference
   and execution order/quantity/status field types only. No wallet or
   live order/settlement shape is imported as a runtime dependency.
   Compile-negative assertions cover live, demo and event accounts,
   generic project fills/orders and execution orders/swaps. In step 8
   extended them to the actual public methods.
3. **Ledger.** Local append-only in-memory paper receipt log; configured
   PREFERRED $10,000 (1,000,000 fictional USD cents), explicit bigint
   balances and separate paper account/order/fill/receipt IDs. One
   account per creator per ledger instance; refill is denied. Reset
   appends a retirement receipt and creates a fresh account ID and
   allocation, leaving old receipts, balances, orders and fills
   readable. No overwrite or carryover. Full supplied reference fill
   recording is bound to its order/account, quantity, side and quote
   reference; reject duplicates, invalid model/mode, backdating,
   insufficient fictional funds/holdings and retired mutations.
   Detached read/write results; no real fund or price authority.
4. **Simulator.** `FillSimulator`, deterministic `ReferenceSimulator`
   copies the supplied strictly positive all-in quote amount for the
   exact base quantity (equal on buys and sells, never better).
   Explicit seed selects a fixed synthetic delay `100 + seed % 101` ms;
   timestamp from max(order, quote) time plus delay. No extra impact
   beyond quote, waiting, network, fee calculation or repricing.
   Unknown/unavailable quote gives distinct typed rejection, mismatched
   or malformed quote rejected. `CalibrationSource` metadata port and
   fail-closed `CalibratedSimulator` throw
   `NotImplementedError("TODO(frontier)")`; Q09 TODO test.
5. **Performance.** Injected existing `@bark/pnl.portfolio` for FIFO,
   with internal paper-to-pnl adapter preserving millisecond chronology
   and append-order ties. Strip wallet/mint fields from reports.
   Lifetime FIFO totals distinguished from reporting-period total-equity
   PnL; missing/oversold histories and partial unvalued aggregates
   unknown/unavailable, not zero. For supplied simulated equity and
   complete signed external-flow amounts, calculate paper reference
   flow-neutral PnL and primary non-annualized exact rational TWR from
   supplied pre/post-flow observations. No inferred marks. Tests include
   mid-period deposit (21% compounded TWR), withdrawals and two signed
   allocation changes; external flows are reporting facts, never ledger
   refill operations. Actual upstream exports **do not provide WAC,
   round trips, TWR or XIRR**. TWR is a local non-authoritative reference
   over supplied valuations; the missing WAC, round-trip and XIRR
   metrics are explicitly unavailable, with local
   `PaperExtendedAnalytics` TODO contract and pending test. XIRR is
   shown separately, not substituted with TWR. No solver or new cost
   basis model; existing FIFO lot-level rounding inherited unchanged.
6. **Ranks.** Config loads rookie/bronze/silver/gold/platinum/diamond
   provisional display labels; methods and thresholds explicitly
   unknown (Q03). The existing rewards package supplies tier-name type
   vocabulary, not a Bark paper rank table. No invented live or paper
   qualifying threshold, no ranking policy activation. All paper
   volumes expressly ineligible for live rewards, cashback, referral
   income. `Leaderboard` / `UnassignedLeaderboard` return disclosed
   empty, explicitly unassigned rows. `PaperPublicRules` is a
   read-only TODO port; no competition/public reward/payout logic.
7. **Disclosure.** Accounts, orders, fills, reference rejections,
   receipts/balance snapshots, refill denials, performance (including
   missing observations), rank and empty leaderboard results carry
   paper mode and canonical simulated-results disclosure: reference-naive
   model, fixed latency and delay, quote-only impact, seed and
   not-verified statement. Integration test from quote to fill receipt,
   balance, performance, rank, reset and denials verifies disclosure
   throughout. Ledger verifies the minimum model delay of supplied fills
   but does not attest the price or exact quote arrival time.
8. **Tests and documentation.** Synthetic marked fixtures; runtime and
   compile-time tests for all requested cases, including actual API
   mode rejection, deterministic buy/sell reference fills, unknown
   quote, allocation and no-refill, append-only reset, flow-neutral PnL,
   incomplete input, rank exclusion and empty/rejected disclosure.
   Added `docs/paper.md` with API usage, units, limits, model assumptions,
   and explicit frontier decisions. Regenerated package index/counts.

## Verification

Actual checkout baseline gates all passed before coding. After **each**
numbered step ran `npm run build && npm test` and fixed errors before
moving on. Registered counts include pending TODOs, not passing
assertions.

| Gate | Build | Registered | Pass | Fail | TODO |
| --- | --- | ---: | ---: | ---: | ---: |
| Actual baseline | PASS | 1,452 | 1,420 | 0 | 32 |
| Step 1 | PASS | 1,453 | 1,421 | 0 | 32 |
| Step 2 | PASS | 1,454 | 1,422 | 0 | 32 |
| Step 3 | PASS | 1,461 | 1,429 | 0 | 32 |
| Step 4 | PASS | 1,467 | 1,434 | 0 | 33 |
| Step 5 | PASS | 1,475 | 1,441 | 0 | 34 |
| Step 6 | PASS | 1,480 | 1,444 | 0 | 36 |
| Step 7 | PASS | 1,481 | 1,445 | 0 | 36 |
| Step 8 | PASS | 1,481 | 1,445 | 0 | 36 |
| Final | PASS | 1,481 | 1,445 | 0 | 36 |

| Command | Actual checkout baseline | Final |
| --- | --- | --- |
| `npm run build` | PASS, 45 package projects | PASS, 46 package projects |
| `npm test` | 1,452 registered / 1,420 pass / 32 TODO | 1,481 registered / 1,445 pass / 36 TODO |
| `npm run test:system` | 21/21 pass | 21/21 pass |
| `node scripts/e2e.mjs` | 18/18 offline steps | 18/18 offline steps |
| `npm run typecheck` | PASS, 45 referenced projects | PASS, 46 referenced projects |

25 new passing tests and four new TODO tests; no existing tests removed
or rewritten. Zero failures, cancellations or skips at the final gates.
`npm install --offline --no-audit --no-fund` passed at scaffold. Generated
index refreshed with `node scripts/index.mjs` (twice when counts changed);
final index check and `git diff --check` passed. All verification offline,
local and simulation-only; no external or production validation.

Resolved single-retry step errors: step 2's explanatory comment was
mistaken for a compiler suppression directive; step 6 shell edit used
an unavailable `python` alias, replaced the config directly; step 7
fixture default inferred a bigint literal type, annotated bigint.
Each affected gate passed on retry; no failure condition persisted
three attempts. Full gate logs in `/tmp/bark-paper-gates/` (step 3:
`/tmp/paper-step3-{build,test}.log`), not part of deliverable.

## Licence and reuse choices

Bounded pre-code check of workspace inventory, exported contracts and
MIT manifests/root notice (< ten minutes). Existing workspace packages
cover the reusable pieces; no external library download or code copying
was warranted. Root MIT licence (Copyright 2026 Bark) retained.

- `@bark/launch`: MIT package scaffold pattern.
- `@bark/project`: MIT paper-mode and project order/creator types.
  Deliberately omit any wallet association from paper account records.
- `@bark/orderentry` and `@bark/execution`: MIT type-only order/quote/
  swap/settlement vocabulary. No live/signing entry, reconciliation or
  execution runtime imports.
- `@bark/pnl`: MIT existing FIFO `portfolio` implementation injected
  via typed port; docs and source confirm FIFO only, not WAC,
  round trips, TWR or XIRR. Missing APIs use explicitly unavailable
  outputs and a local TODO interface instead of rewriting the dependency
  or adding financial calculators.
- `@bark/rewards`: MIT `CashbackTier.name` type only; live volume and
  rebate data never used. Config's provisional names are display data,
  not copied competitor reward/qualification thresholds.

Only existing dev workspace references and Node stdlib;
**no new runtime dependencies**, external source copying, restricted
licence code or licence changes. All new data fixtures have
`synthetic: true` and `.synthetic.` filenames.

## Open TODOs and conservative choices

| Question | Remaining work |
| --- | --- |
| Q03 | Owner decision on paper rank qualification metric/unit/method and numeric thresholds. Unknown thresholds in config, no inferred zero or live reward table; no rank assigned. |
| Q09 / TODO(frontier) | Size, quality and representativeness of real-fill history; calibration source/coverage, validation and uncertainty model. Interface and fail-closed calibrated simulator with TODO test, no data collector or calibrated fills. Reference latency is deliberately synthetic, not an empirical distribution. |
| Unassigned (owner decision) | Public paper competition, paper reward and leaderboard policy. Read-only `PaperPublicRules` TODO; `Leaderboard` returns an explicitly unassigned empty list, no leagues, tournaments, prizes or payout mechanisms. |
| Upstream analytics gap (no assigned question number) | WAC, round trips and XIRR absent from `@bark/pnl`; `PaperExtendedAnalytics` placeholder plus TODO test, displayed unavailable. No changes to pnl; preserve its current FIFO limitations. TWR covers only supplied exactly bounded paper equity observations. |
| Q08 | Durable append persistence, retention, multi-process/host identity and authorization, account binding and completeness attestation. Scope is closed-world in-memory synthetic records, not proof of account identity or market execution. Orders have no reserves, partial-fill or pending lifecycle; rejected simulations do not mutate ledger automatically. |

Paper is a separate mode and has no authority, redeemability or custody.
No live accounts, rewards payouts, execution, wallets, signing, UI,
on-chain calls, real private keys or seed phrases, secrets, mainnet
activity, authoritative fee/claim/curve/fill/settlement/reconciliation,
liquidity/migration, anti-snipe or MEV are introduced. The only fill
model copies supplied quote amounts with fixed simulated timestamp;
all reference analytics are simulated, not verified performance.

## Files changed

- Root workspace wiring: `package.json`, `package-lock.json`, `tsconfig.json`.
- New `config/paper.json`.
- New `packages/paper/{package.json,tsconfig.json}`.
- New `packages/paper/src/{index,types,validation,config,ledger,simulator,performance,rank}.ts`.
- New `packages/paper/test/{scaffold,modes,ledger,simulator,performance,rank,disclosure}.test.ts`.
- New `packages/paper/test/fixtures/{ledger,simulator,performance,rank}.synthetic.ts`.
- New `docs/paper.md` and this handoff.
- Generated docs/count updates: `README.md`, `docs/package-index.md`,
  `docs/architecture.md`, `docs/research/bark-map.md`,
  `docs/state-of-the-project.md` (also pass/TODO counts).
- No existing package implementation changed.

## STOP notes and runner handoff

No STOP condition. All eight sequential build/test gates and final five
verification commands passed. The unavailable upstream analytics and
undecided policy/data gaps are handled with the requested local interfaces
and explicit TODOs rather than unsafe or invented implementations. No
scope exception or further user input needed. Current branch retained;
no Git write attempted. The runner may commit the working tree.
