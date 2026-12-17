# EVM provider values for tax, owner and pool: display rules per venue (spec)

- **Status:** proposed spec, docs only. It builds nothing. Queue item `spec-evm-provider-tax-states`, written 17 Dec 2026 on `main` at `2d08d8ce`.
- **Review:** same-model review only. This is not an audit. Nothing here is cleared for EVM signing, mainnet sends or real funds.
- **Scope:** how Bark shows third-party provider values (GoPlus first) for buy, sell and transfer tax, token owner and pool listings, on the Base and BNB venues Bark tracks. It extends the risk-state spec [SPEC.md](SPEC.md) (cited as RS) to EVM tokens. RS stays unchanged. Where RS names Solana slots, this spec uses EVM blocks as the read adapters define them (RA §5.1).
- **Fees:** this spec changes no fee amount, rate or split (7 Dec 17:22 H17; 8 Dec F-all). Bark's own fee on these routes is 0 bps (picks F1, C3). It only says how a venue's tax or fee, read by Bark or reported by a provider, is shown.
- **Code that follows:** the GoPlus EVM reader proposed as `venues-04-goplus-evm-fields` (TC §4) and the venue read adapters of RA. §6 lists what that code must prove.

## 0. Sources and tags

| Tag | Source | Status |
| --- | --- | --- |
| OC | Queue report `res-evm-goplus-tax-onchain-check` (bark-queue `reports/2026-12-09/`, not in git), findings F1 to F6. Base reads at block 68,256,269 (`latest − 5`) and 68,258,952; 12 observed sells; verified Clanker v5 source via Etherscan v2 | Research, same-model; its "unverified" marks carry over |
| TC | Queue report `res-evm-goplus-tax-conduct` (bark-queue `reports/2026-12-15/`, not in git), findings G1 to G8 and C1 to C3. Finalized pins: BNB block 139,419,999 (`0x2e5075e2…1c0c43a3`), Base block 70,578,246 (`0x654ebe2c…cb50a2a`). GoPlus fetched 03:56 to 04:06 UTC | Research, same-model; same |
| RS | [SPEC.md](SPEC.md): states and reason codes (§1.1, §1.2), S-2 (`:47`), S-7 and S-8 (`:83-84`), S-10 (`:86`), S-11, S-17, the cost-line row (`:126`) | Merged spec |
| FD | [EVM fee disclosure](../evm-fee-disclosure/README.md): rule 1 (states), U1 to U4 (§3.1, U4 at `:83`), CK1 to CK5 (§3.2), FO1, FO4 (`:112`) and FO7 (§3.3), PV1 to PV3 (§3.4), §3.7 (Zora, Flaunch, Virtuals have no read path), §5 Virtuals figure (`:223`) | Merged spec |
| RA | [EVM read adapters](../../../venues/evm-read-adapters.md): §4 (units), §5.1 (`BlockRef`, one block per observation), §6.3 Clanker v5, §6.4 Four.meme, §6.5 PancakeSwap v2, §7.2 rule 3 (every expected component listed, a token's transfer tax is observed 0 only with a recorded read) | Merged spec |
| AW | [EVM authority watch](../../../venues/evm-authority-watch.md): §3.1 and the `terms` row (`:1253`: a `research-only` host keeps a venue `unknown` / `no-baseline` on every user-facing surface), §6.4 (Virtuals facts, K2), §8.1 (Four.meme), §8.4 (Virtuals) | Merged spec |
| CHN | [Chain identity](../multichain/CHAIN-IDENTITY.md): AD-1 (an EVM address is lowercased before use as a key) | Merged spec |

Owner decisions used (`docs/bark/context/DECISIONS.md`; the newest dated row wins):

| Tag | Decision |
| --- | --- |
| F5, F4 B, F3, F2 | 8 Dec 19:10: an unreported venue fee shows "unknown", never 0 bps (F5); missing protection never reads as safety (F4 B); 0 is a valid fee (F3); venue, LP and network fees are disclosed, never zeroed (F2). |
| C3 | 9 Dec morning: any Bark share of a venue, creator or partner fee is a Bark fee, 0 by default. |
| M2 | 9 Dec night: Bark's own slot-stamped read is primary; GoPlus, RugCheck and Jupiter show as labelled second sources. This spec applies the same pattern to EVM blocks. |
| M3 | 9 Dec night: a provider flag shows as a labelled provider warning with its observation time, never as a Bark verdict. |
| M8, 7 Dec Q8 | M8 (9 Dec night): venues with no testnet are read-only on mainnet now. 7 Dec 23:15 Q8: mainnet reads need the explicit `BARK_MAINNET_READ` opt-in. |
| M9, B9 | 9 Dec night M9: free keyless sources with unclear commercial terms, GoPlus named among them, are for internal research and qualification only, with nothing shown to users, until legal confirms each before private alpha (B9, 8 Dec evening). |
| D1 | 9 Dec evening: after a detected upgrade, read-only data resumes with the banner "upgraded at <time>, under review"; an authority change pauses read-only coverage too. |
| P8, C1, K3 | Four.meme and OpenFour stay read-only; trading only behind the pinned disclosure, the watcher and the net-receipt preview. |
| Money 4 (A) of 10 Dec | Virtuals gets read-only coverage with a labelled single-key disclosure and no trading route (as recorded in AW `:91`). |

## 1. Why this spec exists

Every finding below is from a read at a recorded block. Frequency × severity follows the owner's triage rule.

| Finding | What GoPlus returned against the chain | Score |
| --- | --- | --- |
| OC F1, TC G3 | Clanker v5: `sell_tax "0"` on 36 of 36 tokens (Base 25 sampled plus 4 trending; BNB 7) whose pool hook charges 1% to 10% per side. Wrong on every one. | 80 |
| OC F2 | GoPlus's `"0"` is not a measurement: it comes with `is_in_dex "0"`, which GoPlus's own docs say means no `sell_tax` is returned; untraded tokens got it too, and empty values turned into `"0"` within 6 h with no change on chain. | 70 |
| TC G1 | Virtuals agent tokens: tax `"0"` on 9 of 10 and empty on 1, against an in-token tax of 100 / 100 bps on 10 of 10. MYRAD's one observed sell paid exactly 1.0000%. | 63 |
| TC G2 | `owner_address` is the zero address where `owner()` is live: Virtuals 10 of 10 (owner K2, which can change the tax and blacklist the pair, AW §6.4), Four.meme curve 13 of 18 (owner TokenManager2). | 63 |
| OC F3, TC G6 | `dex` never lists the venue pool: only third-party Uniswap v4 pools for Clanker v5 (4 of 4 trending tokens, liquidity $0.02 to $9.41), and never the token's own Uniswap v2 pair for Virtuals (0 of 10). | 60, 40 |
| TC G4 | Four.meme curve tax tokens: `"0"` on 3 of 18 (real rates 1% to 2%), empty on 15. | 35 |
| OC F4 | GoPlus has no view of Clanker v5's anti-snipe surcharge (94.1% observed at launch + 1 s) or its exact-output block; `is_honeypot "0"` covers the token contract only. | 24 |
| TC G7 | Zora: the real cost is a 1% dynamic LP fee set by the hook (PoolManager `Swap.fee` = 10000 on 12 of 12 swaps). GoPlus shows empty tax, empty `dex` and `is_in_dex "0"` on 8 of 8. | 24 |
| OC F5 | Rate limit: `{"code":4029,"message":"too many requests"}` with no `result`. | 15 |
| TC G5 (positive) | Four.meme graduated tax tokens on PancakeSwap v2: `"0.03"` and `"0.01"` matched the getters and 4 observed sells, 2 of 2. The one case where a GoPlus tax value agreed with the chain. | n/a |
| TC G8 | Flaunch: **not sampled** (no logs from the pinned contracts in 40,000 Base blocks). | 12 |

So, by venue type: GoPlus gave a false `"0"` tax on 3 of the 4 types with a real tax (Clanker v5, Virtuals, Four.meme curve; right only on Four.meme graduated). It gave a false zero owner on 2 of the 3 types where the owner was compared (Virtuals, Four.meme curve). Its `dex` list missed the venue pool on 2 of the 3 types where it was compared (Clanker v5, Virtuals). Zora's empty answers were honest only because they were empty.

## 2. Rules for every EVM venue

### 2.1 The gate before any rule below

- **PT-0. No GoPlus EVM value is shown to a user until legal confirms GoPlus (M9, B9).** Until then the reader runs for internal research and qualification only, and every user-facing provider row described below is absent. Bark's own reads are not affected by PT-0. They follow the mainnet opt-in (7 Dec Q8, M8) and the authority-watch baseline rules (AW `:1253`). This is this spec's reading of M2 together with M9: M2 names GoPlus as a labelled second source, and the later, more specific M9 holds keyless GoPlus back from users until legal answers. Charlie can relax it (Q-PT1). [M9, B9, M2]

### 2.2 The rules

Rule letters (a) to (g) are the ones the queue item names.

- **PT-1 (a). A GoPlus tax value never sets the summary.** The summary tax state of a token is a function of Bark's own read only: observed at a recorded block, or unknown or unavailable with the RS reason for why the own read is missing (`not-integrated`, `mainnet-read-off`, `source-error`, `venue-program-changed`, or AW `no-baseline`). A GoPlus value never fills a missing own read, never replaces it and is never averaged with it. [RS S-7, S-8, S-11; M2; OC F1–F2; TC G1, G3, G4]
- **PT-2 (b). GoPlus `"0"` maps to unknown,** with reason `ambiguous` ("Not known: the source's answer does not say either way."), unless Bark's own getter, read at a recorded `BlockRef` (RA §5.1), shows 0 for the same side. Only then may the expanded view list "GoPlus reports sell tax 0%, fetched <time>" as agreeing. In every other case a GoPlus zero is never rendered as "0", "0%", "none", "no tax" or "tax-free", in any view. [RS S-2; F5; RA §7.2 rule 3; OC F2; TC G1, G3, G4]
- **PT-3 (c). A non-zero GoPlus tax appears only in the expanded view,** as "GoPlus reports <side> tax <rate>, fetched <time> (provider cache age not published)", labelled with the provider name and never merged with Bark's read. Where Bark's read differs, both are listed and Bark's read stays the summary. Evidence that this is ever right is narrow: on Four.meme graduated tokens it agreed with the chain 2 of 2 (TC G5). No other venue type was right. [RS S-7, S-10, S-11; M2, M3; TC G5]
- **PT-4 (d). GoPlus `owner_address` never renders "renounced"** (nor "no owner" or "ownerless"). Bark's own `owner()` read at a recorded block is primary. A GoPlus zero address against a non-zero `owner()` renders "Sources disagree" in the expanded view, listing "GoPlus reports owner address 0x0000…0000, fetched <time>" and "Bark read `owner()` = <address> at block <N>", while the summary shows Bark's read. With no own read, a GoPlus zero address maps to unknown `ambiguous` (it was wrong on 23 of the 26 zero answers in TC) and the summary is unknown or unavailable per PT-1. A non-zero GoPlus owner may appear in the expanded view as "GoPlus reports owner <address>, fetched <time>". [RS S-7, S-8, S-2; M2, M3; TC G2]
- **PT-4a. Bark's own zero `owner()` is scoped, not "renounced".** It reads "`owner()` returns the zero address at block <N>". The Ownable owner is one authority among several (roles, proxy admins, managers): after Four.meme graduation TokenManager2 can still call `postMigrate` (TC C2), and on Virtuals K2 holds factory roles beyond `owner()` (AW §6.4). Other authorities are shown by the authority-watch spec, never folded into this line. A reverting `owner()` is unknown `field-missing`, never "no owner". [RS S-3, S-17; F4 B; TC C2; AW §6.4]
- **PT-5 (e). GoPlus `dex` is never the pool identity, the liquidity or the fee.** The venue pool comes from Bark's own reads (per venue in §3). GoPlus `dex[].liquidity` is never shown as the token's liquidity, and GoPlus `dex[].pool_fee` is never shown as a fee or added to any tax. GoPlus's docs say the cost is its tax plus its `pool_fee`; that sum is wrong on every hook venue sampled (OC F3). The expanded view may list GoPlus's entries as "Pools GoPlus lists for this token (third-party listing; not the venue pool Bark reads)". An empty or absent `dex` is unknown `field-missing`, never "no pools", "not trading" or an empty list. [RS S-2, S-9; OC F3; TC G6]
- **PT-6 (f). Empty, suppressed and failed answers stay unknown or unavailable:**
  - an absent field or `""` is unknown `field-missing`;
  - any GoPlus tax value that comes with `is_in_dex "0"` is unknown `ambiguous`, whatever its value, because GoPlus's docs say no tax is returned in that case (OC F2); `is_in_dex "0"` itself never renders as "not on a DEX" or "not tradable";
  - a response whose `code` is not `1` (for example 4029 "too many requests"), a missing `result`, a transport error or a timeout is unavailable `source-error` ("Unavailable: the source could not be reached. Try again later."), never "no record" (OC F5);
  - a well-formed response with no entry for the lowercased token address (CHN AD-1) is unknown `no-provider-record`;
  - a tax that is not a plain decimal fraction in [0, 1] (GoPlus writes 3% as `"0.03"`, TC §1.2), or an owner that is not `0x` plus 40 hex digits, is unknown `ambiguous`. [RS §1.2, S-2, S-5; OC F2, F5; TC §1.2]
- **PT-7 (g). Zora's 1% is a pool fee, not a tax.** It comes from Bark's pool read (the LP fee row U1) once a pinned Zora read path exists, and is labelled "pool fee", never "tax", "buy tax" or "sell tax". GoPlus's empty tax and empty `dex` for Zora coins stay unknown `field-missing`: they never read as "no tax", "no fee" or "no pool". [FD §3.1 U1, §3.7; F2, F5; TC G7]

### 2.3 Values and record

- **PT-8. Exact values, native scales.** A GoPlus tax string is converted to a display percentage by exact decimal arithmetic (shift the decimal point), never through a float. Bark's own reads keep the venue's scale (RA §4, §7.2): Clanker v5 effective rates on 1e24 = 100% and frozen terms on 1e8 = 100%; Four.meme types 8 and 9 in percent, type 5 in bps; Virtuals in bps. A display rate states its rounding. [RA §4; FD §4]
- **PT-9. Every provider row carries** the provider name, Bark's fetch time (UTC), the chain key (`eip155:8453` or `eip155:56`), the host only (never a key or query string, RA §5.1), "provider cache age not published", and the raw field value as received, kept in the evidence record even when the row maps to unknown. Every own read carries its `BlockRef`: number, hash, block timestamp and the finality label it satisfied. [RS S-10, S-11; RA §5.1; 6 Dec #4]
- **PT-10. A tax observed now never reads as settled while someone can change it.** Where the owner or a role can change the rate (Virtuals: K2, no cap, no event, AW §6.4), the summary pairs the rate with that fact, for example "1% now; the token owner can change it". Where the rate is frozen at launch (Clanker v5 `poolConfig`, OC), it says so with its source. [RS S-17; F4 B]
- **PT-11. Adjacent GoPlus fields follow the same discipline.**
  - `is_honeypot "0"` is labelled "token contract only; the venue's pool or curve is not covered" and never counts as a sell check (OC mapping rule 5, RS §2.1).
  - `transfer_pausable` is unknown on Four.meme curve tokens: GoPlus says `"0"`, `_mode()` reads 1 on 169 of 169, and simulated wallet transfers still succeed (TC C3). Neither "not pausable" nor "transfers restricted" is derived from either value.
  - `launchpad_token` never identifies the venue: it is missing on 5 of 18 Four.meme curve tokens (TC §1.3). Venue identity comes from the own reads in §3.

### 2.4 Mapping table (one GoPlus tax or owner field)

| Input | Provider row (expanded view) | Summary |
| --- | --- | --- |
| HTTP error, timeout, `code` ≠ `1`, no `result` | unavailable `source-error` | Bark's own read state (PT-1) |
| No entry for the address | unknown `no-provider-record` | as above |
| Field absent or `""` | unknown `field-missing` | as above |
| Any tax with `is_in_dex "0"` | unknown `ambiguous` | as above |
| Tax `"0"`, own read shows 0 at a recorded block | "GoPlus reports <side> tax 0%, fetched <time>" (agrees) | own read: 0% observed, scoped (RS S-3, S-17) |
| Tax `"0"`, own read missing or non-zero | unknown `ambiguous` | own read, or unknown / unavailable with its reason |
| Tax non-zero, well formed | "GoPlus reports <side> tax <rate>, fetched <time>" | own read only; never the GoPlus value |
| Tax malformed or outside [0, 1] | unknown `ambiguous` | as above |
| Owner zero, own `owner()` non-zero | "Sources disagree" with both values (PT-4) | own read |
| Owner zero, own `owner()` zero | "GoPlus reports owner address 0x0000…0000, fetched <time>" (agrees) | "`owner()` returns the zero address at block <N>" (PT-4a) |
| Owner zero, no own read | unknown `ambiguous` | unknown / unavailable with the own read's reason |
| Owner non-zero, well formed | "GoPlus reports owner <address>, fetched <time>" | own read only |

## 3. Venue tables

Columns: **Bark's own read** names the getter, its scale and the block rule; **GoPlus field** names what may appear; **View** says where; **Label** is the wording; **Unknown or unavailable when** says when the row is not an observed value. "Block" always means one pinned `BlockRef` per observation (RA §5.1), on Base `base:safe` for display and `base:finalized` for evidence records, on BNB `bsc:finalized`. Every own read on mainnet needs `BARK_MAINNET_READ` (7 Dec Q8); with it off the own read is unavailable `mainnet-read-off`. A detected upgrade or authority change follows D1 (FD rule 11). A venue table may be stricter than §2.4 (Clanker v5 and Uniswap v4 hook pools map every GoPlus tax to unknown); it never relaxes §2.

### 3.1 Clanker v5 (Base `eip155:8453`, BNB `eip155:56`)

Identity: factory `isLaunchToken(token)` is true on the pinned factory, and the pool key's `hooks` equals the pinned hook for that chain (RA §6.3). The `…cccc` address suffix is a hint only (OC).

| Fact | Bark's own read (getter · scale · block) | GoPlus field | View | Label | Unknown or unavailable when |
| --- | --- | --- | --- | --- | --- |
| Buy and sell tax | `poolId` = factory `creatorRights(token).poolId`; hook `effectiveFeeRates(poolId, isBuy)`: tax = `quoteRate + burnRate` on 1e24 = 100%, which equals `poolConfig(poolId).taxConfiguration.buyTaxRate` / `sellTaxRate` on 1e8 = 100% outside the anti-snipe window (OC); all calls at one block | `buy_tax`, `sell_tax`, `transfer_tax`: **none as a value.** Every GoPlus tax value on this venue maps to unknown `ambiguous` | expanded only | "GoPlus: Not known: the source's answer does not say either way. GoPlus reads the token contract; Clanker v5 charges its tax in the pool hook." | Not `isLaunchToken`, or hook not the pinned one: not Clanker, rows CK1–CK6 do not apply (FD §3.2). `effectiveFeeRates` reverts: unavailable (CK1). Mainnet read off: unavailable `mainnet-read-off` |
| Anti-snipe surcharge and exact-output block | `effectiveFeeRates` → `surchargeRate` (1e24) and `exactOutputRestricted`, at the block's timestamp (CK5) | `is_honeypot` only, per PT-11 | expanded only | "GoPlus: token contract only; the venue's pool hook is not covered" | As above. GoPlus never lowers or clears the surcharge row |
| Token-side transfer tax | Verified Base source moves the full amount (`TaxLaunchToken._transfer`, OC); BNB source not compared (FD §3.2) | `transfer_tax`: as the tax row | expanded only | as the tax row | BNB: unknown until a read that establishes it is recorded (U4, RA §7.2 rule 3) |
| Owner | Token `owner()` at the block, if the getter exists. Not read in OC or TC (**unverified** that the token has one). Factory owner and creator-admin powers are authority facts (RA §6.3), shown by AW | `owner_address` | expanded only | PT-4 wording | Getter reverts: unknown `field-missing` (PT-4a) |
| Pool identity and liquidity | The pool key with the pinned hook whose hash is `poolId`; liquidity from the Uniswap v4 reads on that key (RA §6.2) | `dex`: listing only | expanded only | "Pools GoPlus lists for this token (third-party listing; not the venue pool Bark reads)" | `poolId` does not hash from a key with the pinned hook: not Clanker |
| Pool fee | LP fee from `getSlot0(poolId)` (U1; 0 in the pool key, OC) and protocol fee (U2) | `dex[].pool_fee`: never | — | — | As U1 and U2 |

Evidence: OC F1 to F4 (Base, block 68,256,269; 12 sells paid exactly the configured rate) and TC G3 (BNB, block 139,419,999; 7 of 7). GoPlus was right on 0 of 36 tokens. Under configVersion 31 a Base sell tax below 1% cannot launch (OC), and the 7 BNB tokens read 1% to 10% (TC), so an own read of 0 is not expected here.

### 3.2 Four.meme curve stage (BNB `eip155:56`, read-only, P8)

Identity: Helper3 `getTokenInfo(token)` names a pinned manager in `tokenManager` and reports `liquidityAdded == false` (RA §6.4). The curve lives inside TokenManager2 (TM2); there is no pool.

| Fact | Bark's own read (getter · scale · block) | GoPlus field | View | Label | Unknown or unavailable when |
| --- | --- | --- | --- | --- | --- |
| Buy and sell tax | `creatorType = (template >> 10) & 0x3F`. Types 8 and 9: token `feeRateBuy()` / `feeRateSell()` in **percent** (documented ≤ 10). Type 5: `feeRate()` in bps. On the curve this is a quote-side tax taken by TM2 (FO4) | `buy_tax`, `sell_tax`: `"0"` and `""` map to unknown (PT-2, PT-6); a non-zero value was never observed here | expanded only | PT-3 wording, if non-zero | `creatorType` not decoded or the getter fails: unknown (FO4). Type 0: the `feeRate*` getters revert (TC); unknown until the implementing item pins that type 0 charges no tax |
| Owner | Token `owner()`: TM2 `0x5c95…762b` on 169 of 169 curve tax tokens (TC §1.3) | `owner_address`: zero on 13 of 18 (wrong), TM2 on 5 of 18 | expanded only | PT-4: zero against TM2 is "Sources disagree" | Getter reverts: unknown `field-missing` |
| Pool identity | None: curve stage. Trading state from `getTokenInfo` and `_tokenInfos(token).status` (AW §8.1) | `dex`: listing only. Any entry is not the venue | expanded only | PT-5 listing label | — |
| Curve fee | FO1 (`getTokenInfo(token).tradingFeeRate`, 1/10,000) and FO2, FO3 | `dex[].pool_fee`: never | — | — | As FO1 to FO3 |
| Transfer restriction | `_mode()` read for the record only (meaning **unverified**, TC C3) | `transfer_pausable`: never as a value (PT-11) | — | — | Always unknown until the meaning of mode 1 is verified |

Evidence: TC G4 (3 false zeros of 18; real rates 1% to 2%), TC G2 and §1.3 (owner), TC C3, block 139,419,999. Every curve token also carries the pinned Four.meme authority line (FD §3.3; AW §6.2). Venue identity never comes from GoPlus `launchpad_token` (PT-11).

### 3.3 Four.meme graduated, on PancakeSwap v2 (BNB `eip155:56`, read-only, P8)

Identity: `getTokenInfo(token).liquidityAdded == true`; the pair is `PancakeFactory.getPair(token, quote)` (FO7).

| Fact | Bark's own read (getter · scale · block) | GoPlus field | View | Label | Unknown or unavailable when |
| --- | --- | --- | --- | --- | --- |
| Buy and sell tax | As §3.2 (`feeRateBuy` / `feeRateSell`, percent); now an ERC-20 transfer tax on the pair (FO4, FO7) | `buy_tax`, `sell_tax`: a non-zero value may appear; `"0"` only when the own read is 0 | expanded only | "GoPlus reports sell tax 3%, fetched <time> (provider cache age not published)" | As §3.2. Type 0 graduated: GoPlus `"0"` / `"0"` on 1 token, no getter, so unknown (FO4, PT-2) |
| Owner | Token `owner()`: the zero address on 3 of 3 (TC) | `owner_address`: zero on 3 of 3 (agrees) | expanded only | PT-4a wording; GoPlus listed as agreeing | Getter reverts: unknown `field-missing` |
| Pool identity and liquidity | `getPair(token, quote)` at the block; reserves from the pair (RA §6.5) | `dex`: included the pair on 2 of 2, still listing only | expanded only | PT-5 listing label | `getPair` returns the zero address: unavailable, never "no pair" (FO7) |
| Pool fee | PV1 (0.25% from the pinned pair code hash) and PV2 (`feeTo` split) | `dex[].pool_fee`: never | — | — | As PV1 and PV2 |

Evidence: TC G5: GoPlus `"0.03"` and `"0.01"` matched the getters (3% and 1%) and 4 observed sells, which paid exactly 3.0000% and 1.0000% to the token contract. The sample is 2 tokens, because graduations are rare (TC §5). That is why a matching GoPlus value is still only an expanded-view line and never the summary (PT-1).

### 3.4 Virtuals agent tokens, graduated (Base `eip155:8453`, read-only, Money 4 (A) of 10 Dec)

Identity: the Virtuals watch set (AW §8.4). Until Charlie pins the Virtuals disclosure wording, no Virtuals baseline exists and the venue is `unknown` (`no-baseline`) on every user-facing surface (AW §6.4). The own reads below are specified for qualification and for the baseline that follows.

| Fact | Bark's own read (getter · scale · block) | GoPlus field | View | Label | Unknown or unavailable when |
| --- | --- | --- | --- | --- | --- |
| Buy and sell tax | Token `totalBuyTaxBasisPoints()` / `totalSellTaxBasisPoints()` in bps (10,000 = 100%): 100 / 100 on 10 of 10 (TC) | `buy_tax`, `sell_tax`: `"0"` and `""` map to unknown (PT-2, PT-6) | expanded only | PT-3 wording, if non-zero | No baseline: unknown `no-baseline` (AW). Getter reverts: unknown `field-missing` |
| Who can change the tax | `owner()` = K2 `0xe220…2567` on 10 of 10 (TC); as owner it can change the rates with no cap and the recipient, with no event (AW §6.4 items 3 and 4) | — | summary, with the rate (PT-10) | "1% now; the token owner can change it" | As above |
| Owner | Token `owner()` | `owner_address`: zero on 10 of 10 (wrong) | expanded only | PT-4: "Sources disagree" | As above |
| Pool identity and liquidity | Token `uniswapV2Pair()` at the block, then that pair's reserves | `dex`: never listed the own pair (0 of 10); listing only | expanded only | PT-5 listing label | As above |
| Pool fee | No reviewed read path (FD §3.7) | `dex[].pool_fee`: never | — | — | unavailable `not-integrated` |

Evidence: TC G1, G2 and G6, block 70,578,246. FD §5 (`:223`) lists the documented 1% Virtuals tax as reference only; the getters above are the value.

### 3.5 Zora content coins (Base `eip155:8453`, read-only)

Zora has no pinned, reviewed read path: licence blocks copying, invoking it is a legal question (B9), and the Base hook address is not listed (FD §3.7).

| Fact | Bark's own read (getter · scale · block) | GoPlus field | View | Label | Unknown or unavailable when |
| --- | --- | --- | --- | --- | --- |
| Pool fee | Once a read path exists: U1 on the coin's pool key. Observed in TC: key fee `0x800000` (dynamic), hook `0x0469a4bd…`, PoolManager `Swap.fee` = 10000 pips (1%) on 12 of 12 swaps on 2 pools | none | summary, as a pool fee (PT-7) | "Pool fee 1% (set by the pool's hook)", never "tax" | Today: unavailable `not-integrated` (FD §3.7). Later, with an unpinned dynamic hook: unknown (U1) |
| Buy and sell tax | No token tax was observed; the method that establishes a token tax is chosen by the implementing item (U4) | `buy_tax`, `sell_tax`: `""` on 8 of 8, so unknown `field-missing` | expanded only | RS `field-missing` text | Until an establishing read is recorded: unknown, never "no tax" (RA §7.2 rule 3) |
| Owner | Not read in TC | `owner_address`: per PT-4 | expanded only | PT-4 wording | unknown until read |
| Pool identity | The pool key from the coin's own reads, once pinned | `dex`: empty on 8 of 8, so unknown `field-missing`; `is_in_dex "0"` never reads as "not on a DEX" | — | — | Today: unavailable `not-integrated` |

