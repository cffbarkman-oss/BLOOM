# Padre: a service decomposition recovered from certificates

**Confidence:** OBSERVED (certificate names, DNS, HTTP fingerprints, bundle strings) / INFERRED (feature set).
No session was obtained; the application itself was never opened.

## What is known

Padre serves **sub-2KB shells** - a fully client-rendered app whose code loads dynamically (F07) - behind an
anti-bot edge. Its **llms.txt is a decoy**: docs.padre.gg returns 200 with 21 KB of content that is an error
page referencing a Vite bundle and a vite-proxy-backend-api path (F48). A 200 with the right size and no
content is worse than a 404, because it looks like a source.

The bundle names **Turnkey**, **Jupiter** and **Mixpanel**, with a proxy host on Google Cloud Run (F23), so
the stack is: embedded-wallet signing, Jupiter routing, product analytics.

## The certificate sweep

Certificate transparency returned **31 names**, and the ones that resolve fingerprint as **distinct services**
(F69):

| Host | Response shape | Reading |
| --- | --- | --- |
| backend | Express-style 404 | a Node API |
| candles, candles2 | nginx 404 | a separate chart-data service |
| txn-service | 9-byte not found | transaction construction |
| auth | Firebase Hosting site-not-found | authentication |
| backend1-3, backend2137 | Cloudflare | a numbered backend pool |
| alpha-v2, dd | - | unknown |

That is a **service decomposition** - charts, transactions, auth and a backend pool as separate services -
recovered without touching the application.

## What it does, inferred

A Solana terminal with a dense table UI, Turnkey onboarding, Jupiter execution and its own indexed backend.
The decomposition implies the data plane is **their own**, not a single vendor: charts and transactions are
separate services, which is what a product needs when chart history and transaction construction scale
differently.

## Bark's version

| Padre element | Bark status |
| --- | --- |
| Embedded-wallet onboarding | **deliberately not built** (no custody) |
| Jupiter routing | **built** - @bark/venues jupiter |
| Separate chart/tx services | **single process**, @bark/server; separation is deployment, not code |
| Analytics | not built |

## Evidence

- Sub-2KB shells and client rendering (F07).
- The decoy llms.txt (F48).
- Bundle providers: Turnkey, Jupiter, Mixpanel, Cloud Run proxy (F23).
- 31 certificate names and their fingerprints (F69).

## What is still unknown

The feature grid, fees, execution path, latency and whether the numbered backends are regional or sharded.
Without a session, a matrix column would be a row of question marks.
