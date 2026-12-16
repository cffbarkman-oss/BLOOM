# Per-source data states for EVM reads on Base and BNB, with tax and fee states (spec)

- **Queue item:** `spec-evm-source-states`, written 15 Dec 2026 against BLOOM `main` at `4bf83d3e`. It also takes in the proposed `spec-evm-tax-fee-states` (the task ledger merged the two into one item).
- **Status:** spec only, docs only. It changes no code, no package, no dependency, no environment variable and no fee amount, rate or split (7 Dec 2026 17:22 H17; 8 Dec fee picks, all). Bark's own fee on every EVM route stays 0 (pick C3).
- **Review:** same-model AI review only. It is not an audit. Nothing here clears any path for EVM signing, mainnet sends, custody or real funds.
- **Reads in this session:** none. No RPC, explorer or provider call was made. Every fact about a source comes from the documents and reports in §0, with their dates. Facts those sources mark unverified stay unverified here.

## 0. Sources and how this spec fits

This spec answers one question: **for each data source Bark reads about a Base or BNB token, which state does each answer produce, how are disagreements shown, and how are taxes and fees reported.** It does not repeat what the existing specs already settle. It points to them.

| ID | Source | What this spec takes from it |
| --- | --- | --- |
| RS | [Risk flag states](../risk-states/SPEC.md) (`spec-risk-flag-state-mapping`, 9 Dec) | The four display states (§1.1), rules S-1 to S-17, the reason codes (§1.2), the mapping to `Evidence` and TPS (§1.3), source precedence S-7 to S-12. Written for Solana flags; this spec applies it to EVM and adds only what EVM needs (§2.3). |
| FD | [EVM fee disclosure](../evm-fee-disclosure/README.md) (`spec-evm-fee-disclosure`, 9 Dec) | Every venue, hook, LP, protocol and network fee row (§2, §3), raw values that are not fees (§4), the D1 upgrade rule for fee rows (§1 rule 11), the consent rule (§1 rule 7). This spec does not restate any fee row. |
| RA | [EVM venue read adapters](../../../venues/evm-read-adapters.md) | `ContractPin`, `Observation`, `BlockRef`, `EventPage` (§3.3, §5), the closed error set (§10), keyless-source rules (§10), the fee schema (§7). |
| AW | [EVM authority watch](../../../venues/evm-authority-watch.md) | Venue authority states and their user text (§5.5), pause kinds (§4.8). Owner, role and upgrade facts are the watcher's, not this spec's. |
| CHN | [Chain identity](CHAIN-IDENTITY.md) | Chain keys `eip155:8453` and `eip155:56`, address form, finality vocabulary (§4.1), FN-1 to FN-8, the data-adapter item `evm-03-data-adapters` (§5.2 #7). |
| FIN | [EVM finality](../evm-finality/README.md) | Finality wording per chain (§2.3). |
| REG | [Pinned EVM addresses](../../knowledge/evm-addresses/README.md) | How Sourcify and explorer results are recorded for pinned venue contracts. |
| TPS | [Token page spec](../../../TOKEN_PAGE_SPEC.md) §4.4, §8 | "Source match" always shows "Unavailable — definition pending"; `unknown` versus `unavailable`. TPS is a delivered document and stays byte for byte. |
| SCS | Queue report `res-evm-source-coverage-sample` (9 Dec; 25 Clanker v5 tokens on Base, 25 Four.meme tokens on BSC), netcup `~/code/bark-queue/reports/2026-12-09/`, not in git | Measured source behaviour. Cited as "SCS finding n". |
| GTX | Queue report `res-evm-goplus-tax-onchain-check` (9 Dec), same folder | GoPlus tax fields against Clanker v5 on-chain tax. Cited as "GTX finding n" and "GTX rule n" (its proposed mapping, rules 1 to 6). |
| FDQ | Queue report `res-evm-free-data-qualification` (9 Dec), same folder | Free-source coverage, terms and limits, findings E1 to E16. |

Owner decisions applied (from [DECISIONS.md](../../context/DECISIONS.md); the newest dated row wins):

| Tag | Decision |
| --- | --- |
| VISION | Missing evidence never implies safety. Show source, observation time, coverage and conflicting evidence. Keep unknown, unavailable and observed separate. |
| HONESTY | Root rules, "Product honesty": unknown, unavailable and checked are distinct; a PR that weakens this is CRITICAL. |
| fee pick 3 / 4 (B) / 5 (8 Dec) | 0 is a valid fee; missing protection never reads as safety; an unreported venue fee shows "unknown", never 0 bps. |
| C3 (9 Dec) | Any Bark share of a venue, creator or partner fee is a Bark fee: 0 by default. |
| P8, C1, K3, D2 | Four.meme and OpenFour are read-only; their fees are unknown until read, never 0. |
| M2, M3, M4 (9 Dec night) | Bark's own slot-stamped read is primary; providers show as labelled second sources; a provider flag is a labelled provider warning, never a Bark verdict; facts come only from raw on-chain fields. M2 and M4 are written for Solana; this spec applies the same order to EVM. |
| M8 (9 Dec night) | Venues with no testnet (Clanker v5, Four.meme and others) are read-only on mainnet now. |
| M9 (9 Dec night), B7, K8, B9 | Free keyless sources with unclear terms are for internal research and qualification only: nothing shown to users, every source recorded, no product code depending on them, until legal confirms each. No paid plans, no sign-ups. |
| 6 Dec #4, Q8 (a), A8, D1 | Mainnet reads are public and read-only behind `BARK_MAINNET_READ`, with block, finality and observation time kept. A detected venue change pauses per D1 (upgrade) or fully (authority); a layout that no longer decodes pauses every read (A8). |

## 1. Two levels: source observations and slots

Every fact on an EVM token surface sits in a **slot** (one flag or fact id, for example `sell-tax`). A slot is filled from zero or more **source observations**. Each observation has its own state. The slot's summary state is then resolved from its observations by the fixed procedure in §4.

- **ES-1.** Each source observation has exactly one state from RS §1.1: `observed` (with a value and a scope), `unknown` (with a reason) or `unavailable` (with a reason). It maps to the existing `Evidence<T>` type (`packages/project/src/types.ts`) as RS §1.3 says. No fourth vocabulary is added. [VISION, RS §1.3]
- **ES-2.** Each observation carries: chain key, source id (§2), scope (what the answer covers, §1.1), the request target (address, pool id), Bark's fetch time, and for on-chain reads the `BlockRef` of RA §5.1 (number, hash, block time, finality label). Provider observations add "provider cache age not published" where that is so (RS S-10). The endpoint host is recorded, never a URL with a query string or key (RA §10). [6 Dec #4, RS S-10]
- **ES-3.** A missing reason on an `unknown` or `unavailable` observation is a contract error, not a default (RS S-5). The serialiser has no default value for any field (RA §7.2 rule 1).
- **ES-4.** Where CHN §4.1 and RS §1.1 describe `unknown` and `unavailable` differently, **data-source states follow RS and RA §10**: a check that ran and gave no usable answer is `unknown`; a check Bark could not run, including a transport error, a rate limit or a refused call, is `unavailable`. CHN §4.1 keeps its finality vocabulary (`pending`, `confirmed`, `finalized`, `reorged`) unchanged. The wording difference is filed as finding ES-A (§8). [RS §1.1, RA §10]

### 1.1 Scope

A source answers about one **scope**. Two answers with different scopes are not a disagreement (RS S-9). The scopes used on EVM:

| Scope | Meaning | Example |
| --- | --- | --- |
| `token-contract` | The token's own code and storage | ERC-20 `_transfer` charges a tax or not |
| `venue-path` | What a trade through one named venue and pool actually costs or allows | Clanker v5 hook tax, Four.meme curve fee |
| `pool` | One pool or curve, named by its venue-derived id | PancakeSwap v2 pair, Uniswap v4 `poolId` |
| `address-registry` | What a third-party registry holds about an address at a time | Sourcify match record, explorer source record |
| `provider-label` | A label a provider assigns by an unpublished method | Clanker `tags.verified`, GoPlus `is_open_source` |
| `history-range` | Events in a stated block range with stated coverage | `eth_getLogs` page (RA §5.2) |

- **ES-5.** A trader's tax or fee slot (§3) has scope `venue-path`. An answer whose scope is only `token-contract` cannot fill it on its own when the venue can charge outside the token (a hook, a curve manager). GoPlus's tax fields have scope `token-contract` at most (GTX §"Can GoPlus tax fields be used?"). [fee pick 5, GTX finding 2]

## 2. States per source

Source ids are fixed strings. Adding a source needs a spec change, so an adapter cannot quietly add one.

### 2.1 Bark's own RPC reads (`bark-rpc-call`)

`eth_call`, `eth_getCode` and `eth_getStorageAt` at one pinned block, per RA §5.1. This is the **primary** source for every on-chain fact it can read (RS S-7; M2 applied to EVM).

| Raw result | State | Reason |
| --- | --- | --- |
| Call to a pinned contract returns and decodes | `observed`, value with its `BlockRef` | — |
| Call reverts | `unavailable` | `revert` (RA §10) |
| Transport error, HTTP 403/429, `-32005` | `unavailable` | `rpc-error` or `rate-limited` (RA §10) |
| `eth_chainId` differs from the expected chain | `unavailable` | `chain-mismatch` |
| Mainnet chain and `BARK_MAINNET_READ` not set | `unavailable` | `mainnet-read-off` (RS §1.2; RA calls it `mainnet-read-not-enabled`, the same case) |
| Contract role not pinned | `unavailable` | `unpinned-contract` |
| Answer does not decode on mainnet-read data | `unavailable` for every read of that venue | `venue-program-changed` (A8; RA §3.3) |
| Pin drift | per D1: upgrade or authority pause | AW §4.8, RA §3.3, FD §1 rule 11 |
| Block later reorged out | observation dropped and re-read | CHN FN-4, RA §5.1 |

A value read at the `latest` (unsafe) head is labelled with that stage and never reads as final (CHN FN-1; FIN §2.3).

### 2.2 Bark's own log reads (`bark-rpc-logs`)

`eth_getLogs` pages and receipts, per RA §5.2 (`EventPage` with `coverage`).

| Raw result | State |
| --- | --- |
| Page with `coverage: "complete"` (upper bound at or below `finalized`, no gaps) | `observed`, scope `history-range` with the exact range |
| Page with `coverage: "partial"` | `observed` for the events it holds; any claim about the whole range is `unknown`, reason `field-missing`, with the gaps listed |
| `coverage: "unavailable"` (refused call, 403/413/429, `-32005`, `-32000 "header not found"`) | `unavailable`, reason from RA §10's closed set: `logs-refused` for an `eth_getLogs` call the endpoint refuses (including HTTP 413), `rate-limited` for 403, 429 and `-32005`, `rpc-error` for a transport error and for `-32000 "header not found"` (RA §5.2) |

- **ES-6.** "No sells observed", "no trades", "no tax paid" and similar absence claims are allowed only from a `complete` page, and always name the range: "No sell found in blocks <from>–<to> (finalized)." Without a complete page the claim is `unknown`. An empty result from a refused or partial range is never "none". [RA §5.2, CHN FN-6, VISION]
- **ES-7.** A fee paid in a past trade (for example `Trade.quoteFeeAmount` against the gross output, as GTX measured) is an observed fact about that transaction only. It may corroborate a venue read. It is never a consent number and never fills a current tax slot (FD §5). Ten tokens in GTX had no trade at all, so absence of trades says nothing about the rate.

### 2.3 Verified-source registries (`sourcify`, `explorer-source`)

Sourcify v2 contract records and the explorer source record (Etherscan API v2 `getsourcecode`). Scope `address-registry`. These are facts about what a registry holds at a time. They are not facts about whether the code is safe, and they do not fill the `source-match` slot (§3.4).

| Raw result | State | Display (expanded view only) |
| --- | --- | --- |
| Sourcify HTTP 200 with `match` = `exact_match` | `observed` `{ registry: "sourcify", match: "exact" }` | "Sourcify lists published source for this address (exact match), checked at <time>." |
| Sourcify HTTP 200 with `match` = `match` | `observed` `{ registry: "sourcify", match: "partial" }` | "Sourcify lists published source for this address (partial match), checked at <time>." |
| Sourcify HTTP 404 with `match: null` (SCS: the body is still valid JSON) | `observed` `{ registry: "sourcify", match: "none-found" }`, scope and time stated | "No Sourcify match found at <time>." |
| Explorer `getsourcecode` returns a non-empty `SourceCode` | `observed` `{ registry: "explorer", contractName, proxy flag }` | "<explorer> has published source for this address, checked at <time>." |
| Explorer returns an empty `SourceCode` | `observed` `{ registry: "explorer", match: "none-found" }` | "No published source found on <explorer> at <time>." |
| Transport error, 429, non-JSON body | `unavailable`, `source-error` | RS §1.2 text |
| Explorer answers "Free API access is not supported for this chain" | `unavailable`, `not-integrated` (the call needs a paid plan; B7, K8) | RS §1.2 text |

- **ES-8.** A "none found" record is always shown with its check time and never as "not verified", "unverified contract" or any risk wording. SCS finding 3 found no Sourcify match for the 10 newest Base tokens across two passes and for all 25 BSC tokens, and the cause is unexplained. A "none found" record is never a risk factor, never lowers anything, and never counts toward coverage. [SCS finding 3, VISION, TPS §4.4]
- **ES-9.** Registry records for **venue contracts** are pin evidence (`ContractPin.verification`, RA §3.3; REG). That use is unchanged. Registry records for a **listed token** are display facts only, under §3.4.

### 2.4 Explorer data endpoints (`explorer-data`)

Holder lists, transfers, creator lookups and other indexed data from an explorer API. FDQ E2 found that the free Etherscan plans exclude business use and that the Base and BNB data endpoints are paid-only. On the free key the Base (8453) and BNB (56) chains answer only the source and ABI calls.

- **ES-10.** Every `explorer-data` slot input is `unavailable`, reason `not-integrated`, until a paid plan is approved by Charlie with a price (B7, P9, K8) and legal has answered (B9). Research items may read the free source calls under B3 within the free limits. No product path depends on explorer data. [B7, K8, B9, M9]

### 2.5 Token-security APIs (`goplus` and any later provider of the same kind)

GoPlus `token_security` for chain 56 or 8453, called **one address per call**. SCS finding 6 found that a multi-address call silently returns only the first result with `code: 1`. A provider of the same kind added later gets its own table before use.

| Raw result | State | Reason |
| --- | --- | --- |
| `code` other than 1, including `4029 "too many requests"` (GTX finding 5) | `unavailable` for every field | `source-error` |
| `code` 1 and no entry for the requested address | `unknown` for every field | `no-provider-record` |
| Field absent or `""` (GoPlus: "No return means unknown"; FDQ E3) | `unknown` | `field-missing` |
| Field with a value outside its documented set | `unknown` | `ambiguous` |
| Field with a documented value | `observed`, scope as in the field rows below, labelled "<provider> reports …, fetched <time>" | — |

- **ES-11.** A batch call is never made. If an adapter receives a response with more than one requested address anyway, it discards the whole response. [SCS finding 6]
- **ES-12.** The current Solana adapter returns `null` both for "no record" and for a non-1 `code` without `result` (`packages/venues/src/goplus.ts:84-93` at `4bf83d3e`). The EVM adapter must keep them apart (RS R-13). Filed as finding ES-B (§8).

Field rows (GoPlus EVM names as observed in SCS and GTX; the live shape is checked again by the implementing item):

| GoPlus field | Slot (§3) | Scope | Mapping |
| --- | --- | --- | --- |
| `buy_tax`, `sell_tax`, `transfer_tax` | `buy-tax`, `sell-tax`, `transfer-tax` | `token-contract` at most | §3.2, whose rows give the state and reason of each value. A `"0"` never fills a tax slot. |
| `is_in_dex` | none (qualifier) | provider-label | `"0"` marks every tax field of that response `unknown`, reason `ambiguous`: GoPlus's own docs say no tax is returned then (GTX finding 2). |
| `dex` (list with `pool_fee`, liquidity) | none | provider-label | Never used for pool identity, liquidity or fee (GTX finding 3, GTX rule 4). Absent: `unknown`, `field-missing` (SCS finding 9). |
| `lp_holders`, `lp_total_supply` | `lp-lock` per RS §3 | provider-label | Absent: `unknown`, `field-missing` (SCS finding 9). Never "unlocked". |
| `is_honeypot`, `cannot_sell_all`, `cannot_buy` | `honeypot` | `token-contract` | `"1"`: observed-true, labelled provider warning (M3). `"0"`: never observed-false; shown in the expanded view as "GoPlus reports no sell block in the token contract; the venue path is not covered", fetched time (GTX rule 5; RS S-15). Absent: `unknown`, `field-missing`. |
| `holder_count` | `holder-count` | provider basis not published | §3.5. A `"0"` is `unknown`, `ambiguous`. |
| `owner_address`, `creator_address` | `owner`, `creator` | provider-label | Provider view only. Ownership and authority facts come from AW. An inference such as "the token manager is the owner" (SCS, Four.meme) is not made. Absent: `unknown`, `field-missing`. |
| `is_open_source` | `source-publication` (expanded view) | provider-label | Shown as "GoPlus reports the source as open, fetched <time> (GoPlus does not say where it checked)". Never merged with §2.3 records. SCS finding 4: `"1"` on all 50 tokens, including 35 with no Sourcify match. |
| `trusted_token`, `launchpad_token` | none | provider-label | RS Q2 rules. `launchpad_token` may name the venue in the expanded view only; venue identity comes from the factory read (GTX rule 1). |

### 2.6 Market aggregators (`dexscreener`, `geckoterminal`)

Pool lists, prices, liquidity and trade counts. Display and cross-check only (FDQ E5: floats and USD values, no exact integers).

| Raw result | State | Reason |
| --- | --- | --- |
| 429 or transport error | `unavailable` | `source-error` (SCS finding 11: GeckoTerminal answered 429 at about 7–8 requests per minute) |
| No pool listed for the token | `unknown` for `pool-identity` and `pool-liquidity` from this source | `no-provider-record`. Never "no pool" and never zero liquidity (SCS finding 8). |
| `liquidity` null | `unknown` | `field-missing`. Never added as 0 to any total (FDQ E8). |
| Pool id that is not a 20-byte address or 32-byte pool id (DexScreener `<token>:4meme`) | `unknown` for `pool-identity` | `ambiguous`. The string is kept as an aggregator label, never parsed as an address (SCS finding 7; FDQ E8). |
| Pool id equal to the token address (GeckoTerminal on Four.meme curves) | as above | `ambiguous` (SCS) |
| Pool id equal to the venue-derived pool id (Clanker `creatorRights(token).poolId`, PancakeSwap `getPair`) | `observed`, corroborating | — |
| A fee written into a pool name ("WETH 1%") | never read | FDQ E4: names are never parsed into fees |

- **ES-13.** Pool identity comes from venue reads (RA §6; FD §3). An aggregator pool id is used only when it equals the venue-derived id. [RA §6, GTX rule 4]

### 2.7 Venue APIs (`clanker-api`)

Clanker's public API (token list, token record, market data). Four.meme's metadata path is private (FDQ E15) and is not used; Four.meme facts come from Helper3 and TokenManager2 reads (FD §3.3).

| Field | Slot | Mapping |
| --- | --- | --- |
| `extensions.tax.fees` (`buyTaxRate`, `sellTaxRate`, `percentScale` 1e8), rate above 0 | `buy-tax`, `sell-tax` (corroboration) | `observed`, scope `venue-path`, labelled "Clanker's record". GTX found it equal to the on-chain rate on all 30 tokens read. It never replaces Bark's hook read and is never a consent number (FD §5). |
| `buyTaxRate` or `sellTaxRate` equal to 0 | `buy-tax`, `sell-tax` | `unknown`, `ambiguous`. Only Bark's read sets a tax to 0 (ES-15). The expanded view shows "Clanker's record shows 0, fetched <time>". A sell tax of 0 on a configVersion 31 token is also outside the policy bound (ES-19). |
| `extensions.tax`, `extensions.tax.fees` or one rate field absent or null (for example a token that is not Clanker v5) | `buy-tax`, `sell-tax` | `unknown`, `field-missing`. The adapter never fills a default. |
| `percentScale` other than 1e8, or a rate that is not a non-negative integer | `buy-tax`, `sell-tax` | `unknown`, `ambiguous` |
| `tags.verified` | `source-publication` (expanded view) | Shown only as "Clanker label: \"verified\" (Clanker's own tag; what it checks is not published)". It is never a source-verification badge. SCS finding 5: it disagrees with Sourcify on 13 of 25 tokens, in both directions. |
| `holders` | `holder-count` | `observed`, basis not published; null: `unknown`, `field-missing` |
| HTTP 400 "Unsupported chain", any error | `unavailable` | `source-error` |

### 2.8 Terms of keyless sources (M9)

- **ES-14.** Every source in §2.3 to §2.7, and every public RPC endpoint, carries a per-host flag from the endpoint configuration: legal has confirmed its terms, or not (RA §10). On a user-facing surface, an observation from a host without that confirmation is dropped before §4 runs. If every observation of a slot was dropped this way, the slot is `unavailable` with reason `source-not-cleared` (§2.9). Internal research and qualification surfaces show everything, each labelled with its source. [M9, B9, D3]

### 2.9 Reason codes added for EVM

These extend RS §1.2. All other reasons are RS's or RA §10's.

| Reason | State | Exact display text | Basis |
| --- | --- | --- | --- |
| `outside-source-scope` | unknown | "Not known: the source does not cover where this venue charges it." | fee pick 5, GTX finding 2 |
| `source-not-cleared` | unavailable | "Unavailable: this source is not cleared for display yet." | M9, B9 |

## 3. Slots, and how tax and fees are reported

### 3.1 What fills a tax or fee slot

The EVM tax slots are `buy-tax`, `sell-tax` and `transfer-tax`, each for one token on one venue path (scope `venue-path`). Venue, hook, LP, protocol, anti-snipe and network fees are FD's rows (FD §2, §3) and are not restated here. This section says only which source may set a tax value and what is shown when none can.

Source order for a tax slot (primary first):

1. **Bark's venue read** at a pinned block: the Clanker v5 hook (`effectiveFeeRates`, `poolConfig`; FD CK1, CK2), the Four.meme token tax by `creatorType` (FD FO4), and any later pinned hook or manager. For Clanker v5 the venue is identified by `isLaunchToken(token)` on the pinned factory, never by the address suffix (GTX rule 1).
2. **Bark's token read** that establishes the token's own transfer tax at a pinned block. The method is chosen and pinned by the implementing item (RA §7.2 rule 3; FD U4, PV3, AE3).
3. **The venue's own record** (§2.7): corroboration, labelled.
4. **A token-security API** (§2.5): labelled provider view, under §3.2.
5. **Aggregators:** never a tax source.

Rules:

- **ES-15. Unknown is never 0.** A tax slot is observed 0 only from source 1 or 2 at a stated block (source 2 only on a path where the venue charges no tax of its own; ES-5), with the read recorded (FD §1 rule 2). Every other way of arriving at "no tax" is `unknown`. Unknown and unavailable never render as "0", "0%", "0 bps", "no tax", "none" or an empty cell. [fee pick 5, RS S-2, HONESTY]
- **ES-16. 0 stays a valid tax.** A Bark read of 0 at a block is observed-false and is shown as "0% at block <n>" (fee pick 3). If the read also shows that someone can change it (a token owner setter, a manager setter such as Four.meme TokenManager V1 `setTradeFeeRate`, FD FO1), both facts are shown together: "0% now; <role> can change it" (RS S-17 applied to EVM). When the changer is not known, it says "0% now; who can change it is not known". It reads as fixed only when the read proves it frozen (as the Clanker v5 `poolConfig` tax is, FD CK2).
- **ES-17. Rates keep their native scale.** A tax value carries the venue's own unit (1e8 for Clanker configuration, 1e24 for `effectiveFeeRates`, bps or percent per Four.meme type; FD §4). A percent for display is derived and its rounding stated (RA §4).
- **ES-18. Time-varying parts are shown as such.** Inside a Clanker anti-snipe window the slot shows the current surcharge with its block time, and that exact-output swaps revert (FD CK5; GTX finding 4). A Four.meme anti-snipe mode with an unpublished schedule is `unknown` (FD FO3).
- **ES-19. Policy bounds are facts, not values.** A venue policy that bounds a tax (Clanker v5 configVersion 31: sell tax 1–10% at launch, GTX) is shown only as a bound with its source. It never fills the slot. A GoPlus `"0"` on a Clanker v5 token lies outside that bound, but it is out of scope (ES-5): it stays `unknown` under §3.2, is listed in the expanded view, and never counts toward `sources-disagree` (§4 step 5). A Clanker record of 0 (§2.7) is also outside the bound but is in scope, so it does count there.
- **ES-20. Bark's own fee is not a tax slot.** Bark's fee on EVM routes is 0 by configuration and is proven from the built call (FD §1 rule 6; C3). No rule here changes it.

### 3.2 GoPlus tax fields

GTX found GoPlus right on 0 of 29 Clanker v5 tokens: it reported `sell_tax "0"` where the hook charges 1–3% (GTX finding 1), the `"0"` appeared with `is_in_dex "0"` (GTX finding 2), and tokens changed from `""` to `"0"` while nothing changed on chain. Whether GoPlus is right for classic fee-on-transfer tokens on v2 pools was not tested (GTX, unverified). So:

| Case | Summary state of the tax slot | Expanded view |
| --- | --- | --- |
| GoPlus `code` not 1, including `4029` (§2.5; GTX finding 5) | `unavailable`, `source-error` | — |
| GoPlus `code` 1 and no entry for the requested address (§2.5) | `unknown`, `no-provider-record` | — |
| A Bark read that can fill the slot under ES-5 exists: the venue read, or the token read only on a path where the venue charges no tax of its own | the Bark read (ES-15, ES-16) | "GoPlus reports sell tax <value>, fetched <time>. GoPlus reads the token contract; this venue charges in <hook or manager>." when the values differ |
| No Bark read; GoPlus field `""` or absent | `unknown`, `field-missing` (also when `is_in_dex` is `"0"`) | — |
| No Bark read; `is_in_dex "0"` | `unknown`, `ambiguous` | GoPlus value with its time |
| No Bark read; GoPlus `"0"`, token trades through a Uniswap v4 or Infinity hook pool, or a Four.meme curve | `unknown`, `outside-source-scope` | GoPlus value with its time |
| No Bark read; GoPlus `"0"` in any other case | `unknown`, `outside-source-scope` (a `"0"` is at most a token-contract fact; ES-5) | GoPlus value with its time |
| No Bark read; GoPlus positive value | observed-true for **presence only**, labelled provider warning: "GoPlus reports a sell tax; rate not known." | GoPlus raw value with its time. The rate is not shown as a rate until GoPlus EVM tax units are checked (RS `transfer-fee` row has the same rule for Solana). |
| No Bark read; one provider reports a positive tax and another, in the slot's scope, reports 0 (for example GoPlus positive and Clanker's record 0; an out-of-scope GoPlus `"0"` never counts, §4 step 5) | `unknown`, `sources-disagree` (RS S-8) | each value with source and time |

