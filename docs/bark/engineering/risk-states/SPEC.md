# Risk flag states: observed, unknown, unavailable (spec)

- **Status:** proposed spec, docs only. It builds nothing. Queue item `spec-risk-flag-state-mapping`, 9 Dec 2026.
- **Review:** same-model review only; not an audit; nothing here is cleared for real funds.
- **Scope:** how each token-safety flag is stated on the token page. Code that follows from it is built later in bark-recon, or in BLOOM after the import (owner decision 8 Dec 2026 11:27).
- **Extends:** [`docs/TOKEN_PAGE_SPEC.md`](../../../TOKEN_PAGE_SPEC.md) (cited as TPS) by reference. TPS is a delivered document and stays byte for byte. Where this spec is stricter, this spec applies to the flags it names. Nothing here changes TPS's prototype fixtures.
- **Evidence base:** the read-only report `res-safety-data-coverage` (bark-queue `reports/2026-12-08/`, cited as RSDC with its finding numbers F1 to F12). Provider facts below come from that report, which fetched the public docs on 8 Dec 2026. They were **not re-fetched** for this spec.
- **Code citations:** bark-recon commit `821ddd97` (local ref `origin/frontier/round3b-2026-12`, 9 Dec 2026 01:12). Every cited file is byte-identical to the report's commit `8dfd35f7` (checked with `git diff`). Whether GitHub has newer recon merges is **unverified** (no fetch).
- **Fees:** this spec changes no fee amount, rate or split (7 Dec 17:22 H17; 8 Dec F-all). It only says how an unknown fee is shown.

## How to read the basis tags

Every requirement ends with its basis in brackets.

| Tag | Owner decision or binding record |
| --- | --- |
| VISION | VISION.md principles: "Missing evidence never implies safety. Keep fact, interpretation, risk and prediction distinct. Show source, observation time, coverage, confidence and conflicting evidence. ... Preserve unknown, unavailable and observed as separate states." |
| HONESTY | Root `CLAUDE.md` / `AGENTS.md`, "Product honesty": missing evidence is never "safe"; a PR that weakens this is CRITICAL. Adopted by the owner decision of 7 Dec 2026 17:26 #3. |
| N9 | 5 Dec 2026 18:32: an unattributed simulation verdict stays high severity, never safe. |
| F3, F4 B, F5, F1 | 8 Dec 2026 19:10: 0 is a valid fee (F3); missing protection must never read as safety (F4 B); an unreported venue fee shows "unknown", never 0 bps (F5); 0% is the default profile (F1). |
| 6D-4 | 6 Dec 2026 #4: public read-only mainnet data; keep signature or program id, slot, finality and observation date; a detected program change pauses that integration. |
| A8 | 8 Dec 2026 evening A8: an unknown venue layout on mainnet-read data shows "unavailable: venue program changed". |
| 6D-2 | 6 Dec 2026 #2: per-launch liquidity controller, 11% timed / 89% controller-protected. |
| AUDIT | 7 Dec 2026 16:44 #2 and 8 Dec G1: an outside audit is required before mainnet or real funds; reviewed changes are labelled "same-model review plus owner sign-off, not an outside audit". |
| 6D-18 | 6 Dec 2026 #18: "undisclosed paid promotion" is listed misconduct; speed, wallet size or buying early alone never counts as misconduct. |
| 6D-22 | 6 Dec 2026 #22: financial rankings come later. |
| TPS | `docs/TOKEN_PAGE_SPEC.md` §4.4, §4.6, §6 and §8, approved by the owner on 1 Oct 2026 (no aggregate safety score; every flag independently stated; "unknown" vs "unavailable"; transfer restrictions and source match never count toward coverage). |
| PROMO | `docs/recovery/2026-10-19/06_BUSINESS_AND_COMPETITIVE_STRATEGY.md:32`: "Advertising/promotions must not become organic quality signals." |
| new: needs Charlie (Qn) | Not covered by a dated decision. Listed under "Questions for Charlie". Until answered, the recommended option is a proposal, not a rule. |

## 1. The general state rule

### 1.1 Four display states

Each flag has exactly one state at a time. "Observed-true" and "observed-false" are the two values of recon's `observed` state (`packages/evidence/src/evidence.ts:6`).

