# RPC read resilience: failover, hedging and slot consistency

`createFailoverReader` in [`packages/rpc/src/failover.ts`](../packages/rpc/src/failover.ts) reads Solana
JSON-RPC through several configured endpoints instead of one. It sits on top of the package's
allow-listed `readRpc` entrypoint and the same injected `fetchImpl` as the [RPC client](rpc-client.md),
so tests stay offline and the network remains the unverified part.

~~~ts
const reader = createFailoverReader({ endpoints, fetchImpl, timeoutMs: 5_000, hedgeDelayMs: 250 });
const read = await reader.read("getAccountInfo", [address, { commitment: "confirmed", encoding: "base64" }]);
// read.status: "observed" | "inconsistent" | "unavailable"
~~~

## What it does

| Behaviour | Rule |
| --- | --- |
| Methods | Only `getAccountInfo`, `getBlock`, `getSignaturesForAddress`, `getSlot` and `getTransaction`. Anything else (for example `sendTransaction`) is refused before any request is sent. Every allowed method is a side-effect-free read, so retrying or hedging it is harmless. |
| Endpoints | Configured http or https URLs, tried in the configured order. A URL with a user or password part, a non-http scheme, a repeated URL or an empty list is refused at construction; the error names the endpoint's position, never the URL. |
| Failover | The next endpoint is tried when an attempt times out (`timeoutMs`, default 5000 ms, enforced even when a fetch ignores its abort signal), fails in transport, gets an HTTP error, a non-JSON or malformed envelope, a JSON-RPC error, or a stale slot (below). |
| Hedge | With `hedgeDelayMs` set, one extra request goes to the next endpoint if no answer has arrived by then. The first acceptable answer wins and the other attempt is aborted. The hedge is a latency tool only; it never compares answers. |
| Slot monotonicity | An answer's slot is `context.slot` of a context-wrapped result, or the result of `getSlot`. An answer whose slot is lower than the newest slot already accepted for the same commitment is refused as `stale slot` and the next endpoint is tried. The floor is kept per commitment (a request without one is keyed `finalized`, the node default) and only rises. `getAccountInfo` without a valid `context.slot` counts as `invalid response`. Results without a context (`getTransaction`, `getBlock`, `getSignaturesForAddress`) report `slot: null` and are not slot-checked. |
| Cross-check | With `{ crossCheck: true }`, two different endpoints must answer. Their values (the `value` of a context-wrapped result, else the whole result) are compared structurally, without recursion, so a very deeply nested answer cannot overflow the stack. Equal values give `observed` at the newer of the two slots. Different values give `inconsistent`, with each endpoint's slot and no value: neither answer is picked. A cross-check needs at least two configured endpoints. |
| Cancellation | A caller `AbortSignal` aborts every running attempt and rejects with a plain `RpcError` (`transport failure`, host unknown); the caller's abort reason is not copied. Any unexpected internal error also ends the read with a plain `RpcError` (`invalid response`), never a pending read or an unhandled rejection. |

## Outcomes

Every outcome carries `method`, `commitment`, `observations` (accepted answers: endpoint position,
host, slot), `failures` (endpoint position, host, kind, code, HTTP status, and the refused slot for
`stale slot`) and `hedged`.

- `observed`: `value` and `slot` are set. The floor for that commitment rises to `slot`.
- `inconsistent`: endpoints disagreed. No value is returned and the floor does not move.
- `unavailable`: no endpoint (or, for a cross-check, fewer than two) gave an acceptable answer. No
  value is returned and the floor does not move. This is an unknown, never an empty or safe answer.

Hosts come from `safeEndpointHost` in `@bark/solana`; paths, query strings and provider bodies are
never part of an outcome or an error.

## What it does not do

- No write, signing or send path. The reader does not pick a cluster: it reads whatever the
  configured endpoints serve, so Bark's devnet and localnet rule applies to the caller's endpoints.
- No new environment variables; endpoints come from the caller's configuration.
- No automatic recovery from a provider that reports a slot far ahead of the others: the floor only
  rises, so other endpoints are refused as stale until they catch up. Build a new reader to reset it.
- A cross-check compares two answers, not a quorum. Two endpoints run by the same provider can agree
  on the same wrong answer.
- `getSlot` with a cross-check will usually be `inconsistent` (endpoints sit at different slots);
  cross-check values that should not move between nearby slots.
- No retries of the same endpoint and no backoff; each endpoint is tried at most once per read.

## Tests

`packages/rpc/test/failover.test.ts` drives fake endpoints with a hand-advanced clock, so delays and
timeouts are deterministic: transport, HTTP and JSON-RPC failover, a hung endpoint that ignores
abort, a hedge and its cancelled loser, stale slots per commitment, disagreement, agreement, deeply nested cross-checked answers, an internal
error that must reject, all endpoints down, refused write methods and refused credential URLs, and caller cancellation.

Nothing here is cleared for real funds. Same-model AI review is not an independent audit.
