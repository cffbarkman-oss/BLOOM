# The RPC client

The serve script deliberately shipped without a fetcher. This is it: read-only calls, the shapes the
indexer reads, and an **injected fetch** so every test runs offline.

~~~ts
getSignaturesForAddress({ url, address, limit, before, until, fetchImpl })
getTransaction({ url, signature, fetchImpl })
createRpcFetcher({ url, address, fetchImpl, limit, remember, maxUnresolved, maxReadAttempts, metadataTimeoutMs })
~~~

---

## What is tested, and what is not

| Layer | Tested |
| --- | --- |
| request shape (method, params, `maxSupportedTransactionVersion: 1`) | fixture |
| response mapping, `accountKeys` as strings **or** `{ pubkey }` | fixture |
| `result: null` → transaction null, not a throw | fixture |
| a JSON-RPC error → `RpcError` with its code | fixture |
| non-JSON body → refused rather than parsed loosely | fixture |
| the fetcher returns each signature once, oldest slots first | fixture |
| full-block transaction positions, unavailable block metadata, and cancellation | fixture |
| null/throwing transaction reads after the window advances; retry exhaustion and queue overflow | synthetic fixture |
| exactly one page of new rows and more: whole blocks, refusals, limits, waiting rows, gaps and random histories; reverted rows; waiting after status 429 | synthetic fixture |
| bounded optional block and version reads even when a mock ignores cancellation | synthetic fixture |
| **a live node answering** | **not tested** - and it is the declared claim `live-indexer` |

That last row is the point of the split. The client is verified; the network is the remaining unknown,
and it is named in `docs/unverified.json` rather than implied.

---

## The poll is a window, and it says so

`createRpcFetcher` is a **recent-window poll**: recent finalized signatures, fetch the unseen ones,
remember what it has delivered. If the process is down longer than the window, transactions may be
missed; even a successful poll cannot certify completeness.

All history reads explicitly request `finalized` commitment (signatures, transactions, version samples
and blocks). This trades confirmation latency for canonical history: the append-only event store
cannot roll back provisional trades. Custom fetchers feeding that store must also provide finalized
history. Existing stores populated from non-final history are not repaired automatically; rebuild
them from finalized history if necessary. A commitment request is not independent evidence that the
provider returned a consistent finalized listing/transaction pair. The transaction's slot is used for
the delivered observation; contradictory same-occurrence history must remain unknown, not corrected
by overwriting an older row (see [replay contract](replay-contract.md)).

Previously listed unresolved signatures are retried independently of the latest window. The first
ambiguous transaction-read exception may still reject the poll rather than acknowledge a partial
delivery, but queued identities are retained for retry. Subsequent retry failures cannot indefinitely
hold unrelated transactions back. Null results and read errors are not delivered records. The queue
retains up to `maxUnresolved` signatures (default 1,000, oldest first); each is retried until
`maxReadAttempts` failed reads (default 3). Overflow and exhausted retries emit explicit expiry evidence;
bounded expiry tombstones suppress repeated requests until forgotten. Neither expiry nor eviction
marks a transaction as seen.

`fetchBatch()` returns the ordinary transaction array, with optional non-enumerable `historyGaps`
metadata (`signature`, `slot`, `reason: "fetch-unavailable" | "fetch-expired"`, `attempts`).
Even an empty batch may carry gaps. An initial rejected transaction poll also carries gap metadata
on its error, including the identities whose successful delivery was deferred. The scheduler inspects
and persists it before acknowledging the batch. Callers forwarding the array must not silently
discard its metadata (e.g. by spreading the array). `fetcher.status()` reports a current unresolved
count, cumulative expiry count, known unknown slot intervals from the retained cache, and
`unknownExtent: true`. These caches are process-local; eventual durable gap evidence is the sink's
responsibility. An expiry tombstone eviction or later successful fetch does not prove complete history.

For each distinct fetched slot, the poll also makes one best-effort `getBlock` request for
signatures only. A signature's position in that full block becomes `transactionIndex`; its position
in the address window does not. A valid explicit zero-based transaction index on the transaction
response is also retained when the block lookup is unavailable. If an available block contradicts
that index or omits the signature, the position is unknown rather than guessed. The indexer
uses this metadata to order events, independently of delivery order; absent or invalid position
evidence is `unknown-position` and any fallback order is provisional.
Optional block and version-sample work shares one `metadataTimeoutMs` deadline per poll (default
2,000ms, starting with the first optional request). Expiry aborts that work and leaves missing
positions/versions unknown; the ready transactions can still be returned if an asynchronous provider
ignores cancellation. The deadline does not preempt synchronous JavaScript or bound the required
signature-list and JSON transaction reads. Outer cancellation still rejects the poll without marking
transactions as delivered.

Public transport diagnostics retain typed status/code and endpoint host, never endpoint paths,
query strings, fragments or user information. The bounded provider-body diagnostic is entirely
redacted: arbitrary provider prose is not assumed free of private data. An unavailable body
is not an empty observed response. Explicit debug access to private read diagnostics is a
separate opt-in; it is not a public reporting contract. Protected legacy transport and
WebSocket receive/open paths still require F16 review.

### More new rows than one page