| State | Meaning | Triggers | Shown as | Counts toward coverage |
| --- | --- | --- | --- | --- |
| **observed-true** | The risk condition is present, for the stated scope. | Bark's own on-chain read at a slot shows it; or a named provider returns a well-formed value that says so. | "Present" plus source, time and scope. | Yes |
| **observed-false** | The risk condition is absent, for the stated scope only. | Bark's own on-chain read at a slot shows it absent; or a named provider returns a well-formed, unambiguous "absent" value. | The flag's own neutral word (for authorities: "revoked", TPS §4.1) plus source, time and scope. Never "safe", "clean" or "no risk". | Yes |
| **unknown** | A check ran, but it gave no usable answer. | Source reached but the field is absent, null or malformed; the provider returned no record for the token; the value is ambiguous by definition (for example GoPlus `is_locked=0`); a sell simulation hit a test-environment failure; sources disagree and Bark has no own read; the provider's method or basis is not published (see Q1). | "Not known" plus the reason. | No |
| **unavailable** | Bark could not run the check this time. | No integration or no approved method yet; source error (transport, auth, rate limit, timeout); mainnet read not opted in; venue program changed (A8); the object does not exist (for example no LP token on a bonding curve). | "Unavailable" plus the reason, in the exact words the reason table gives. | No |

Requirements:

- **S-1.** "Unknown" and "unavailable" never count toward any coverage figure. They count in the denominator (`fields_total`) and never in the numerator (`fields_observed`, TPS §8). [TPS, VISION]
- **S-2.** No state other than observed-false may ever produce absence wording. Unknown and unavailable never render as false, "revoked", "none", "0", "0 bps" or an empty list. [VISION, HONESTY, F4 B, F5]
- **S-3.** Observed-false always names its scope. "Mint authority revoked at slot S" is a fact about one account at one slot. It is not a statement that the token is safe. [VISION, F4 B]
- **S-4.** There is no aggregate safety score. Coverage ("5 of 9 checks answered") is a count of answered checks. It is never shown as a grade, a percentage meter or a safety signal. [TPS §4.4, HONESTY]
- **S-5.** Each unknown or unavailable state carries one reason from the table below. A missing reason is a contract error, not a default. [VISION]
- **S-6.** Wording that Bark writes never uses "safe", "clean", "trusted" or "scam". Recon already enforces this as a lexical backstop (`packages/evidence/src/evidence.ts:46-52`). [HONESTY]

### 1.2 Reason codes

| Reason | State | Exact display text | Basis |
| --- | --- | --- | --- |
| `field-missing` | unknown | "Not known: the source did not report this." | VISION |
| `no-provider-record` | unknown | "Not known: the source has no analysis for this token." | VISION |
| `ambiguous` | unknown | "Not known: the source's answer does not say either way." | VISION |
| `sources-disagree` | unknown | "Not known: sources disagree." (expanded view lists each value) | VISION |
| `method-unpublished` | unknown | "Not known: the source does not publish how it measures this." | new: needs Charlie (Q1) |
| `simulation-test-failure` | unknown | "Not known: the sell could not be simulated (<reason>)." | N9 (test failures are not verdicts), `packages/simulate/src/honeypot.ts:117-125` |
| `not-integrated` | unavailable | "Unavailable — analysis not integrated" | TPS §4.4 (literal string) |
| `definition-pending` | unavailable | "Unavailable — definition pending" | TPS §4.4 (literal string, source match) |
| `source-error` | unavailable | "Unavailable: the source could not be reached. Try again later." Maps to TPS §6 "provider error". | TPS §6 |
| `mainnet-read-off` | unavailable | "Unavailable: mainnet reads are off." | 6D-4; 7 Dec 23:15 Q8 |
| `venue-program-changed` | unavailable | "unavailable: venue program changed" | A8 |
| `no-lp-token` | unavailable | "No LP token exists for this pool type." (see §3) | VISION |

### 1.3 Mapping to existing contracts

| This spec | bark-recon `EvidenceState` (`evidence.ts:6`) | TPS `Field<T>.state` (§8) |
| --- | --- | --- |
| observed-true / observed-false | `observed` with the value | `live` (or `mock` in fixtures) |
| unknown | `unknown`, `value: null` (`evidence.ts:28`) | `unknown` |
| unavailable, reason `source-error` | `unavailable` | `error` |
| unavailable, any other reason | `unavailable` | `unavailable` |

