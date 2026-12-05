# Project projection and discovery contract

`@bark/projection` provides an offline, read-only project model for
**synthetic fixture replay only**, and an explicitly opt-in read-only RPC
ingestion adapter. The project model itself makes no network or chain calls.
Neither path is a launch orchestrator, market feed, transaction builder,
reconciliation engine, economic model, safety classifier or production
indexer.

## Checkpointed fixture pipeline

`runPipeline` composes the indexer's event-envelope contract, the existing
venue decoders, stream ordering/deduplication/gap reporting, and the
projection/discovery fold. A validated `config/programs.json` registry selects
the decoder for each enabled program; unknown and disabled programs are
counted rather than dispatched. The caller supplies a source, a stable
source id, an inclusive slot window, and a `PipelineStore`.
The durable store binds to that registry; a different registry requires a
separate data directory rather than silently reinterpreting the checkpoint.
For an already-decoded trade from `@bark/indexer`,
`fixtureTradeFromIndexer` attaches an explicit synthetic project binding
without guessing the mint, venue, quantity or price. Account and holder
observations enter the pipeline through the same envelope contract.

`FilePipelineStore` is an injected **local, single-writer synthetic** store.
It stores a versioned, checksummed snapshot in `pipeline-state.bin` inside
the data directory, preserving bigint base units losslessly. Each save writes
and synchronizes a temporary file, atomically renames it into place and
synchronizes the directory before acknowledging. Event and quarantine records
are committed before their per-source/program checkpoints. If checkpoint
publication is interrupted, opening the same directory resumes from the
durable records without duplicating them. An invalid existing snapshot
fails closed; it is not replaced by an empty index. This is not a concurrent
writer or production datastore contract (Q08).
The fixture source is a repeatable snapshot, so resume checks durable
occurrence identities even for entries beyond a stale checkpoint and for
newly supplied observations at an earlier slot. It never skips a previously
unseen observation merely because the checkpoint is later.

```sh
npm run recon -- project-index --source fixtures --from 100 --to 207 --data-dir /tmp/bark-project-index --fixture packages/projection/test/fixtures/pipeline-replay.synthetic.json
npm run recon -- project-status project-pump --data-dir /tmp/bark-project-index
```

Coverage is exposed as a project-level `@bark/evidence` fact about the
examined replay, including gaps, reason-coded decoder failures and truncated
holder snapshots, not about exhaustive chain history. A checkpoint is an
ingestion-progress marker for synthetic observations labeled finalized;
it cannot establish complete chain coverage, settlement, operational
graduation, or authority to act. Confirmed observations have a separate
track. A deterministic decoder failure is retained in quarantine with its
slot and reason; it does not prevent later events from being examined.

The two commands are routed by a read-only CLI entrypoint; the protected
legacy CLI implementation is unchanged. `project-index --source rpc` is
recognized but fails closed: the existing opt-in RPC adapter supplies raw
provider observations, not admitted project identity, complete slot
history or reconciled finality. No request, projection, or checkpoint is
attempted by that command until the evidence admission boundary is qualified
([F4 reconciliation](frontier/reconciliation.md), Q09). See the
[command reference](commands.md) for arguments and exit behavior.

## Replay input and identity

The package uses the existing MIT Bark event envelope and decoders. A
`FixtureEvent` extends the `@bark/stream` envelope with:

- Literal `"synthetic": true` (put fixtures in files with `.synthetic.`
  in the name).
- `projectId`, `chain`, `mint`: an explicit project binding; stable
  project identity comes from `@bark/project`, not the venue or pool.
  Project IDs must be nonblank, round-trip through UTF-8, and fit the
  canonical cursor encoding: the pure list and both HTTP views.
  The limit applies to the encoded cursor (4,096
  characters), including JSON escaping and the route scope, not simply a
  count of ID characters. Invalid IDs are refused at fixture admission
  with `FixtureProjectIdError`; the same validation applies to saved
  pipeline snapshots when they are read. There is no truncation or silent
  discarding of an unrepresentable ID.
- `programId`: the owning or emitting program; used for decoder dispatch,
  never guess from a discriminator alone.
- `commitment`: exactly `confirmed` or `finalized`.
- `observedAt`: a canonical ISO UTC timestamp with milliseconds; distinct
  from the envelope's `blockTime` (Unix seconds).

The existing envelope `kind` describes the transport event; the
projection payload's `type` describes the specific observation. Supported
payloads are:

