# Official protocol and public launch-flow qualification

25 October 2026; source-only review at base `abf0883b8189975d4be8c05cd4744b9a700b989d`.

**Result:** Raydium is a substantive reuse candidate, not an awarded production adapter. Its current documentation describes a LaunchLab locked/burned LP path that does not establish the required whole-core migration right. Direct-funded CPMM is a separate path. Exact SDK/IDL/documentation discrepancies must be reconciled before a real builder is chosen. A provider-neutral, unsigned local mock can proceed independently with unresolved fields visible.

The latest owner instruction prioritizes **launchpad first, marketplace second**; it supersedes the former post-public-launch shipping deferral. It does not authorize Phase B–F production work, live RPC, wallet connection, signing, broadcasting, funds, credentials, infrastructure, deployment or new spending. The five-engineering-day/$0 checkpoint remains. No public provider selection, fee schedule, licensing clearance or launch readiness is implied. Bark branding and the selected visual direction are unchanged.

## Evidence and reproducibility

The [capsule](../../../../../phase-a/launchpad/research/REUSE-DECISION.json) records the reuse choices and minimum tools before the capture helper. Read-only Git object fetch, Python standard library and public source GETs were sufficient. No dependency was installed; no upstream SDK, sample, program, build script or transaction was executed.

| Repository | Independently fetched commit | Inspected license evidence and qualification |
|---|---|---|
| raydium-io/raydium-cp-swap | `f4b9b26342afe9122d5ff67cd7a4f19ded4ac0a5` | Root Apache-2.0 text retained; retain notices and review exact reused components. 76 tree paths. |
| raydium-io/raydium-sdk-V2 | `e2e8bcd865189c994682a9477ec8eaf1e2da8aaf` | Package 0.2.74-alpha and root GPL-3.0 text retained. Commercial use is not categorically prohibited, but conveying/combined-work/source obligations require review; a wrapper is not automatic avoidance. 149 paths. |
| raydium-io/raydium-sdk-V2-demo | `003d9045830033e5ef4178d6db129d83f93e1c7f` | **Package declares GPL-3.0** despite absent root LICENSE; dependency is SDK **0.2.70-alpha**. Null/omitted metadata is not the license conclusion. 108 paths. |
| raydium-io/raydium-idl | `e7e0c96fe77bcf6a020b84a44c47a722aac8e359` | Four-file tree has no license or license declaration. Published interfaces do not confer blanket source reuse rights. |
| MeteoraAg/dynamic-bonding-curve | `91e696eef6a3764157220f6c104f079b7830fc04` | Actual `license.md` is a custom **Non-commercial Licence**; commercial program copying/forking is not cleared. Separately evaluate existing-venue integration and any client SDK terms. 276 paths. |
| pump-fun/pump-public-docs | `639b87fb45c3adeffa6f7c4a1bf0cb85e392bf22` | Public documentation source; no root license found in fetched tree. Observational flow reference, no code reuse award. |

[Repository pins](../../../../../phase-a/launchpad/research/REPOSITORY-PINS.json) include observed HEADs and tree inventory hashes. Ignored bare object caches are retrieval aids, not committed full-tree backups. The portable capsule retains **42 selected exact source/package/license/IDL samples**, **18 official documentation source files**, **four earlier policy documents**, six tree inventories and npm metadata. Only selected samples and documents were substantively inspected; tree counts do not mean every file was read.

[Documentation pins](../../../../../phase-a/launchpad/research/DOCUMENTATION-PINS.json): Raydium English source `raydium-docs-v1@36823847c22064f9ba0aa4d931f2a181fbbcd5a5`; upgrade notes `raydium-docs@09d705ffc044430a6d6aa888f096f176df7077af`; Meteora docs `c4cf8143ab29390dddab9b0cbfdc80b07572c756`; Solana docs `82302aeb60c3f274f7a7e650a84041b1c2eff708`. Exact GitHub source bytes are not proof that a rendered website or a deployed program matches them.

The npm registry reports SDK 0.2.74-alpha GPL-3.0, integrity `sha512-OD+GeNHuIYMyfsSfKzeIvrPQj/akqiKz3cKnKB/f5jQG67LZsxUCoYYL2QwDsrKiV65aEsuWeBeuSAJthiQwxw==`, 825 files and 190,327,543 unpacked bytes. These are **registry claims**: tarball not fetched or integrity-verified; `gitHead` absent. Equal version strings do not prove npm build correspondence to the Git pin. No SDK install is needed for the mock.

Run from the repository root, offline:

```sh
python3 phase-a/launchpad/research/collect_sources.py
python3 phase-a/launchpad/research/verify_evidence.py
python3 -m unittest discover -s phase-a/launchpad/research -p 'test_*.py' -v
```