TPS §8 defines "unknown" as "a check was made and the fact could not be resolved" and "unavailable" as "no way to even attempt". This spec keeps both meanings. It adds that a failed attempt (source error) is unavailable in recon's three-state model and "error" in TPS's model, so the two contracts stay compatible. [TPS, VISION]

### 1.4 Sources, precedence and disagreement

- **S-7.** For on-chain facts (authorities, token extensions, LP mint supply, burns), Bark's own read at a slot is the primary value in the summary. A provider that disagrees is shown in the expanded view as "<provider> reports <value>, fetched <time>". [VISION, 6D-4]
- **S-8.** If Bark has no own read and two providers disagree, the summary shows "Not known: sources disagree" and the expanded view lists each value with its source. Bark never averages, never picks the more favourable value and never picks the newer one silently. [VISION]
- **S-9.** Measurements with different bases (for example top-10 token accounts versus top-20) are not a disagreement. They are shown side by side, each with its basis. They are never merged. [VISION]
- **S-10.** Every observed value carries: source, observation time, and, for on-chain reads, slot and commitment (`confirmed` or `finalized`, as `packages/evidence/src/developer-history.ts:5`). Provider values carry Bark's fetch time and say "provider cache age not published" where that is so (GoPlus, RSDC flag 1). [6D-4, VISION]
- **S-11.** Provider-derived observations are labelled with the provider's name. They are not ground truth. [VISION]
- **S-12.** Whether a provider-only observation counts toward coverage is open. Proposal: it counts, labelled with the provider and its age (Q5). [new: needs Charlie (Q5)]

### 1.5 Freshness

- **S-13.** Every flag shows the age of its observation. No stale limit is set yet: recon's freshness policy has no approved thresholds (`packages/evidence/src/freshness.ts:4-12`, open question Q09 in recon's register; its current status is **unverified**), and TPS §4.3 leaves thresholds to later tuning. Until limits exist, the freshness state is "unknown" (`freshness.ts:36-44`) and only the age is shown. [TPS §4.3, VISION]
- **S-14.** Authorities and token extensions can change at any slot. An observation is a point-in-time fact and is shown with its slot or time, never as a permanent property. [VISION]

## 2. Per-flag table

Ids reuse recon's factor ids where they exist (`packages/venues/src/goplus.ts:188-191`, `packages/simulate/src/honeypot.ts:142-157`). "Bark read" means Bark's own on-chain read through the Helius/RPC read allowlist (mainnet only with the public read-only opt-in, 6D-4).

