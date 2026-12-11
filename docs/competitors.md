# Competitive landscape: what other terminals run on

Observed **2026-11-08** from this workspace. Same rule as everywhere else in this repo: only what
was actually seen, with the refusal recorded when a service said no.

Useful for Bark for one reason: it separates "what a competitor's marketing page claims" from
"what their stack actually is". The second one tells you where the defensible ground is.

---

## Summary

| Target | Reachable | Auth | What it actually is |
| --- | --- | --- | --- |
| pump.fun | API gated (403) | yes | curve program + router + fee program, fully decodable on chain |
| Axiom | no (403) | yes | unknown; no surface observed |
| fomo.family | data API 401 | yes | EVM-first multi-chain consumer app, not a Solana terminal |
| bags.fm | yes | yes | own Solana swap programs (two generations) + Express API + SIWS auth |
| Moonshot | yes | ? | SPA shell inspected; app chunks lazy-loaded |
| Jupiter | yes | no key | routing + token data |
| DexScreener | yes | no key | per-pair market data |
| Believe | web dead (000); archive + App Store | yes | Next.js + Supabase + Turnkey client; tokens on Meteora DBC/DAMM v2; mobile sentiment market (added 2026-11-23) |

---

## bags.fm

**Positioning** (their own page title): "launch a coin, get paid on every trade".

That is a creator-revenue launchpad, which is the closest thing in this market to the model Bark
is building. Worth understanding properly.

### Frontend

Next.js app served from bags.fm, 79 chunks / 6.9 MB of JavaScript downloaded and searched.

### API

- Host: **api2.bags.fm**, base path **/api/v1**.
- It is an Express service, not a Cloudflare challenge: unknown routes return an HTML
  "Cannot GET /api/v1/..." page rather than a managed challenge. That means the host is
  reachable; only specific routes are unknown to us.
- Endpoints observed in the bundle, all session-scoped:
  /api/v1/users/me, /api/v1/sessions, /api/v1/wallets/revoke, /api/v1/telegram/{link,unlink,authenticate},
  /api/v1/siws/{init,authenticate,link,unlink}, /api/v1/siwe/{init,authenticate,link,link_smart_wallet},
  /api/v1/recovery/oauth/{init,init_icloud,authenticate}.

### Auth

Sign-In With Solana (SIWS) and Sign-In With Ethereum (SIWE), plus Telegram linking and iCloud
recovery. Wallet infrastructure is Privy; fiat on-ramp is MoonPay.

Bark should note the SIWS pattern: signing a message with the wallet is a cleaner first-class
identity than email/OTP, and it is what an on-chain-native user expects.

### Chains

Solana is primary, but the bundle also references Hyperliquid EVM, Arbitrum, and "Gunz" chain
RPCs. This is a multi-chain product, not a Solana one.

### On-chain

Four program-like addresses were extracted from the bundle; two are executable, and both are
**Meteora** programs, not bags-owned ones:

| Address | Program | IDL | Instruction seen | Discriminator |
| --- | --- | --- | --- | --- |
| cpamdpZCGKUy5JxQXB4dcpGPiikHawvSWAd6mEn1sGG | Meteora DAMM v2 (cp_amm 0.2.5) | idls/damm_v2.json | swap | f8c69e91e17587c8 |
| dbcij3LWUppWqq96dh6gJWwBifmcGfLSB5D4DuSMaqN | Meteora Dynamic Bonding Curve (0.1.6) | scripts/idl/release_0.1.6.json | swap2 | 414b3f4ceb5b5b88 |
| FhVo3mqL8PW5pH5U2CN4XE33DokiyZnUwuGpH2hmHLuM | system-owned, 68.8 SOL | - | fee/vault account | - |
| HLnpSz9h2S4hiLQ43rnSD9XkcUThA7B8hQMKmDaiTLcC | system-owned, 179.8 SOL | - | fee/vault account | - |

**Correction.** An earlier version of this page called these "bags Swap" and "bags Swap2" and
concluded they were two generations of a bags-owned AMM whose layouts were unknown. That was wrong
twice: the programs are Meteora's, and both publish IDLs, so the layouts are public. bags.fm is a
front end plus launchpad on top of Meteora DAMM v2 and Dynamic Bonding Curve.

The two programs share the swap discriminator (f8c69e91e17587c8), which is Anchor's global:swap. A
swap instruction therefore cannot be attributed to a program from its data alone - the program id in
the message decides. swap2 (414b3f4ceb5b5b88) exists only in the DBC IDL.

### Instruction shapes

| Program | Args after the 8-byte discriminator | Notes |
| --- | --- | --- |
| DAMM v2 swap | (amountIn, minOut) as two u64 LE, then optional trailing byte | 24 or 25 bytes observed |
| DBC swap2 | (amountIn, minOut) as two u64 LE, then one byte | 25 bytes observed |

