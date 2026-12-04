# Project projection and discovery contract

`@bark/projection` is an offline, read-only model for **synthetic fixture
replay only**. It is not a launch orchestrator, market feed, transaction
builder, reconciliation engine, economic model, safety classifier or
production indexer. It performs no network or chain calls.

## Replay input and identity

The package uses the existing MIT Bark event envelope and decoders. A
`FixtureEvent` extends the `@bark/stream` envelope with:

- Literal `"synthetic": true` (put fixtures in files with `.synthetic.`
  in the name).
- `projectId`, `chain`, `mint`: an explicit project binding; stable
  project identity comes from `@bark/project`, not the venue or pool.
  Project ids must round-trip through the UTF-8 discovery cursor encoding.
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
| `stage` | An explicitly observed `LaunchStage` from the lifecycle contract, except graduation. No eligibility or authorization is calculated. |
| `migration` | Graduation envelope, successor `pool`, `fromCurve`, mint binding, program id and block time. Supplies explicit linkage and observed migration time, not evidence of settlement, protected liquidity or completed operational lifecycle guards. |
| `trade` | Already-decoded base/quote quantities in bigint base units; price and side can be supplied, never calculated. Absent price, side or pool fields remain unknown observations. |
| `pump-trade` | Hex of a pump.fun TradeEvent; existing decoder selects the observed layout. |
| `holders` | Top-20 token-account snapshot reference, rows and optionally same-scope total mint supply. Amounts in decimal base-unit strings. |

`FixtureReplaySource` returns detached repeated snapshots, accepting
only marked synthetic events with valid envelope and observation metadata.
Sparse fixture arrays are rejected rather than treated as absent observations.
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
v2 pool decoding, and Raydium LaunchLab pool-state decoding. A registry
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
reports unavailable. The pinned DAMM v2 IDL establishes tracked token
amounts only for layout version 1; older or unrecognized versions expose
null amounts with an explicit unavailable status rather than padding bytes
as balances. TODO(frontier: F15): wait for documented layout and
decoder support. Neither paused swaps nor missing pause evidence is
labelled a lock, honeypot or safe exit.

## Deferred choices and verification

`ProjectionPolicy`, `FieldObservationPolicy` and
`ProjectionReadStore` are interface-only contracts for Q01/Q08/Q09.
No provider or datastore is chosen; no external runtime dependency,
transaction construction, signing, keys, fee logic, curve calculation,
trade execution, migration execution or UI is added. Tests use
synthetic local fixture bytes, including pump.fun -> PumpSwap and DBC
-> DAMM v2. These checks establish code written and tests passing only,
not independent review or production readiness.