| Id | Flag | Sources (primary first) | Basis and scope | Freshness | When sources disagree | When nothing is known |
| --- | --- | --- | --- | --- | --- | --- |
| `mint-authority` | Mint authority present / revoked | Bark read of the mint account; GoPlus `mintable`; Jupiter `mintAuthority`, `audit.mintAuthorityDisabled`; RugCheck `mintAuthority` | One mint account. Vocabulary exactly "present" / "revoked" (TPS §4.1). | Slot of the read; provider fetch time. | Bark read wins (S-7); else "sources disagree" (S-8). | Unknown (`field-missing` or `no-provider-record`); unavailable on source error. Jupiter `audit: null` is unknown, never "disabled". |
| `freeze-authority` | Freeze authority present / revoked | As above, freeze fields | As above. | As above. | As above. | As above. |
| `close-authority` | Mint close authority | Bark read (Token-2022 extension); GoPlus `closable` | One mint account. | As above. | As above. | As above. |
| `balance-authority` | Authority that can move or change balances (permanent delegate) | Bark read (Token-2022 extension); GoPlus `balance_mutable_authority` | One mint account. | As above. | As above. | As above. |
| `metadata-authority` | Metadata can still be changed | Bark read of the metadata account; GoPlus `metadata_mutable` | One metadata account. | As above. | As above. | As above. Recon parses this today but emits no factor (RSDC F2); the slot must still exist (§5 R-2). |
| `transfer-fee` | Token charges a fee on transfers | Bark read of the Token-2022 transfer-fee extension; GoPlus `transfer_fee` | One mint. Rate shown only from Bark's read (the extension stores basis points; **unverified** in this pass). GoPlus fee units conflict between its two pages by 100× (RSDC F1), so a GoPlus value shows "fee present, rate unverified". The current rate is one fact; who can change it is `transfer-fee-authority` (S-17). | Slot; fee config can be scheduled to change by epoch. | Bark read wins. | Unknown, never "no fee" and never "0 bps" [F5, F3]. A real 0 bps fee from Bark's read is observed-false with the rate shown, because 0 is a valid fee [F3]. With the fee authority present it shows "0 bps now; the fee authority can change it" (S-17). |
| `transfer-fee-authority` | Authority that can change the transfer fee | Bark read of the transfer-fee extension's fee config authority. Provider coverage of this field is **unverified**. | One mint. Vocabulary exactly "present" / "revoked". A raised fee takes effect after an epoch delay and is capped by the extension's maximum fee and 10,000 bps (**unverified** in this pass). No transfer-fee extension on the mint is observed-false ("no transfer-fee extension"). | Slot. | Bark read wins. | Unknown, never "revoked". |
| `transfer-hook` | Transfers run external program code | Bark read of the transfer-hook extension; GoPlus `transfer_hook` | One mint. The current hook program is one fact; who can change it is `transfer-hook-authority` (S-17). | Slot. | Bark read wins. | Unknown, never "no hook". Recon emits no factor for an unknown hook today (`goplus.ts:193-209`, RSDC F3); §5 R-6 fixes that. An extension with no hook program but a present hook authority shows "no hook program now; the hook authority can set one" (S-17). |
| `transfer-hook-authority` | Authority that can set or change the hook program | Bark read of the transfer-hook extension's authority. Provider coverage of this field is **unverified**. | One mint. Vocabulary exactly "present" / "revoked". No transfer-hook extension on the mint is observed-false ("no transfer-hook extension"). | Slot. | Bark read wins. | Unknown, never "revoked". |
| `pause-authority` | Authority that can pause all transfers of the token | Bark read of the Token-2022 pausable extension (its authority and its paused flag). That this extension exists in the Token-2022 release Bark reads is **unverified** in this pass; until the live-shape check confirms it, the slot is unavailable `not-integrated`. | One mint. Vocabulary exactly "present" / "revoked". A mint observed as paused now is also observed-true under `transfer-blocked`. No pausable extension on the mint is observed-false ("no pause extension"). | Slot. | Bark read wins. | Unknown, never "revoked" or "cannot be paused". |
| `transfer-blocked` | Token is non-transferable, new accounts start frozen, or transfers are paused now | Bark read (non-transferable, default-account-state and pausable extensions); GoPlus `none_transferable` / `non_transferable`, `default_account_state` | One mint. GoPlus field names differ between its pages (RSDC F1); the adapter must accept the observed live name only after the live-shape check. | Slot. | Bark read wins. | Unknown. |
| `lp-lock` | LP tokens burned or held by a named locker | See §3. | Per pool. | Slot; unlock time. | See §3. | Unknown. Never "unlocked" (§3). |
| `honeypot` (TPS: "Transfer restrictions") | A sell of a stated size was simulated | Bark's own sell simulation only (`honeypot.ts:100-139`). No surveyed public API gives a Solana token-level sell verdict (RSDC F6). | One sell, one size, one wallet, one slot. Static extension flags above are separate facts, not a sell verdict. | Slot of the simulation. | Not applicable (one source). | Unavailable `not-integrated` until the sell-simulation qualification lands (TPS §4.4 literal string stays). Then see the mapping below. |
| `holder-concentration` | Share of supply in the largest holders | Bark computation over an RPC snapshot (`getTokenLargestAccounts`, top 20 token accounts); GoPlus `holders` (top 10 token accounts); Jupiter `audit.topHoldersPercentage` (N and exclusions not published) | Must name: population (token accounts or owners), N, denominator (mint supply at the snapshot, never "circulating"), exclusions each backed by evidence (`curve`, `pool`, `burn`, `team-vesting`, `known-program-account`, `packages/evidence/src/holders.ts:5`), snapshot slot, truncated flag. | Snapshot slot. | Different bases are shown side by side (S-9); never merged or averaged. | Unknown. A provider number without a published basis is `method-unpublished` (Q1). |
| `developer-history` | Deployer, wallet age, prior tokens, last observed activity, attribution confidence | Bark reconstruction from RPC history; Jupiter `dev`, `audit.devMints`, `audit.devBalancePercentage`; GoPlus `creators` / `creator`; RugCheck `creator`, `events` | TPS §4.6 applies in full: deployer address and wallet age together; prior-token count; per-token last observed activity as type + time + coverage limits; attribution confidence stated. | Time of the newest read. | Shown per source with its attribution method. | "Last observed activity: unavailable" (TPS §4.6). A provider's `dev` attribution has no published method (RSDC F7), so it is `method-unpublished` (Q1). |
| `address-listing` | A provider lists an authority or creator address as malicious | GoPlus `malicious_address` (not parsed by recon today, RSDC F2) | One address, one provider list. A provider interpretation, never a Bark verdict. | Fetch time. | Each listing shown with its source. | Nothing in the summary. The expanded view may say "No <provider> listing observed". Never "not malicious". |
| `source-match` | Deployed program matches published source | None approved | TPS §4.4. | n/a | n/a | Always "Unavailable — definition pending" (TPS §4.4). Not changed here. |

