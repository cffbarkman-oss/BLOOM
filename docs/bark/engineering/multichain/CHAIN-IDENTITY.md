# Chain identity and `{chain, address}` keying for Base and BNB

Queue item `spec-multichain-chain-identity`, written 9 Dec 2026. **Spec only.** It changes no code in BLOOM or bark-recon and no fee amount, rate or split. Same-model review only; not an audit; nothing here is cleared for real funds.

| Fact | Value |
| --- | --- |
| Code read | bark-recon `origin/frontier/round3b-2026-12` at `97d64975` (9 Dec 2026), read with `git show` / `git grep` only. Nothing was built or run. All `path:line` citations below are at this commit. |
| Inputs | `res-base-bnb-survey` (8 Dec, findings F1–F7), `res-bnb-venue-dossiers` (9 Dec, BNB finality notes), `res-bsc-testnet-read-path` (9 Dec, FN-6 endpoint wording only). All are queue reports on netcup, not in git. |
| Owner decisions applied | 8 Dec evening B5, B6, B7, B8; 7 Dec 17:22 H09 (Solana first, then Base and BNB); 7 Dec 17:26 #1 (Base/BNB are Bark's own work); 6 Dec #4 (N6 mainnet reads), #7 (unknown outcome), #26 (preserve roadmap interfaces); 7 Dec 23:15 Q6 b, Q8 a; 8 Dec 11:27 (no duplicate work); 8 Dec I1, I7; 8 Dec B2; F-all; VISION non-negotiables. |
| Where the code lands | In BLOOM **after** the bark-recon import (Q6 b: new feature work goes to BLOOM after the import; B8: the EVM package starts after the import). The import is a root-level merge (I1), so recon paths cited here keep their paths. |

Statements about recon behaviour are **as read, not run**. Anything not checked in this session is marked **unverified**.

## 0. The problem in one paragraph

bark-recon keys assets by a bare string that is, in practice, a Solana mint. `TokenIdentity` and `MarketSnapshot` have a `mint` and no chain (`packages/venues/src/types.ts:8-27`). `VenueAdapter.getToken(mint)` and `getMarket(mint)` take only that string (`packages/venues/src/types.ts:40-46`). The projection's venue registry is a map keyed by the Solana program id alone (`packages/projection/src/accounts.ts:85`, `:219-227`), looked up with `registry.get(event.programId)` (`packages/projection/src/projection.ts:366`, `packages/projection/src/pipeline.ts:203`). On EVM chains the same 20-byte address can exist on Base and on BNB with different contracts behind it (for example the canonical Permit2 address is the same on both, survey §A5/§B4). Without a chain in the key, a Base fact could be read as a BNB or Solana fact. That breaks the first VISION principle: missing or wrong evidence must never read as a fact. Two places already go beyond Solana. Backpack's asset-registry reader normalises chain labels to Bark short slugs (`base`, `bsc`, `ethereum`, …; `packages/venues/src/backpack.ts:226-259,268-271`) and resolves a *symbol* to one contract per chain (`:361`, `:406`). The server's listing route accepts a free-text `{chain, address}` (`packages/server/src/routes/listing/http.ts:84,94`). Neither has a per-family canonical address form (2.1). The good news: `packages/project/src/types.ts:4,12-20` already models `Chain` and `CanonicalTokenId {chain, address}`, and the projection already keys projects by `[event.chain, event.mint]` (`packages/projection/src/projection.ts:354`). This spec builds on those.

## 1. Identity model

### 1.1 Chain keys

A **chain key** names exactly one network. Two networks never share a key. A testnet is a different chain from its mainnet.