The first command verifies existing samples. `collect_sources.py --capture` is a deliberate source-text refresh from already fetched exact objects, not an automatic download/install. The verifier checks hashes, sizes, Git blob identities, safe paths, inventories and selected interface facts. Its three tests include a same-length source mutation and path escape rejection. These are evidence-tool tests, **not protocol/runtime/security acceptance**. All production qualification remains unrun. Raw third-party whitespace is retained explicitly; authored documentation and tools retain ordinary whitespace checks.

## Interface facts and discrepancies

| Evidence | Source-level finding | Consequence |
|---|---|---|
| SDK `launchpad/instrument.ts`, `launchpad.ts`; LaunchLab IDL | Legacy `initialize()` throws a deprecation error; higher builder chooses V2 or Token-2022. All three literal discriminators match the IDL. V2 adds `amm_fee_on`; Token-2022 adds optional transfer-fee parameters and CPMM migration constraint. | A matching discriminator is not proof that an instruction succeeds. Do not use legacy initialization or silently approve token mechanics. |
| LaunchLab IDL versus September upgrade notes | IDL still gives `migrate_to_amm` three arguments (`base_lot_size`, `quote_lot_size`, `market_vault_signer_nonce`) and OpenBook accounts. Official newer notes remove these arguments and nine accounts and say legacy Initialize always fails `NotApproved`. | A material release/interface mismatch. No combined production builder can be qualified from these snapshots. Historical decoding definitions can intentionally remain present. |
| CPMM Rust `states/config.rs`, SDK `cpmm/layout.ts`, CPMM IDL | Rust/SDK expose `creator_fee_share_rate`/`creatorFeeShareRate`; IDL omits it and retains 15 padding words versus 14 in source. Total config length can remain 236 bytes. Source also exposes newer fee-share instructions. | Equal account size is not equal schema. Decode/config/fee handling requires a release-aligned interface. |
| Official address and upgrade documentation | Documents LaunchLab and locking-program source as not public; describes current owner/allowlist/config behavior. | Published SDK/IDL/docs are not full program source, deployed hash, upgrade-authority verification or current account state. |

The IDLs publish LaunchLab `LanMV9sAd7wArD4vJFi2qDdfnVhFxYSUg6eADduJ3uj` and CPMM `CPMMoo8L3F4NbTegBCKVNunggL7H1ZpdTHKxQB5qKP1C`. These are **source bindings only** here: no RPC, deployment bytecode, current configuration or admin authority was queried. The SDK's account-reading paths are inspected text, not executed observations.

## Protection fit against the existing owner contract

The [preserved policy sources](../../../../../phase-a/launchpad/research/POLICY-REFERENCES.json) retain exact earlier wording. The common specification requires fee collection without arbitrary principal withdrawal/transfer/approval and rights-preserving **whole-core same-chain migration**. An unlocked remainder is not equivalent. The later historical owner quote “Choose Candidate A and compare funding assets” selected provisional DBC **11% released together after 25 hours, 89% controller-protected** for qualification. Earlier pending-selection snapshots do not undo that approval; neither approval nor this review proves venue feasibility.

| Candidate | What the inspected evidence supports | Unclosed protection/economics gap |
|---|---|---|
| LaunchLab curve → CPMM | GlobalConfig sets quote/curve/floors/fees and migration signer; PlatformConfig adds bounded platform/creator/recipient settings. Newer docs aggregate `platformScale + creatorScale` into platform-locked LP; burnScale is permanently burned. Fields sum 1,000,000. New writes require creatorScale zero; historical creator Fee Keys survive. | Burn & Earn docs say principal **can never be withdrawn**; Fee Key transfer moves fee-stream rights only. No ordinary unlocked whole-core destination is described. Documented path therefore fails to establish required whole-core migration compatibility; preserve as a fit conflict until a compatible mechanism is proven or the owner explicitly accepts a changed right. No silent waiver. |
| Direct-funded Raydium CPMM | Both explicitly funded amounts set initial price, with no curve graduation or inherited 80/20 allocation/25,000 target. Rust computes integer sqrt liquidity, retains 100 minimum LP units and mints liquidity minus 100 to creator. Withdrawal requires LP-owner signer, burns LP and enforces output minima/transfer fees. Plain initialize sets creator fee disabled; permissioned path differs. | A creator wallet with ordinary redeemable LP is not a constrained protected holder. A permanent lock reintroduces migration conflict. Require separately qualified control path, residual/dust accounting, permissioned-fee eligibility and creator-entitlement reconciliation; do not promise full pool drain or automatic creator fee support. |
| Meteora DBC → DAMM v2 comparison | Source has unlocked/permanent/vesting allocations and integer rounding; docs require at least 10% locked after one day and cap v2 vesting at two years. | Preserve the approved 11% **cliff**/25h intent, not an invented linear release. Full configuration, one-billion supply buffer/net targets, post-expiry constrained holder and whole-core migration remain unproven. Moving only 89% is not approval-compliant. Source commercial reuse also has the noncommercial-license gate. |