Evidence: TC G7.

### 3.6 PancakeSwap v2, generic tokens (BNB `eip155:56`)

| Fact | Bark's own read (getter · scale · block) | GoPlus field | View | Label | Unknown or unavailable when |
| --- | --- | --- | --- | --- | --- |
| Token transfer tax | A read that establishes the token's tax at the block; the method is chosen and pinned by the implementing item (PV3, U4, RA §7.2 rule 3). The `…SupportingFeeOnTransferTokens` router calls guard the amount received | `buy_tax`, `sell_tax`, `transfer_tax`: non-zero may appear; `"0"` only with an own read of 0 | expanded only | PT-3 wording | Not checked: unknown, so the preview is not executable (FD rule 7) |
| Owner | Token `owner()`, if the getter exists | `owner_address` | expanded only | PT-4 wording | Getter reverts: unknown `field-missing` |
| Pool identity and liquidity | Factory `getPair(token, quote)` and the pair's `getReserves()` at the block; pair code hash pinned (PV1, RA §6.5) | `dex`: listing only | expanded only | PT-5 listing label | Pair code hash not pinned: unavailable (PV1). `getPair` zero: unavailable, never "no pair" |
| Pool fee | PV1 and PV2 | `dex[].pool_fee`: never | — | — | As PV1 and PV2 |

