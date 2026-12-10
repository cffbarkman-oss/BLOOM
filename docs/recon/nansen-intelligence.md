# Nansen: labels as a data product, method not included

**Confidence:** VERIFIED (API documentation, fetched 2026-11-19) / OBSERVED (public page) / INFERRED (label
method critique).

## What it is

A multi-chain on-chain intelligence product that sells **data access**, not just a dashboard: its docs ship
getting started, rate limits, an endpoint overview and an **AI Agent Access** page (F48). The public page
carries Hyperliquid references and Privy integration, i.e. it is multi-chain and uses embedded wallets for its
own onboarding (F16).

## Features, in the matrix's terms

| Capability | Matrix value | What it means |
| --- | --- | --- |
| Token discovery | documented | a flow of tokens, not a scanner UI we could see |
| Wallet labels | documented | the product's core: entity labels sold as a dataset |
| PnL | documented | wallet-level profit and loss |
| Holder graph / clusters | documented | transfer-cluster views |
| Public API | documented | endpoints, rate limits, AI agent access |

## How it works, and what it does not say

The reconstruction is straightforward: index chains, resolve addresses to entities, attach labels and PnL, and
serve both a UI and an API. What is **not** published is the part that matters - the **method and confidence**
behind a label. Nansen's labels are the best-known example of a product that sells an answer without its
derivation (F59), and the map treats that as the weakness Bark can attack rather than imitate.

## Monetization

Subscription plus metered API access. Exact prices and rate limits were not captured in this session, so **no
revenue estimate is made** and no tier is asserted.

## Bark's version

| Nansen element | Bark status | Where |
| --- | --- | --- |
| Wallet clustering | **built** - union-find over funding edges plus bundle detection | @bark/market-intel |
| Entity labels | **partial** - provenance records, no curated taxonomy | @bark/labels |
| PnL | **partial** - aggregation, no full history | @bark/pnl |
| Data API | **partial** - 12 routes behind @bark/api | @bark/api |
| Label method and confidence | **the differentiator to build** | design in docs/research/bark-map.md |

Bark's opening is not more labels; it is **labels you can audit**: each one names its evidence and its
confidence, which is what F59 says no incumbent publishes.

## Evidence

- docs.nansen.ai API documentation and AI Agent Access (F48).
- Public page markers: Hyperliquid and Privy (F16).
- The label-method critique (F59) and the wallet-intelligence comparison (F16).

## What is still unknown

Label taxonomy and derivation, pricing, API rate limits, and which chains are covered beyond the observed
multi-chain markers. All need an account and documentation pages this session did not fetch.