| Type | Supplied evidence |
| --- | --- |
| `account` | `accountKind` (`curve`, `pool`, `global`), address, hex account bytes. Registry invokes a pure existing decoder. |
| `launch` | Explicit synthetic creator-address and launch block-time observation. Not inferred from fee recipients, wallet clusters, account ownership or first trade. |
| `stage` | An explicitly observed `LaunchStage` from the lifecycle contract, except graduation. No eligibility or authorization is calculated. |
| `migration` | Graduation envelope, successor `pool`, `fromCurve`, mint binding, program id and block time. Optional synthetic `actorAddress` is an explicit participant, not authority. Supplies explicit linkage and observed migration time, not evidence of settlement, protected liquidity or completed operational lifecycle guards. |
| `venue-instruction` | Hex of an already observed migration or pool initialization instruction and its resolved account-key list; graduation envelope for migration, launch envelope for initialization. Program-specific pinned layout, not execution success. |
| `trade` | Already-decoded base/quote quantities in bigint base units; price and side can be supplied, never calculated. Optional `trader` carries explicitly recorded participant evidence. Absent price, side, pool or trader remain unknown. |
| `pump-trade` | Hex of a pump.fun TradeEvent; existing decoder selects the observed layout and retains its recorded user as participant evidence. |
| `holders` | Top-20 token-account snapshot reference, rows and optionally same-scope total mint supply. Amounts in decimal base-unit strings. |

`FixtureReplaySource` returns detached repeated snapshots, accepting
only marked synthetic events with valid envelope and observation metadata.
Sparse fixture arrays are rejected rather than treated as absent observations.
The projection, each discovery page, and every detached discovery row carry
`synthetic: true`. A filtered-empty or source-empty page retains the same
label. The provenance is inherited from replay, not inferred from row count
or an HTTP host's optional metadata. Recorded or RPC observations remain
outside the admitted project fold; the absence of a synthetic label is not
evidence of recorded data or provider qualification.
`FixtureReplaySource.fromStores(...stores)` consumes the read-only
`snapshot()` of `@bark/runner`'s `FileEventStore`; the projector never
appends. That store deduplicates by id alone, so fixture stores must be
separate per chain/commitment to preserve a confirmed and a finalized
observation of the same signature. Existing store serialization only
round-trips top-level `baseSize` and `quoteSize` bigints; account bytes
are hex and holder quantities are decimal strings for that reason. The
existing store may skip torn lines; this path does not assert completeness
or repair storage. TODO(Q08): production datastore, consistency, and
snapshot/concurrency contract.

Example (with synthetic fixture events already available):

```ts
import { FixtureReplaySource, projectEvents, discover } from "@bark/projection";

const source = new FixtureReplaySource(syntheticEvents);
const projection = projectEvents(source);
const firstPage = discover(projection, {
  commitment: "finalized", groups: ["graduated"],
  sort: "migrationTime", limit: 25,
});
const nextPage = firstPage.nextCursor === undefined ? undefined
  : discover(projection, {
      commitment: "finalized", groups: ["graduated"],
      sort: "migrationTime", limit: 25, cursor: firstPage.nextCursor,
    });
```

## Observation and coverage semantics

`Projection.projects` is keyed by `ProjectId`. A project has independent
confirmed and finalized tracks. Each projected field has a discriminated
observation state, source, program id, observation timestamp, slot,
commitment, coverage, and an evidence reference. Known fields within a
decoded snapshot share its outer observation metadata; missing optional
extension fields have separate unknown or unavailable observations. A
scalar tagged `observed` means only that fixture evidence supplied that
scalar, not that a provider, the program, or the project is verified safe.
An actual observed zero or false is retained; missing data is not filled
with either. Absent metadata is null with explicit unknown status.
Unsupported venue/decoder events retain evidence and an unavailable
reason; they do not become trade or migration facts.

Replays validate, partition by chain and commitment, use `dedupe` (first
observation for repeated id within a partition), then use `orderEvents`
with an id tie-break. Rebuilding the same fixture view is idempotent.
Conflicting stable project/mint bindings, curve/pool attachments within
a commitment, malformed payloads and mismatching decoded mints are
rejected. Pump curve accounts do not themselves contain the mint; their
association is supplied by the synthetic project binding. A migration
links the curve and successor pool on the **same** project, preserving
curve and pool facts and the combined observed trade history.

