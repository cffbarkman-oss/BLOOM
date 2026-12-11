# Competitor coverage index

Every one of the twenty-one named competitors has a reconstruction doc. This index is the map, and a test
(`packages/integration/test/recon-docs.test.ts`) enforces both halves of the claim: a doc exists for each target
and at least one of its docs states an explicit **Confidence** line. A missing doc or an unlabelled one fails CI.

| Competitor | Doc(s) | Strongest evidence |
| --- | --- | --- |
| GMGN | gmgn-terminal.md | docs.gmgn.ai feature, fee and security pages (F36, F52) |
| Photon | photon-features-independent-guide.md | independent guide plus certificate history (F23, F69) |
| Axiom | axiom-execution-settings.md, axiom-cashback-referral.md | docs.axiom.trade pages (F35) |
| BullX | bullx-terminal.md | bundle, 27 certificate names, archive (F23, F69, F71) |
| Trojan | trojan-telegram.md | homepage, referral docs (F06, F28, F30) |
| Bloom | bloom-telegram-bot.md | parked domain plus Telegram bot observation (F23, F73) |
| Maestro | maestro-copytrade.md | docs index, 13 chains (F72) |
| BonkBot | bonkbot-telegram.md | fee, cashback and referral docs (F28, F29, F30) |
| Padre | padre-terminals.md | certificate decomposition and bundle providers (F23, F69) |
| Nova | nova-sniper-multibuy.md | terminal-class observation, nova.bot did not resolve (F07) |
| Pump.fun | pumpfun-v3.md | IDL and v3 instructions, chain-confirmed |
| Moonshot | moonshot-idl-mismatch.md | IDL mismatch and live curve decode |
| LetsBonk | letsbonk-raydium.md | bundle hosts and Raydium responses (F21) |
| bags.fm | bagsfm-meteora.md | Meteora DAMM v2 and DBC IDLs, live pools |
| DEX Screener | dex-screener-data.md | three endpoints and full field list (F48, F75) |
| Birdeye | birdeye-data-api.md | pricing and rate-limit pages (F49) |
| Nansen | nansen-intelligence.md | API docs and AI agent access (F48) |
| Arkham | arkham-intel-api.md | public API guide and MIT SDK (F51) |
| Bubblemaps | bubblemaps-holdergraph.md | API and iframe description (F17) |
| Cielo | cielo-copytrading.md | copy-trading specification (F48) |
| Kolscan | kolscan-wallet-intel.md | bundle hosts and 413 pump strings (F20) |

A companion page, [found-and-not-found.md](found-and-not-found.md), maps each competitor to the evidence it
yielded and the questions it did not answer.

## Beyond the twenty-one

Two targets were found outside the brief's list and have profiles of their own: **Believe** (venue Meteora
DBC/DAMM v2; docs under believe-*.md) and **StonkFun** ([stonkfun-launchpad.md](stonkfun-launchpad.md), a Raydium
LaunchLab front end with stock-paired launches, found in a pool feed). The build and method pages sit alongside
them: [pool-feed-sampling.md](pool-feed-sampling.md), [kol-sentiment-ingestion.md](kol-sentiment-ingestion.md),
[stream-benchmark.md](stream-benchmark.md) and [public-data-limits.md](public-data-limits.md).

The closing document is [final-report.md](final-report.md): the brief by section, the ranked twenty-five with
ledger statuses, the gaps no competitor solves well, and every open item with what would finish it.

## What the index does not claim

A doc is not a decoded product. Several of these profiles rest on documentation and certificate names rather
than a session - BullX, Padre, Trojan and Bloom in particular - and each says so at the top. The coverage
test checks that a doc exists and is labelled; it cannot check that the evidence is strong, which is why every
file carries a confidence line instead of a single repository-wide claim.
