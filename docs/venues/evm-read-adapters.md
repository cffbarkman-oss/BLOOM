# EVM venue read adapters for Base and BNB (spec)

Status: **spec only.** No code, package, dependency or fee value changes with
this document. It describes the read adapters that a later item builds, so that
work can start right after the bark-recon → BLOOM import.

- **Queue item:** `spec-evm-venue-read-adapters` (bark-recon, docs only).
- **Written:** 2026-12-09, against trunk `frontier/round3b-2026-12` at `97d64975`.
- **Updated:** 2026-12-10 by `spec-evm-read-adapters-fix4` (PR #60), against
  trunk `a84ea260`: the Aerodrome LP fee comes from the pool's `fee()`
  (section 6.7), pin drift has the two pause kinds of D1 of 9 Dec evening
  (section 3.3), and keyless sources follow M9 (sections 10 and 11).
- **Updated:** 2026-12-17 by `spec-evm-ra-aerodrome-v2-clanker-scale`, against
  BLOOM `main` at `2d08d8ce`: Clanker's two rate scales, 1e8 for configuration
  and 1e24 for `effectiveFeeRates` (section 6.3; fee-disclosure finding EF-1,
  report finding CK-1), and Aerodrome v2 basic pools (section 6.7b; report
  finding AF-2). No fee value changes; Bark's own fee stays 0 bps.
- **Review:** same-model review only. This is not an audit, and nothing here is
  cleared for real funds, mainnet sends or custody.

## 1. Owner decisions this spec follows

Owner picks are cited by date and name. In `docs/`, the letter F followed by a
number is reserved for research-map findings (`scripts/findings-refs-check.mjs`),
so the 8 Dec fee picks are written as "fee pick 2" and "fee pick 5", and the
2026-12-08 survey findings as "survey finding 1" and so on.

| Decision | What it means here |
| --- | --- |
| B5 (8 Dec evening) | Base and BNB are traded and read through existing venues, with their fees disclosed. Bark's own EVM launch contracts come later, as a separate critical build with an outside audit. |
| B6 (8 Dec evening) | Primary venues: Clanker v5 (both chains), Four.meme (BNB), Uniswap v4 (both), PancakeSwap v2 and Infinity (BNB), Aerodrome (Base). Zora, Flaunch and Virtuals are secondary and are not covered by this spec. |
| B7, P9 | Data is qualified on free sources first. No spend and no sign-ups. A paid plan goes back to Charlie with a price, and only if the free paths fail. M9 below limits what a free source may be used for. |
| B9 (8 Dec evening) | Legal answers gate anything that makes the repository or product public, from private alpha onward. |
| M9 (9 Dec night) | Free keyless sources with unclear commercial terms, public RPCs included, are for internal research and qualification only: nothing read through them is shown to users, every source is recorded, and no product code depends on them. Legal confirms each source before private alpha (sections 10 and 11). |
| D3 (9 Dec evening) | The legal question pack also asks about the free RPC providers' terms. |
| B8 | EVM code uses one pinned, reviewed library (viem) inside a separate package, written after the import. The no-dependency rule stays for Solana and for the money core. |
| 8 Dec 11:27, Q6 (b) | Code happens after the import, in BLOOM. This spec lives in bark-recon and reaches BLOOM through the import. |
| Fee pick 2 (8 Dec) | Only Bark-controlled fee components are zeroed. Venue, LP and network fees are disclosed, never zeroed. |
| Fee pick 5 (8 Dec) | A fee the venue does not report is shown as "unknown", never as 0 bps. |
| Fee picks, all (8 Dec) | No item changes a fee amount, rate or split without Charlie's sign-off. This spec changes none. |
| 6 Dec #1 | Venue-exact atomic units. No float in any stored or compared amount. |
| 6 Dec #2 | Upgrade keys and venue authorities are verified before integration. |
| 6 Dec #4 (N6) | Mainnet reads are public and read-only. Each read keeps the transaction or call identity, block, finality and observation time. A detected program change pauses that integration; D1 (9 Dec evening) sets which reads that pause stops (section 3.3). |
| A8 (8 Dec evening) | On real mainnet-read data, an unknown contract layout pauses that venue and shows "unavailable: venue program changed" until a reviewed decoder update. In tests and on testnets it is counted and flagged. A layout that no longer decodes still pauses every read (section 10); a code change whose reads still decode follows D1 (section 3.3). |
| D1 (9 Dec evening) | After a detected upgrade of an EVM venue, read-only data (prices, charts, history) resumes at once with the banner "upgraded at {time}, under review" (D1 writes the placeholder as `<time>`). Quotes and trading stay paused until a CRITICAL-reviewed re-baseline merges. An authority change (owner, Safe owners or threshold, roles) pauses read-only data too. Section 3.3 gives every pin drift one of these two pause kinds. |
| Q8 (a) (7 Dec 23:15) | Defaults are test networks. Mainnet reads need the explicit `BARK_MAINNET_READ` opt-in. |
| B1 | Bark never uses a venue mode that takes custody of user funds. |
| B2, 6 Dec #7 | An unknown outcome needs proof that the transaction cannot still land and did not execute. That flow is specified elsewhere (section 11). |
| N7 | Slippage is capped at 10,000 bps everywhere. |
| P6 | BNB rehearsal uses local BSC forks plus BSC-testnet runs on PancakeSwap v2 and Infinity. Any first send needs an R1–R6-style plan and Charlie's sign-off. |
| P7 | GPL venues (PancakeSwap v2 periphery, Infinity) are invoked only. No GPL code is copied. ABIs are used as factual reference. |
| P8 | Four.meme is read-only now (its fees are unknown until read, never 0). Trading needs a read-only authority probe and a net-receipt preview that pass CRITICAL review first. |

Inputs: the queue reports `res-base-bnb-survey` (2026-12-08),
`res-base-venue-dossiers`, `res-bnb-venue-dossiers`, `res-evm-testnet-survey`,
`res-evm-free-data-qualification` and `res-bsc-testnet-read-path` (all
2026-12-09; the last is cited as the "BSC testnet read-path report"), kept under
`~/code/bark-queue/reports/` on netcup. Finding IDs below (D…, DV…, T…) are those
reports' IDs. The owner picks D1 and D3 of 9 Dec evening are always written
with their date, so they are not confused with the BNB dossier's findings D1
(licences) and D3 (Four.meme upgradeable). Every contract fact in this spec
comes from those reports, except the Aerodrome fee facts of section 6.7, which
were read from the verified source on 2026-12-10, and the Clanker scale facts
of section 6.3 and the Aerodrome v2 facts of section 6.7b, which come from the
queue report `res-evm-base-venue-followups` (2026-12-15, same directory; cited
below as "the Base follow-ups report"). That report read verified source and
made read-only `eth_call`s on a public Base RPC at the finalized block
70,566,925. Facts the reports mark unverified stay unverified here.

## 2. Scope

In scope:

1. Chain-discriminated identity for EVM tokens, pools and contracts.
2. A read adapter per venue and chain: which calls, which events, units,
   block pinning, finality and observation timestamps.
3. A fee disclosure schema in which "unknown" can never turn into 0.
4. Net-receipt preview semantics (D2) and per-venue Permit2 pinning (D12).
5. TypeScript type sketches. They are illustrative and are not committed as code.

Out of scope (each is its own item):

- Signing, transaction building, wallets, approvals sent on chain, and any send.
  This package has no wallet client.
- The unknown-outcome and finality flow for EVM sends (the testnet survey's
  proposed `spec-evm-finality-outcome`).
- Changes to `packages/venues/src/types.ts` (`VenueAdapter`, `TokenIdentity`,
  `MarketSnapshot`). Adding a chain discriminator there is the survey's proposed
  `spec-venues-chain-identity`. This spec only states how the two meet (section 3.4).
- Making the DexScreener, Birdeye and GoPlus adapters chain-aware (the survey's
  `impl-evm-data-adapters`).
- Fee values, Bark fee profiles and the revenue model.
- Zora, Flaunch, Virtuals, PancakeSwap v3, Uniswap v2/v3 and OpenFour.

## 3. Identity

### 3.1 Chains

Chains are named by CAIP-2 identifiers. The adapter accepts only the four below.

| CAIP-2 | Chain | Network class | Default reachable |
| --- | --- | --- | --- |
| `eip155:84532` | Base Sepolia | test | yes |
| `eip155:97` | BSC testnet | test | yes |
| `eip155:8453` | Base | mainnet (read only) | only with `BARK_MAINNET_READ` |
| `eip155:56` | BNB Smart Chain | mainnet (read only) | only with `BARK_MAINNET_READ` |

The adapter checks `eth_chainId` on the endpoint before the first read and on
every reconnect. A mismatch is a hard error (status `unavailable`, reason
`chain-mismatch`), never a silent switch.

### 3.2 Addresses

- An EVM address is 20 bytes, held as lowercase hex in storage and comparisons,
  and shown EIP-55 checksummed. A mixed-case input with a bad checksum is refused.
- An address is meaningless without its chain. Every address in a type below
  sits next to its CAIP-2 chain.
- The same address on two chains may hold different code, or none (testnet
  survey T5). Bytecode at an address proves neither provenance nor version.

### 3.3 Pinned contracts

No adapter calls a contract it has not pinned. A pin records:

```ts
type Caip2Evm = "eip155:8453" | "eip155:84532" | "eip155:56" | "eip155:97";
type Hex = `0x${string}`;
type EvmAddress = Hex; // 20 bytes, lowercase in storage

interface ContractPin {
  readonly chain: Caip2Evm;
  readonly address: EvmAddress;
  readonly venue: EvmVenueId;
  readonly role: string;                 // "factory", "hook", "stateView", "permit2", ...
  readonly source: string;               // document the address came from, with its read date
  readonly verification:
    | { readonly kind: "sourcify"; readonly match: "exact_match" | "match"; readonly verifiedAt: string }
    | { readonly kind: "explorer"; readonly explorer: string; readonly checkedAt: string }
    | { readonly kind: "unverified" };
  readonly runtimeCodeHash: Hex;         // keccak256 of eth_getCode at pin time
  readonly proxy?: {                     // set when the pinned address is a proxy
    readonly implementation: EvmAddress; // from the EIP-1967 implementation slot
    readonly implementationCodeHash: Hex;
    readonly admin: Evidence<EvmAddress>; // EIP-1967 admin slot, or unknown
  };
  readonly deployer: Evidence<EvmAddress>;
  readonly licence: string;              // SPDX or "unknown"; invoke-only unless cleared
  readonly pinnedAt: string;             // ISO-8601 UTC
}
```

`Evidence<T>` is the existing three-state type from
`packages/project/src/types.ts` (`unknown`, `unavailable` with a reason,
`observed` with a value and an evidence reference). This spec reuses it rather
than adding a fourth vocabulary.

Pin rules:

- A pin is made from on-chain verification, not from one document table (survey
  finding 15, DV-01, T5). Where two official tables disagree, the role stays
  unpinned until the runtime code of both candidates has been compared.
- At every read session the adapter compares `eth_getCode` and, for a proxy,
  the implementation slot, the implementation's code and the EIP-1967 admin
  slot against the pin. Each difference has one of the two pause kinds of D1
  of 9 Dec evening (`PauseKind`, section 6.1; the names match the companion
  authority watcher spec, `docs/venues/evm-authority-watch.md`, draft PR #61):
  - `upgrade`: the runtime code of a pinned contract, a proxy's implementation
    slot or the implementation's code changed. On mainnet-read data, quotes and
    previews are paused: a quote returns `unavailable` with reason
    `venue-paused`, and `previewReceipt` returns `executable: false` with the
    blocker `venue-paused`. Display reads (`readPool`, `readFees` and `readEvents`:
    prices, charts, pool and curve state, fees and trade history) continue,
    each labelled with the banner "upgraded at {time}, under review".
    `{time}` is the block timestamp of the first read block at which the drift
    was seen, never the local clock. A fact that came from the reviewed source
    rather than from the read, such as a fee's `changeableBy` bounds, is shown
    as `unknown` while the pause lasts.
  - `authority`: the admin slot changed, or a venue-specific wiring pin did
    (Aerodrome's fee module, section 6.7; the Aerodrome v2 factory's
    `feeManager` and `pauser`, section 6.7b). On mainnet-read data every read of
    the venue, display reads included, returns `unavailable` with reason
    `venue-paused`, and only "unavailable: venue program changed" and the time
    of the last observation are shown. `checkPins` keeps running for both
    kinds and keeps reporting the drift.
  - A session that finds both kinds gives `authority`. Either pause lasts until
    a CRITICAL-reviewed re-pin merges; a value that returns to the pin does not
    clear it. On a test network the read still returns, flagged `pinDrift`,
    and the drift is counted with its kind.
- An answer that no longer decodes on mainnet-read data is the A8 case: it
  pauses every read of the venue, display reads included, until a reviewed
  decoder update (section 10). D1's display rule applies only while the reads
  still decode.
- Owner, role and Safe changes that no pinned slot shows are the authority
  watcher's job (draft PR #61). Once its venue status exists, the adapter
  applies the stricter of the two pauses.
- A role with no pin makes every read that needs it `unavailable` with reason
  `unpinned-contract`. The adapter never falls back to a hardcoded default.

### 3.4 Tokens, pools and the existing Solana vocabulary

```ts
interface EvmTokenRef {
  readonly chain: Caip2Evm;
  readonly address: EvmAddress | "native"; // "native" = ETH on Base, BNB on BSC
}

type EvmPoolRef =
  | { readonly venue: "uniswap-v4"; readonly chain: Caip2Evm; readonly poolId: Hex; readonly key: UniswapV4PoolKey }
  | { readonly venue: "clanker-v5"; readonly chain: Caip2Evm; readonly token: EvmAddress; readonly poolId: Hex; readonly key: UniswapV4PoolKey }
  | { readonly venue: "pancake-v2"; readonly chain: "eip155:56" | "eip155:97"; readonly pair: EvmAddress }
  | { readonly venue: "pancake-infinity-cl" | "pancake-infinity-bin"; readonly chain: "eip155:56" | "eip155:97"; readonly poolId: Hex; readonly key: InfinityPoolKey }
  | { readonly venue: "fourmeme"; readonly chain: "eip155:56"; readonly token: EvmAddress }
  | { readonly venue: "aerodrome-slipstream"; readonly chain: "eip155:8453"; readonly pool: EvmAddress }
  | { readonly venue: "aerodrome-v2"; readonly chain: "eip155:8453"; readonly pool: EvmAddress; readonly stable: boolean };
```

This maps onto the chain-generic identity that already exists:
`CanonicalTokenId { chain, address }` and `PoolId { chain, address }` in
`packages/project`, and `AssetIdentity { chain, assetId, decimals }` in
`packages/quote`. The `chain` value there is the CAIP-2 string above. The
Solana-shaped `VenueAdapter` in `packages/venues` keeps its `mint` naming until
the chain-identity item lands. The EVM adapter does not implement that
interface and does not emit `MarketSnapshot` objects without a chain, because
a Base token and a Solana token with the same identifier string would then be
indistinguishable (survey finding 1).

## 4. Units

- Every amount is an integer in atomic units (`bigint`), serialised as a
  decimal string. No float is stored, compared or used to derive a minimum.
- Token decimals are read from the token's `decimals()` at the read's block and
  carried with the amount. They are never assumed to be 18. Clanker's BNB quote
  list includes a USDC with 18 decimals, so a symbol never implies decimals, and
  quote assets are identified by address, not symbol.
- A failed or reverting `decimals()` makes amounts for that token `unavailable`.
- Prices are kept as the venue's raw value (`sqrtPriceX96` for Uniswap v4,
  Infinity CL and Aerodrome Slipstream; the two reserves for PancakeSwap v2 and
  Aerodrome v2, where a stable pool's price is not the reserve ratio, section
  6.7b; `lastPrice` for Four.meme) plus, where derived, an exact rational
  `{ numerator: bigint; denominator: bigint }`. A display float may be computed
  only at the presentation edge.
- Fee rates keep the venue's native scale (section 7.2), not a converted bps
  figure. A bps value for display is derived, and its rounding is stated.
  A rate never travels without its scale (`FeeRate.scale`, section 7.1): the
  same raw number means different things across venues and even inside one.
  Aerodrome's sentinel 420 is bps in v2 (section 6.7b) and pips in Slipstream
  (section 6.7), and Clanker uses 1e8 for configuration and 1e24 for
  `effectiveFeeRates` (section 6.3).
- Tick and bin values are signed integers. `uint112` and `uint160` values are
  `bigint`.

## 5. Block pinning, finality and observation time

### 5.1 One block per observation

A read session picks one block and pins every `eth_call`, `eth_getStorageAt` and
`eth_getCode` in that session to it by block hash (EIP-1898 block object
`{ blockHash }`). Pinning by number alone is not enough, because a reorg could
change the block between two calls. A pool's state, its fees and the token
decimals in one observation therefore all come from the same block.

```ts
type FinalityLabel =
  // Base (OP Stack)
  | "base:unsafe"        // L2 block from the sequencer, about 200 ms
  | "base:safe"          // L2 block whose batch is included on L1, about 2-3 min
  | "base:finalized"     // L1 batch finalized, about 20 min
  // BSC (Parlia with fast finality)
  | "bsc:latest"
  | "bsc:safe"           // latest justified block
  | "bsc:finalized";     // latest finalized block, about n+2

interface BlockRef {
  readonly chain: Caip2Evm;
  readonly number: bigint;
  readonly hash: Hex;
  readonly timestampSeconds: bigint;      // block header timestamp
  readonly timestampMs?: bigint;          // BSC header milliTimestamp, when present
  readonly finalityAtRead: FinalityLabel; // tag the block satisfied when it was read
}

interface Observation<T> {
  readonly value: Evidence<T>;
  readonly block: BlockRef | null;        // null only when the block itself was unavailable
  readonly calls: readonly CallRecord[];  // what was asked, of which pinned contract
  readonly observedAt: string;            // local wall clock, ISO-8601 UTC
  readonly endpoint: string;              // RPC host only; never a key or query string
  readonly pinDrift?: true;               // test networks only, section 3.3
  readonly upgradeBanner?: string;        // "upgraded at {time}, under review" during an upgrade pause (section 3.3)
}

interface CallRecord {
  readonly contract: EvmAddress;
  readonly role: string;
  readonly selector: Hex;                 // 4-byte function selector
  readonly argsDigest: Hex;               // keccak256 of the encoded call data
  readonly from: EvmAddress | null;       // eth_call sender, which is also tx.origin (section 6.7); null for code and storage reads
  readonly outcome: "ok" | "revert" | "error";
}
```

Rules:

- The block timestamp and the local `observedAt` are both kept and never
  merged. Age shown to a user is measured from the block timestamp.
- Every `eth_call` sets `from` explicitly and records it in its `CallRecord`.
  A result can depend on the sender: the EVM also uses the `from` address as
  `tx.origin`, and Aerodrome's fee discount is keyed by it (section 6.7).
- A label names its stage. "Final" without a stage is not allowed (DV-16). On
  Base, an irreversible claim needs `base:finalized`. `base:unsafe` is shown as
  "included". On BSC, use the `safe` and `finalized` tags or
  `eth_getFinalizedHeader`. No adapter hardcodes a confirmation depth, because
  the documented BSC block time conflicts (1.5 s on one official page, about
  0.45 s observed after Fermi; D11) and the fallback depths are published only
  for 1.5 s blocks.
- Default read tag: `finalized` on BSC (about one second behind). On Base,
  `safe` for display reads, with the label shown, and `finalized` for anything
  that feeds an evidence record meant to be irreversible. The caller chooses per
  read; the adapter never upgrades a label.
- A read against a block that is later reorged out is dropped. The adapter
  re-reads; it does not patch the old observation.

### 5.2 Events and history

- Event reads are optional per venue and always report coverage:

```ts
interface EventPage<E> {
  readonly chain: Caip2Evm;
  readonly fromBlock: bigint;
  readonly toBlock: bigint;
  readonly events: readonly E[];
  readonly coverage: "complete" | "partial" | "unavailable";
  readonly gaps: readonly { readonly fromBlock: bigint; readonly toBlock: bigint; readonly reason: string }[];
  readonly finalityOfRange: FinalityLabel;
}
```

- An RPC error, an HTTP 403/413/429, a `-32005 limit exceeded` or a refused
  `eth_getLogs` is `unavailable` for that range. It is **never** an empty page
  (testnet survey T2 and T3). An empty `events` array with `coverage: "complete"`
  is the only way to say "no event happened".
- Logs with `removed: true` are dropped. A range counts as `complete` only when
  its upper bound is at or below the `finalized` block.
- A `-32000 "header not found"` error, returned for a block at or above the
  node's head, is `unavailable` with reason `rpc-error` (section 10) for the
  blocks it covers. It is never an empty result and never a gap that reads as
  "no events" (BSC testnet read-path report R5). The adapter clamps every
  requested range to the head it read, and the clamped range still counts as
  `complete` only at or below `finalized` (the rule above).
- Known free-source limits (testnet survey section 3, BNB dossier D5, BSC
  testnet read-path report): `eth_getLogs` refusal on BSC is per endpoint, not
  per chain.
  - BSC mainnet: the official docs say `eth_getLogs` is disabled on the mainnet
    endpoints they list (BNB dossier D5). No mainnet host was probed for this
    spec, and no testnet result below is carried over to mainnet.
  - BSC testnet (`res-bsc-testnet-read-path`, probes 2026-12-09, R1, R2):
    `bsc-testnet-dataseed.bnbchain.org` and `bsc-testnet.bnbchain.org` refuse
    `eth_getLogs` with `-32005 limit exceeded` for every range tested.
    `bsc-prebsc-dataseed.bnbchain.org`, also in the official docs, returned
    logs for ranges of 1 to 5,000 blocks, and its logs matched
    `eth_getBlockReceipts` on a 36-log block.
  - Base: the public RPC caps a log range at 200 blocks and returns 403 after
    short bursts.

  The adapter pages in at most 200-block windows on Base and backs off on
  403/429. On BSC it uses view polling (state reads at pinned blocks) when no
  qualified free log source is configured. `bsc-prebsc-dataseed.bnbchain.org`
  is a **candidate** keyless testnet log source for qualification only (M9):
  paged at 5,000 blocks or less, with backoff, nothing shown to users and no
  product path depending on it. It is not qualified: the one-hour soak
  (`res-evm-testnet-read-soak`) is the open check (stability over hours,
  error shapes, any cap above 5,000 blocks, limiter behaviour above 1
  request/s). Which free third-party endpoints or aggregators fill the BSC
  mainnet gap is decided by the P9 research item, not here.
- Event signatures are pinned from verified ABIs (topic0 recorded with the pin),
  not typed from memory. The dossiers did not verify the exact PoolManager,
  Infinity or Aerodrome event signatures, so each is pinned at implementation.

### 5.3 A null block or receipt

Public RPC hosts sometimes answer a block or receipt read with HTTP 200 and
`"result": null`, while another host returns the item. On BSC mainnet one
keyless host did this for 45 of 179 full-block reads and 136 of 364 receipt
reads. A second host returned every one of them (queue report
`res-fourmeme-eoa-e096-history`, 2026-12-12, finding EH3). In a second report,
that same host gave `null` for 13 of 32 receipt reads on a first pass. All 13
had come back by the third pass (`res-openfour-fee-getters`, 2026-12-12,
finding OFG6). Both reports sit in the reports directory named in section 1.

The rules are these.

- **Null is a missing answer, never an answer.** The rule covers these methods:
  `eth_getBlockByNumber`, `eth_getBlockByHash`, `eth_getBlockReceipts`,
  `eth_getTransactionReceipt` and `eth_getTransactionByHash`. It also covers a
  response with neither `result` nor `error`. The read is `unavailable` with
  reason `rpc-error` (section 10). The read log marks that answer as
  `null-result`. A null is never read as "block not found", "no transaction",
  "not mined", "reverted" or as an empty block. It never counts as zero
  transactions, as zero logs or as a closed gap. An event page that needed that
  block has `coverage: "unavailable"` for it (section 5.2).
- **At or below finalized.** Two kinds of item certainly exist. The first is a
  block whose number is at or below the `finalized` block read in the same
  session. The other is a transaction that a block body, log or receipt list
  read in this session places in such a block. A null for either is a host
  fault. The adapter re-reads it on a second configured host that has passed
  the `eth_chainId` check (section 3.1). It may also re-ask the first host
  after backoff (section 10). Attempts are bounded. When they run out, the read
  stays `unavailable`. With one host configured, only the bounded re-asks
  remain.
- **What a re-read must match.** A returned block must have the requested
  number. When the session already holds a hash for that number (its pinned
  block, or a log's `blockHash`), the block hash must equal it. A receipt must
  carry the requested `transactionHash` and the `blockHash` and `blockNumber`
  the session's inclusion evidence names. A re-read that fails any of these is
  `unavailable`, and neither answer is used.
- **Above finalized, or position unknown.** A null block above `finalized` is
  `unavailable` too. Its reason is `rpc-error`. The same holds for a receipt
  with no inclusion evidence at or below `finalized`, or for any null read
  while the `finalized` block itself could not be read. The item may not exist
  yet on that host. It may also have been reorged out. The adapter does not
  guess which. It selects its block again (reorg rule, section 5.1).
- **Never proof of absence.** A null receipt is never evidence that a
  transaction did not execute or cannot land. That proof belongs to the
  unknown-outcome flow (B2, section 11). Only a receipt with `status` `0x0` says
  "reverted", and only a non-null block body with no matching hash says "not in
  this block".
- **Recording.** Each null answer is kept in the read log. The entry holds the
  host, the method, the requested block number, block hash or transaction hash,
  and the `observedAt` time. A later good answer from another host does not
  erase it, so each host's null rate can be measured. The observation's
  `endpoint` names the host whose answer was used.

Test vectors follow. They are synthetic and built for this spec, and their
hashes are made-up values, not chain data. The implementing item turns each
into an offline test with an injected RPC function, next to the section 12
list. Session state for both vectors: the chain is `eip155:97`, and
`eth_chainId` returned `0x61` on both hosts. The `finalized` read returned
block 50,000,000 (`0x2faf080`). An event page that was read on host A placed
transaction `T` in block 49,999,990 (`0x2faf076`), with block hash `H`. Unless
a case says otherwise, host A answers `null` to every attempt, re-asks after
backoff included. The two values are:

- `T` = `0x1111111111111111111111111111111111111111111111111111111111111111`
- `H` = `0x2222222222222222222222222222222222222222222222222222222222222222`

**Vector N1: null block at or below finalized.** Host A gets:

```json
{"jsonrpc":"2.0","id":1,"method":"eth_getBlockByNumber","params":["0x2faf076",false]}
```

It answers with HTTP 200 and:

```json
{"jsonrpc":"2.0","id":1,"result":null}
```

| Case | Host B | Expected |
| --- | --- | --- |
| N1a | none configured | `unavailable`, reason `rpc-error`; the read log holds one `null-result` for each attempt to host A (at least one); no "not found" and no empty block |
| N1b | returns block `0x2faf076` with hash `H` | `observed` from host B, and `endpoint` is host B; host A's `null-result` stays in the read log |
| N1c | returns block `0x2faf076` with any hash other than `H` | `unavailable`; neither answer is used |
| N1d | none; the request instead asks for `0x2faf081` (above `finalized`), and host A answers `null` | `unavailable`, reason `rpc-error`; the block is selected again (section 5.1) and is never reported as "not found" |

**Vector N2: null receipt for an included transaction.** Host A gets:

```json
{"jsonrpc":"2.0","id":2,"method":"eth_getTransactionReceipt","params":["0x1111111111111111111111111111111111111111111111111111111111111111"]}
```

It answers with HTTP 200 and:

```json
{"jsonrpc":"2.0","id":2,"result":null}
```

| Case | Host B | Expected |
| --- | --- | --- |
| N2a | none configured | `unavailable`, reason `rpc-error`; never "no transaction", "not mined", "reverted" or "did not execute" |
| N2b | returns a receipt with `transactionHash` `T`, `blockHash` `H`, `blockNumber` `0x2faf076` and `status` `0x1` | `observed` from host B; host A's `null-result` answer stays in the read log |
| N2c | returns a receipt for `T` whose `blockHash` is not `H` | `unavailable`; neither answer is used |
| N2d | returns a receipt for `T` with `status` `0x0` and `blockHash` `H` | `observed` as reverted; only a real receipt says "reverted" |
| N2e | none; the session holds no inclusion evidence for `T` | `unavailable`, reason `rpc-error`; never evidence that `T` did not execute or cannot land (B2) |

## 6. Venue read adapters

Every adapter below is read-only. `capabilities.trading` is `false` for all of
them in this package. Where a dossier marked a call or address unverified, the
implementation must pin it from verified source first.

### 6.1 Common adapter shape

```ts
type EvmVenueId =
  | "clanker-v5"
  | "fourmeme"
  | "uniswap-v4"
  | "pancake-v2"
  | "pancake-infinity-cl"
  | "pancake-infinity-bin"
  | "aerodrome-slipstream"
  | "aerodrome-v2";       // basic (stable and volatile) pools, section 6.7b

interface EvmReadCapabilities {
  readonly poolState: boolean;
  readonly fees: boolean;
  readonly quotes: boolean;     // eth_call quote simulation available and pinned
  readonly events: boolean;     // a qualified log source is configured
  readonly trading: false;      // never true in the read package
}

interface EvmVenueReadAdapter<V extends EvmVenueId> {
  readonly venue: V;
  readonly chain: Caip2Evm;
  readonly capabilities: EvmReadCapabilities;
  readonly pins: readonly ContractPin[];

  checkPins(at: BlockSelector): Promise<Observation<PinCheck>>;
  readPool(ref: Extract<EvmPoolRef, { venue: V }>, at: BlockSelector): Promise<Observation<PoolState<V>>>;
  readFees(ref: Extract<EvmPoolRef, { venue: V }>, at: BlockSelector, side: TradeSide): Promise<FeeDisclosure>;
  previewReceipt?(req: ReceiptPreviewRequest<V>, at: BlockSelector): Promise<NetReceiptPreview>;
  readEvents?(ref: Extract<EvmPoolRef, { venue: V }>, from: bigint, to: bigint): Promise<EventPage<VenueEvent<V>>>;
}

type BlockSelector = { readonly tag: "safe" | "finalized" } | { readonly blockHash: Hex };
type TradeSide = "buy" | "sell";
type PauseKind = "upgrade" | "authority"; // D1 of 9 Dec evening, section 3.3; same names as draft PR #61

interface PinCheck {
  readonly ok: boolean;
  readonly drifted: readonly {
    readonly role: string;
    readonly item: "code" | "implementation-slot" | "implementation-code" | "admin-slot" | "wiring";
    readonly expected: Hex;
    readonly actual: Hex;
    readonly pauseKind: PauseKind;          // "authority" for admin-slot and wiring, else "upgrade"
  }[];
  readonly pauseKind: PauseKind | null;     // "authority" if any drift is, else "upgrade"; null when ok
}
```

Chain support for this spec (B6, with the dossiers' evidence):

| Venue | Base 8453 | Base Sepolia 84532 | BNB 56 | BSC testnet 97 |
| --- | --- | --- | --- | --- |
| Clanker v5 | read | none (only v4.x is deployed; T6) | read | none |
| Four.meme | — | none | read only (P8) | none documented |
| Uniswap v4 | read | read | read | none |
| PancakeSwap v2 | not admitted (code at mainnet addresses, provenance unverified; T5) | not admitted | read | read |
| PancakeSwap Infinity | none | none | read | read |
| Aerodrome Slipstream | read | none documented | — | — |
| Aerodrome v2 (basic pools) | read | none documented | — | — |

A Clanker v4.0.0 result from Base Sepolia is never evidence for v5, and is
labelled "Clanker v4.0.0 testnet, not v5" if it is ever recorded (T6).

### 6.2 Uniswap v4 (Base, BNB, Base Sepolia)

Calls:

- `StateView.getSlot0(poolId)` → `sqrtPriceX96`, `tick`, `protocolFee`, `lpFee`.
- `StateView.getLiquidity(poolId)`; `StateView.getFeeGrowthGlobals(poolId)`
  where fee growth is needed.
- `PoolManager.extsload(slot)` only for state that StateView does not expose,
  with the slot derivation pinned from the MIT periphery source.
- `ReservesLens` (BNB candidate address below) for total reserves, where pinned.
- `V4Quoter.quoteExactInputSingle` / `quoteExactOutputSingle` by `eth_call` for
  quotes. The quoter is revert-based; a revert that does not decode as a quote
  result is `unavailable`, not a zero quote.
- `poolId = keccak256(abi.encode(currency0, currency1, fee, tickSpacing, hooks))`.
  The adapter recomputes it from the key and refuses a `poolId`/key mismatch.

Events: `Initialize`, `Swap`, `ModifyLiquidity` on PoolManager (signatures to pin).

Units and fees: `lpFee` and `protocolFee` are in pips (1,000,000 = 100%).
`protocolFee` is a `uint24` holding two 12-bit directional values; the adapter
reports the value for the trade direction asked. A pool whose key carries the
dynamic-fee flag has an LP fee valid only at the read block. The protocol fee is
governance-updatable up to 0.1% (D6, DV-05), so fees are re-read for every quote
and never cached from admission. A 0% LP fee does not make the trade free.

Hooks: hooks are arbitrary per-pool code. A pool whose `hooks` address is not a
pinned, reviewed hook reports hook fees as `unknown`. The only hook pinned by
this spec is the Clanker v5 hook (section 6.3).

### 6.3 Clanker v5 (Base, BNB)

Clanker v5 pools are Uniswap v4 pools with the Clanker hook. Price, liquidity and
quote come from the Uniswap v4 reads above on the pool key that uses the pinned
hook. Clanker-specific reads:

- Factory: `taxPolicy()`, `configVersion()`, `quoteConfig(quote)`,
  `isLaunchToken(token)`, `creatorRights(token)`, `dividendOf(token)`,
  `launchSupply()`, `nativeLaunchFee()`, `launchCreationEnabled()`.
- Hook: `poolConfig(poolId)` (terms frozen at launch), `poolFeeSlots(poolId)`,
  `effectiveFeeRates(poolId, isBuy)` (current rates including the anti-snipe
  state and the exact-output block flag).
- FeeEscrow: `owed(recipient, currency)` for creator-side claims (informational).
- Events: factory `Launched`, `LaunchTaxConfigured`; hook `Trade`,
  `ProtocolFeeCredited`, `AntiSnipeFeeCredited`, `CreatorTaxCredited`,
  `DividendTaxCredited`, `DividendTaxRedirected`, `BurnTaxCredited`,
  `IntegratorTaxCredited`; FeeEscrow `Credited`, `Claimed`.

Units: Clanker uses **two** rate scales, and the adapter never mixes the two.
Source: the Base follow-ups report, section 3 and finding CK-1 (fee-disclosure
finding EF-1, `docs/bark/engineering/evm-fee-disclosure/README.md`), from the
verified source of the Base hook `TaxLaunchHook` at
`0x5E320eA6278107968C119942E57d876c5F922AcC` (Sourcify `exact_match`, verified
2026-11-03) and read-only calls at Base block 70,566,925. File and line
references below are to that Sourcify record.

| Value | Scale (= 100%) | Source |
| --- | --- | --- |
| Configuration rates: `poolConfig(poolId)` (`taxConfiguration.buyTaxRate`, `sellTaxRate` and the split shares, frozen at launch) and the factory's `taxPolicy()` bounds | 1e8 (`100_000_000n`) | `PERCENTAGE_SCALE`, `TaxSuiteConstants.sol:7`; the struct at `TaxLaunchHook.sol:67-81` and `TaxFeeMath.sol:40-48`, the mapping at `TaxLaunchHook.sol:141`, written once at registration (`:305-306`) |
| `effectiveFeeRates(poolId, isBuy)`: every field of the returned `Rates(quoteRate, burnRate, protocolRate, creatorRate, dividendRate, integratorRate, surchargeRate)`; `exactOutputRestricted` is a plain flag | 1e24 (`10n ** 24n`) | `RATE_SCALE`, `TaxSuiteConstants.sol:8`; the getter at `TaxLaunchHook.sol:732-740` and the struct at `TaxFeeMath.sol:50-58`; on chain, the hook's own `RATE_SCALE()` getter returned 1e24 |

- The side's total tax (the `hook` component, section 7.2) is
  `(quoteRate + burnRate) / 1e24`, carried as
  `FeeRate { numerator: quoteRate + burnRate, scale: 10n ** 24n }` with the sum
  done in `bigint`. A display bps figure is
  `(quoteRate + burnRate) * 10_000 / 10^24`; when that division is not exact,
  it is rounded up (the user never sees less tax than the venue takes), and the
  display says it was rounded.
- How `protocolRate`, `creatorRate`, `dividendRate`, `integratorRate` and
  `surchargeRate` relate to that total is pinned from `TaxFeeMath.sol` by the
  implementing item, not assumed. They are shown on their 1e24 scale and are
  never added to the side total (section 7.2, rule 4).
- The venue's own docs say that all rates and shares use a scale of `1e8`, with
  no exception (`docs.clanker.world`, page `references/core-contracts/v5.md`,
  line 64, read 2026-12-15). That holds for `poolConfig` and `taxPolicy`, but
  not for `effectiveFeeRates`. Read on 1e8, a 1.5% tax (1.5e22 on 1e24) would
  come out as a ratio of 1.5e14, that is 1.5e16%, a factor of 1e16 too large.
  The verified source decides, not the docs.
- The hook's code is pinned (section 3.3), so its scale cannot change without
  an `upgrade` drift. The pin records `RATE_SCALE()` as read from the hook at
  the time of pinning. The 1e24 value above was read on the **Base** hook only. The BNB
  hook (Appendix A) gets the same read before it is pinned; until then its
  rates are `unavailable` with reason `unpinned-contract`, never assumed to
  match Base.
- A side total above `RATE_SCALE` (more than 100%) cannot be a tax. The
  `hook` component is then `unavailable` with reason `decode-failed`, which on
  mainnet-read data is the A8 case (section 10). It is never clamped to 100%,
  nor replaced by the frozen `poolConfig` rate.
- `poolConfig(poolId)` is a frozen cross-check on 1e8. In its flattened getter
  output, `buyTaxRate` and `sellTaxRate` are words 16 and 17 (report section 3).
  The two scales are compared only after both values are brought to an exact
  common rational. The anti-snipe surcharge is computed from the read block's
  `block.timestamp` and falls linearly over its window
  (`TaxFeeMath.sol:181-198`), so a read taken before inclusion shows a
  surcharge at least as large as the one charged at inclusion. The two reads
  can therefore differ while that window is open. The implementing item pins
  from `TaxFeeMath.sol` whether the surcharge sits inside `quoteRate` or only
  in `surchargeRate`. A difference that the pinned formula does not explain
  makes the `hook` component `unavailable` with reason `decode-failed`; the
  adapter never picks one of the two values.

Tokens have 18 decimals and a fixed supply, but the adapter still reads
`decimals()` (section 4).

Rules:

- `isLaunchToken(token)` must be true and the pool key's `hooks` must equal the
  pinned hook for that chain. Otherwise the token is not treated as Clanker v5.
- There is no graduation or migration; liquidity is locked by the hook. No
  graduation state is reported.
- Quoter address: on Base the Clanker and Uniswap documents list different
  Quoters (DV-01), and on BNB Clanker publishes none (D16). Quotes for Clanker
  pools use the Uniswap V4Quoter for that chain only after it is pinned; until
  then `capabilities.quotes` is false for Clanker.
- Authorities to disclose per token (6 Dec #2, D10, DV-20): the factory owner
  can change policy for new launches and pause launches; the factory owner or
  creator admin has emergency powers on each token's dividend contract. These
  are reported as authority facts, not as risk scores.

### 6.4 Four.meme classic (BNB only, read only)

P8 keeps Four.meme read-only. This adapter exports no trade types, and
`previewReceipt` returns a preview with `executable: false` (section 8).

Calls (Helper3 is the entry point; the manager is resolved, not hardcoded):

- `TokenManagerHelper3.getTokenInfo(token)` → `version`, `tokenManager`,
  `quote`, `lastPrice`, `tradingFeeRate`, `minTradingFee`, `launchTime`,
  `offers`, `maxOffers`, `funds`, `maxFunds`, `liquidityAdded`.
- `TokenManagerHelper3.tryBuy(...)` / `trySell(...)` for estimates.
- TokenManager2 `_tokenInfos(token)` and `_tokenInfoEx1s(token)` (anti-sniper
  mode in `feeSetting`), called on the manager that `getTokenInfo` names.
- Tax-token reads on the token itself: `feeRateBuy`, `feeRateSell` (types 8/9),
  `feeRate` (type 5), with `creatorType = (template >> 10) & 0x3F` decoded from
  the on-chain value.
- Events: manager `TokenCreate`, `TokenPurchase`, `TokenSale`, `TradeStop`,
  `LiquidityAdded`; token `FeeDispatched`, `FeeClaimed`, `FeeInsufficient`.

Rules:

- The manager address comes from `getTokenInfo(token).tokenManager` and must be
  one of the pinned managers (V1 or TokenManager2). Any other value is
  `unavailable` with reason `unpinned-contract`.
- TokenManager2 is an EIP-1967 proxy with a non-public admin surface (D3). Its
  pin records the implementation slot, the implementation code hash and the
  admin slot. A changed implementation slot or code is an `upgrade` pause and a
  changed admin slot an `authority` pause (section 3.3, D1 of 9 Dec evening).
  The read-only authority probe in P8 and the owner-Safe watch are separate
  items (draft PR #61); this adapter only records and compares.
- Graduation: `liquidityAdded == true` means curve trading has stopped. The
  adapter then reports `graduated` with the PancakeSwap v2 pair from
  `PancakeFactory.getPair(token, quote)` (lazily created; a zero address is
  `unavailable`, not "no pair"), and pool reads go to the PancakeSwap v2 adapter.
- Curve internals are closed (survey finding 13). Prices and quotes come only
  from Helper3 estimates and observed trades, and every such value is labelled
  observation-based, not source-verified.
- The trade event `fee` field is the base protocol fee only. The anti-sniper
  `extraFee` and token taxes are not in it, and `FeeDispatched` field meanings
  differ between types 8 and 9 (D8). Fee disclosure never sums event fields.
- Units: `tradingFeeRate` is in 1/10,000; type-5 `feeRate` is in bps; type-8/9
  `feeRateBuy`/`feeRateSell` are in percent. Each is carried with its scale.

### 6.5 PancakeSwap v2 (BNB, BSC testnet)

Calls:

- Pair: `getReserves()` → `reserve0`, `reserve1` (`uint112`),
  `blockTimestampLast` (`uint32`); `token0()`, `token1()`, `totalSupply()`,
  `kLast()`, `price0CumulativeLast()`, `price1CumulativeLast()`.
- Factory: `getPair(a, b)`, `feeTo()`, `feeToSetter()`.
- Quotes: computed locally from the reserves at the pinned block with the
  constant-product formula and the 0.25% fee verified from source
  (`balance * 10000 - amountIn * 25`). Router `getAmountsOut`/`getAmountsIn` may
  be used as a cross-check, not as the source.
- Events: pair `Swap`, `Sync`, `Mint`, `Burn`; factory `PairCreated`.

Rules:

- The 0.25% swap fee is fixed in the pair code. Protocol revenue is a split of
  it (LP tokens minted to `feeTo`, 8/25 of the growth in sqrt(k)), not an extra
  charge to the trader. The disclosure shows it as `split of lp`, and shows
  whether `feeTo` is the zero address at the read block.
- Fee-on-transfer and rebasing tokens: the pair's quote is not the received
  amount. A token with an observed transfer tax carries that tax as a separate
  fee component. A token whose tax status is not read is `unknown`.
- Pair-creation attack pattern (D9): a pair with non-zero reserves and
  `totalSupply() == 0` is flagged `suspect-pair-state`. Bark never "fixes" a
  pair by donating tokens.
- Core licence is unknown and the periphery is GPL-3.0 (D1, P7): ABIs only, no
  code copied.

### 6.6 PancakeSwap Infinity (BNB, BSC testnet)

Calls:

- `CLQuoter`, `BinQuoter` and `MixedQuoter` by `eth_call` for quotes.
- Pool state through the CL and Bin pool managers (`extsload` and the pool views)
  and Vault `reserveOfApp(app, currency)`. The exact view names beyond
  `initialize` were not verified by the dossier and are pinned from the GPL
  source as ABI reference only (P7).
- The PoolKey includes `poolManager` and `parameters`, unlike the Uniswap v4
  key. The adapter recomputes the pool id from the full key.

Rules:

- LP fee in pips, with flag bits for hook-set fees in the upper bits of the key
  fee. Protocol fee is a `uint24` with two 12-bit directional halves, maximum
  4000 (0.4%), taken from the input first. The ProtocolFeeController owner can
  change any pool's protocol fee at any time (D6), so it is re-read per quote.
- Fee-on-transfer and rebasing tokens are rejected by the Infinity router
  (`CurrencyNotSettled()`). A token with an observed or unknown transfer tax is
  reported `not-routable: infinity-rejects-fee-on-transfer`.
- Hooks are arbitrary per-pool code; PancakeSwap's hook whitelist is not an
  endorsement. A pool with an unpinned hook reports hook fees as `unknown`.

### 6.7 Aerodrome Slipstream (Base)

Read-only, like every adapter here; trading through Aerodrome is not specified
(the Base dossier recommends deferring it).

Source. The fee facts below were read on 2026-12-10 (03:41 UTC) from the
Sourcify v2 records for chain 8453 (host `sourcify.dev`, path
`server/v2/contract/8453/<address>`), read-only, with no RPC call and no
transaction:

- `DynamicSwapFeeModule` at `0x87D8f999BBa9343E8099552426775B51C338E8CB`:
  `exact_match` for creation and runtime code, verified 2026-04-07, solc 0.7.6.
  Its immutable `factory` (first constructor argument) is the `CLFactory` below.
- Gauges V3 `CLFactory` at `0xf8f2eB4940CFE7d13603DDDD87f123820Fc061Ef`
  (Appendix A's PoolFactory): `exact_match`, verified 2026-06-25. Its record
  also carries `CLPool.sol`.

Line numbers below refer to `DynamicSwapFeeModule.sol`, `CLFactory.sol` and
`CLPool.sol` in those records.

Calls (one session, one pinned block, section 5.1):

- Pool `slot0()` for price and tick, `liquidity()`, `token0()`, `token1()`,
  `tickSpacing()`.
- Pool `fee()`: the LP fee in pips (1,000,000 = 100%) that the pool charges at
  that block, for the call's `from` (rules below).
- Factory `swapFeeModule()`, `swapFeeManager()` and
  `tickSpacingToFee(tickSpacing)`.
- Module `dynamicFeeConfig(pool)` (base fee, fee cap, scaling factor,
  initial-fee flag, initial fee), `defaultScalingFactor()`, `defaultFeeCap()`,
  `secondsAgo()` and `discounted(from)`, as configuration facts only.
- Quoter (`Quoter` or `MixedQuoterV3`, Gauges V3 generation) by `eth_call`.
- Events: not verified by the dossier; pinned at implementation.

Rules:

- **The `lp` rate is the pool's `fee()` at the pinned block, with its `from`
  recorded (section 5.1).** `fee()` returns `factory.getSwapFee(pool)`
  (`CLPool.sol:181-183`), and a swap reads it once, at its start (`:716`).
  `getSwapFee` calls the factory's current `swapFeeModule` with
  `getFee(pool)` and at most 200,000 gas, and uses the answer only when the
  call succeeds and returns at most 100,000 pips (10%). Otherwise it returns
  `tickSpacingToFee` for the pool's tick spacing (`CLFactory.sol:159-172`).
  Reading the module's `getFee` directly would miss that fallback, so `lp` is
  never taken from the module. In the normal case the two are equal.
- **`customFee(pool)` is configuration, never the fee.** It returns the stored
  base fee, the first field of `dynamicFeeConfig(pool)`
  (`DynamicSwapFeeModule.sol:69-71`). A stored 0 means "no custom fee
  set" (`:22-24`): `getFee` then starts from the tick-spacing default (`:163`)
  and adds the dynamic part below. The sentinel `ZERO_FEE_INDICATOR = 420`
  means an explicit 0 base, and `getFee` returns 0 at once (`:162`). Raw 420
  is never shown as 0.042% (DV-06), and no `customFee` or other
  `dynamicFeeConfig` value is ever shown as the `lp` rate.
- **The fee module is a wiring pin.** The factory's `swapFeeModule()` at the
  read block must equal the pinned module; `swapFeeManager` can replace it at
  any time (`setSwapFeeModule`, `CLFactory.sol:132-138`). A mismatch is drift
  of pause kind `authority` (section 3.3), because an unreviewed module brings
  bounds and controllers that no review has seen.
- **What can change the fee before inclusion** (`changeableBy`, section 7.2
  rule 5). The `lp` rate holds only at its block and for its `from`, so it is
  re-read for every quote and never cached:
  - `swapFeeManager` (its holder is reported as an authority fact once read)
    can set a pool's base fee up to 3% or to the sentinel, its fee cap up to
    5%, its scaling factor, an initial fee up to 5% or the sentinel, the
    module-wide defaults, `secondsAgo`, and discounts of up to 50% per address
    (`DynamicSwapFeeModule.sol:20-28`, `:74-153`, `:195-211`). It can also
    replace the module; after that only the factory's 10% ceiling bounds the
    fee. The 3% and 5% limits (DV-07) hold only for the pinned module.
  - A dynamic part grows with the distance between the pool's current tick and
    its time-weighted average tick over `secondsAgo` (`:213-233`), so it can
    change with every swap. The total is capped at the pool's fee cap, or at
    `defaultFeeCap` when the pool has no scaling factor of its own
    (`:178-183`).
  - With the initial fee enabled, a swap that runs before any oracle
    observation has been written in its block pays the initial fee (the base
    fee if the initial fee is 0, and 0 for the sentinel), without the dynamic
    part, the cap or the discount (`:165-176`). The first swap that moves the
    tick, or the first in-range liquidity change, writes that observation
    (`CLPool.sol:344-356`, `:820-830`). So `fee()` at the pinned block depends
    on whether that block already had such a write, and which case applies at
    inclusion cannot be known in advance.
  - The discount is keyed by `tx.origin` (`DynamicSwapFeeModule.sol:186-189`),
    and in an `eth_call` the `from` address is `tx.origin`. A read from an
    address with no discount (`discounted(from)` is 0) gives the undiscounted
    fee for that block's state. It is not an upper bound on what the user pays
    at inclusion, because each item above can change first.
- Three deployment generations exist (DV-08). Each pin records its generation;
  a pool from an unpinned generation is `unavailable`.

### 6.7b Aerodrome v2 basic pools (Base)

Read-only, like section 6.7; trading through v2 is not specified. Aerodrome v2 "basic"
pools are the stable and volatile pools of the v2 `PoolFactory`, a different
contract family from Slipstream, with a different fee unit and a pause switch.
The Base follow-ups report counted 30,090 of them (`allPoolsLength()`). Until
this section is implemented, a v2 pool has no pin and stays `unavailable` with
reason `unpinned-contract` (section 3.3).

Source. Every fact in this section is from the Base follow-ups report,
sections 2.1 and 2.2: the deployed verified source of the factory
(`PoolFactory.sol`) and of the pool (`Pool.sol`), with their line numbers, and
read-only calls at the finalized Base block 70,566,925. The pool lines are
large because the deployed source is one flattened file. Licence: the
factory's verified bundle is BUSL-1.1 (`docs/bark/knowledge/licences/base-venues.md`,
PoolFactory row), so it is invoked only and never copied (P7 applies the same
rule to GPL venues); the pool implementation's licence is not scanned yet.

Contracts:

| Role | Address (Base 8453) | What the report found |
| --- | --- | --- |
| v2 `PoolFactory` | `0x420DD381b31aEf6683db6B902084cB0FFECe40Da` | Named in the Aerodrome repository README (`aerodrome-finance/contracts` at `1ba30815`, line 99). Runtime code hash starts `0xe2a176e5`. Not yet recorded in `docs/bark/knowledge/evm-addresses/addresses.json`, so the pin of section 3.3 is still to be made. |
| v2 `Pool` implementation | `0xA4e46b4f701c62e14DF11B48dCe76A7d793CD6d7` | Every v2 pool is an EIP-1167 minimal-proxy clone (45 bytes of runtime code) of this implementation. |
| Fee and pause holder | Safe `0xE6A41fE61E7a1996B59d508661e3f524d6A32075` | `feeManager()` and `pauser()` of the factory both return it. Safe v1.3.0 L2, 3 of 7, with no modules, no guard and no timelock in front of the factory, so it can act with no delay. Its 7 owners are plain accounts whose holders are **unverified**. |

The factory and the implementation are added to Appendix A as candidate addresses.

Calls (one session, one pinned block, section 5.1):

- Factory `getFee(pool, stable)`: the trader fee (rules below).
- Factory `isPaused()`, `feeManager()`, `pauser()`; and, as configuration
  facts only, `stableFee()`, `volatileFee()`, `customFee(pool)`, `MAX_FEE()`
  and `ZERO_FEE_INDICATOR()`.
- `eth_getCode(pool)`, compared with the EIP-1167 runtime that points at the
  pinned implementation.
- Pool membership and pool state: the pool's `factory()`, `token0()`,
  `token1()`, `stable()` and reserves, and the factory's pool lookup for a
  token pair and stable flag. The report read none of these. Each one is pinned
  from the verified source by the implementing item; until then
  `capabilities.poolState` is false and the pool is `unavailable` with reason
  `unpinned-contract`.
- Quotes: no quote call was read or pinned, so `capabilities.quotes` is false.
- Events: not read by the report; they are pinned at implementation (section 5.2).

Sample values at block 70,566,925 (report sections 2.1 and 2.2; for fixtures):
`stableFee()` 5, `volatileFee()` 30, `MAX_FEE()` 300,
`ZERO_FEE_INDICATOR()` 420, `isPaused()` false. Pools:

| Pool (abbreviated) | Type | `customFee` | `getFee` (bps) |
| --- | --- | --- | --- |
| WETH/USDC `0xcdac0d6c…5c43` | volatile | 0 (unset) | 30 |
| WETH/AERO `0x7f670f78…c2e6` | volatile | 100 | 100 |
| AERO/USDC `0x6cdcb1c4…971d` | volatile | 30 | 30 |
| USDC/USDbC `0x27a8afa3…b2bd` | stable | 0 (unset) | 5 |

Rules:

- **The pool must belong to the pinned factory.** Matching clone code alone
  is not enough: anyone can deploy an EIP-1167 clone of the implementation,
  and such a pool would charge whatever its own factory says. `getFee` reads
  only `customFee[pool]` and the two defaults (`PoolFactory.sol:481-484`), so
  it also answers for an address the factory never made, with a plausible
  default value. The `pool` in `EvmPoolRef` therefore counts as a v2 pool only when
  its code is the clone of the pinned implementation **and** the pinned
  factory's lookup returns that pool for its tokens and stable flag **and**
  the pool's `factory()` is the pinned factory. Anything else is
  `unavailable` with reason `unpinned-contract`, never a fee.
- **`stable` comes from the pool, not the caller.** `EvmPoolRef.stable` must
  equal the pool's own stable flag at the read block; a mismatch is refused.
  It matters because `getFee(pool, stable)` falls back to `stableFee` or
  `volatileFee` by that argument when no custom fee is set, so asking with the
  wrong flag returns the other default (5 instead of 30 bps at the sample
  block).
- **The `lp` rate is `factory.getFee(pool, stable)` at the pinned block, in
  bps (10,000 = 100%).** It is carried as
  `FeeRate { numerator: getFee, scale: 10_000n }`. `getFee` returns
  `customFee[pool]` when that is non-zero, with the sentinel 420 meaning 0, and
  otherwise `stableFee` or `volatileFee` (`PoolFactory.sol:481-484`). A swap
  calls the same function (`Pool.sol:3072-3073`), so this is exactly the fee the
  pool charges at that block. The fee does not depend on the caller; the call still
  records its `from` (section 5.1).
- **`customFee(pool)` is configuration, never the fee.** A stored 0 means "no
  custom fee set", so the default applies; it never means a 0% fee. A stored
  420 is `ZERO_FEE_INDICATOR` and means an explicit 0% fee. Raw 420 is never
  shown as 4.2% (as if it were 420 bps), and no raw `customFee`, `stableFee` or `volatileFee`
  value is ever shown as the `lp` rate. Only `getFee` is.
- **Bounds.** The setters keep every fee the pinned code can charge at or
  below `MAX_FEE` = 300 bps (3%): `setFee(stable, x)` needs 1 ≤ x ≤ 300
  (`PoolFactory.sol:459-468`) and `setCustomFee(pool, x)` needs x ≤ 300 or
  x = 420 (`:471-478`). A `getFee` answer above 300, including a raw 420,
  cannot come from the pinned factory code. It makes `lp` `unavailable` with reason
  `decode-failed`, which on mainnet-read data is the A8 case (section 10).
  It is never clamped to 300 bps.
- **Pause.** While `isPaused()` is true, every swap on every v2 pool reverts
  (`Pool.sol:3049`). The adapter reads `isPaused()` in every session. True
  gives pause kind `authority` (section 3.3) for the whole v2 venue: on
  mainnet-read data every read, display reads included, returns `unavailable`
  with reason `venue-paused`, and `previewReceipt` (once a later item adds it)
  carries the blocker `venue-paused`. The text shown is "unavailable: venue
  paused by its admin" with the time of the last observation; it does not say
  the program changed, because it did not. Unlike a pin drift, this pause is
  venue state: it follows `isPaused()` at each read block, so a later block
  that reads false ends it. A failed `isPaused()` read is not "not paused":
  every read of that session is then `unavailable` with reason `rpc-error`
  or `revert`, whichever occurred.
- **`feeManager` and `pauser` are wiring pins.** At the read block both must
  equal the pinned Safe. A difference is drift of pause kind `authority`
  (section 3.3), which, unlike the pause above, lasts until a reviewed re-pin.
  The Safe's own owners, threshold, modules and guard are the authority
  watcher's job (`docs/venues/evm-authority-watch.md`); the stricter of the
  two pauses always applies.
- **What can change the fee before inclusion** (`changeableBy`, section 7.2
  rule 5). The holder (the Safe above: 3 of 7, no delay, keyholders
  unverified) is reported as an authority fact, not as a risk score (as in
  section 6.3).
  - As `feeManager`, the Safe can set a pool's custom fee to any value up to
    300 bps, or to 0 through the sentinel 420 (`setCustomFee`,
    `PoolFactory.sol:471-478`); set the stable or volatile default to any value
    from 1 to 300 bps (`setFee`, `:459-468`); and hand the role to another
    account (`setFeeManager`, `:451-456`).
  - As `pauser`, it can stop every v2 swap (`setPauseState`, `:445-449`).
  - A custom fee can differ from the default in either direction (WETH/AERO
    charged 100 bps against a 30 bps volatile default at the sample block).
  - So the `lp` rate holds only at its block. It is **re-read for every
    quote** and never cached from an earlier read or from pool admission.
- **bps, not pips.** v2 fees are in bps (10,000 = 100%); Slipstream fees
  (section 6.7) and Uniswap v4 fees are in pips (1,000,000 = 100%).
  1 bps = 100 pips, so v2's 30 bps (0.30%) equals Slipstream's 3,000 pips. The
  sentinel 420 exists in both families with different meanings of the raw
  number: 4.2% if v2's 420 were read as bps, 0.042% if Slipstream's were read
  as pips, and 0% in fact in both. The adapter never converts a stored rate;
  a display figure is derived from `numerator` and `scale`, and v2 and
  Slipstream numbers are compared only through their `FeeRate`.
- Slipstream's unstaked-LP take (`getUnstakedFee`) is not a trader fee, and it has
  no counterpart in v2.

## 7. Fee disclosure schema

### 7.1 Shape

```ts
type FeePayer = "trader" | "lp" | "protocol-split-of-lp";

type FeeComponentKind =
  | "lp"                 // pool swap fee to liquidity providers
  | "protocol"           // venue protocol fee
  | "hook"               // fee taken by a pool hook (for example the Clanker tax)
  | "launchpad-protocol" // Four.meme trading fee, Clanker protocol share
  | "token-transfer-tax" // fee-on-transfer token tax
  | "anti-snipe"         // time- or block-decaying launch fee
  | "integrator"         // integrator-set fee; Bark's own component
  | "network";           // gas

interface FeeRate {
  readonly numerator: bigint;
  readonly scale: bigint;     // = 100%. 1_000_000n: pips (Uniswap v4, Infinity CL, Aerodrome Slipstream);
                              // 10_000n: bps (Aerodrome v2, section 6.7b);
                              // 100_000_000n: Clanker configuration (poolConfig, taxPolicy; PERCENTAGE_SCALE);
                              // 10n ** 24n: Clanker effectiveFeeRates (RATE_SCALE, section 6.3); 100n ...
  readonly direction?: "zeroForOne" | "oneForZero";
}

interface FeeComponent {
  readonly kind: FeeComponentKind;
  readonly recipient: Evidence<string>;    // address or role name
  readonly payer: FeePayer;
  readonly bark: boolean;                  // true only for Bark-controlled components
  readonly rate: Evidence<FeeRate>;
  readonly minimum?: Evidence<bigint>;     // e.g. Four.meme minTradingFee, atomic units
  readonly changeableBy: Evidence<string>; // who can change it and whether it can change before inclusion
  readonly validAt: BlockRef | null;
}

interface FeeDisclosure {
  readonly venue: EvmVenueId;
  readonly chain: Caip2Evm;
  readonly side: TradeSide;
  readonly components: readonly FeeComponent[];
  readonly complete: boolean;              // false if any expected component is unknown or unavailable
  readonly observedAt: string;
}
```

### 7.2 Rules

1. **Unknown is never 0 (fee pick 5).** A component that was not read, failed to
   decode, or comes from an unpinned hook or module is `{ status: "unknown" }`
   or `{ status: "unavailable", reason }`. The serialiser has no default; a
   missing `rate` fails validation instead of becoming 0. An observed zero is
   `{ status: "observed", value: { numerator: 0n, ... } }` with its evidence.
2. **Venue, LP and network fees are disclosed, never zeroed (fee pick 2).** The
   read adapter reports what the venue charges. Only components with
   `bark: true` follow Bark's fee profile, and this spec sets none of them.
3. **Every venue's expected components are listed, even when unknown**, so the
   gap is visible:

| Venue | Expected components |
| --- | --- |
| Uniswap v4 | lp, protocol (directional), hook (if a hook is set), token-transfer-tax (per token; unknown until read), network |
| Clanker v5 | Uniswap v4 set, plus hook (buy or sell tax: `(quoteRate + burnRate)` from `effectiveFeeRates` on scale 1e24, section 6.3), launchpad-protocol (Clanker share of the tax), anti-snipe (while active), token-transfer-tax (quote side, per token; unknown until read), integrator, network |
| Four.meme | launchpad-protocol (with minimum), anti-snipe (if `feeSetting > 0`; schedule unknown), token-transfer-tax (by `creatorType`), integrator (router cut on sells; Bark's is 0), network |
| PancakeSwap v2 | lp (0.25%), protocol-split-of-lp (on or off by `feeTo`), token-transfer-tax (per token), network |
| PancakeSwap Infinity | lp, protocol (directional, changeable at any time), hook (if a hook is set), token-transfer-tax (per token; an observed non-zero or unknown tax makes the pool not routable, section 6.6), network |
| Aerodrome Slipstream | lp (the pool's `fee()` at the block, for the recorded `from`; dynamic; never `customFee`; section 6.7), token-transfer-tax (per token; unknown until read), network |
| Aerodrome v2 | lp (`factory.getFee(pool, stable)` at the block, scale 10,000 = 100% (bps, not pips); never raw `customFee`; 420 means 0, never 4.2%; changeable by the `feeManager` Safe with no delay; section 6.7b), token-transfer-tax (per token; unknown until read), network. While `isPaused()` is true there is no disclosure, only `unavailable` (`venue-paused`) |

   A token's transfer tax counts as observed 0 only when a read that establishes
   it is recorded with its `BlockRef` (the method is chosen and pinned by the
   implementing item; Four.meme has the token-side reads of section 6.4). A token
   that was not checked carries `token-transfer-tax` as `unknown`, so the
   disclosure is not `complete`.

4. **No summing of different scales or payers.** The disclosure lists
   components. A combined effective cost comes only from a quote simulation
   (section 8) at the same block, and the composition formula of a venue (for
   example protocol fee taken before the LP fee) is pinned from source, not
   assumed.
5. **Fees that can change before inclusion say so.** `changeableBy` names the
   authority (governance, controller owner, `swapFeeManager`, Aerodrome v2's
   `feeManager`, a hook's own
   logic, a decaying anti-snipe schedule). The UI must not present such a
   rate as fixed.
6. **Network fee** is reported from `eth_gasPrice` / `eth_feeHistory` at read
   time, labelled as an estimate. On Base, the L1 data fee is a separate part;
   until it is read it is `unknown` (testnet survey section 2).
7. Venue floors are product facts, not fee code. A token traded through Clanker
   v5 or Four.meme carries the venue's fees; the disclosure says so plainly
   (DV-02, survey finding 9).

## 8. Net-receipt preview (D2)

The preview tells the user the least they will receive at their address, after
every deduction, and says who enforces that minimum. It reads and simulates;
it never signs or sends.

```ts
interface ReceiptPreviewRequest<V extends EvmVenueId> {
  readonly pool: Extract<EvmPoolRef, { venue: V }>;
  readonly side: TradeSide;
  readonly mode: "exactIn";             // exact-output previews are deferred (rule 5 below)
  readonly amount: bigint;              // atomic units of the input
  readonly slippageBps: number;         // integer 0..10_000 (N7); anything else is refused
  readonly recipient: EvmAddress;       // the user's own address (B1: never a Bark-held address)
}

type GuardSubject =
  | "net-at-recipient"      // balance received at the recipient
  | "net-at-router-output"  // amount the router or pool hands out, before any token transfer tax
  | "gross-before-fees"     // venue quote before some of its own deductions (Four.meme sellToken)
  | "none";

interface NetReceiptPreview {
  readonly request: ReceiptPreviewRequest<EvmVenueId>;
  readonly block: BlockRef;
  readonly grossQuote: Evidence<bigint>;           // the venue's quote before deductions it does not include
  readonly deductions: readonly FeeComponent[];    // every component between gross and net
  readonly expectedNet: Evidence<bigint>;
  readonly minimumNet: Evidence<bigint>;           // floor(expectedNet * (10_000 - slippageBps) / 10_000)
  readonly venueGuard: {
    readonly subject: GuardSubject;                // what the on-chain check compares against
    readonly parameter: string;                    // e.g. "amountOutMinimum", "minFunds"
    readonly value: Evidence<bigint>;              // exactly what would be sent on chain
  };
  readonly expiry: { readonly enforcedBy: "venue-deadline" | "none"; readonly deadline?: bigint };
  readonly executable: boolean;
  readonly blockers: readonly string[];            // why executable is false
}
```

Rules:

1. `minimumNet` is computed in integers from `expectedNet`, rounded down, and
   the value shown is exactly the value that would be sent on chain. A slippage
   value outside 0–10,000 bps is refused (N7).
2. `executable` is true only if all of the following hold. Otherwise it is
   false and `blockers` names each failed condition.
   - The venue guard checks the net amount at the recipient
     (`subject: "net-at-recipient"`), **or** every deduction between the guarded
     amount and the net amount is observed, cannot change before inclusion, and
     the guard value was derived from `minimumNet` through those deductions.
   - A guard with `subject: "net-at-router-output"` is executable only when the
     output token's `token-transfer-tax` is observed as 0 at the preview block.
     An unknown or non-zero tax means the user can receive less than
     `minimumNet` with the guard still passing, so the preview is not executable
     (blocker `router-output-guard-with-transfer-tax`).
   - No deduction is `unknown` or `unavailable`.
   - The venue enforces an expiry (`venue-deadline`). Without one, the request
     is not executable until the unknown-outcome flow for EVM (section 11) exists.
   - The pins are current (no drift of either pause kind, section 3.3) and the
     venue is not paused (D1 of 9 Dec evening, A8); otherwise the blocker is
     `venue-paused`.
   - The read package never returns `executable: true` for Four.meme (P8).
3. Known guard semantics, from the dossiers:

| Venue / call | Guard parameter | Subject | Note |
| --- | --- | --- | --- |
| Uniswap v4 and Clanker v5, exact in | `amountOutMin` / `amountOutMinimum` | `net-at-router-output` | The Clanker hook takes its tax in the quote currency; the V4Quoter simulates the hook. A token transfer tax is not in the quote (rule 2). Exact-output swaps also revert in the Clanker anti-snipe window (`effectiveFeeRates` block flag), which a later exact-output spec must handle (rule 5). |
| PancakeSwap v2, exact in | `amountOutMin` | `net-at-recipient` for `...SupportingFeeOnTransferTokens` calls (balance received); `net-at-router-output` (the pair's output) otherwise | For a taxed token, only the fee-on-transfer variants guard the received amount. |
| PancakeSwap Infinity, exact in | `amountOutMinimum` | `net-at-router-output` | The documented example sets it to 0; Bark never does. Fee-on-transfer tokens are not routable. |
| Four.meme `sellToken` | `minFunds` | **`gross-before-fees`** | Compared with the curve quote before the 1% fee, token tax and router cut. `trySell.funds` excludes the router cut. Not executable (P8 and D2). |
| Four.meme `sellForEth` (ERC-20 quote pairs only) | `minFunds` | `net-at-recipient` | Not available on native-BNB pairs. Still not executable under P8. |
| Four.meme buys (`buyTokenAMAP`) | `minAmount` | `net-at-router-output` (token amount out of the curve) | Token transfer tax and anti-snipe `extraFee` can reduce what arrives. No deadline parameter is documented. |
| Aerodrome Slipstream | not specified (trading deferred) | — | — |
| Aerodrome v2 | not specified (trading deferred) | — | — |

4. Universal Router commands that continue on revert (flag bit 1) can partly
   fill. A later trade-path spec either forbids the flag or adds sweep and
   balance checks. A preview never assumes a partial fill.
5. **Exact-output previews are deferred.** For exact output the on-chain guard
   is a maximum input (`amountInMax` on Uniswap v4, Clanker v5 and PancakeSwap
   v2), not an output floor, and the user must see that maximum as the total
   potential debit before consent. This spec defines no maximum-input field,
   guard subject or guard rows, so `ReceiptPreviewRequest.mode` accepts only
   `"exactIn"`, and any other mode is refused (`unsupported-mode`), never
   treated as exact input. A later spec that adds exact output must define at
   least a ceil-rounded `maximumInput: Evidence<bigint>` within the N7 slippage
   cap, a max-input guard subject, exact-output rows in the table above
   (including the Clanker anti-snipe block flag) and their acceptance tests.

## 9. Permit2 pinning (D12)

There are two different Permit2 contracts on BNB. Approvals or permits signed
for the wrong one fail or leave a stranded allowance. The read package therefore
pins the approval target per venue and chain, reads allowances only, and refuses
a mismatch.

```ts
type ApprovalPath =
  | { readonly kind: "permit2"; readonly permit2: ContractPin; readonly spender: ContractPin } // ERC-20 → Permit2 → router
  | { readonly kind: "erc20-direct"; readonly spender: ContractPin }                          // ERC-20 approve to the router or manager
  | { readonly kind: "native"; readonly spender: ContractPin };                               // msg.value, no approval

interface AllowanceRead {
  readonly path: ApprovalPath;
  readonly erc20AllowanceToFirstHop: Evidence<bigint>; // token.allowance(owner, permit2 or spender)
  readonly permit2Allowance?: Evidence<{ readonly amount: bigint; readonly expiration: bigint; readonly nonce: bigint }>;
  readonly block: BlockRef;
}
```

| Venue | Chain | Approval path | Permit2 |
| --- | --- | --- | --- |
| Uniswap v4 (and Clanker v5 swaps) | Base, BNB, Base Sepolia | permit2 → Uniswap Universal Router | Uniswap canonical `0x000000000022D473030F116dDEE9F6B43aC78BA3` |
| PancakeSwap Infinity | BNB, BSC testnet | permit2 → Infinity Universal Router | PancakeSwap's own `0x31c2F6fcFf4F8759b3Bd5Bf0e1084A055615c768` (same address on 56 and 97) |
| PancakeSwap v2 | BNB, BSC testnet | erc20-direct → PancakeRouter | none |
| Four.meme | BNB | erc20-direct → resolved token manager (sells, ERC-20 quote buys); native for BNB buys | none |
| Aerodrome Slipstream | Base | not specified (trading deferred) | — |
| Aerodrome v2 | Base | not specified (trading deferred) | — |

Rules:

- The Permit2 address is part of the venue's pin set, not a global constant. A
  request that pairs a venue with the other venue's Permit2 is refused with
  `wrong-approval-target`.
- The candidate addresses above are pinned like any other contract (section 3.3)
  before use. On BSC testnet, both the PancakeSwap Permit2 and the canonical
  Permit2 are checked for code; a missing one makes that path `unavailable`.
- Allowance reads are informational. Nothing in this package builds, signs or
  sends an approval or a permit.

## 10. Errors, pacing and network rules

- Every failure maps to `Evidence` `unavailable` with a reason from a closed set:
  `chain-mismatch`, `unpinned-contract`, `pin-drift`, `venue-paused`,
  `rpc-error`, `rate-limited`, `logs-refused`, `revert`, `decode-failed`,
  `mainnet-read-not-enabled`. A decode failure on mainnet-read data is the A8
  case and pauses the venue, display reads included (section 3.3).
- Mainnet chain IDs are refused unless `BARK_MAINNET_READ` is set (Q8 (a)). The
  default chains are Base Sepolia and BSC testnet. The env read must be
  inventoried in `docs/env.md` by the implementing item.
- Public RPC endpoints only, keyless. No API keys, no sign-ups and no paid
  providers (B7). Requests back off on 403/429 and on `-32005`, with jitter; the
  adapter does not retry a revert.
- Keyless endpoints follow M9. The adapters may be built and qualified against
  them now, for internal research and qualification. Nothing read through an
  endpoint is shown to users, and no product path depends on it, until legal
  has confirmed that endpoint's terms (the free RPC providers' terms are in the
  legal question pack, D3 of 9 Dec evening). The endpoint configuration
  records, per host, whether that confirmation exists. Legal answers gate
  private alpha onward (B9).
- No logging of full RPC URLs with query strings. The recorded `endpoint` is the
  host only.
- The read package has no wallet client and imports no signing or sending code
  from viem. A gate in the implementing item checks this (for example, a forbidden
  import list for `createWalletClient`, `sendTransaction`, `signTypedData`).
- viem is the only runtime dependency, pinned to an exact version with its
  lockfile entry, licence and SBOM row recorded (B8). The package exports plain
  types (`bigint`, strings, the types above), so consumers, especially the money
  core, never import viem types.

## 11. Dependencies and open points

| Item | Needed for | Status |
| --- | --- | --- |
| `spec-venues-chain-identity` (survey proposal) | A chain discriminator on `VenueAdapter`, `TokenIdentity`, `MarketSnapshot`, and `{chain, address}` keying for the projection registry | Not written. This spec does not touch `packages/venues/src/types.ts`. |
| `spec-evm-finality-outcome` (testnet survey proposal, T4) | Unknown-outcome proof on EVM (nonce, replacement, deadline), per-chain finality wording | Not written. Section 8 marks previews without a venue deadline as not executable until it exists. |
| P8 Four.meme read-only authority probe | Four.meme beyond read-only | Separate item; section 6.4 only records and compares the proxy slots. |
| P9 BNB free event data qualification | Which free endpoints or aggregators fill the BSC `eth_getLogs` gap | Separate research item. |
| Address pinning research (Base dossier `res-base-address-pin`, BNB `res-bnb-licence-artefacts`) | Resolving DV-01 (Base Quoter conflict), D16 (Clanker BNB Quoter/StateView), unverified addresses | Open. Until pinned, the dependent roles are `unavailable`. |
| Clanker v5 licence (T9) | Whether any Clanker source may be copied | The two dossiers disagree (all MIT vs mixed MIT, BUSL-1.1 and UNLICENSED). This spec only invokes deployed contracts and reads ABIs. |
| Legal (B9, M9, D3 of 9 Dec evening) | Invocation of Clanker, Aerodrome and Uniswap v4 contracts in a public product; the terms of each keyless RPC endpoint | The adapters may be built and qualified now, for internal research and qualification only (M9). User-facing use of each keyless endpoint waits for legal confirmation of its terms (section 10), and legal answers gate private alpha onward (B9). |

## 12. Acceptance criteria for the implementing item

The implementing item gives every rule below its own test. Its review tier is
set when it is queued, not by this spec.

1. No `FeeComponent` can serialise with a missing rate as 0. A property test
   feeds `unknown` and `unavailable` rates through the serialiser and the UI
   view model and checks that no `0` appears.
2. Aerodrome: `lp` is never derived from `customFee`. A fixture with
   `customFee` 0 and a non-zero tick-spacing default yields that non-zero
   `fee()` as the `lp` rate. `lp` equals the pool's `fee()` at the block, with
   the `from` used recorded in its `CallRecord`, and in the normal case also
   equals the pinned module's `getFee`. In a fixture whose module call fails,
   or returns more than 100,000 pips, `lp` is the pool's `fee()` (there the
   tick-spacing fee), not the module's answer. Raw `customFee` values 420 and
   0 appear only as configuration, never as the `lp` rate. A factory
   `swapFeeModule()` that differs from the pinned module gives an `authority`
   drift (section 3.3).
3. Uniswap v4 and Infinity: the directional protocol fee half is selected
   correctly for both directions; the pool id is recomputed from the key and a
   mismatch is refused.
4. Four.meme: `previewReceipt` never returns `executable: true`; a `sellToken`
   preview reports `subject: "gross-before-fees"`. Pin drift (D1 of 9 Dec
   evening): on mainnet-read data, a changed implementation slot gives an
   `upgrade` pause, in which `readPool` still answers, labelled with the
   banner "upgraded at {time}, under review" (`{time}` from the block of the
   first read that saw the drift), and every preview carries the blocker
   `venue-paused`; a changed admin slot gives an `authority` pause, in which
   `readPool` returns `unavailable` with reason `venue-paused`; a session that
   sees both gives `authority`; neither clears when the slot returns to the
   pin. On test data each drift is flagged `pinDrift` with its kind, not
   paused. A decode failure on mainnet-read data still pauses every read (A8).
5. Permit2: a venue paired with the other venue's Permit2 is refused.
6. Events: an RPC error, 403, 429, `-32005` or `-32000 "header not found"`
   produces `coverage: "unavailable"`, never an empty `complete` page.
7. Every observation carries a `BlockRef` with a stage-named finality label and
   both the block timestamp and the local `observedAt`.
8. All recorded fixtures come from public read-only calls on test networks, or
   on mainnet with `BARK_MAINNET_READ`, and keep chain, block hash, finality and
   observation time (6 Dec #4).
9. Exact output: a `previewReceipt` request with any mode other than `"exactIn"`
   is refused with `unsupported-mode` and is never quoted as exact input.
10. Router-output guard: a Uniswap v4, Clanker v5, PancakeSwap Infinity or
    PancakeSwap v2 (non-fee-on-transfer call) preview whose output token's
    `token-transfer-tax` is `unknown` or observed non-zero returns
    `executable: false` with the blocker `router-output-guard-with-transfer-tax`;
    the same preview with the tax observed as 0 at that block is not blocked by
    this rule. The disclosure for these venues and for both Aerodrome
    families (Slipstream and v2) always lists `token-transfer-tax`, as
    `unknown` when it was not read.
11. Clanker scales (section 6.3; EF-1, CK-1). A fixture whose
    `effectiveFeeRates` side total `quoteRate + burnRate` is `1.5e22`
    (15,000,000,000,000,000,000,000) yields
    `FeeRate { numerator: 15n * 10n ** 21n, scale: 10n ** 24n }` and displays 1.5%
    (150 bps). It never displays 1.5e14 or 1.5e16%, the results of reading
    that value on 1e8. A `poolConfig` fixture with `sellTaxRate` 1,500,000
    on 1e8 also displays 1.5%, and the two values agree as exact rationals. The test
    fails if either scale is swapped for the other. Further cases: a side
    total of exactly 1e24 is 100% and is accepted; 1e24 + 1 is `unavailable`
    with reason `decode-failed` and is never clamped; a total whose bps figure
    is not a whole number is rounded up for display and marked as rounded; a
    BNB hook pin without its own recorded `RATE_SCALE()` read leaves the BNB
    rates `unavailable` with reason `unpinned-contract`. Recorded fixtures may
    use the six Base tokens of the Base follow-ups report, section 3 (all
    read with surcharge 0 at block 70,566,925).
12. Aerodrome v2 (section 6.7b). Using the report's sample values:
    - a volatile pool with `customFee` 0 and `volatileFee` 30 gives `lp`
      30 bps on scale 10,000, and the stable pool gives 5;
    - a pool with `customFee` 100 gives 100 bps against a 30 bps default;
    - a pool with `customFee` 420 gives `lp` observed 0 (from `getFee`), and
      no view model shows 420, 4.2% or 0.042% for it;
    - raw `customFee` 0 is never shown as a 0% fee;
    - a `stable` flag in the request that differs from the pool's own flag is
      refused;
    - a clone of the implementation that the pinned factory's lookup does not
      return, or whose `factory()` is another contract, is `unavailable`
      (`unpinned-contract`) even though `getFee` answers for it;
    - a `getFee` answer of 301 or 420 is `unavailable` (`decode-failed`),
      never clamped;
    - `isPaused()` true makes every read, display reads included,
      `unavailable` with reason `venue-paused` and pause kind `authority`,
      and a later block reading false ends that pause; a failed `isPaused()`
      read never counts as unpaused;
    - a `feeManager()` or `pauser()` that differs from the pinned Safe gives
      an `authority` drift that a later matching read does not clear;
    - two quotes at two blocks with different `getFee` answers carry the two
      different rates (no caching);
    - a v2 30 bps rate and a Slipstream 3,000 pips rate display the same
      0.30%, and neither stored numerator is rewritten into the other unit.

## Appendix A. Candidate addresses (from the dossiers; none pinned)

Every address below is a candidate copied from the 2026-12-09 dossiers. Each
must go through section 3.3 before use. "Sourcify" and "explorer" give the
dossiers' verification results; "not checked" means no verification was
recorded.

| Chain | Venue | Role | Address | Verification in the dossiers |
| --- | --- | --- | --- | --- |
| 8453 | Uniswap v4 | PoolManager | `0x498581ff718922c3f8e6a244956af099b2652b2b` | explorer exact match |
| 8453 | Uniswap v4 | StateView | `0xa3c0c9b65bad0b08107aa264b0f3db444b867a71` | not checked |
| 8453 | Uniswap v4 | Quoter (Uniswap list) | `0xE1A6C5803e3c44368b171BD680c7D32dfc92CA47` | explorer exact match; **conflict DV-01** |
| 8453 | Clanker v5 | Quoter (Clanker list) | `0x0d5e0F971ED27FBfF6c2837bf31316121532048D` | explorer exact match; **conflict DV-01**, identity unresolved |
| 8453 | Clanker v5 | Factory | `0x572e88D3cD7f23E4241EB6ceDD96667271bF09A0` | explorer exact match |
| 8453 | Clanker v5 | Hook | `0x5E320eA6278107968C119942E57d876c5F922AcC` | explorer exact match |
| 8453 | Clanker v5 | FeeEscrow | `0x5dd237d1f716C65426CCd2FAe82B95109825FA61` | not checked |
| 8453 | Aerodrome (Gauges V3) | PoolFactory | `0xf8f2eB4940CFE7d13603DDDD87f123820Fc061Ef` | explorer exact match |
| 8453 | Aerodrome (Gauges V3) | DynamicSwapFeeModule | `0x87D8f999BBa9343E8099552426775B51C338E8CB` | explorer exact match |
| 8453 | Aerodrome (Gauges V3) | Quoter | `0x514c8B5f54112481E28028F1166Bd78501089259` | not checked |
| 8453 | Aerodrome (Gauges V3) | MixedQuoterV3 | `0xCd2A7D98e82D6107eac1828ce8DeAA6acB65b555` | not checked |
| 8453 | Aerodrome v2 | PoolFactory | `0x420DD381b31aEf6683db6B902084cB0FFECe40Da` | Base follow-ups report section 2.1: code read on chain at block 70,566,925 (its hash starts `0xe2a176e5`); not in `addresses.json` |
| 8453 | Aerodrome v2 | Pool implementation (EIP-1167 clone target) | `0xA4e46b4f701c62e14DF11B48dCe76A7d793CD6d7` | Base follow-ups report section 2.2 notes: sampled pools are 45-byte clones of it |
| 84532 | Uniswap v4 | PoolManager | `0x05E73354cFDd6745C338b50BcFDfA3Aa6fA03408` | Sourcify match; code present |
| 84532 | Uniswap v4 | StateView | `0x571291b572ed32ce6751a2cb2486ebee8defb9b4` | code present |
| 84532 | Uniswap v4 | Quoter | `0x5e6B8B8AFA7e5CEF6C09dd2A67aBA9FB12C75623` | code present |
| 56 | Uniswap v4 | PoolManager | `0x28e2ea090877bf75740558f6bfb36a5ffee9e9df` | Sourcify match |
| 56 | Uniswap v4 | StateView | `0xd13dd3d6e93f276fafc9db9e6bb47c1180aee0c4` | not checked |
| 56 | Uniswap v4 | V4Quoter | `0x95C086d7fE28AdD842ee220fef225a777474d781` | not checked |
| 56 | Uniswap v4 | ReservesLens | `0x0000001b173C3bbF3984D417d8614E3eed34865B` | not checked |
| 56 | Clanker v5 | Factory | `0xcA111dcdd2cE924c3378d6514fDCbC46217bcA16` | Sourcify match |
| 56 | Clanker v5 | Hook | `0xA8F0c64D5E5CF05379c13263EbdD03e8A835EACC` | Sourcify exact match |
| 56 | Clanker v5 | FeeEscrow | `0xFBB6e837A2eA96d6b4beb4788c2749Cf34A997e7` | not checked |
| 56 | Four.meme | TokenManager (V1, trade only) | `0xEC4549caDcE5DA21Df6E6422d448034B5233bFbC` | not on Sourcify |
| 56 | Four.meme | TokenManager2 (proxy) | `0x5c952063c7fc8610FFDB798152D69F0B9550762b` | Sourcify match (proxy libraries only) |
| 56 | Four.meme | TokenManagerHelper3 | `0xF251F83e40a78868FcfA3FA4599Dad6494E46034` | Sourcify match |
| 56 | PancakeSwap v2 | Factory | `0xcA143Ce32Fe78f1f7019d7d551a6402fC5350c73` | Sourcify match |
| 56 | PancakeSwap v2 | Router | `0x10ED43C718714eb63d5aA57B78B54704E256024E` | Sourcify match |
| 56 | PancakeSwap Infinity | Vault | `0x238a358808379702088667322f80aC48bAd5e6c4` | Sourcify match |
| 56 | PancakeSwap Infinity | CLPoolManager | `0xa0FfB9c1CE1Fe56963B0321B32E7A0302114058b` | Sourcify match |
| 56 | PancakeSwap Infinity | BinPoolManager | `0xC697d2898e0D09264376196696c51D7aBbbAA4a9` | Sourcify match |
| 56 | PancakeSwap Infinity | CLQuoter | `0xd0737C9762912dD34c3271197E362Aa736Df0926` | Sourcify match |
| 56 | PancakeSwap Infinity | BinQuoter | `0xC631f4B0Fc2Dd68AD45f74B2942628db117dD359` | not checked |
| 56 | PancakeSwap Infinity | MixedQuoter | `0x2dCbF7B985c8C5C931818e4E107bAe8aaC8dAB7C` | not checked |
| 56 | PancakeSwap Infinity | Universal Router | `0xd9C500DfF816a1Da21A48A732d3498Bf09dc9AEB` | Sourcify match |
| 56, 97 | PancakeSwap Infinity | Permit2 (PancakeSwap's own) | `0x31c2F6fcFf4F8759b3Bd5Bf0e1084A055615c768` | Sourcify exact match (56) |
| 56, 8453, 84532 | Uniswap v4 | Permit2 (canonical) | `0x000000000022D473030F116dDEE9F6B43aC78BA3` | code present on 84532 |
| 97 | PancakeSwap v2 | Factory | `0x6725F303b657a9451d8BA641348b6761A6CC7a17` | Sourcify exact match |
| 97 | PancakeSwap v2 | Router | `0xD99D1c33F9fC3444f8101754aBC46c52416550D1` | not on Sourcify; code present |
| 97 | PancakeSwap Infinity | Vault | `0x2CdB3EC82EE13d341Dc6E73637BE0Eab79cb79dD` | not on Sourcify; code present |
| 97 | PancakeSwap Infinity | CLPoolManager | `0x36A12c70c9Cf64f24E89ee132BF93Df2DCD199d4` | Sourcify match |
| 97 | PancakeSwap Infinity | BinPoolManager | `0xe71d2e0230cE0765be53A8A1ee05bdACF30F296B` | code present |
| 97 | PancakeSwap Infinity | CLQuoter | `0x5d544D0ad627a72d7Fb53c22D8888663FC5d5B0d` | code present |
| 97 | PancakeSwap Infinity | BinQuoter | `0x82E7741E3DE763692785cfDB536D168B1226c4d5` | not checked |
| 97 | PancakeSwap Infinity | Universal Router | `0x87FD5305E6a40F378da124864B2D479c2028BD86` | not on Sourcify; code present |

## Appendix B. Findings addressed by this spec

These are design dispositions only. Nothing is implemented, so no finding is
closed by this document.

| Finding | Source report | Where addressed |
| --- | --- | --- |
| D2 (Four.meme `minFunds` checks gross) | BNB dossier | Section 8 |
| D3 (Four.meme upgradeable, admin unknown) | BNB dossier | Sections 3.3, 6.4 (record and compare; probe is P8) |
| D5 (BSC `eth_getLogs` disabled on the mainnet endpoints the docs list; on testnet per endpoint, see section 5.2) | BNB dossier; BSC testnet read-path report R1, R2, R9 | Section 5.2 (unavailable, never empty; testnet candidate under M9; mainnet source choice is P9) |
| D6 (protocol fees change at any time) | BNB dossier | Sections 6.2, 6.6, 7.2 |
| D8 (event fee fields under-report) | BNB dossier | Section 6.4 |
| D9 (PancakeSwap v2 pair-sync pattern) | BNB dossier | Section 6.5 |
| D11 (BSC block-time conflict) | BNB dossier | Section 5.1 (no hardcoded depth) |
| D12 (two Permit2 contracts) | BNB dossier | Section 9 |
| DV-01 (Base Quoter conflict) | Base dossier | Sections 3.3, 6.3 (unpinned until resolved) |
| DV-05 (Uniswap v4 protocol fee on top) | Base dossier | Sections 6.2, 7.2 |
| DV-06 (Aerodrome sentinel 420) | Base dossier | Section 6.7 |
| DV-07 (Aerodrome fee manager) | Base dossier | Section 6.7 |
| DV-16 (Base finality stages) | Base dossier | Section 5.1 |
| T2, T3 (log refusals and caps) | Testnet survey | Section 5.2 |
| T5 (same address, different code) | Testnet survey | Section 3.3 |
| T6 (Clanker v4 testnet is not v5) | Testnet survey | Section 6.1 |
| Survey finding 1 (no chain discriminator) | 2026-12-08 survey | Section 3.4 (EVM side only) |
| Survey finding 12 (Infinity rejects tax tokens) | 2026-12-08 survey | Section 6.6 |
| CK-1 (Clanker `effectiveFeeRates` is on 1e24, not 1e8); the same as EF-1 of the fee-disclosure spec | Base follow-ups report; `docs/bark/engineering/evm-fee-disclosure/README.md` | Sections 4, 6.3, 7.1; acceptance 11 |
| AF-2 (Aerodrome v2 basic pools not specified) | Base follow-ups report | Sections 3.4, 6.1, 6.7b, 7.2, 8, 9; acceptance 12 |

Left open: DV-01 and D16 (addresses), T4 (finality and outcome flow), T9
(Clanker licence), D1, D4 and D15 (licences; invoke-only here), and the P8 probe.