Raw instruction-derived linkage is separate from the legacy explicit
synthetic `migration` payload. Each track retains `migrationObservations`
(with discriminator-layout version, slot, signature and evidence reference)
and `poolLinks` for observed pool accounts or initialization occurrences.
Pool existence is always distinct from a successor relation. An observed pool
is `unlinked` unless the migration explicitly names the same destination
program and pool, the exact mint pair, and the observed project curve account
and source program (with source quote mint checked when the curve exposes it).
A pool initializer must have the same slot and signature as the migration;
an account observation must be at or after its slot. This is a conservative
evidence join, not a verification of account incarnation or transaction success.
Compare pool mints without assuming native token ordering is economic
base/quote orientation. Competing decoded destinations for the same bound
curve remain unresolved. Links do not cross chains, project bindings or
commitment tracks. Pool evidence and migration evidence are separately
retained; a migration without a pool observation cannot invent one.
Legacy explicit fixtures retain their supplied linkage and are labelled
`synthetic-supplied`.

The generic `poolId`/pool-state fields continue to report pool existence,
including unlinked account observations. A uniquely linked initializer may
supply `poolId`, but not pool state or balances. Read `poolLinks` for the
actual successor relation. No raw instruction observation sets graduated
stage or migration time: no successful transaction, reconciliation, or
settlement is established by identity decoding. Unsupported raw variants are
unavailable in direct replay and quarantined by the pipeline. See the
[decoder inventory and licence provenance](venue-decoders.md).

`slotGaps` marks inclusive missing internal slot intervals separately
by chain and commitment, with unknown observation state/coverage. The
stream backfill helper `missingSlotCount` counts these holes, without
executing a backfill, writing placeholder events or assuming quiet slots.
A contiguous observed window is also only partial coverage; nothing is
claimed before/after the window or about unobserved events within a slot.
Trade lists contain only observed events (partial coverage); absent
trade history is unknown, not a zero-trade project.

## Discovery

The read model separates **facts**, **interpretation** (group and holder
age) and **risk** (unknown absent independent evidence). The groups are:

| Group | Required observed stage |
| --- | --- |
| new | Published or curve trading. This label does not assert launch age. |
| near-graduation | Graduation pending or migrating. No threshold computed from reserve/price or progress byte. |
| graduated | Explicit migration linkage event. Pool existence or curve completion alone is insufficient. |
| unknown | Other or missing stage evidence. |

Filter by group, program id (observed curve/pool attachments) and chain; explicitly choose commitment.
Sort descriptors and per-row sort key values are data: last observed
trade activity, migration time, stage observation time (descending),
or stable project id (ascending). Unknown values sort last; project
id breaks ties deterministically. The `@bark/api` limit and opaque
id-cursor helpers paginate a fixed replay snapshot with identical
filters and sort; stale/unrecognized cursors restart at the first page.
No guarantee across a changed replay or changed filters/rank is made.
The last observed trade (by slot/index) does **not** establish project
abandonment, future activity, or availability of an exit.

## Holders

RPC `getTokenLargestAccounts` covers at most 20 **token accounts**, not
all owners or an entire distribution. The holder model always reports
`truncated: true` with coverage `truncated`, including snapshots with
fewer than 20 rows. It retains the observed accounts, optional resolved
owner addresses, covered account count and exact observed supply in
bigint base units. An explicit matching positive supply denominator
enables the exact fraction `{numerator, denominator}` of mint supply
observed, not a fraction of owners counted. Missing denominator ->
unknown; zero or inconsistent denominator -> unavailable. There is no
fallback to observed supply, extrapolation, whole-distribution statistic
or safety assertion. Duplicate accounts and invalid amounts are rejected.
Even when the fraction is one, the method stays truncated.

Callers can pass an explicit UTC `asOf` to discovery to report snapshot
age in seconds; a future or missing observation has unknown age. Without
a caller-supplied freshness limit, freshness stays unknown regardless of
age. A supplied nonnegative limit labels an older snapshot stale and
shows the actual age. TODO(Q09): providers per field, freshness and
confidence limits; no policy defaults supplied by this package.

## Reference venues

A program-id-keyed `VenueRegistry` contains reference decoder
definitions. The default data includes pump.fun curve/global and trade
event decoding, PumpSwap pool decoding, Meteora DBC virtual pool and DAMM
v2 pool decoding, and Raydium LaunchLab and CPMM pool-state decoding.
It also dispatches the pinned DBC-to-DAMM-v2 and LaunchLab-to-CPMM migration
and successor pool initialization instructions. A registry
may omit entries or add pure decoder definitions without changing the
fold. The registry is **not** a selection of Bark's launch venue
(TODO(Q01)).