From the second poll on, the fetcher asks for `limit + 1` rows and reads the newest `limit`. The extra row only
shows whether the page starts right after the last one, so exactly `limit` new rows are not a loss. When none
of the rows shown is known, rows in between were not read, or that cannot be ruled out (a short page, or
`limit` 1000, which has no room for the extra row). By default they stay unread. The batch then carries
gaps without a signature: once per process one with a `null` slot, which `/health` shows as `unknownExtent: true`, and for
each such poll the slots on both sides of the stretch. After 1,000 of those a process adds no more, because
every health check reads the gap journal. A first poll, a failed listing, an empty answer and a node that is
behind the last listing leave no such gap.

**`catchUp: true`** reads them instead (`BARK_RPC_CATCH_UP=1` for `scripts/fetcher-rpc.mjs`; any value but
`1`, `0` or empty stops the start). It is off by default for two reasons. On a busy address it costs up to
about 530 MB per minute before compression. And the event store keeps every event in memory, so it fills up
to 25 times sooner.

With it, the poll lists the missing rows (up to 1,000, one request) and reads them within the number of
requests that a full page of new rows costs anyway: `2 * limit + 1` and the version samples. Retries of
earlier failed reads come on top, as before.

- If single reads fit, nothing else changes. If not, the slots with the most rows are read as **whole
  blocks**, one request each. The body is taken apart while it arrives and only transactions that mention
  the address are parsed. A block is megabytes, so three are in flight at most, and reading stops at 16 MiB.
- The first block of a poll has 2 seconds, the others 5 together. If the first one fails or is not in order,
  or if the time runs out with fewer than `3 * limit` rows read, blocks are left alone for 5 minutes (10
  seconds if they worked before), doubling up to an hour. The poll goes on with single reads, and lists
  older rows only if it can read some.
- **Newest first.** What does not fit waits for later polls, at most `maxUnresolved` rows and 750 slots
  (5 minutes). `status().unresolved` counts it.
- **Waiting is on record.** Each poll puts the slots of all waiting rows on the batch, or on the error of a
  failed poll, as `waitingGaps`. The scheduler keeps them in `<events>.pending.json` between polls, so
  `/health` says `degraded` from the end of the poll that leaves rows waiting until they are stored. A stop or
  a crash leaves the file. The next process cannot read those rows any more and records them as gaps for good.
  What a poll listed when a stop cut it off, before it ended, is on no record.
- Rows that are given up, or that the listing did not reach, leave the same gaps as above.
- If the listing fails, the page is read as before and the loss is recorded.

Transactions that the listing marks as reverted are not fetched. They are delivered with their `err` and
no logs or accounts, and the indexer counts them as `failed`.

When two bursts within a minute (each 8 requests or more within 910 ms, at least 2 seconds apart) each meet
two or more answers with status 429, the fetcher starts at most one request per 130 ms for a minute. If a burst
is refused like that again within a minute after that, the time doubles, up to an hour. A single refused burst,
or one 429 per burst however often, changes nothing, because spacing makes a full page of new rows take almost
3 seconds. Otherwise requests never wait.

A complete backfill needs a cursor that survives restarts. That is deployment
work, and the mnemonic for this repository applies: **a limitation stated is a limitation, a limitation
implied is a bug.**

---

## Wiring it

~~~bash
BARK_RPC_URL=https://... BARK_ADDRESS=... \
  node scripts/serve.mjs --fetcher ./scripts/fetcher-rpc.mjs
~~~

`/health` then reports `lastBatch` from real transactions. Until someone runs that against a provider,
the claim stays in the unverified list with its blocker named.

---

## Sampling the version mix on a live stream

A version check costs a second request, so the fetcher **samples**: one transaction in N (default off,
ten in `scripts/fetcher-rpc.mjs`) is re-fetched as base64 and labelled with its format.

~~~ts
createRpcFetcher({ ..., versionSampleEvery: 10 })
~~~

| Value | Meaning |
| --- | --- |
| `version: "1"` | this transaction was sampled and is v1 |
| `version` absent | **unchecked, not legacy** |

The indexer adds whatever is reported to `stats.versions`, so `/health.lastBatch.versions` on a live
serve is a **sample of the stream**, not a census. That distinction is in the field name and in this
paragraph, because a count that looks total but is sampled is worse than no count.

The measured mix for pump.fun traffic on 2026-11-19 was **6 legacy, 5 v0, 19 v1** from a 30-transaction
census; the sampler is how a running indexer keeps that number current without doubling its request
volume.


---

## `unclassified` has reasons now

"Two unclassified" could mean a node problem, a decoder gap, or two ordinary failed swaps. The batch
report now says which:

| Reason | Meaning |
| --- | --- |
| `reverted` | the transaction failed; logs are not evidence |
| `no-logs` | the node returned no log lines |
| `no-program-data` | logs exist, none are pump.fun events |
| `no-trade-event` | a recognised event that is not a trade |
| `unpriceable` | a trade that moved nothing |
| `unreported` | the decoder could not say - the honest fallback |

`IndexStats.unclassifiedReasons` counts them, `SchedulerStatus.lastBatch` carries them, and
`/health` shows them. The decoder computes the reason at the point where it knows, rather than the
indexer guessing from an empty array.