Evidence: TC G5 is the only agreement observed, and it covers launchpad-graduated tax tokens only. Classic fee-on-transfer tokens outside launchpads were **not sampled** (TC §5), so a GoPlus value here is labelled exactly as PT-3 and never treated as checked.

### 3.7 Uniswap v4, generic pools (Base and BNB)

| Fact | Bark's own read (getter · scale · block) | GoPlus field | View | Label | Unknown or unavailable when |
| --- | --- | --- | --- | --- | --- |
| Hook fee | The pool key's `hooks` field; only the pinned Clanker v5 hook has reads (U3, §3.1) | none | — | — | `hooks` is the zero address: not applicable, with the U3 proof. Any other hook: unknown, not executable (U3) |
| Token transfer tax | As U4: a read that establishes the tax at the block | `buy_tax`, `sell_tax`, `transfer_tax`: on a pool with any hook, every GoPlus tax maps to unknown `ambiguous` (OC mapping rule 3: GoPlus does not see hook taxes); on a hookless pool, non-zero may appear, `"0"` only with an own read of 0 | expanded only | PT-3 wording | Not checked: unknown (U4) |
| Owner | Token `owner()`, if the getter exists | `owner_address` | expanded only | PT-4 wording | Getter reverts: unknown `field-missing` |
| Pool identity and liquidity | The pool key whose keccak hash is the `poolId`; `StateView` reads at the block (RA §6.2) | `dex`: listing only | expanded only | PT-5 listing label | Key does not hash to the `poolId`: unavailable |
| Pool fee | U1 (`getSlot0` → `lpFee`, pips) and U2 (directional `protocolFee`) | `dex[].pool_fee`: never | — | — | As U1 and U2 |