The pump.fun 206-byte and 1104-byte accounts from prompt 00 supply
created-at slot, tax-exempt creator, global Block 0 tax basis points and
global minimum configurable creator fee basis points. TradeEvent Block
0 fee is also carried when present. Values are observed only, not taxes
computed or applied to quotes/trades. Historical layouts lacking these
fields report them unavailable.

A registered pool decoder can report `swaps paused` or
`swaps not paused` as an observed state, independently of risk. Prompt
00 did not establish the DAMM v2 circuit-breaker bitmask (the pinned MIT
IDL has no documented bitmask), so the current DAMM v2 projection
reports `swapState` unavailable. The separate documented `pool_status`
field appears in the DAMM pool fact as `poolStatus`: raw 0 (enabled) or
1 (disabled) for known layouts, unsupported for an unrecognized byte or
layout version. Generic enablement is not action-level pause evidence.
The pinned DAMM v2 IDL establishes tracked token
amounts only for layout version 1; older or unrecognized versions expose
null amounts with an explicit unavailable status rather than padding bytes
as balances. TODO(frontier: F15): wait for documented layout and
decoder support. Neither paused swaps nor missing pause evidence is
labelled a lock, honeypot or safe exit.

## Opt-in RPC ingestion

Prompt 24 adds `RpcEventSource`, one interchangeable adapter for standard
Solana JSON-RPC, not the Q09 provider decision. It implements the same
detached-snapshot `EventSource<Event, Synthetic>` interface; the interface's
default type remains `FixtureEvent` / `true`. The adapter returns raw,
provider-shaped **observations** (`RpcEvent` / `false`), not synthetic
project events. This is deliberate: RPC responses alone cannot establish
a project/mint/program binding, trade classification, migration, financial
state, or reconciled execution. `projectEvents` still rejects non-synthetic
sources. No implicit decoder or upgrade from RPC data to project facts is
introduced; source admission, identity, per-field evidence, finality and
freshness policy remain Q09 work.

### Configuration and read boundary

- Set `BARK_RPC_URL` explicitly. Missing, blank, malformed or rejected URLs
  fail construction before transport. Importing the package, constructing
  the source, `read()` and `status()` do not call the network. Only an
  explicit `await source.refresh()` starts a poll.
- Default host policy: HTTP(S) on loopback `localhost`, `127.0.0.1` or
  `[::1]`; HTTPS on `api.devnet.solana.com` with its default port.
  Non-default hosts, including `api.mainnet-beta.solana.com`, are denied
  unless `BARK_RPC_ALLOW_MAINNET=1` is set; non-local HTTP is never accepted.
  URL userinfo and fragments are refused; any credential-bearing path/query
  belongs only in the environment, never in tracked examples or logs.
- The relay exclusion policy rejects the domains `jito.wtf`, `jito.network`,
  `nextblock.io`, `nozomi.pro`, and `bloxroute.com` and their subdomains
  even with explicit opt-in. This is a conservative deny list, not a
  complete inventory of relay operators. No redirects are followed. The
  URL-derived chain label is only a route hint: even a default-allowed
  hostname is not genesis authentication or proof that the server is
  trustworthy/read-only. Keep the adapter isolated from write-capable
  credentials and infrastructure.
- The underlying `@bark/rpc` read port enforces an exact method allow-list:
  `getSlot`, `getSignaturesForAddress`, `getTransaction`, `getBlock`,
  `getAccountInfo`. All other methods are rejected before transport,
  including transaction sending, simulation and airdrops. Requests are HTTP
  JSON-RPC only; no websocket or vendor SDK.
- Finalized is the default. For confirmed, explicitly supply
  `commitment: "confirmed"` **and** set `BARK_RPC_ALLOW_CONFIRMED=1`.
  A flag alone does not change the default. The configured commitment is
  immutable for the source and carried on each event and interval.
  This is the requested read level, not independent finality verification;
  confirmed observations are never promoted based on a response label.

Every source requires an explicit public `address`, and optionally
`accounts` (at most 64 unique addresses). The constructor accepts these
bounded operational parameters (milliseconds where indicated), not a
provider-specific policy:

| Option | Default | Allowed range |
| --- | ---: | --- |
| `limit` (recent signature list) | 50 | 1–1000 |
| `minIntervalMs` (spacing between read starts, including retries/rounds) | 250 | 0–60000 |
| `maxAttempts` (per read, including first attempt) | 3 | 1–5 |
| `backoffMs` (initial exponential retry delay) | 500 | 0–60000 |
| `maxBackoffMs` (retry-delay ceiling) | 4000 | backoffMs–60000 |
| `timeoutMs` (fetch and body deadline per attempt) | 10000 | 1–60000 |