Not risk flags, but covered by this spec because they sit next to risk flags:

| Item | Rule | Basis |
| --- | --- | --- |
| Paid promotion (DEX Screener boosts, ads, paid orders) | §4. Shown only as "Paid promotion", never as a risk or safety signal. | PROMO, 6D-18, VISION |
| Organic-activity score (Jupiter `organicScore`, organic volume) | A provider interpretation with an unpublished method. Expanded view only, labelled as such. Never feeds a risk flag or coverage. | VISION; Q1 |
| GoPlus `trusted_token` | Not a risk flag. Proposal: no negative factor; a value of 1 may be shown in the expanded view as "GoPlus lists this as a well-known token (provider view)". GoPlus itself says a value other than 1 "does not indicate that the token is untrustworthy" (RSDC F4). | new: needs Charlie (Q2) |
| Venue or pool fee in the cost line | An unreported venue fee shows "unknown", never 0 bps. Bark's own platform fee comes from configuration (0% default, F1) and is not touched by this spec. | F5, F1, F-all |

- **S-17.** A setting observed as absent or zero now (0 bps transfer fee, no hook program, not paused) never reads as settled while an authority that can change it is present or unknown. The summary shows both facts together, for example "0 bps now; the fee authority can change it" or "Not paused now; pause authority not known". The setting reads as fixed only when its authority is observed "revoked". 0 stays a valid fee. [F4 B, HONESTY, F3, S-14]

### 2.1 Sell-simulation mapping (`honeypot`)

Recon's classifier (`packages/simulate/src/honeypot.ts:100-139`) and factor (`honeypot.ts:142-157`) map as follows once the simulation is integrated.

| Simulation result | State | Display | Basis |
| --- | --- | --- | --- |
| `sellable` (no error) | observed-false, scoped | "A sell of <size> simulated without error at slot <S>. A larger or later sell can still fail." | F4 B, VISION |
| `reverts`, attributed to the token program | observed-true, high | "A sell of <size> was rejected by the token program in simulation." | current code |
| `reverts`, unattributed | observed-true, high | "The sell simulation failed; the cause was not identified." Never safe, never downgraded. | N9 |
| Test-environment failure (expired blockhash, test wallet cannot pay fees or rent, missing account) | unknown, `simulation-test-failure` | "Not known: the sell could not be simulated (<reason>)." | N9, `honeypot.ts:117-125` |
| Other unclassified failure (`honeypot.ts:137-138`) | unknown today; proposal: high when it is an instruction error (Q3) | — | new: needs Charlie (Q3) |
| Not integrated | unavailable, `not-integrated` | "Unavailable — analysis not integrated" | TPS §4.4 |