Evidence: OC F2 and F3 (hook pools on Clanker v5). Clanker v4 on BNB: GoPlus `"0"` / `"0"` on 2 tokens, not checked against the chain (TC §1.2), so it follows the hook-pool rule above.

### 3.8 Flaunch (Base): not sampled

**Not sampled** (TC G8): the pinned PositionManager and the V1_3 ERC721 emitted no logs in 40,000 Base blocks, and current coins are served by other hook generations. Flaunch has no read path (FD §3.7), so every own-read row is unavailable `not-integrated`, and any GoPlus value follows the Uniswap v4 hook-pool rule in §3.7. Which hook generation serves current coins is left to the existing Flaunch follow-up FL-1, not a new item (TC next step 5).

Venues not listed here (PancakeSwap Infinity, Aerodrome Slipstream, OpenFour) follow §2 unchanged. Infinity rejects fee-on-transfer tokens (FD PI5), so a token with an observed or unknown tax is not routable there.

## 4. What this spec does not do

- No code, no adapter, no test and no fixture. The code item is `venues-04-goplus-evm-fields` (TC §4).
- No fee value for Bark: Bark's share is 0 bps on every venue (C3). No change to any venue fee row of FD.
- No change to [SPEC.md](SPEC.md), FD, RA or AW. It applies them to provider values.
- No disclosure wording for Virtuals or Four.meme authorities (Q-VA1 and Money 3 (A) own those).
- No user-facing GoPlus display before legal confirms GoPlus (PT-0).

