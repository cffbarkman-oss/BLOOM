# The RPC client

The serve script deliberately shipped without a fetcher. This is it: read-only calls, the shapes the
indexer reads, and an **injected fetch** so every test runs offline.

~~~ts
getSignaturesForAddress({ url, address, limit, before, fetchImpl })
getTransaction({ url, signature, fetchImpl })
createRpcFetcher({ url, address, fetchImpl, limit, remember })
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
| **a live node answering** | **not tested** - and it is the declared claim `live-indexer` |

That last row is the point of the split. The client is verified; the network is the remaining unknown,
and it is named in `docs/unverified.json` rather than implied.

---

## The poll is a window, and it says so

`createRpcFetcher` is a **recent-window poll**: recent finalized signatures, fetch the unseen ones,
remember what it has seen. If the process is down longer than the window, those transactions are missed.

All history reads explicitly request `finalized` commitment (signatures, transactions, version samples
and blocks). This trades confirmation latency for canonical history: the append-only event store
cannot roll back provisional trades. Custom fetchers feeding that store must also provide finalized
history. Existing stores populated from non-final history are not repaired automatically; rebuild
them from finalized history if necessary.

For each distinct fetched slot, the poll also makes one best-effort `getBlock` request for
signatures only. A signature's position in that full block becomes `transactionIndex`; its position
in the address window does not. If the block or signature is unavailable, the position remains
unknown. The indexer uses this metadata to order events, independently of delivery order.

A complete backfill needs `before` pagination and a cursor that survives restarts. That is deployment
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