No native fee, configuration example or documentation range becomes a Bark fee selection. Existing modeled service/creator/support/referral/cashback inputs remain their recorded provisional hypotheses, with exact base, deduction order and recipients unresolved where already open. Current migration charges, quote admission, config mutability, provider signer recovery and the fee waterfall cannot be established without additional qualified evidence. Do not double-charge provider and Bark creator/referral entitlements.

## Public flow observations and access limits

[HTTP receipts](../../../../../phase-a/launchpad/research/PUBLIC-HTTP-RECEIPTS.json) retain actual results. All ten initial non-GitHub page requests failed before page content with `Tunnel connection failed: 403 Forbidden`, including the five Raydium paths, Meteora, Solana, `https://stonk.fun/launch` and pump.fun. Some guessed GitHub source paths returned 404; correct official source paths were subsequently captured. Official GitHub source access was an available independent route, not a claim that blocked pages were viewed. One large navigation catalogue was hashed for route discovery and intentionally not retained; its receipt says so.

- **StonkFun:** exact attempted URL recorded above; even that domain is not corroborated by a successfully viewed first-party page in this task. PROMPTS reports a mandatory terms gate; this agent did **not** independently observe it because transport failed first. No terms were accepted or bypassed. Quote assets, fees, Raydium relationship and actual launch steps remain unverified. This does not block independent protocol qualification or the mock.
- **Official Raydium flow source:** title/symbol/art/description/social metadata, curve settings, optional initial buy and graduation/fee information are useful information-architecture observations. Direct CPMM funding flow is distinct. Broad flow wording (“automatic” migration, arbitrary quote selection or pre-minted supply transfer) cannot override exact configuration/signer/interface constraints. No UI assets or application code are copied.
- **Official pump.fun source:** `create_v2` describes Token-2022 metadata and supported quote-mint inputs, with default SOL and a USDC example. This is not a Bark token-extension/quote approval. Its program README describes curve graduation to **PumpSwap**, then LP burning: do not infer a current Raydium relationship or use that to describe StonkFun. Bark's proposed marketing token remains distinct from operating Bark's launchpad or blockchain.
- **Solana authority/transaction docs:** mint, freeze, token-account owner/close and extension authorities are separate roles. Revoking a role is permanent; a transaction needs its applicable signatures and lifetime controls. Source tutorial samples were read as text, never run. Revoking mint authority alone does not prove every extension/LP/admin path safe.

## Ready local mock boundary and reserved production gates

Ready independently of provider choice: a local provider-neutral draft/configuration digest; separate curve and direct-funded path descriptions; explicit asset units, supply/allocation/net-target/fee/right fields; synthetic validation and visible unavailable evidence; receipts bound to a mock correlation ID and configuration. Every display remains **SIMULATED / UNSIGNED**, with no genuine creation, settlement or launch-ready claim. Unknown deployed program/configuration, quote admission, fee values, authorities and LP protections stay unknown. No transaction bytes, blockhash request, keypair, wallet, RPC, SDK, signing, broadcast or live adapter is needed. Shared-intelligence ownership remains AstraSol-side; this research creates no duplicate engine.

Before any production adapter or venue award, obtain and independently review:

1. Release-aligned SDK/IDL/source/documentation and reuse rights; npm build correspondence if that artifact is used; exact deployed code/upgrade authorities and audited dependency versions.
2. Actual GlobalConfig/AmmConfig/platform/quote identities, mutable bounds, fee owners, migration signer and outage/recovery path. Published program addresses alone are insufficient.
3. Integer supply/buffer/allocation conservation, fee waterfall, final fill/surplus, net migration receipts, Token-2022 extension admission and creator fee/claim rights, including default and vested-team variants.
4. A constrained holder and fee-claim path that prohibit principal escape, preserve accrued liabilities and prove whole-core migration/failed-migration recovery. Fee Key transfer is not proof. If impossible, return the exact rights trade-off to the owner.
5. Independently reviewed malicious-admin, replay/concurrency, outage/recovery and venue-specific tests; operator/legal/region and funding/cost authority. No production or live qualification suite was run here.

The selected source-only research queue is complete. Source/release/LP compatibility and StonkFun access are real evidence gaps; no invented owner-permission barrier blocks the local mock. Additional whole-application or chain experiments are not silently started. Observable collection began `2026-10-25T20:48:33Z`; the completion receipt records the end time and checks. Effective model/effort/Fast/token usage/provider cost are unobservable; no new spending or configuration change occurred.