- **S-15.** GoPlus's Solana transaction pre-run (`pre_execution`) checks drainer patterns, not sell rejection. Its "not risky" result never sets `honeypot` to observed-false. Sending a user's transaction to a third party is a separate owner decision and is out of scope here. [N9, F4 B, VISION]
- **S-16.** A successful simulation covers one size at one slot. Size-, time- or address-conditioned restrictions can pass it (RSDC F6). The display always says so. [F4 B]

## 3. LP lock

- **L-1.** The LP-lock state is **unknown** unless Bark or a named provider observes either a burn or a hold by a **named locker**. A named locker is a locker program on a reviewed list with its program id. The list comes from the later research item `research-lp-locker-coverage` (bark-recon). Until that list is reviewed, Bark's own check recognises burns only. [VISION, F4 B]
- **L-2.** Observed-true is shown only as "<X>% of LP tokens burned" or "<Y>% held by <locker name>, unlocks <time>", with pool address, source and slot. [VISION, 6D-4]
- **L-3.** Bark never shows "unlocked", "not locked" or "0% locked". The part that is not observed burned or locked is "not known". Example: "40% burned; 60% not known." Whether Bark should ever add a "not in a recognised locker" line is open (Q4). [VISION; Q4]
- **L-4.** GoPlus `is_locked = 0` means "not a locker GoPlus recognises", not "unlocked" (RSDC F5). It maps to unknown, `ambiguous`. GoPlus recognises Raydium and Streamflow lockers only (RSDC F5, docs observed 8 Dec 2026). [VISION]
- **L-5.** **Concentrated-liquidity pools have no fungible LP token.** Liquidity is held in position NFTs. The state is unknown unless a position is observed burned or held by a named locker. "No LP token to lock" never reads as locked or as protected. [VISION, F4 B]
- **L-6.** **Pre-graduation bonding curves have no LP token.** The state is unavailable, `no-lp-token`: "No LP token exists before graduation." This is a fact about the venue. It is not a lock and never counts toward coverage. [VISION, TPS]
- **L-7.** Each pool is stated on its own. The summary names the pool it describes (the primary pool shown in the market section, TPS §4.3) and adds "<n> other pools not checked" when that is so. [VISION]
- **L-8.** When a lock's unlock time passes, the observation becomes "lock expired at <time>" and the current state goes back to unknown until a new read. [VISION]
- **L-9.** GoPlus and RugCheck lock percentages that differ follow S-7 and S-8. Never averaged. [VISION]
- **L-10.** For Bark-launched tokens, liquidity held by Bark's liquidity controller (6D-2) counts as a named lock only when the controller account is read on-chain. The display adds "same-model reviewed, not externally audited" until the outside audit. The controller is devnet/localnet only today. [6D-2, AUDIT]
- **L-11.** "Burned" means only that. It does not imply the token is safe, that other pools are locked, or that authorities are revoked. [F4 B, VISION]

## 4. Paid promotion

- **P-1.** Paid boosts, ads and paid orders (DEX Screener `/token-boosts/*`, `/ads/*`, `/orders/v1/...`; order types include `trendingBarAd`, RSDC F8) never feed a risk flag, coverage, any safety wording, or any ranking or "trending" list presented as organic. [PROMO, VISION, 6D-22]
- **P-2.** An active paid promotion may be shown as an observed fact, labelled "Paid promotion", with source, type, order status, amount where reported, and time. Disclosing paid promotion supports the conduct rule against undisclosed paid promotion. [6D-18, VISION]
- **P-3.** No promotion observed is shown, at most, in the expanded view as "No DEX Screener paid promotion observed". It says nothing about safety. No promotion feed is unavailable, never "not promoted". [VISION, F4 B]
- **P-4.** The AI research section (TPS §4.9) may cite a paid promotion only as a paid-promotion fact, never as evidence of quality or demand. [PROMO, TPS §4.9]
- **P-5.** P-1 to P-4 apply to paid placement from any source, not only DEX Screener. [PROMO]

## 5. Requirements for bark-recon's token page model (proposal for a later code item)

Proposal only. The code is built in bark-recon, or in BLOOM after the import (8 Dec 11:27). It touches the product-honesty boundary, so it should be reviewed as CRITICAL (two fresh reviewers, HONESTY). It must change no fee amount, rate or split (F-all). Citations are to bark-recon at `821ddd97`.

Current gaps:

