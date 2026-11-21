# Resume checkpoint: paused 2026-11-21, round 85 next

**Written on a user pause request ("slightly more than 24 hours").** Nothing in the repository depends on this
conversation; the next session can start from this file alone.

## State at pause

| | |
| --- | --- |
| HEAD | f3dac90 |
| CI | green |
| Tests | 957 |
| Tree | clean |
| Labels | 203 of 200 (155 rug, 19 survivor, 29 unclear; 14% unclear) |
| Recon docs | 41 files under docs/recon |
| Goal | **paused** at revision 3, 85 rounds started of 200; the next round follows the counter |

## What is done

- **FIX FIRST, 4/4**: Meteora DAMM v2 and DBC decoders replacing bags; pump.fun v3 instructions, fee tiers,
  cashback, multi-hop and older curve layouts; full holder sets with no top-20 cap; README package table
  generated for all 35 packages.
- **Decoders, 13, all chain-confirmed**: pump.fun, PumpSwap, Meteora DAMM v2, Meteora DBC, Meteora DLMM,
  Raydium AMM v4, Raydium CPMM, Raydium CLMM, Raydium LaunchLab, Orca Whirlpool, Boop, Moonshot, BonkSwap.
  Five pricing rules are documented (reserves, sqrt price, active bin, virtual reserves, vault balances).
- **Alerts**: rules, engine, seen-set, Telegram/Discord/webhook payload builders with limits and escaping,
  delivery adapters for graduation and venue spread, `--channel` payload previews, CLI cases.
- **Market data**: four-venue SOL/USDC chain price command, spread alert with scheduler, stream lag/throughput
  harness (offline; no live feed by design).
- **Dataset**: 203 rule-based labels from four sources, a published confusion matrix on 174 decidable records
  (share 74.4% precision / 100% recall on promoted; owners 100% / 18.8%; union equals share), a blind
  30-record audit sheet with a separate key and an agreement tool. **Awaiting a human auditor.**
- **Evidence tooling**: `origin` walker validated end-to-end on a six-minute-old pump.fun launch (creation
  reached in six pages), program-label registry with provenance, cross-checked against decoders.

## Next round, planned work (not started)

Move the program-id cross-check from the CLI test into `@bark/integration` so it can also cover the ids held
by `@bark/bags` (Meteora DAMM v2, DBC) and `@bark/pumpswap`, not just venues and pump.fun.

1. `packages/integration/package.json`: add dependencies @bark/venues, @bark/bags, @bark/market-intel,
   @bark/pumpfun, @bark/pumpswap.
2. `packages/integration/tsconfig.json`: add the matching project references.
3. Add `packages/integration/test/program-labels.test.ts` with the full id list (venues 8, bags 2, pumpfun
   pump + fee, pumpswap 1) asserting every one resolves through `labelProgram` and that registry ids are
   unique; delete `packages/cli/test/program-labels.test.ts`.
4. Build, run the test, then the standard gate: `node scripts/index.mjs`, then `npm run check` unpiped under
   `set -e` (the index gate will regenerate the package table for the new dependencies).

## Everything still open

- **Believe**: the one named launchpad without an attributed program. Nine routes exhausted and recorded in
  docs/recon/believe-attribution.md; the cheapest remaining route is the creation signature of a token known
  to have launched on the App (not a copycat, and not a "BELIEVE" symbol token).
- **Human audit** of the 30-record sheet: a person fills humanVerdict and notes, then
  `node scripts/audit-agree.mjs` prints agreement, kappa and disagreements.
- **Different-day label batch** for a genuine regime split; the current 203 were collected in one night.
- **X/KOL ingestion**: scorer exists; reading X needs an API key or violates the terms, so it stays unbuilt.
- **Yellowstone/Helius ingestion**: harness exists; a live feed needs an operator's endpoint.
- **Boop/DBC nuance**: Boop mint addresses are constrained to first byte 0..6; sampling must draw from that
  range. Recorded in docs/recon/structured-label-capture.md.

## Resume recipe

```
cd bark-recon
git log --oneline -1 && git status --porcelain
node packages/cli/dist/src/main.js label status
node scripts/index.mjs && npm run check
```

The goal was paused at revision 3 by the pause request. A direct "Continue" is the human request that
allows re-arming it; check `get_goal` for the current revision before resuming.