## 5. Questions for Charlie

- **Q-PT1. GoPlus EVM rows before legal answers.** Options: (A) recommended, none shown to users until legal confirms GoPlus (M9 over M2, PT-0); (B) shown as labelled second sources now under M2, before legal. Until answered, (A) applies as this spec's reading of M9. [new: needs Charlie]

## 6. Acceptance criteria for the implementing code item

The GoPlus EVM reader passes when its tests show:

1. No fixture yields "0", "no tax", "renounced", "no owner", "no pools" or an empty pool list for a provider row, except where PT-2 or the PT-4a row of §2.4 allows it with an own read.
2. A GoPlus tax never reaches the summary value (PT-1): with no own read, the summary is unknown or unavailable for every fixture.
3. The 4029 body and any `code` other than `1` map to unavailable `source-error` (PT-6).
4. Fixtures from TC §4 and OC: a Clanker v5 token with `is_in_dex "0"` and `sell_tax "0"` (Base, OC lootbank); a Clanker v5 BNB token (`"0"` against a 1% hook); Virtuals MYRAD (`"0"` against 100 bps, owner K2, own pair missing from `dex`); Four.meme graduated (`"0.03"`, matches); Four.meme curve (`"0"` against 2%); Zora (all empty); a 4029 body.
5. Tax strings are converted exactly, with no float; values outside [0, 1] or malformed map to unknown `ambiguous` (PT-6, PT-8).
6. Addresses are matched lowercased (CHN AD-1).