- `RiskFactor.severity` is `Severity = "low" | "medium" | "high"` with no unknown slot (`packages/tokenpage/src/page.ts:49-58`). RSDC F11.
- `TokenPage.risks` is a free list, and `highestRisk` is `RiskFactor | null` (`page.ts:100-101`, computed at `page.ts:163` and `page.ts:182`). An absent factor and a `null` highest risk can both read as "no risk".
- The severity order has no place for unknown (`page.ts:143`).
- `honeypotFactor` already returns `severity: ... | null` (`packages/simulate/src/honeypot.ts:142-157`), and `SecurityFactor.severity` is `number | null` (`packages/venues/src/goplus.ts:50-56`). Joining them to the page today forces a coercion.
- `securityFactors` emits nothing for an unknown transfer fee or hook (`goplus.ts:193-209`); a test pins exactly four factors (`packages/venues/test/providers.test.ts:181`). It emits a negative trust factor when `trusted_token` is not 1 (`goplus.ts:107`, `goplus.ts:211-217`).
- `AuthorityStatus.authority` is `string[]` (`goplus.ts:18-22`, filtered at `goplus.ts:150-152`); the documented provider shape is an object list with `malicious_address` (RSDC F2, live shape **unverified**).
- `Concentration` is `{ holders, top10Bps, hhi }` with no basis, exclusions, snapshot or unknown state, and its comment says "wallets" (`page.ts:60-66`). Recon's evidence layer already has the right shape (`packages/evidence/src/holders.ts:11-40`, shares of supplied mint supply before exclusions at `holders.ts:29-30`).
- `authenticity.verified` is a plain boolean (`page.ts:105`). TPS §4.4 retired "contract verified" as ambiguous.
- `parseRiskConfig` rejects any severity other than low, medium or high (`packages/cli/src/chart-page.ts:206`, `chart-page.ts:236-238`). The CLI page already keeps `risks: null` for "not configured" (`chart-page.ts:106-107`), which is the right pattern.
- `adaptPageRisks` maps an empty factor list to `null` (`packages/evidence/src/adapters/tokenpage.ts:18-24`), so state per factor is lost.
- The CLI collapses "no record" and a transport error into one failure (`packages/cli/src/commands/risk.ts:8-10`). Fine for an exit code, not for a page adapter.

Requirements:

- **R-1.** `RiskFactor` gets an explicit state: `observed` (with severity), `unknown` or `unavailable`, each non-observed state with a reason code from §1.2. Severity is null or absent when the state is not observed. [VISION, HONESTY]
- **R-2.** The page has one slot per flag id in §2, always present. A flag can never be missing from the page; it can only be unknown or unavailable. [TPS §4.4, VISION]
- **R-3.** `highestRisk` is computed over observed factors only. The page also exposes the count of unknown and unavailable factors. A renderer never shows a null `highestRisk` as "no risk"; when any slot is not observed, the summary says "<n> checks not known". [F4 B, HONESTY]
- **R-4.** The severity sort puts unknown factors in their own group shown in the summary, never folded into "low". [F4 B]
- **R-5.** `honeypotFactor` maps to the `honeypot` slot without coercion, per §2.1. An unattributed revert stays high. [N9]
- **R-6.** `securityFactors` emits an unknown factor for an unknown transfer fee, transfer hook, metadata authority and blocked-transfer setting, and the pinned four-factor test is updated to match. The Bark-read adapter emits the `transfer-fee-authority`, `transfer-hook-authority` and `pause-authority` factors (present / revoked / unknown / unavailable), and the summary pairs each with its setting per S-17. [VISION, HONESTY, F4 B]
- **R-7.** The trust-flag factor follows the answer to Q2. [new: needs Charlie (Q2)]
- **R-8.** `Concentration` carries population, N, denominator, exclusions with evidence, snapshot slot and truncated flag, or is unknown. It reuses the `holders.ts` shape rather than a second definition. "Wallets" is not used for token accounts. [VISION, 6D-18]
- **R-9.** `authenticity.verified` becomes a state with "unavailable — definition pending" as the only value until a method is approved. [TPS §4.4]
- **R-10.** `parseRiskConfig` and `adaptPageRisks` accept and keep the per-slot state from R-1. [VISION]
- **R-11.** Paid promotion is a separate page field, not a `RiskFactor`, and is not an input to any ranking. [PROMO, 6D-22]
- **R-12.** Any venue or pool fee field added to the page can hold "unknown" as well as a number, and 0 stays a valid number. `CostSummary.platformFeeBps` (`page.ts:77-83`) is Bark's configured fee and is out of scope. Any change near fee fields needs Charlie's merge as sign-off. [F5, F3, F-all]
- **R-13.** The page adapter splits "no provider record" (unknown) from "source error" (unavailable). [VISION, TPS §6]
- **R-14.** Fixtures prove each rule: at least one unknown and one unavailable slot per flag type; an unknown fee that renders "unknown", not "0 bps"; a 0 bps fee with a present fee authority that renders both facts (S-17); an LP lock with a burned part and a "not known" remainder; an unattributed revert at high. [TPS §8.1, N9, F5]