Verified against live swaps: the first u64 equals the amount that left the user's account, and the
second is a bound the output satisfied. Account counts differ (14 vs 15), and DBC's IDL defines
Anchor events (Evt*) although the sampled transactions carried only instruction logs.

### Account layouts, from the IDLs

`@bark/bags` now decodes both state accounts at offsets computed by walking the IDL's field order:

| Account | Size | Fields decoded |
| --- | --- | --- |
| DAMM v2 Pool | 1,112 bytes | tokenA/B mints and vaults, liquidity (u128), sqrt price, creator, token amounts, layout version |
| DBC VirtualPool | 424 bytes | config, creator, base mint and both vaults, reserves, sqrt price, is_migrated, migration progress, creator fees |

Discriminators: Pool f19a6d0411b16dbc, VirtualPool d5e005d16245775c. A wrong discriminator is
refused rather than decoded as another account type.

---

## Moonshot

**Positioning** (their page title): "Buy & Sell Memecoins, Stocks & Leverage".

That is notable on its own: tokenized equities plus leverage, which is exactly the kind of
expansion Bark's vision mentions as subject to separate regulatory evaluation. Someone is already
selling it.

The page is a Vite/Rolldown SPA. The shell and its eagerly-loaded chunks were inspected, then the
seven chunks they reference were fetched and searched (a second level of static references, which
is as far as a static scan can follow a rolldown build):

- no API host or REST path appears in them
- the only backend-shaped string is a storage path: /v1/storage/buckets/
- the rest is analytics, asset CDNs and app-store links

So the trading surface is either served from a different origin entirely or resolved at runtime.
No API claims are made here - the honest summary is "marketing shell inspected, app interior not
reachable statically".

---

## pump.fun

Covered in depth in [pumpfun.md](pumpfun.md). For this document the relevant fact is the contrast:
their hosted API is gated behind a managed challenge, yet the entire protocol is publicly
decodable on chain and now also documented by their own MIT-licensed SDK.

A competitor can be closed at the edge and fully open underneath at the same time.

---

## Axiom and fomo

- **Axiom**: HTTP 403 on every request, no API surface observed. Recorded as unknown rather than
  guessed.
- **fomo.family**: marketing and app bundles are public; every data route on
  evm-data.prod-edge.fomo.family returns 401 no_auth_header, including /health. Also multi-chain
  (Base, Monad, Robinhood Chain, Arc), so not a direct Solana competitor.

---

## What this means for Bark

Three observations worth acting on:

1. **The moat is not the launch mechanism.** bags.fm already sells "get paid on every trade",
   pump.fun already has curves, and both are two years into iterating. A launchpad that only
   matches them competes on execution quality alone. The integrated terminal is the differentiator
   the vision already identifies - and nothing in this landscape does discovery, investigation,
   and action in one place well.

2. **On-chain transparency is a feature, not a given.** pump.fun emits events and publishes an
   SDK; bags does not emit events at all. When Bark says "this is verifiable", the verification
   path should be written down per integration, the way this repo does it.

3. **Wallet-native identity is table stakes.** SIWS is already how bags onboards. Bark's account
   model should start there rather than bolting it on later.

---

## Method notes

- Bundles were fetched over plain HTTP and searched statically. No auth was bypassed, no session
  was forged, and no challenge was solved.
- Program IDs came from string literals in the bundle, then were verified on chain: executable
  flag, owner, and the instruction name the program logs when invoked.
- Fee/vault accounts are identified by "system-owned with a large balance", which is evidence, not
  proof of role.
---

## Believe (added 2026-11-23)

**What it is:** a **sentiment market on people**, not only a launchpad. The iOS app (B24, Inc., released
2024-12-12, Finance + Social Networking) shows person pages with Believers/Doubters counts and a BELIEF gauge,
a Buy Belief sheet priced in USD per share, and a position view with a belief-history chart. The on-chain token
is the leg that carries the position.

**Stack, observed:** the client never talks to a Solana RPC; signing is delegated to Turnkey; records are served
by a Supabase-backed API; the venue is **Meteora DBC** for the curve and **DAMM v2 or DLMM** after it, both
already decoded in this repo. The coin record exposes status IN_PRESALE, verificationStatus, coinHealth,
blockCreatorFees, vanityId and schema version 4.

**What is still unknown:** who signs mint creation, the presale mechanics, the fee wallet and revenue split,
and the backend data model. Every route to those is server-side; no API was ever archived.

**Evidence:** docs/recon/believe-attribution.md, believe-architecture.md, believe-market-visibility.md,
believe-platform-token.md and believe-mobile.md, with evidence JSON under docs/evidence.