The rows apply top to bottom; the first row that matches gives the GoPlus observation's state and reason. "No Bark read" in the rows below the Bark-read row means no Bark read that can fill the slot under ES-5: a Bark token read on a Clanker v5 token, whose venue charges its tax in the hook, does not count, so a token read of 0 with the hook read unavailable leaves the slot `unknown`, never 0 (§4 steps 3 and 6). The two response-level rows of §2.5 (`code` other than 1; `code` 1 with no entry for the address) come first, so a response without `result` is never read as an absent field: a rate limit is `unavailable`, `source-error`, never `field-missing` (ES-12). A discarded batch response (ES-11) produces no observation at all. That observation then goes through §4 with every other observation of the slot, and the "Summary state" column is the result when GoPlus is the only provider observation. A Clanker record (§2.7) with a positive rate is in scope and becomes the summary under §4 step 5, as corroboration. An out-of-scope GoPlus `"0"` beside it stays `unknown` and does not make the slot `sources-disagree` (§4 step 5; GTX rule 3).

- **ES-21.** A change in a provider's value between two fetches is not evidence that the chain changed. Each fetch is its own observation with its own time. Bark never picks the newer one silently (RS S-8). [GTX finding 2]

### 3.3 Fee and tax rows on a quote or preview

FD §1 rule 7 already makes any unknown or unavailable venue, hook, tax or network row block an executable EVM preview, and RA §8 rule 2 blocks a router-output guard while the output token's transfer tax is unknown. This spec adds nothing to those rules. It only fixes which states reach them: a tax slot resolved `unknown` or `unavailable` under §3.1 and §3.2 is the `token-transfer-tax` or `hook` component in `unknown` or `unavailable` state (RA §7.1). The read-only token page shows the same rows with no consent button.

