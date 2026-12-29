# Owner decision 29 Dec 2026: perps join the pre-launch target

This is an owner decision with the same weight as a row in [DECISIONS.md](DECISIONS.md), where the newest dated decision wins. It has its own file because open pull request #1093 also edits `DECISIONS.md`. A later item can link it from there.

Source: Charlie approved this on 29 Dec 2026. It was relayed through queue item `p1-m5-c3-perps-decision-record`. The relay had no exact quote, time or message number, so the table below is a summary and not Charlie's own words.

## Decision

| # | Decision |
| --- | --- |
| PERP1 | Perps (perpetual futures) are part of the pre-launch target. This supersedes the deferral of perps in Q14 (6 Dec 2026, row 14). |
| PERP2 | Perps are built on Hyperliquid's public API, public docs and open-source SDKs, and licences are checked first. |
| PERP3 | The build order is (1) read-only market data, (2) order preview, (3) the display of positions, margin and liquidation, and then (4) testnet order flow behind gates. |
| PERP4 | Testnet only, never mainnet, and no real funds. |
| PERP5 | Q14's other deferrals are not changed by this record. Copy trading, sniper execution and third-party wallet-following alerts stay deferred. |

"Pre-launch target" says what Bark builds and tests before launch. It does not approve live perps. Mainnet and real funds still need the outside security audit and Charlie's approval.

## Licence note

Checked on 29 Dec 2026 in each public repository, at the commit shown.

| Code | Licence | Commit | May code be copied under [ADR 0015](../../adr/0015-open-source-code-adoption.md)? |
| --- | --- | --- | --- |
| Official Python SDK, `hyperliquid-dex/hyperliquid-python-sdk` | MIT (`LICENSE.md`) | `8d8e554faf30b53be91deb69679aba4ee8cdf626` | Yes, under the ADR's conditions |
| Official Rust SDK, `hyperliquid-dex/hyperliquid-rust-sdk` | MIT (`LICENSE.md`) | `fafdbc2e3e5cc0bf1bda31dc49e2b0317bf6233c` | Yes, under the ADR's conditions |
| `@nktkas/hyperliquid`, `nktkas/hyperliquid` | MIT (`LICENSE`) | `db80d598f6e4672edc090fe69994ecec97ebc980` | Yes, under the ADR's conditions |
| npm `hyperliquid`, `nomeida/hyperliquid` | MIT, declared in `package.json` and the README only. Neither the repository nor npm version 1.7.7 has a licence file. | `eb21422ab6ae9b466bcf862f58f380e632be939f` | **Not yet.** Without a licence file, OS4 (15 Dec) says to stop and ask Charlie. |

- The check covers these commits only. Anyone who copies code reads the licence file again at the commit they pin, keeps the notice and adds the register entry.
- Installing an SDK as a package is not copying. It adds dependencies, so it needs its own scoped pull request that passes the supply-chain checks.
- The licence of the Hyperliquid docs was not checked. Use them as a factual reference, and do not copy text from them.
- The forbidden-source gate still flags its Hyperliquid marker. This record does not change that gate.

## Effects on earlier rows (newest wins)

- **Q14 (6 Dec, row 14).** Only the deferral of perps is superseded. Some files still repeat the old text, and this record does not edit them. Examples are `CHATGPT-HISTORY-DECISIONS.md` (H08), `docs/frontier/BLOCKING-QUESTIONS.md` and `docs/frontier/assumptions.json`. For perps, this record wins over them.
- **Q14 fences in code.** None of them is about perps, so this record opens none of them. Copy trading and sniping stay refused in `packages/execution/src/copy-trade.ts` and `packages/execution/src/sniper.ts`.
- **Chain order (10 Dec, Q23 A).** That row put Hyperliquid on the long-term roadmap. It is in the live context pack but not yet in this repository. This newer decision wins for perps only. The chain order stays Solana first, then Base and BNB.
- **Fees (F1, F2, C3).** Bark's fee on perps is 0. Hyperliquid lets an app add its own "builder fee" to a user's order. Under C3 that would be a Bark fee, so it stays 0 unless Charlie signs off on a change.
- **Mainnet data.** This record permits nothing on mainnet, not even reads. Public read-only mainnet data keeps its existing rules (6 Dec #4 and 7 Dec 23:15 Q8).

## Not decided

These need Charlie. None of them blocks steps 1 to 3.

1. **Testnet signing.** Which wallet signs, its cap and who funds it. The existing rules name Solana devnet, Base Sepolia and BSC testnet (9 Dec night, M6 and M7). They do not name Hyperliquid's testnet. Until this is decided, step 4 is built and tested offline, and no signed order is sent.
2. **The nomeida client.** Whether its code may be copied without a licence file. Until then, use the other three.
3. **Custody, before any mainnet plan.** A perp position needs margin held at the venue. B1 (8 Dec evening) says that Bark never uses a venue mode that takes custody of a user's funds. Charlie decides how the two fit.
4. **Legal, before anything is public.** The legal question pack of 9 Dec asks nothing about offering perps or about Hyperliquid's API terms. B9 (8 Dec evening) requires legal answers before the private alpha and anything later.
