# What was found, and what was not: a per-competitor ledger

**Confidence:** inherited from each doc; this page adds no claim of its own.

The brief asks for exactly this: for every target, report what was established and what was not. The coverage
index maps competitor to docs; this page maps competitor to **evidence status**. A row with a strong found
column and an empty not-found column would be a red flag, not an achievement - every product here has at least
one thing that public sources do not answer.

| Competitor | Found (strongest evidence) | Not found | Confidence |
| --- | --- | --- | --- |
| GMGN | Feature inventory, 1% fee, CA security thresholds, agent API, 13-chain claim (docs) | Runtime, latency, sender path, label method | VERIFIED docs |
| Photon | Independent feature guide; retired per-chain WebSocket hosts in certificate history | App features, fees, execution path | VERIFIED guide / OBSERVED CT |
| Axiom | Full terminal inventory, exact 1% fee table with cashback tiers, referral 30/3/2 (docs) | Runtime latency and sender path | VERIFIED docs |
| BullX | Bundle shape, 27 certificate names (all NXDOMAIN), archived Next.js shell | Live features, fees, execution path | OBSERVED only |
| Trojan | Bot-first flow, Arena ranks, five-layer referral, 27.5% floor, 45% cashback | Swap fee, execution path, custody, commands | VERIFIED docs / OBSERVED |
| Bloom | Parked domain redirect, Telegram bot observation | Whether a product still exists | OBSERVED |
| Maestro | Docs index, 13 chains, partner and scraper APIs in certificate names | Command behaviour, fees, execution | VERIFIED docs / OBSERVED |
| BonkBot | 1% per successful swap, 13 cashback tiers, three-tier 30% referral | Execution path, custody, partner API, fee wallet | VERIFIED docs |
| Padre | Certificate decomposition (backend, candles, txn, auth), Turnkey/Jupiter/Mixpanel | Feature grid, fees, execution | OBSERVED |
| Nova | Sniper task model, multi-buy distributions, wallet management (docs) | Execution internals, fees | VERIFIED docs / INFERRED |
| Pump.fun | Program, fee program, PumpSwap, v3 instructions, cashback, 25 fee tiers, Token-2022 mints | Complete instruction coverage; server-side features | VERIFIED on chain |
| Moonshot | IDL mismatch explained; live curve account decoded with 409-byte layout | Full instruction set beyond the curve | OBSERVED / VERIFIED |
| LetsBonk | Raydium launch hosts in bundle; api-v3 answers; launch hosts alive | Its own fee, user numbers, launch routes | OBSERVED |
| bags.fm | Meteora DAMM v2 and DBC decoders, live pools, IDL-based layouts | bags-specific backend behaviour | VERIFIED IDL |
| DEX Screener | Three endpoints, 30 pairs per token, full field list, five windows | Rate limits, WebSocket payloads, fee model | VERIFIED |
| Birdeye | Compute-unit pricing, four plans, per-account rate limits | Per-endpoint multipliers, WebSocket payloads | VERIFIED docs |
| Nansen | API docs, AI agent access, label and PnL capabilities | Label method, pricing, rate limits | VERIFIED docs / INFERRED critique |
| Arkham | Public API guide and MIT SDK; REST schema public | Actual data access without a key | VERIFIED docs |
| Bubblemaps | REST API and iframe product; holder and transfer clusters | Cluster method, edge semantics, pricing | VERIFIED docs |
| Cielo | Copy-trading specification: wallet caps, filters, six exit rules, 7-day pre-flight | Execution latency, pricing, infrastructure cost | VERIFIED docs |
| Kolscan | Owned by pump.fun: bundle hosts, 413 pump strings, 403 API | Ranking method, eligibility, PnL accounting | OBSERVED |
| GoonFi (extra lead) | DEX program id from Bitquery, a second id labelled GoonFi by Orb, Token Terminal volume | Layouts, pools, fees, which id is which | OBSERVED docs |
| StonkFun (extra) | Venue Raydium LaunchLab, CPMM graduation, stock-paired launches (third-party docs); one sampled pool | Its own program, the stock leg's on-chain form, fees | OBSERVED docs |
| Believe (extra) | Venue Meteora DBC/DAMM v2, 954 mint pages, two record schemas, mobile sentiment market, platform token history | Mint/presale layer, fee wallet, backend model | OBSERVED / INFERRED |

## How to read the table

- **VERIFIED** means a first-party document, IDL or public API response was read. **OBSERVED** means a bundle,
  certificate log, archive or screenshot was examined. **INFERRED** means the conclusion is reasoning over those
  observations, and is labelled as such in the linked doc.
- The **Not found** column is not a failure list. It is the boundary of public evidence: BullX's data plane moved
  and its certificate names no longer resolve; Padre's features need a session; Believe's presale is server-side.
- No row claims a runtime session. The two hardest gaps - execution latency and label method - need credentials or
  cooperation, and the map's next steps say so.

## What this ledger deliberately excludes

Jupiter and DEX-to-aggregator infrastructure rows from the capability matrix, because they are venues and data
sources rather than the twenty-one named products; and second-hand claims about revenue that this project never
attributed on chain.
