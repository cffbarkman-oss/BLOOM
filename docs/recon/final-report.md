# Final report: what this repository reconstructs, and what it does not

> **Historical snapshot — superseded for current project status:** see the [state of the project](../state-of-the-project.md). Original observations and counts below are retained.

**Confidence:** OBSERVED (state of the repository at round 197). Every claim here has a gate or a doc behind it.

This project set out to reconstruct how twenty-one Solana trading products work and to rebuild their features in
clean-room code. It did the first completely at the documentation level and the second substantially, with the
remaining work named rather than papered over.

## 1. The brief, item by item

### FIX FIRST

| Item | Status | Evidence |
| --- | --- | --- |
| Replace the bags module with Meteora DAMM v2 and DBC | **done** | decoders from the official IDLs, live pools decoded, competitors.md corrected (docs/recon/bagsfm-meteora.md) |
| pump.fun v3, fee tiers, cashback, multi-hop, older curves | **done** | v3 discriminators, FeeConfig, 25 tiers, Token-2022 mints (docs/recon/pumpfun-v3.md) |
| Remove the top-20 holder cap, full holder sets | **done** | full scans including Token-2022 extension accounts (docs/recon/holders-full-scan.md) |
| README package table for 35+ packages | **done** | 35 packages, generated and checked by the index gate |

### REVERSE ENGINEER

- **Twenty-one of twenty-one** named products have a profile doc, enforced by a test; a companion ledger states
  what was found and what each product's evidence could not answer (docs/recon/found-and-not-found.md).
- Execution paths were reconstructed where public evidence allowed: certificate transparency for BullX, Padre,
  Maestro and Kolscan; bundles and archives where sessions were impossible; each profile says which.
- Features were documented across the matrix's twenty-one capabilities; the matrix records 58 unobservable cells
  rather than filling them with guesses.
- Data pipelines and monetisation are documented per product from first-party docs; no revenue figure is invented
  without on-chain attribution, and that attribution is listed as an open gap.

### BUILD

| Deliverable | State |
| --- | --- |
| Decoders: Raydium AMM v4/CPMM/CLMM/LaunchLab, Orca, Meteora DLMM/DAMM/DBC, Moonshot, Boop, Believe, BonkSwap | **13 chain-confirmed**, five pricing rules |
| Yellowstone/Helius ingestion with backfill | planner, merger, restart state, provider-injected loop, demo; **no transport** |
| Alert delivery: Telegram, Discord, webhooks | payloads and delivery adapters for liquidity, graduation, spread and sentiment |
| X/KOL sentiment and 200+ labelled launches | scorer, validated ingestion adapter, **282 labels** (235 decidable), a reproducible 172-of-235 matrix |
| Thin Next.js demo UI | plain HTML instead of Next, documented deviation; four views including an alerts preview |

### HARD LIMITS

Each limit and the incident that tested it: docs/recon/public-data-limits.md. No login bypass, no paywall trial,
no rate-limit rotation, no challenge solved, no leaked code, no key loaded, no mainnet transaction signed, private
repository, no secrets.

## 2. The ranked twenty-five, as of this report

The full derivation with next steps is in docs/research/bark-map.md (Final synthesis). This is the ranking
condensed, with the ledger status:

| # | Item | Ledger | Status |
| --- | --- | --- | --- |
| 1 | Indexer emitting stream envelopes | #24 | partial-code |
| 2 | HTTP server behind the API | #18 | partial-code |
| 3 | Chart renderer | #11 | partial-code |
| 4 | Launch program on chain | #3 | built (spec) |
| 5 | Order-entry surface | #10 | partial-code |
| 6 | Managed data slice, live | #2 | partial-deploy |
| 7 | Label store and sources | #13 | partial-code |
| 8 | Honeypot at signing | #19 | partial-deploy |
| 9 | Latency in production | #20 | partial-deploy |
| 10 | Detector benchmark | #25 | **partial-human** |
| 11 | Decoder layer | #1 | built |
| 12 | Execution state machine | #4 | built |
| 13 | Decaying fee schedule | #6 | built |
| 14 | Reserved supply | #7 | built |
| 15 | Referral and cashback | #12 | built |
| 16 | Milestone creator fees | #8 | built |
| 17 | Fee routes on chain | #9 | partial-code |
| 18 | Clustering and bundles | #5 | built |
| 19 | Risk factors | #23 | built |
| 20 | Signed authenticity claims | #16 | partial-code |
| 21 | Portfolio PnL | #17 | partial-deploy |
| 22 | Wallet Standard wiring | #21 | partial-code |
| 23 | Embedded wallet choice | #22 | partial-deploy |
| 24 | Graduated-token coverage | #15 | built |
| 25 | Launch discovery feed | #14 | built |

The ordering is by **what unblocks the most work next**, not by value: the top ten are integration and
measurement, and six of them are wiring something that already exists.

## 3. Gaps no competitor solves well

1. **The graduation cliff**: terminals treat migration as an action, not as continuous coverage of one asset
   across two programs.
2. **Explainable intelligence**: labels and clusters are sold without method or confidence.
3. **Authenticity as a first-class object**: safety checks cannot tell two identical tokens apart.
4. **Settlement truth**: expired, reverted and landed are not distinguished in the UIs that could be read.
5. **Auditable launch mechanics**: reserved supply is not computable by users from public state.
6. **Fee transparency**: signature, priority, rent and platform fees are not shown together before signing.

## 4. What is not done, and what would finish it

| Open item | Why | What finishes it |
| --- | --- | --- |
| 63 unscored decidable labels | the RPC refused before the window closed | `node scripts/score-queue.mjs`, then the paced scorer in a window |
| Human audit of the label rule | needs a person | one afternoon with docs/audit/labels-audit-sheet.jsonl |  
| Live stream transport | needs an operator endpoint | a provider behind the tested interface |
| Live X/KOL ingestion | needs a licensed key and retention policy | a key, a storage policy, a streaming reader |
| Execution-path gaps (BullX, Padre, Trojan, Bloom) | no session, no docs | cooperation or a public session |
| GoonFi layout, StonkFun pairing layer | need one RPC read | a transaction and a pool owner account |
| Telegram transport | not built | webhook or long polling, then the flow's replies sent |

## 5. Next steps, ordered

1. Score the 63 when the RPC allows, then regenerate the matrix with matrix-offline.mjs.
2. Get the blind audit filled and run the agreement tool.
3. Wire a stream provider and the backfill scheduler behind the documented interface.
4. Take one GoonFi transaction and one StonkFun pool owner read; both turn leads into layouts.
5. Put the server's twelve routes behind keys and limits (item 2).

## 6. The honest close

Every named competitor has a doc, every doc states its confidence, and every capability in the matrix says
whether it is documentation, observation, inference or absent. The code has 1071 unit tests, 20 system tests, 59
CLI cases and 24 gates behind it. What it does not have is a live stream, a sender, a person's audit of the label
rule, or every label scored - and those are listed here rather than implied by a green build.