Use nonzero spacing/backoff for manual live reads. Consecutive calls are
serialized, including retries; overlapping refreshes coalesce into one
round. The injected `FetchLike` transport (for fixtures) must honor the
same redirect and cancellation contract as native fetch. The timeout
also bounds waiting for a transport that fails to honor cancellation.
Only the latest completed snapshot is kept; it is not a durable
checkpoint or history store.

### Evidence and gaps

The adapter reads a head slot and recent signature list, then the listed
transactions and their block signature positions (one block read per slot
per round). Transaction observations retain slot, signature, nullable
block time, static account keys, provider-reported execution metadata
(or unknown), and block position only when actually supplied and consistent.
Only RPC legacy/version-0 transaction responses are requested; unsupported
or malformed responses remain unavailable. Optional account reads retain
the context slot, public owner, executable flag and raw base64 account
bytes; no application interpretation or amount computation. These reads
are not an atomic view of the chain. In particular, head slot is a separate
observation, not a history cursor.

`read()` and `status()` return detached copies. `status()` exposes the
requested commitment, chain hint, head slot (or null), recent signature
window (or null), partial/unknown coverage, and gaps. Even an empty
successful list remains a partial recent-list observation, not proof of
no history. Internal unlisted slot ranges are **unknown**. Final failed
reads, missing results or inconsistent metadata become **unavailable**
intervals at their known slot; a failed head/list read (or failed account
read without context) has null bounds. A failed block lookup retains an
otherwise observed transaction but does not invent its position. Later
rounds can refetch failed slots. Transport diagnostics use the shared
sanitized RPC error's code/status/host only; there is no provider body,
exception detail, or endpoint path/query in diagnostics.

### Manual localnet and devnet read

After `npm ci && npm run build`, use an installed local test validator
(`solana-test-validator` in another terminal), or an explicitly configured
devnet endpoint. Observe only a public address appropriate for the
selected localnet/devnet environment. No wallet, private key, signing,
airdrop or transaction submission is needed.

```sh
# Localnet
solana-test-validator
# In a separate terminal:
export BARK_RPC_URL=http://127.0.0.1:8899
# For devnet instead:
# export BARK_RPC_URL=https://api.devnet.solana.com
# Supply BARK_ADDRESS with the public observation address in that environment.
node --input-type=module <<'JS'
import { RpcEventSource } from "@bark/projection";
const source = new RpcEventSource({ address: process.env.BARK_ADDRESS });
await source.refresh();
console.log({ observedEvents: source.read().length, coverage: source.status().coverage });
JS
```

Mainnet reads require the explicit flag above, remain unqualified, and
are never exercised in tests. Localnet/devnet live runs are manual only;
normal builds, tests and CI use injected fixture responses.

### Synthetic recordings

The manual recorder is restricted to localnet/devnet even if mainnet
opt-in is set:

```sh
# With BARK_RPC_URL and BARK_ADDRESS configured as above:
node scripts/record-rpc.mjs capture.synthetic.json
```

It captures one recent-window round through the same adapter transport
and exclusively creates a new `*.synthetic.json` file. The output is a
structural replay (top-level `"synthetic": true`, aliased observation
address, array of method/parameters/sanitized response envelopes and
status or failure markers). It uses a strict method-shaped output
allow-list: identifiers become consistent synthetic labels; URLs,
headers, provider diagnostics, arbitrary strings, logs, instructions,
amounts and original account bytes are removed. Account bytes are
fabricated; nulls and failures remain evidence of unavailability, not
a healthy value. The output may preserve structural slot/time metadata;
it is neither raw chain data, faithful application content, nor a valid
project/settlement evidence record. Inspect any output locally before
sharing; never commit real captured payloads containing keys or provider
details. The repository's replay fixture is hand-written, not captured.

## Deferred choices and verification

`ProjectionPolicy`, `FieldObservationPolicy` and
`ProjectionReadStore` are interface-only contracts for Q01/Q08/Q09.
No provider or datastore is chosen; the optional RPC adapter uses only
existing workspace primitives. No external runtime dependency,
transaction construction, signing, keys, fee logic, curve calculation,
trade execution, migration execution or UI is added. Tests use
synthetic local fixture bytes, including pump.fun -> PumpSwap and DBC
-> DAMM v2. These checks establish code written and tests passing only,
not independent review or production readiness.
