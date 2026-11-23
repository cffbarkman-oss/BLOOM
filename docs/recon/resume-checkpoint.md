# Resume checkpoint: current state

**Last updated 2026-11-23, round 107.** Nothing depends on a conversation; this file plus the repo is the
state.

## State

| | |
| --- | --- |
| HEAD | see `git log -1`; the checkpoint commit is the tip |
| CI | green on every pushed commit |
| Tests | 982 |
| Labels | **258** - 191 rug, 22 survivor, 45 unclear (17% unclear; 213 decidable) |
| Market days | **two** (the first batch and a second batch 55 hours later) |
| Decay | run at the 42.9-hour horizon; **7 relabelled to rug**, 6 kept 78.8-207.1% and stayed unclear |
| Recon docs | 44 files under docs/recon |
| Goal | active, round 90 of 200 |
| Solana RPC | **unreachable from this environment** since 2026-11-23 (docs/recon/environment-rpc-block.md) |

## Done

- FIX FIRST 4/4: Meteora DAMM v2 and DBC decoders; pump.fun v3, fee tiers, cashback, multi-hop, older
  curves; uncapped holder sets; generated package table for 35 packages.
- 13 chain-confirmed decoders and five documented pricing rules.
- Alerts: rules, engine, payload builders with platform limits, graduation and spread adapters, CLI previews.
- Four-venue SOL/USDC chain price command, spread alert with scheduler, offline stream lag/throughput harness.
- 228 rule-based labels, a dated confusion-matrix snapshot, a decay pass at its horizon, a blind 30-record
  audit sheet with agreement tooling.
- `origin` walker validated on a live creation; program-label registry with provenance, cross-checked in
  integration against 14 decoder ids.

## Open, and why

- **RPC is intermittent**: the scorer completed 72 of 191 mints, then the public endpoint returned 000 to both
  curl and node. No endpoint rotation, no TLS change, no retry loop; failures are cached for retry. A census
  needs an operator-supplied endpoint or a slow schedule.
- **Believe's venue is resolved**: Meteora DBC (curve), then DAMM v2/DLMM, proven by GeckoTerminal pools;
  954 mint pages are catalogued. The remaining gap is the presale/mint layer, which the archived client shows
  is server-side.
- **Human audit** of the 30-record sheet is pending; the protocol is in docs/recon/label-audit-protocol.md.
- **Uniform sampler** failed with fetch failed on the last batch (same RPC block); the new batch is
  promoted-only.
- **X ingestion** needs an API key or violates terms; the scorer exists without ingestion.

## Next steps, in order

1. When RPC returns: `node scripts/score-signals.mjs --new-limit 60` repeatedly until coverage is complete,
   then replace the dated matrix in docs/recon/benchmark-200.md with the current one.
2. Re-run `node scripts/sample-launchpads.mjs` to balance the promoted-only batch.
3. Watch for a Believe token whose creation signature can be walked (not a copycat symbol).
4. A person fills docs/audit/labels-audit-sheet.jsonl, then `node scripts/audit-agree.mjs`.

## Verify before working

```
git log --oneline -1 && git status --porcelain
node packages/cli/dist/src/main.js label status
node scripts/index.mjs && npm run check
curl -s -m 8 -o /dev/null -w '%{http_code}' -H 'content-type: application/json' \
  -d '{"jsonrpc":"2.0","id":1,"method":"getHealth"}' https://api.mainnet-beta.solana.com
```