### 3.4 Source publication and `source-match`

- **ES-22.** The `source-match` summary slot on EVM stays "Unavailable — definition pending", as TPS §4.4 and RS §2 require for Solana. No EVM method is approved (question Q1, §9).
- **ES-23.** The expanded view may list `source-publication` facts: each §2.3 registry record, the Clanker label (§2.7) and GoPlus `is_open_source` (§2.5), each on its own line with its source and time. They are never merged, never reconciled into one answer and never shown as a badge. They never count toward coverage (TPS §8 counts `source-match` as unavailable).
- **ES-24.** The words "verified", "audited", "safe", "trusted" and "clean" are not used in Bark's own wording for any of these lines (RS S-6; AW §5.5). A provider's own label may be quoted only inside quotation marks and attributed, as in §2.7.

### 3.5 Holder count, pools and liquidity

- **ES-25.** A provider holder count of `0` is `unknown`, `ambiguous`. A deployed token with a non-zero supply has at least one holder, and SCS finding 2 found GoPlus `0` where Clanker reported 2 holders and where GeckoTerminal showed a buy on 18 BSC tokens. Holder counts from different sources are shown side by side with their source and basis, never averaged (RS S-9; FDQ E10).
- **ES-26.** `pool-identity` comes from venue reads (ES-13). `pool-liquidity` from an aggregator is a labelled display value; an unknown liquidity never reads as 0 and is never summed as 0 (§2.6). Exact reserves come only from Bark's reads at a block (FDQ E5).
- **ES-27.** Duplicate or copied token names (SCS finding 12) are a conduct and search question (6 Dec #18), not a source state. Out of scope here.

### 3.6 Owner, authority and venue state

Owner, Safe, role, upgrade and halt facts are AW's (§5.5 user text, §4.8 pause kinds). A provider's `owner_address` is a labelled provider view (§2.5). When AW pauses a venue, every tax and fee slot of that venue follows FD §1 rule 11; this spec adds no second pause rule.

## 4. Resolving a slot (deterministic)

The summary state of a slot is computed from its observations in this fixed order. The same observations always give the same result. Nothing depends on fetch order or clock.

1. **Terms (ES-14).** On a user-facing surface, drop observations from sources without cleared terms. If none are left and at least one was dropped: `unavailable`, `source-not-cleared`.
2. **Venue pause.** If AW or RA §3.3 reports an authority pause for the venue, or an A8 decode failure: `unavailable`, `venue-program-changed`, for every slot of that venue. If it reports an upgrade pause: fee and tax slots are `unavailable`, reason `venue-paused` (RA §10), shown with the banner text of FD §1 rule 11; other display slots continue with the banner (D1).
3. **Reorged or out-of-scope.** Drop observations from blocks no longer canonical (CHN FN-4). An observation whose scope cannot fill the slot (ES-5) never becomes the summary value. It is listed in the expanded view and stays in the resolution as `unknown`, with the reason its field rule gave (§2.5 to §2.7, §3.2), or `outside-source-scope` where the field rule left it `observed`; step 6 counts it. One exception: a positive tax from a `token-contract` source keeps its presence-only observed-true state (§3.2), because a tax in the token's own code is charged on every path, and it takes part in step 5.
4. **Bark read.** If a `bark-rpc-call` or `bark-rpc-logs` observation in the slot's scope is `observed`, it is the summary (RS S-7). Every other observation that differs is listed in the expanded view (§3.2 first row).
5. **Provider values.** Otherwise take the `observed` provider observations in scope, after the field rules of §2.5 to §2.7 (which already turn a GoPlus tax `"0"`, a holder count `0` and a synthetic pool id into `unknown`).
   - If all agree on the value: the summary is that value, labelled with each provider and its age (RS S-11; whether it counts toward coverage is RS Q5). A presence-only tax observation (§3.2) agrees with any positive rate; the summary is then the rate.
   - **Tax slots (ES-15).** A provider value never resolves to observed 0. A provider 0 is already `unknown` by its field rule (§2.5 to §2.7). This bullet counts only observations in the slot's scope (`venue-path`), plus the presence-only positive tax that step 3 keeps. If one of them reports 0 (for example a Clanker record of 0) and another reports a positive tax, the slot is `unknown`, `sources-disagree`, each value listed. An out-of-scope GoPlus `"0"` (ES-5, step 3) does not count toward `sources-disagree`: GoPlus stays `unknown` in the expanded view, and a positive Clanker record becomes the labelled summary (GTX rule 3; ES-19).
   - If they disagree: `unknown`, `sources-disagree`, each value listed (RS S-8). Never averaged, never the more favourable, never the newer.
6. **Nothing observed.** If any observation is `unknown`, the slot is `unknown` with the reason of the highest-ranked source in §3.1's order (for non-tax slots: Bark read, then registry, then token-security API, then venue API, then aggregator). Otherwise, if any observation exists, the slot is `unavailable` with the reason of the highest-ranked source. With no observation at all: `unavailable`, `not-integrated`.
7. **Render check.** Before rendering, a slot that is not observed-false must not produce absence wording (RS S-2; ES-15). This is a check in the view model, not only in the adapter.

## 5. Freshness

RS S-13 and S-14 apply unchanged: every value shows its age, no stale limit is set yet, and an on-chain value is a point-in-time fact. On EVM the age is measured from the block timestamp for on-chain reads (RA §5.1) and from Bark's fetch time for provider values. A registry "none found" record (§2.3) is a fact at its check time; SCS could not tell whether a later check would find a match, so its age is always shown next to it.

## 6. Type sketch (illustrative; not committed as code)

```ts
type EvmSourceId =
  | "bark-rpc-call"
  | "bark-rpc-logs"
  | "sourcify"
  | "explorer-source"
  | "explorer-data"
  | "goplus"
  | "dexscreener"
  | "geckoterminal"
  | "clanker-api";

type EvmScope =
  | "token-contract"
  | "venue-path"
  | "pool"
  | "address-registry"
  | "provider-label"
  | "history-range";

interface EvmSourceObservation<T> {
  readonly slot: string;                 // "sell-tax", "holder-count", "source-publication", ...
  readonly chain: "eip155:8453" | "eip155:56" | "eip155:84532" | "eip155:97";
  readonly source: EvmSourceId;
  readonly scope: EvmScope;
  readonly target: string;               // lowercase address or pool id
  readonly value: Evidence<T>;           // packages/project/src/types.ts; reasons from RS §1.2, RA §10, §2.9
  readonly fetchedAt: string;            // ISO-8601 UTC, Bark's clock
  readonly block: BlockRef | null;       // RA §5.1; null for off-chain sources
  readonly endpointHost: string;         // host only (RA §10)
  readonly termsCleared: boolean;        // ES-14
  readonly cacheAge: "not-published" | { readonly seconds: bigint };
}

interface EvmSlotState<T> {
  readonly slot: string;
  readonly summary: Evidence<T>;
  readonly summarySource: EvmSourceId | null;
  readonly expanded: readonly EvmSourceObservation<unknown>[];
  readonly droppedForTerms: number;      // ES-14, for the research view
}
```

Tax values use the `FeeRate` shape of RA §7.1 (`numerator`, `scale`), never a float.

## 7. Acceptance tests for the implementing items

The code lands in the items listed in §10. Each rule below gets its own offline test with recorded or synthetic fixtures; no test makes a network call. Fixtures recorded from mainnet keep chain, block hash, finality and fetch time (RA §12 rule 8). Test titles must avoid the seed-phrase word counts that the secret scan flags.

1. **No zero from unknown.** A property test feeds every `unknown` and `unavailable` reason through the tax slot resolver and the view model and checks that no "0", "0%", "0 bps", "no tax", "none" or empty value appears (ES-15).
2. **GoPlus tax on Clanker v5 (lootbank fixture, GTX).** `is_in_dex "0"`, `sell_tax "0"`, no Bark read and no Clanker record: summary `unknown`, `ambiguous`. With the Bark hook read of 1%: summary 1% observed at the read block; the expanded view holds the GoPlus line with its scope sentence.
3. **GoPlus with third-party pools only (AX1 fixture, GTX).** `is_in_dex "1"`, `dex` lists third-party v4 pools, `sell_tax "0"`, Bark read 1.5%: summary 1.5%; `dex` is used for nothing (no pool id, no liquidity, no fee).
4. **Empty GoPlus tax (SCS).** `sell_tax ""`: `unknown`, `field-missing`.
5. **Rate limit (GTX `4029` body).** Every field `unavailable`, `source-error`; never `no-provider-record`.
6. **Batch refusal (SCS finding 6).** A response holding two addresses is discarded; the adapter never builds a multi-address call.
7. **Positive provider tax.** GoPlus `sell_tax` positive, no Bark read: presence observed-true as a provider warning, rate not shown as a rate.
8. **0 with a changer (ES-16).** A Bark read of 0 with a present setter renders "0% now; <role> can change it"; with an unknown setter, "who can change it is not known".
9. **Holder count zero (SCS finding 2).** GoPlus `holder_count "0"` and Clanker `holders` 2: summary `unknown`; the expanded view shows both values side by side.
10. **Sourcify none found (SCS finding 3).** HTTP 404 with `match: null`: the line "No Sourcify match found at <time>"; the `source-match` slot stays "Unavailable — definition pending"; no risk factor, coverage unchanged.
11. **Registry and labels not merged (SCS findings 4 and 5).** Sourcify none found, GoPlus `is_open_source "1"`, Clanker tag `verified`: three separate lines, no badge, and Bark's own text contains none of the words in ES-24.
12. **Synthetic pool id (SCS finding 7).** DexScreener `pairAddress` `<token>:4meme` with null liquidity: `pool-identity` `unknown`, `ambiguous`; the string is never parsed as an address; venue totals do not add 0.
13. **No pool listed (SCS finding 8).** Aggregator lists no pool: `unknown`, `no-provider-record`; no "no pool" text and no zero liquidity.
14. **Logs.** A refused, 429 or partial `eth_getLogs` range never yields "no sells"; a complete finalized range yields the range-named sentence of ES-6.
15. **Mainnet gate.** A mainnet chain without `BARK_MAINNET_READ` gives `unavailable`, `mainnet-read-off` for every Bark read.
16. **Explorer free plan.** The "Free API access is not supported for this chain" answer gives `unavailable`, `not-integrated`, never an empty result.
17. **Terms (ES-14).** On a user-facing surface, observations from a host without cleared terms are dropped, and a slot left with none is `unavailable`, `source-not-cleared`; the research surface still shows them.
18. **Resolver determinism (§4).** The same observations in any order give the same summary, reason and expanded list.
19. **Venue pause.** An AW authority pause makes every slot of the venue `unavailable`, `venue-program-changed`; an upgrade pause leaves display slots with the banner and fee and tax slots unavailable (FD §1 rule 11).
20. **Clanker anti-snipe (GTX WOMSI fixture).** A read inside the window shows the current surcharge with its block time and the exact-output block (ES-18).
21. **Clanker record of 0 (ES-15).** No Bark read, Clanker `sellTaxRate` 0: summary `unknown`, `ambiguous`; the render check finds no absence wording. With GoPlus `sell_tax` positive as well: `unknown`, `sources-disagree`.
22. **Clanker tax absent.** No Bark read, a Clanker record without `extensions.tax`: summary `unknown`, `field-missing`; no default rate is filled.
23. **Out-of-scope GoPlus tax (§4 step 3).** Each GoPlus row of §3.2 run through the §4 resolver with no other observation gives the state and reason in that row's summary column, including a `4029` body (`unavailable`, `source-error`, never `field-missing`), `code` 1 with no entry for the address (`unknown`, `no-provider-record`, never `field-missing`) and `""` with `is_in_dex "0"` (`field-missing`).
24. **Upgrade pause reason.** An upgrade pause makes fee and tax slots `unavailable`, `venue-paused`, with the banner.
25. **Token read on a Clanker v5 token (§3.2 Bark-read row, ES-5).** A Bark token read of 0 at a block, with the Bark hook read `unavailable` (revert or `rpc-error`) and no other observation: summary `unknown`, `outside-source-scope`, never 0; the render check finds no absence wording, and the token read is listed in the expanded view.
26. **Out-of-scope GoPlus `"0"` beside a Clanker record (§4 step 5, GTX rule 3).** GoPlus `sell_tax "0"`, Clanker `sellTaxRate` positive, no Bark read: summary the Clanker rate, observed, scope `venue-path`, labelled "Clanker's record"; never `sources-disagree`. The GoPlus line stays `unknown` with its §3.2 reason in the expanded view.

## 8. Findings

Rated as the owner rule asks (how often × how bad, 1–10 each; below 5 is file only).

| # | Finding | Evidence | Freq | Sev | Score | Disposition |
| --- | --- | --- | --- | --- | --- | --- |
| ES-A | CHN §4.1 defines `unknown` as "Bark has not looked, or the read failed" and `unavailable` as "Bark looked and the source cannot answer". RS §1.1 and RA §10 put a failed read (transport, rate limit) under `unavailable`. An implementer following CHN would map a GoPlus `4029` or a 429 to `unknown`. | CHN §4.1 table; RS §1.1; RA §10 | 5 | 5 | 25 | ES-4 here. A later docs item aligns the two CHN rows with RS (this item's area does not include CHN). |
| ES-B | The Solana GoPlus adapter returns `null` for "no record" and for an error body without `result` alike, so a rate limit reads as "no record". An EVM adapter copied from it would keep the defect. | `packages/venues/src/goplus.ts:84-93` at `4bf83d3e`; RS R-13 | 5 | 4 | 20 | Acceptance test 5 for the EVM adapter. The Solana fix is already RS R-13. |

## 9. Question for Charlie

**Q1. Source match on EVM.** TPS §4.4 keeps "source match" as "Unavailable — definition pending" because no method is approved. On EVM, Sourcify exact matches exist for many venue contracts and some tokens, but SCS found the 10 newest Base tokens and all 25 BSC tokens without a match for an unexplained reason.

- A. Keep "Unavailable — definition pending" on EVM. Show registry records only as dated facts in the expanded view (§3.4).
- B. Adopt a method now: a Sourcify `exact_match` plus Bark's own code-hash comparison at a block gives "Published source matches the deployed code (Sourcify, exact), checked at <time>"; anything else stays definition pending.
- C. As B, and also accept a Sourcify partial match.

**Recommendation: A now.** Revisit B after the proposed Sourcify recheck (`res-evm-sourcify-recheck-24h`, now in `res-evm-data-followups`) shows whether "none found" resolves over time. C is not recommended: what a partial match covers was not checked (SCS gaps).

This is not a money-path question. No fee, price or custody choice depends on it.

## 10. Where the code lands (proposals only; nothing is queued by this document)

| Item | What it takes from this spec |
| --- | --- |
| `evm-03-data-adapters` (CHN §5.2 #7; the `impl-evm-data-adapters` amendment of SCS and GTX) | §2.5 to §2.7 field mappings, ES-11, ES-12, ES-13, ES-14; tests 3 to 7, 9 to 13, 16, 17, 21, 22 |
| `evm-clanker-v5-tax-read` (GTX proposal) | §3.1 source 1, ES-16 to ES-18; tests 2, 8, 20 |
| `evm-02-finality-reads` (CHN §5.2 #6) | §2.1, §2.2, ES-6; tests 14, 15 |
| The token-page model item of RS §5 (R-1 to R-14), extended to EVM | §3.4, §3.5, §4, ES-15; tests 1, 18, 19, 23 to 26 |

They land in BLOOM `main` (the single trunk since the import), under B8 (one pinned viem package for on-chain reads; the HTTP adapters need no viem, CHN PK-6). Tiers and reviewers are set when each item is queued.

## 11. What stays unverified

1. GoPlus EVM tax units (fraction or percent) and whether GoPlus is right for classic fee-on-transfer tokens on v2 pools (GTX).
2. Why GoPlus emits `"0"` on Clanker v5 tokens, and the source of `is_open_source` (SCS, GTX).
3. Sourcify `match` against `exact_match` semantics, why the 10 newest Base tokens had no match, and why no BSC Four.meme token had one (SCS).
4. The meaning of Clanker's `tags.verified` (SCS).
5. The live GoPlus EVM field names beyond those observed in SCS and GTX (checked again by the implementing item).
6. Holder-count bases of GoPlus and Clanker (not published).

## 12. Scope limits

- One new docs file. No code, test, package, dependency, environment variable, fee value or Bark fee. Bark's fee stays 0 (C3; Charlie t228u).
- No network reads in this session; no keys, signing, sends, sign-ups or spend.
- Same-model AI review only; not an audit. Nothing here clears any EVM path for signing, mainnet sends or real funds.