| Chain key (proposed, see Q1) | Family | EVM chain id | Network kind | Native asset | Use allowed today |
| --- | --- | --- | --- | --- | --- |
| `solana:mainnet` | solana | — | mainnet | SOL, 9 decimals | public read-only, opt-in `BARK_MAINNET_READ` (6 Dec #4, Q8 a) |
| `solana:devnet` | solana | — | devnet | SOL | read; signing only with the capped devnet wallet (AGENTS.md) |
| `solana:localnet` | solana | — | localnet | SOL | read and local signing |
| `eip155:8453` (Base) | evm | 8453 | mainnet | ETH, 18 decimals | public read-only, opt-in `BARK_MAINNET_READ` (6 Dec #4, Q8 a, B5) |
| `eip155:84532` (Base Sepolia) | evm | 84532 | testnet | ETH | read only; no EVM signing is approved yet |
| `eip155:56` (BNB Smart Chain) | evm | 56 | mainnet | BNB, 18 decimals | public read-only, opt-in `BARK_MAINNET_READ` (6 Dec #4, Q8 a, B5) |
| `eip155:97` (BSC testnet) | evm | 97 | testnet | tBNB | read only; no EVM signing is approved yet |

Chain ids 8453, 84532, 56 and 97 are from the survey (Base docs and Etherscan's chain list, accessed 8 Dec). The `solana:mainnet` style follows the Wallet Standard ids recon already uses (`packages/wallet/src/standard.ts:17,88`). The full CAIP-2 Solana form (`solana:<genesis-hash prefix>`) is **unverified** in this session; Q1 decides which form is stored.

Requirements:

| ID | Requirement | Basis |
| --- | --- | --- |
| CI-1 | Every asset, pool, venue contract and wallet reference outside Solana-only code carries a chain key from a closed registry. A string not in the registry is "unknown chain", never a default. | B5–B8; VISION (unknown is not a value); 6 Dec #26 |
| CI-2 | The registry is data in a zero-dependency module. Adding a chain is one reviewed registry row plus tests. | B8 (no-dependency rule stays for the money core) |
| CI-3 | Each row records family, network kind, native asset symbol and decimals, and whether mainnet reads need the `BARK_MAINNET_READ` opt-in. Mainnet rows always need it. | 6 Dec #4; 7 Dec 23:15 Q8 a |
| CI-4 | No row grants signing. EVM signing on any network needs its own later owner decision (capped wallet, caps, cluster check), like the Solana devnet wallet rule. | AGENTS.md money rules; 8 Dec R1–R11 pattern |
| CI-5 | The canonical form of a chain key is chosen once (Q1). Provider-specific chain names (DexScreener `chainId`, Birdeye `x-chain`, GoPlus path, Backpack `blockchain` label and its slug) are mapped from the key in one table per provider, never stored as identity. | new: needs Charlie (Q1) |

Provider names known today: DexScreener uses a string `chainId` (`solana` in `packages/venues/src/dexscreener.ts:32,102,114`); Birdeye uses `x-chain: solana` (`packages/venues/src/birdeye.ts:54,100`) and documents `base` and `bsc` (survey §C); GoPlus uses a Solana path `/api/v1/solana/token_security` (`packages/venues/src/goplus.ts:88`). The GoPlus EVM path format is **unverified**. Backpack's asset registry labels each contract with a `blockchain` string ("Base", "Bsc", "Ethereum", "Solana" in tests: `packages/venues/test/backpack-overrides.test.ts:6-8`, `backpack-policy.test.ts:6-7`, `backpack-assets.test.ts:9`). `chainSlug()` folds it through `CHAIN_ALIASES` (`packages/venues/src/backpack.ts:226-259`) to a short slug such as `base` or `bsc`, and an unknown label becomes its own lowercased slug (`:268-271`). These slugs are Backpack's provider names; how they relate to the stored key is part of Q1.

### 1.2 Address format per chain family

| Family | Format | Canonical stored form | Equality | Checksum |
| --- | --- | --- | --- | --- |
| solana | base58 string that decodes to 32 bytes (`packages/solana/src/public-key.ts:4,25-26`) | the string exactly as given; **never change its case** (base58 is case-sensitive) | byte-exact string | none (base58 has none; the 32-byte length is the only check) |
| evm | `0x` + 40 hex digits (20 bytes) | lowercase `0x…` | lowercase string | EIP-55 mixed-case checksum (keccak-256 of the lowercase hex). Used for input checks and display only. |

| ID | Requirement | Basis |
| --- | --- | --- |
| AD-1 | Canonicalisation is per family. A Solana address is never lowercased or trimmed of meaningful characters; an EVM address is always lowercased before it is used as a key. | VISION (identity must be exact); survey F1 |
| AD-2 | Canonicalisation is idempotent: `canon(canon(x)) === canon(x)` for every valid input. Property-tested. | engineering, follows AD-1 |
| AD-3 | An EVM address with mixed case whose EIP-55 checksum fails is **rejected**, not repaired. An all-lowercase or all-uppercase address carries no checksum; its handling is Q4. | new: needs Charlie (Q4) |
| AD-4 | The zero-dependency identity module checks EVM **format** only (`0x` + 40 hex) and lowercases. EIP-55 checking needs keccak-256, which lives in the EVM package (§3), so the money core never needs a hash library. | B8 |
| AD-5 | Display shows the EIP-55 form for EVM addresses and the exact base58 for Solana, always next to the chain name. | VISION (show source and coverage) |
| AD-6 | The zero address and the EVM "native" placeholder addresses some APIs use (for example `0xeeee…eeee`) are never treated as a token. Native assets use the explicit native form (1.3). | VISION (unknown, unavailable and observed are separate) |

### 1.3 Assets

An asset is identified by `{chain, kind, address}`:

- `kind: "token"`: an SPL mint (Solana) or an ERC-20 contract (EVM), keyed by the canonical address.
- `kind: "native"`: the chain's native asset (SOL, ETH on Base, BNB on BNB Smart Chain). It has no address. Wrapped forms (WSOL, WETH, WBNB) are separate `token` assets.

| ID | Requirement | Basis |
| --- | --- | --- |
| AS-1 | **A token on two chains is two assets.** USDC on Base and USDC on BNB are different `{chain, address}` keys, with their own decimals, supply, holders, authority facts and risk evidence. Nothing is merged by symbol, name, logo or equal address. A **symbol lookup** such as Backpack's `resolvePreferred` / `resolveWithOverrides` (`packages/venues/src/backpack.ts:406,481`) is allowed: it returns one `{chain, address}` with a stated `reason` and lists the other chains as `alternatives`, and it merges no facts across them. Its result is a pointer to one asset, never a combined asset. Before such a result is used as a key, its address goes through `canonicalAddress` (AD-1). | VISION (fact vs interpretation; missing evidence never implies safety); survey F1 |
| AS-2 | Equal address strings on two chains are unrelated until evidence says otherwise. Bark v1 does not link assets across chains. A later link (for example an issuer-published bridge list) would be a separate evidence fact with a source, not part of identity. | VISION; AGENTS.md (do not design for rare future cases) |
| AS-3 | Native is never inferred from a missing address. Recon already holds this rule for Solana trades ("absence is unknown, not native SOL", `packages/projection/src/source.ts:17`); it extends to EVM. | VISION; existing recon rule |
| AS-4 | Decimals are evidence per `{chain, address}`. ERC-20 `decimals()` is optional in the standard, so on EVM decimals can be `unavailable`. Bark never defaults to 18 (EVM) or 9 (SOL). An amount without decimals evidence is shown in base units with a "decimals unknown" label, or not shown. | 6 Dec #1 (atomic units, exact); VISION |
| AS-5 | Fee fields keep today's shapes. Venue, LP and network fees on Base and BNB are disclosed per venue; an unreported venue fee is "unknown", never 0 bps. This spec adds no fee field. | B5; F2, F5; F-all |

## 2. Migration plan for bark-recon's types

Goal: EVM data can flow through the same types, **while every Solana adapter, fixture and test keeps its behaviour**. Compatibility rule for steps M1–M4:

> No existing Solana output object gains, loses or renames a field. The chain is carried beside the record (adapter property, map key or wrapper), not inside it. Existing tests run unchanged and pass.

### 2.1 What recon has today

| Place | As read at `97d64975` | Effect |
| --- | --- | --- |
| `packages/venues/src/types.ts:8-15` | `TokenIdentity {mint, symbol, name, decimals, …}` | no chain |
| `packages/venues/src/types.ts:17-27` | `MarketSnapshot {mint, …, observedAt, source}` | no chain; `source` is provenance only |
| `packages/venues/src/types.ts:40-46` | `VenueAdapter {id, capabilities, search, getToken(mint), getMarket?(mint)}` | chain-neutral shape, no chain field |
| six adapters | `implements VenueAdapter` in `axiom.ts:25`, `birdeye.ts:27`, `dexscreener.ts:68`, `fomo.ts:38`, `jupiter.ts:56`, `pumpfun.ts:41` (all `packages/venues/src/`) | Birdeye, DexScreener and GoPlus hardcode Solana (see 1.1) |
| `packages/project/src/types.ts:4` | `export type Chain = string` | free text |
| `packages/project/src/types.ts:12-20` | `CanonicalTokenId {chain, address}`, `PoolId {chain, address}` | **already the target model** |
| `packages/project/src/types.ts:41-43` | `AssetIdentity` = `projectToken {projectId, chain, decimals}` or `chainAsset {assetId, chain, decimals}` | chain present; decimals not evidence; no native kind |
| `packages/project/src/types.ts:50-55` | `WalletAssociation {chain, address, visibility?}` | chain present |
| `packages/quote/src/types.ts:5-9` | `AssetIdentity {chain, assetId, decimals}` | chain present (a second, separate type) |
| `packages/curve/src/types.ts:13-16` | `QuoteAsset {assetId, decimals}`, TODO(Q01) | no chain; curve is chain-neutral math |
| `packages/projection/src/source.ts:7` | `Commitment = "confirmed" \| "finalized"` | Solana commitment names |
| `packages/projection/src/source.ts:26-34` | `FixtureObservation {chain, mint, programId, commitment, observedAt, …}` | chain present but validated only as non-empty text (`source.ts:89`) |
| `packages/stream/src/events.ts:22-37` | `EventEnvelope {id, kind, source, slot, transactionIndex?, index, blockTime, signature, mint?, pool?, payload}` | Solana location fields; no block hash |
| `packages/projection/src/accounts.ts:77-85` | `VenueDefinition {programId, name, role, accounts, decodeTrade?, decodeInstruction?}`; `VenueRegistry = ReadonlyMap<string, VenueDefinition>` | keyed by program id only (survey F7) |
| `packages/projection/src/accounts.ts:219-227` | `createVenueRegistry` rejects empty or duplicate program ids, copies entries | key = `programId` |
| `packages/projection/src/projection.ts:354-366` | project identity key `JSON.stringify([event.chain, event.mint])`; venue lookup `registry.get(event.programId)` | project key is chain-scoped; venue lookup is not |
| `packages/projection/src/pipeline.ts:24,203,402-403` | `ProgramRegistry` keyed by program id; same `get(event.programId)` lookups | key = `programId` |
| `packages/integration/test/fixtures/launchpad.synthetic.ts:138-140` | a test builds a `VenueRegistry` as a raw `new Map([[programId, …]])` | the plain-program-id key is part of the test contract |
| `packages/tokenpage/src/page.ts:41` | page subject must have `chain === "solana"`; tests check that `"ethereum"` is refused (`packages/tokenpage/test/page.test.ts:129`) | Solana-only gate, fails closed |
| `packages/venues/src/backpack.ts:226-271` | `CHAIN_ALIASES` and `chainSlug()`: labels fold to Bark short slugs (`base`, `bsc`, `ethereum`, `arbitrum`, …); an unknown label becomes its own slug | already multi-chain vocabulary, as free slugs, not a closed registry |
| `packages/venues/src/backpack.ts:327-377,388,406-452,481` | `resolveToken(assets, symbol, chain)`, `DEFAULT_CHAIN_POLICY = ["solana","base","ethereum","bsc",…]`, `resolvePreferred` and `resolveWithOverrides` pick **one** contract for a symbol, return the chosen chain with a `reason` and the `alternatives`, and return `ambiguous` when a chain has two contracts. Contract addresses keep their case (`:327-333`). Callers: `packages/cli/src/commands/resolve.ts:27`, `basis.ts:134` | symbol lookup, not identity: merges nothing (see AS-1); EVM addresses are not canonicalised |
| `packages/server/src/routes/listing/http.ts:40-42,84,94` | listing submit takes `asset: {chain, address}`; both pass only the `identifier` pattern `^[A-Za-z0-9][A-Za-z0-9:._-]{0,127}$` | free text; `0xAbc…` and `0xabc…` are two different listings |
| `packages/server/src/routes/launchpad/view.ts:179-180` | `publicAddress` returns `{chain, address}` as stored | output only; shows whatever the store holds |
| `packages/server/src/routes/launchpad/draft.ts:36` | launch draft records a `chain` (plain text) and no address | chain only |
| `packages/execution/src/copy-trade.ts:15` | `Chain = "solana" \| "evm"` | a family, not a chain; copy trading is deferred (6 Dec #14) |
| `packages/frontier-wallet/src/session.ts:13` | `Chain = "solana:devnet" \| "solana:localnet"` | wallet scope; CRITICAL; not touched here |

Chain strings in use across recon fixtures and tests today (counted with `git grep` on `chain: "…"`): `solana-localnet` (53+4), `simulation` (29), `solana` (21), `solana-devnet` (19), `localnet` (17), `synthetic-chain` (11), `synthetic-localnet` (10), `ethereum` (5, all negative tests), `solana:localnet` (4). They are not consistent with each other. This matters for EVM: if `"base"` and `"eip155:8453"` both reached `projection.ts:354`, one token would get two project keys and the conflict check at `projection.ts:355-357` would not fire.

### 2.2 Steps

**M0. Chain registry module (new, zero dependencies).** Holds the registry of 1.1, `parseChainKey`, `chainFamily`, `canonicalAddress(chain, address)` (format check + per-family canonical form, AD-1 to AD-4) and `assetKey(chain, kind, address?)`. Proposed home: a new package `packages/chain/` that `project`, `venues`, `projection` and `quote` may import. It imports nothing. Basis: B8, CI-2.

**M1. `packages/venues/src/types.ts`.**
- Add `readonly chain: ChainKey` to `VenueAdapter` (an adapter instance serves one chain).
- Birdeye, DexScreener and GoPlus get a `chain` constructor option. **The default is Solana mainnet**, so `new DexScreenerVenue()` behaves exactly as today. Each maps the key to its provider name through its table (CI-5). The other three adapters set a constant Solana key.
- `TokenIdentity` and `MarketSnapshot` are **not changed**. The field stays `mint`; a doc comment says it holds the canonical token address on the adapter's chain (for EVM, the lowercase ERC-20 address). Renaming to `address` would touch every consumer for no behaviour gain.
- Any code that holds records from more than one adapter keys them by `{chain, address}` using the adapter's `chain`. The only importers of these types outside `packages/venues/src` are `packages/market/src/search.ts:5` and `packages/market/src/service.ts:9`. Two other places key by a bare mint with their own types: `packages/runner/src/market.ts:21,41-44` (keeper market snapshot) and `packages/tokenpage/src/page.ts:16,24` (already guarded by `chain === "solana"` at `:41`). None of them mixes chains today, so each keeps its behaviour. Before any EVM adapter is wired in, the two market files gain a test that a second chain with the same address string stays separate. The runner keeper stays Solana-only until a later execution item (it is a money path).
- Backpack (`packages/venues/src/backpack.ts:81`, not a `VenueAdapter`) keeps `chainSlug()` and its resolvers unchanged in behaviour. Its slugs become Backpack's provider-name table under Q1: a slug that maps to a registry key (for example `base`, `bsc`) is converted at the edge where a resolver result is used as identity; a slug with no registry row (for example `ethereum`, `arbitrum`, or an unknown label's own slug) is "unknown chain" there (CI-1), not a default. The EVM `contractAddress` it returns goes through `canonicalAddress` at that same point (AD-1). The CLI output (`packages/cli/src/commands/resolve.ts:27`) may keep showing the slug, labelled as Backpack's name.
- Note: these adapters import `FetchLike` from `@bark/solana` (`dexscreener.ts:1`, `birdeye.ts:1`, `goplus.ts:1`). That is a chain-neutral HTTP type in a Solana package. Leave it; do not make the EVM package import `@bark/solana` for it. Moving the type is optional cleanup, not part of this plan.

**M2. `packages/project/src/types.ts`.**
- Keep `export type Chain = string` (`:4`). Narrowing it would break the fixture strings listed in 2.1.
- `CanonicalTokenId` and `PoolId` (`:12-20`) stay as they are. New rule: when `chain` parses as an EVM key, `address` must be in canonical form; constructors in the chain module enforce it.
- Add a `native` variant to `AssetIdentity` (`:41-43`): `{kind: "native", chain, decimals}`. Existing variants are unchanged. Making decimals an `Evidence<number>` for EVM token assets is done in a new EVM-only variant, not by changing the existing ones (AS-4).
- `packages/quote/src/types.ts:5-9` keeps its own `AssetIdentity`. Unifying the two types is not needed for Base/BNB and is out of scope.
- `FeeSheet` (`:39`), `FeeDisclosure` (`:129-134`) and `packages/curve/src/types.ts:18-24` are not touched (F-all).

**M2b. Server `{chain, address}` routes.**
- The listing submit route (`packages/server/src/routes/listing/http.ts:84,94`) keeps its `identifier` pattern check (`:40-42`) and then, when `asset.chain` parses as an EVM registry key, runs `canonicalAddress(chain, address)` from M0. A malformed address, or a mixed-case address that fails the AD-3 / Q4 rule, is refused with the route's existing bad-input error. A valid one is stored in its lowercase canonical form, so `0xAbc…` and `0xabc…` are one listing. Basis: AD-1; AD-3.
- `asset.chain` must pass the same chain admission rule as M3: a registry key, or a string on the frozen legacy Solana list. The implementing item adds to that list the chain strings the server tests use at the import commit, under the same rule (Solana or synthetic fixture chains only, reviewed PR). Anything else, including `base`, `bsc` or `Base`, is refused with the bad-input error and stores nothing. Basis: CI-1; Q2 a.
- Solana addresses on these routes are not touched (AD-1).
- `packages/server/src/routes/launchpad/view.ts:179-180` returns what is stored, so it shows the canonical form with its chain. EIP-55 display is done at the edge by calling the EVM package (PK-6, AD-5), not in this view.
- `packages/server/src/routes/launchpad/draft.ts:36` carries a chain and no address, so canonicalisation does not apply. It is not changed here; Bark's own EVM launches are a later build (B5).

**M3. `packages/projection/src/accounts.ts` (and its two lookups).**
- Add optional `readonly chain?: ChainKey` to `VenueDefinition` (`:77-84`). Absent means "Solana, as today".
- `createVenueRegistry` (`:219-227`) keys an entry **without** `chain` by `programId`, exactly as today. It keys an entry **with** an EVM chain by `JSON.stringify([chain, canonicalAddress])`, the same key format the projection already uses for projects (`projection.ts:354`). It rejects an EVM entry whose address is not canonical, and still rejects empty and duplicate keys.
- One lookup helper, `lookupVenue(registry, event)`, replaces the three direct `get(event.programId)` calls (`projection.ts:366`, `pipeline.ts:203`, `pipeline.ts:402-403` filter). For an event whose chain parses as EVM it uses the composite key only. For every other event it calls `registry.get(event.programId)` exactly as today. So the raw-`Map` fixture at `packages/integration/test/fixtures/launchpad.synthetic.ts:138-140` keeps working, an EVM event can never match a Solana entry, and a Solana event can never match a composite key (composite keys start with `[`).
- `ProgramRegistry` in `pipeline.ts:24` follows the same rule.
- **Chain admission rule (exact): which strings pass.** An event's `chain` string is admitted only if it is one of:
  1. a registry key (1.1), compared byte-exact; or
  2. a string on the **frozen legacy Solana list**: a literal list in the chain module. The implementing item builds it from three sources and commits it as a literal:
     - (i) `git grep` of chain strings in every package that feeds `@bark/projection` or the server listing routes, fixtures and tests included. At `97d64975` that gives at least `solana`, `solana-localnet`, `solana-devnet`, `solana:localnet`, `localnet`, `simulation`, `synthetic-chain`, `synthetic-localnet`, `different-localnet` and `synthetic-other-chain`.
     - (ii) every value of the runtime type `RpcChainHint` (`packages/projection/src/sources/rpc.ts:5`): `solana-localnet`, `solana-devnet`, `solana-mainnet` and `solana-unverified`. RPC events carry this hint as their `chain` (`rpc.ts:68,334,339-340`). At this commit they do not pass projection admission (they are `synthetic: false` with source `rpc`, which `source.ts:88,93` refuse), but the list covers them so that a later RPC-to-projection step is not refused by accident.
     - (iii) chain strings in the indexer binding configs in the repo and in the persisted journals the item can read on the runner (localnet and devnet data only).

  Strings on the list keep today's Solana behaviour (Q2 a). **Everything else is refused fail-closed on every projection and listing path, Solana paths included.** That covers a chain string from a caller-supplied indexer binding (`indexer-adapter.ts:33`), a journal written before the change, and a server request. This is a deliberate narrowing: today any non-empty string passes (`source.ts:89`). A string the build steps missed is refused and stays visible; it is never silently projected. The fix for a missed legacy string is a reviewed PR that adds it. A string that names an EVM network but is not a registry key (for example `base`, `bsc`, `bnb`, `ethereum`, `Base`, or a registry key with added spaces) is never on the legacy list. The legacy list can only shrink, or grow through a reviewed PR that shows the new string is a Solana or synthetic fixture chain. Basis: CI-1 (a string not in the registry is "unknown chain", never a default); VISION (unknown is not a value); Q2 a.
- **Where the check runs (exact).** `assertFixtureMetadata` (`source.ts:86-102`) is **not changed**. Its conditions stay byte for byte, it still throws on an empty `chain` (as `packages/projection/test/source.test.ts:29` expects), and it gains no chain-list check. The chain check is a separate, **non-throwing** function in the chain module, `admitChain(chain)`. It returns either admitted, or refused with the reason `chain-not-in-registry`. It runs in two places:
  1. **Pipeline.** First thing in `decodePipelineEvent` (`pipeline.ts:200-205`), before the program lookup at `:203`. A refused event becomes a durable `PipelineRecord` with a new status `admission-refused` and its reason. This variant sits beside `unknown-program` and `disabled-program` (`pipeline.ts:69-71`). The record stays in `records`, and so in `PipelineResult.records` (`:406`). It is never `decoded`, so `buildPipelineReadModel` (`:403-405`) and wallet tracking (`packages/wallet-tracking/src/store.ts:302-305`) never pass it to `projectEvents`. `validatePipelineState` (`pipeline.ts:123`, its record loop at `:150-160`) accepts the new status when durable state is reloaded.
  2. **`projectEvents`** (`projection.ts:344`), for direct callers such as the harness (`packages/harness/src/lifecycle-actions.ts:86-87,107`). The check runs at the top of the loop, before the key at `:354` and before `fold` at `:366`. It must come before `fold`, because `fold` sets `tokenId` before it checks the venue (`projection.ts:236-240`). A refused event is skipped: no project, no binding, no `tokenId`. It is appended to a new `Projection.refusedEvents` list with its id and reason. That field is set only when at least one event was refused, so no existing Solana output gains a field (compatibility rule above; AC-1).

  No refusal throws, and no refusal aborts a backup, a journal replay or a pipeline load. The rest of the batch is processed as today.
- **What each caller of `assertFixtureMetadata` does with a refused row.** Each keeps calling it unchanged; the chain check never runs inside them.
  - `packages/cli/src/backup.ts:210` (`validateJournal`): no change. A backup copies the row byte for byte, refused chain included. A backup never drops or edits rows. The refusal shows when the row is replayed.
  - `packages/cli/src/replay-journal.ts:174`: no change. It loads the row. The refusal is recorded when the row reaches the pipeline (place 1).
  - `packages/cli/src/replay-models.ts:403`: no change to the loop. `runPipeline` (`:407`) records the refusal (place 1). The replay report adds the count of `admission-refused` records to its output, only when the count is not zero, so Solana replay output is unchanged. What the report prints today is **unverified** in this session.
  - `packages/projection/src/pipeline.ts:151` (state validation on reload) and `:496` (ingest): no change. On ingest, place 1 runs right after, in `decodePipelineEvent` (`:505`).
- So `"base"` and `"eip155:8453"` can never both reach `projection.ts:354`: `"base"` is refused at admission, and only `"eip155:8453"` makes a project key.
- `decodeVenueInstruction` (`:194-216`) and `migrationDestination` (`:185-191`) stay Solana-only. EVM decoders are separate `VenueDefinition` entries supplied by the EVM package (§3).

**M4. Event location fields for EVM.** `FixtureObservation` and `EventEnvelope` use `slot` and `signature` (`stream/src/events.ts:27,34`). EVM events must not overload them. An EVM observation carries `blockNumber`, `blockHash`, `transactionHash` and `logIndex` in an EVM-only envelope variant; its `id` keeps the deterministic pattern (`events.ts:23`) with the tx hash in place of the signature. The block hash is required: it is how a reorg is detected (§4).

**M4 address admission (EVM).** Admission of an EVM event does more than today's non-empty text check (`source.ts:88`). For every address field used as identity or as a lookup key (`mint`, `programId`, `pool`, and the venue contract address), it runs `canonicalAddress(chain, value)` from M0:
- A value that fails the format check (`0x` + 40 hex), or fails the checksum rule of AD-3 / Q4, refuses the event with the reason `invalid-address`, before the project key is computed. The refusal uses the same non-throwing step and the same records as the chain check in M3 (`admission-refused` in the pipeline, `refusedEvents` in `projectEvents`). It never throws and never aborts a batch.
- A valid value is replaced by its lowercase canonical form **before** `projection.ts:354` builds the key and before `lookupVenue` runs. The value as received is kept beside it as evidence (`receivedAddress`), so the original case can still be shown and audited.
- Solana events are not touched by this step; their addresses stay byte-exact (AD-1).

So `0xAbC…` and `0xabc…` on the same chain produce one project key and one venue match. Basis: AD-1; AD-3; VISION (identity must be exact).

**M5 (optional, later).** Only if a stored record must carry its own chain (for example a persisted snapshot that leaves the adapter context), add `chain` to that record in one mechanical PR that updates fixtures but no assertion logic. Not needed for the read-only data layer.

**Left alone on purpose:** `tokenpage/src/page.ts:41` stays Solana-only and keeps refusing other chains until a reviewed UI item opens it (UI after backend, 7 Dec 16:44). `execution/src/copy-trade.ts:15` and `frontier-wallet/src/session.ts:13` are not touched (deferred and CRITICAL areas). Existing fixture chain strings are not rewritten (Q2).

## 3. The EVM package (B8)

| ID | Requirement | Basis |
| --- | --- | --- |
| PK-1 | One new package, proposed `packages/evm/`, created in BLOOM after the import. It is the **only** package allowed to depend on viem. viem is pinned to an exact version with a lockfile entry, SBOM row and licence record, in a scoped PR that passes the supply-chain checks. viem's licence is to be recorded in that PR (**unverified** here). | B8; AGENTS.md (new dependencies only in a scoped PR with licence, lockfile and SBOM checks); 6 Dec #6 |
| PK-2 | The EVM package may import: viem; the chain registry module (M0); types from `@bark/project`, `@bark/venues` and `@bark/projection`. It may not import `@bark/solana`, `@bark/txbuilder`, `@bark/wallet`, `@bark/frontier-wallet`, any `frontier-*` money package, `@bark/curve`, `@bark/ledger`, `@bark/launch` or `@bark/quote`. | B8 (no-dependency rule stays for Solana and the money core) |
| PK-3 | Nothing in the money core or the Solana stack imports the EVM package or viem, directly or through another package. "Money core" here means at least `curve`, `ledger`, `quote`, `launch`, `orderentry`, `execution`, `txbuilder`, `wallet`, `rewards` and every `frontier-*` package, plus `solana`, `rpc`, `pumpfun`, `pumpswap` and `bags`. | B8 |
| PK-4 | PK-2 and PK-3 are enforced by a CI check that reads each package's `package.json` and import graph and fails on a forbidden edge. It is added in the same PR as the package. Root `package.json` keeps viem out of its own dependencies. | B8; AGENTS.md (supply-chain checks) |
| PK-5 | Inside the EVM package: EIP-55 checksum (AD-3), ABI decoding of venue logs and views, a read-only JSON-RPC client with block tags (§4), and EVM `VenueDefinition` entries for the projection. **No signing, no transaction building, no private keys.** Those come later as CRITICAL items with their own owner decision. | CI-4; B1, B2; AGENTS.md CRITICAL tier |
| PK-6 | The HTTP data adapters (DexScreener, Birdeye, GoPlus, GeckoTerminal) stay in `@bark/venues` and do not need viem. They only need the chain key and provider name maps. They may use the zero-dependency format check (AD-4); checksum display can call the EVM package from the edge (CLI, server), not from `@bark/venues`. | B7 (free sources first); B8 |
| PK-7 | Every address the EVM package uses (factories, routers, pool managers, Permit2) is pinned per chain from on-chain verification plus an artefact hash, never from one doc table. | 6 Dec #6; survey F15 |

## 4. Finality, reorgs and unknown states

### 4.1 One status vocabulary, mapped per chain

Every EVM read result carries one of these states. Only `finalized` reads as final anywhere in Bark.

| State | Meaning | Solana source | Base source | BNB Smart Chain source |
| --- | --- | --- | --- | --- |
| `unknown` | Bark has not looked, or the read failed | — | — | — |
| `unavailable` | Bark looked and the source cannot answer (endpoint disabled, rate limit, chain not in registry) | — | — | — |
| `pending` | seen, not in a block | `processed` (not used by the projection) | tx in mempool or only in the `latest` (unsafe) head **unverified** | tx in mempool or only in `latest` |
| `confirmed` | in a block that is unlikely, but still able, to be reorged | `confirmed` (`projection/src/source.ts:7`) | `safe` tag (Q3) | `safe` tag (Q3) |
| `finalized` | cannot be reorged under the chain's own rules | `finalized` | `finalized` tag | `finalized` tag |
| `reorged` | was `pending` or `confirmed`; its block is no longer canonical | — (forks are handled by commitment) | block hash at that height changed | block hash at that height changed |

Chain notes:

- **Base** is an OP Stack L2. Its `latest` head comes from one sequencer; `safe` means the block's data is posted to Ethereum; `finalized` means that Ethereum data is finalized. This is general OP Stack behaviour and the timings are **unverified** in this session.
- **BNB Smart Chain** supports `safe` and `finalized` tags and `eth_getFinalizedHeader`; economic finality is about n+2 blocks, with a probabilistic fallback at 88 or 120 blocks (`res-bnb-venue-dossiers` §1.4, from docs.bnbchain.org, 9 Dec). Block-time figures in the two reports disagree (1.5 s against 0.45 s), so **no reorg depth is hard-coded**; Bark asks the node for the tags.

### 4.2 Requirements

| ID | Requirement | Basis |
| --- | --- | --- |
| FN-1 | An EVM read never reads as final before the node reports it `finalized`. A block number or "N confirmations" is never treated as finality. | 6 Dec #4 (keep finality); VISION |
| FN-2 | The projection's two tracks keep their meaning (`projection.ts:350,363,366`): EVM events enter the `confirmed` track from the tag chosen in Q3 and the `finalized` track from `finalized` only. `pending` reads never enter either track. | 6 Dec #4; new: needs Charlie (Q3) |
| FN-3 | Every EVM observation records chain key, block number, block hash, tx hash, log index, the tag it was read at, and observation time. | 6 Dec #4 (keep signature or program id, slot, finality and observation date) |
| FN-4 | When a later read shows a different block hash at a recorded height, every observation from the old block becomes `reorged` with the old and new hash as evidence. Nothing is deleted silently. A `finalized` observation that changes is a halt-and-report incident, not a normal update. | VISION; 6 Dec #25 (imminent user harm first) |
| FN-5 | If a node does not support `safe` or `finalized` (or the call fails), the state is `unavailable` with the reason. Bark does not fall back to `latest`. | VISION (unavailable is not observed) |
| FN-6 | Free public RPC limits produce `unavailable`, not empty results. "No logs returned" is never "no events happened". The `eth_getLogs` refusal is per endpoint, not per chain: on BSC mainnet the official docs list public endpoints with `eth_getLogs` disabled (survey §C); on BSC testnet `bsc-testnet-dataseed.bnbchain.org` and `bsc-testnet.bnbchain.org` refuse it (`-32005`), while `bsc-prebsc-dataseed.bnbchain.org`, also in the official docs, returns logs for ranges up to 5,000 blocks (queue report `res-bsc-testnet-read-path`, 2026-12-09, R1, R2, R9). Testnet results are not carried over to mainnet hosts. | B7; VISION |
| FN-7 | Mainnet Base and BNB reads stay public read-only and need `BARK_MAINNET_READ`; defaults are Base Sepolia and BSC testnet. A detected change in a venue contract's code or proxy target pauses that venue ("unavailable: venue program changed"), as for pump.fun. | 6 Dec #4; Q8 a; A8 |
| FN-8 | For a later EVM send path, "cannot still land" is proved by the account nonce at a `finalized` block being past the transaction's nonce with no receipt for its hash; "did not execute" by no receipt and no matching transfer in the window. Expiry alone is not proof. This is recorded here so the identity types carry nonce and hash; the send path itself is out of scope. | 6 Dec #7; B2 |

## 5. Acceptance criteria and implementation sequence

### 5.1 Acceptance criteria (for the implementation items, not this doc)

- **AC-1** All existing recon tests pass with no change to their assertions after M0–M4 (same test count, same results). A golden check runs the Solana adapter fixtures before and after and compares serialized outputs byte for byte. `assertFixtureMetadata` is byte-identical (`source.test.ts:29` still expects a throw on an empty chain).
- **AC-2** `canonicalAddress` is idempotent and family-correct: property tests show EVM case variants map to one key, and no Solana string is ever altered.
- **AC-3** Two assets with the same address string on `eip155:8453` and `eip155:56` (for example the Permit2 address) have different keys everywhere: venue lookup, project binding (`projection.ts:354`), market search and service maps.
- **AC-4** An EVM event never resolves to a chain-less (Solana) registry entry, even if its address string equals a Solana entry's program id; a Solana event never resolves to a composite key.
- **AC-5** An event whose chain is neither a registry key nor on the frozen legacy Solana list (M3) is refused before the project key is built and is never folded. It is recorded with the reason `chain-not-in-registry`: as an `admission-refused` record in the pipeline, or in `Projection.refusedEvents` from a direct `projectEvents` call. In particular an event with chain `"base"`, `"bsc"` or `"Base"` creates no project, no binding and no `tokenId`, while the same event with `"eip155:8453"` does. A batch that mixes one refused row with valid rows does not throw: the valid rows are projected as before, and `backup`, `replay-journal` and `replay-models` complete. The backup keeps the refused row byte for byte.
- **AC-5b** Two EVM events on the same chain whose `mint` (or `programId`, or `pool`) differ only in letter case produce one project key at `projection.ts:354` and resolve to the same venue entry; the received form is kept as evidence. A malformed EVM address, or a mixed-case address with a bad checksum, is refused with "invalid address" and creates no project.
- **AC-6** No EVM observation is shown or stored as `finalized` unless read at the `finalized` tag; a simulated reorg in a fixture turns affected observations into `reorged` with both hashes.
- **AC-7** The dependency-boundary check fails a test PR that adds viem or `@bark/evm` to any money-core or Solana package, and passes on the real tree.
- **AC-8** No diff in the identity items touches a fee amount, rate, split, fee type or fee test (F-all).
- **AC-9** `tokenpage` still refuses non-Solana subjects (`page.test.ts:129` unchanged).
- **AC-10** On the listing submit route (M2b), two requests for the same EVM token whose addresses differ only in letter case store one canonical `{chain, address}`; a malformed or bad-checksum EVM address, or a chain such as `base` or `bsc` that is neither a registry key nor on the frozen legacy list, is refused and stores nothing; Solana addresses are stored byte-exact as today.
- **AC-11** Backpack's `chainSlug`, `resolveToken`, `resolvePreferred` and `resolveWithOverrides` keep their behaviour (existing `backpack-*.test.ts` unchanged). Where a resolver result becomes identity, a slug with no registry row yields "unknown chain", and an EVM `contractAddress` is canonicalised (M1).

### 5.2 Proposed items (all in BLOOM after the import; Q6 b, B8; commit-scope per I7)

| # | Item | What | Tier and model (8 Dec 10:30) | Depends on |
| --- | --- | --- | --- | --- |
| 1 | `chain-01-registry` | M0: chain registry module, per-family address canonical form, asset keys, property tests | STANDARD; Opus 5.5 high | import merged; Q1, Q2, Q4 answered |
| 2 | `chain-02-venues-adapter-chain` | M1: `VenueAdapter.chain`, constructor option with Solana default, provider name tables (incl. Backpack slugs, AC-11), cross-chain key tests in market/runner/tokenpage | STANDARD; Opus 5.5 high | 1 |
| 2b | `chain-02b-server-address-routes` | M2b: chain admission and `canonicalAddress` on the listing submit route (AC-10) | STANDARD; Opus 5.5 high | 1 |
| 3 | `chain-03-projection-keying` | M3: optional `VenueDefinition.chain`, composite keys, `lookupVenue` in projection and pipeline, chain admission rule with the frozen legacy list (AC-5) | STANDARD; Opus 5.5 high (projection feeds money views, so a second reviewer is advised) | 1 |
| 4 | `chain-04-asset-native` | M2: `native` asset variant, EVM decimals-as-evidence variant | STANDARD; Opus 5.5 high | 1 |
| 5 | `evm-01-package` | §3: `packages/evm/` with pinned viem, supply-chain records, dependency-boundary CI check (PK-1 to PK-4) | STANDARD plus supply-chain checks; Opus 5.5 high | 1; legal not needed for a private repo (B9) |
| 6 | `evm-02-finality-reads` | §4 and M4: read-only RPC client with tags, EVM envelope variant with address admission (AC-5b), reorg detection, unavailable on missing tags | STANDARD; Opus 5.5 high | 3, 5; Q3 answered |
| 7 | `evm-03-data-adapters` | survey F2–F4: DexScreener, Birdeye, GoPlus for `base` and `bsc`, read-only, unknown never safe | hard (Kimi K3.1 Pro) with Gemini Argon review | 2; B7 (free tiers first) |

Execution, wallets, signing and Bark's own EVM launch contracts are **not** in this sequence. They are later CRITICAL builds (B5: own contracts only after the Solana launchpad ships, with an outside audit).

## Questions for Charlie

**Q1. Which form is the stored chain key?** (CI-5)
Evidence for this choice: recon **already uses Bark short slugs** in one place. Backpack's reader folds chain labels to `base`, `bsc`, `ethereum` and others (`packages/venues/src/backpack.ts:226-259,268-271`) and orders them in `DEFAULT_CHAIN_POLICY` (`:388`). Those slugs are an open set (an unknown label becomes its own slug) and name no testnet. The wallet code uses the `solana:mainnet` style (`packages/wallet/src/standard.ts:17,88`).
- (a) CAIP-2 style keys (`eip155:8453`, `eip155:56`, `solana:mainnet`, testnets as their own keys), with short display names (Base, BNB) kept in the registry. Backpack's slugs become Backpack's provider-name table (`base` → `eip155:8453`, `bsc` → `eip155:56`); its code does not change.
- (b) Bark short names (`base`, `bsc`, `base-sepolia`, `solana`), mapped to chain ids inside the registry. Backpack's `base` and `bsc` would equal stored keys by spelling, but its open slug set (any unknown label) must still be checked against the closed registry, and testnets need new names Backpack does not use.
- (c) Numeric EVM chain id for EVM and `solana` for Solana. Backpack's slugs become a provider-name table to numbers, as in (a).
- **Recommendation: (a).** It is a public standard, it separates testnet from mainnet in the key itself, it already matches the wallet code's `solana:mainnet` style, and provider names, Backpack's slugs included, are a lookup table either way. The overlap of (b) with Backpack's spelling saves one small table but would blur the line between a provider's open slug and Bark's closed key.

**Q2. Which chain strings are admitted, and what happens to the existing ones?** (2.1, M2b, M3)
Today any non-empty chain string passes, on every path (`packages/projection/src/source.ts:89`).
- (a) A closed rule on every projection and listing path, Solana paths included. A string is admitted only if it is a registry key or is on the frozen legacy Solana list (M3). That list holds the fixture and test strings at the import commit, the four `RpcChainHint` values (`sources/rpc.ts:5`), and the strings in the binding configs and journals the item can reach. Everything else is refused fail-closed and recorded (an `admission-refused` record, `Projection.refusedEvents`, or the listing route's bad-input error). It is never thrown at a whole batch and never silently projected. Existing strings are not rewritten. The list can only shrink, or grow through a reviewed PR that shows the string is a Solana or synthetic chain. Effect: every Solana test and every listed string behaves as today. A chain string nobody listed (for example from a caller-supplied indexer binding, `indexer-adapter.ts:33`, or an old journal) stops being projected and shows as refused.
- (b) The same closed rule, but one mechanical PR first rewrites every fixture and default to canonical keys, so no legacy list is needed.
- (c) A narrow rule: only strings that are registry keys or look like EVM names (`base`, `bsc`, `bnb`, `ethereum`, in any case) are checked. Every other string is accepted as today. Every Solana path stays exactly as today, but this is a deny list, so "unknown chain" stays open for any name not on it.
- **Recommendation: (a).** It is the only option that makes CI-1 true on every path without fixture churn: a chain string is either known or refused. (b) gives the same rule with a large mechanical diff and no behaviour gain. (c) would let a new EVM alias (for example `bnb-chain`) through as if it were Solana.

**Q3. Which EVM block tag feeds the projection's `confirmed` track?** (FN-2)
- (a) The node's `safe` tag.
- (b) `latest` plus a fixed number of blocks.
- (c) No `confirmed` track for EVM; only `finalized` counts.
- **Recommendation: (a).** It comes from the chain's own rules instead of a guessed depth (the BNB block-time figures already disagree), and Base `finalized` can lag by several minutes, so (c) would make Base data look stale. Everything that needs certainty (claims, recovery, B2 checks) still waits for `finalized`.

**Q4. How is an EVM address with no checksum handled?** (AD-3)
- (a) Accept all-lowercase or all-uppercase input, store lowercase, and record "checksum absent"; reject mixed case with a bad checksum.
- (b) Require a valid EIP-55 checksum on every user and config input.
- (c) Accept any case and lowercase silently.
- **Recommendation: (a).** Many APIs and explorers return lowercase addresses, so (b) would reject good provider data; (c) hides typos that the checksum exists to catch.

## Open items noted, not asked

- EVM testnet signing needs its own capped-wallet decision before any send (CI-4). Not needed for the read-only work above.
- EVM localnet forks need distinct chain ids per fork; the choice belongs to the EVM testnet rehearsal work (`res-bnb-venue-dossiers` Q1), not to this spec.