Suggested order (proposal): the read-only live-shape check (`res-safety-live-shape-verification`) and `research-lp-locker-coverage` first; then a GoPlus adapter item (RSDC proposed `venues-03-goplus-risk-states`); then the page-model item for R-1 to R-14. The sell-simulation qualification (RSDC proposed `simulate-02`) decides when `honeypot` leaves "not integrated".

## Questions for Charlie

**Q1. Provider values whose method is not published.** Jupiter `topHoldersPercentage`, `dev`, `devMints` and `organicScore`, and GoPlus `malicious_address`, have no published method or basis (RSDC F7, F8, F9).

- A. Show them only in the expanded view, labelled "provider view, method not published". They never count toward coverage and never fill a summary slot, which stays "Not known". Exception: a provider listing an address as malicious is shown in the summary as "<provider> lists <address> as malicious (provider view)", because hiding a warning is the riskier error.
- B. Treat them as unknown and do not show them at all until each method is qualified.
- C. Show them in the summary, labelled with the provider.

**Recommendation: A.** It keeps the evidence visible without presenting an unknown basis as a fact.

**Q2. GoPlus `trusted_token`.** Recon shows "GoPlus does not mark this token as trusted" (severity 0.3) whenever the value is not 1. GoPlus says such a value does not mean the token is untrustworthy (RSDC F4).

- A. Drop the negative factor. Show a value of 1 only in the expanded view as "GoPlus lists this as a well-known token (provider view)", never as safety.
- B. Keep a factor, three-stated (listed / not listed / unknown), with neutral wording and no severity.
- C. Keep it as it is.

**Recommendation: A.** The current factor fires on most memecoins and says nothing reliable either way.

**Q3. Unclassified sell-simulation failures.** Recon maps a failure that is neither a known test-environment failure nor a custom program error to "unknown" (`honeypot.ts:137-138`). N9 covers unattributed reverts.

- A. Treat any instruction error that is not a listed test-environment failure as an unattributed revert: high, never safe. Transaction-level errors that are not instruction errors stay unknown.
- B. Keep all unclassified failures unknown, with the raw reason shown.
- C. Treat every unclassified failure as high.

**Recommendation: A.** An instruction that fails on the sell path is a revert even when it has no custom code. A keeps N9's intent without turning infrastructure errors into alarms.

**Q4. "Not in a recognised locker".** Bark may never say "unlocked" (L-3). The question is whether it may say anything more than "not known".

- A. Lock state is only burned, held by a named locker, or "not known". Nothing else.
- B. Also show "<Z>% not held by any of the <n> lockers Bark checks (list)", as an observed fact with the locker list, once the locker list is reviewed.
- C. Show "unlocked" when no recognised locker or burn is found.

**Recommendation: A now, B after `research-lp-locker-coverage` is reviewed.** C would raise false alarms for tokens locked in lockers Bark does not know.

**Q5. Provider-only observations and coverage.** When only a provider (no Bark read) reports a value, for example GoPlus "mint authority revoked":

- A. It counts toward coverage as observed, labelled with the provider and its age.
- B. It is shown, but does not count toward coverage until Bark's own read confirms it.
- C. It is unknown until Bark's own read confirms it.

**Recommendation: A.** The source and age are on screen, and B or C would leave most tokens at near-zero coverage until Bark's own reads cover every flag.
