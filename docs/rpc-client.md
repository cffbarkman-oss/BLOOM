# The RPC client

The serve script deliberately shipped without a fetcher. This is it: read-only calls, the shapes the
indexer reads, and an **injected fetch** so every test runs offline.

~~~ts
getSignaturesForAddress({ url, address, limit, before, until, fetchImpl })
getTransaction({ url, signature, fetchImpl })
createRpcFetcher({ url, address, fetchImpl, limit, remember, maxUnresolved, maxReadAttempts, metadataTimeoutMs, spareAfterMs, catchUp })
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
| blocks that lack rows, logs or times, malformed signature lists, rows in odd places of a listing, and listings longer than asked for | synthetic fixture |
| a stop during a poll, and what the next process finds on record | synthetic fixture |
| `scripts/fetcher-rpc.mjs` against localnet, devnet, mainnet and unknown hosts, with and without the mainnet opt-in | synthetic fixture |
| bounded optional block and version reads even when a mock ignores cancellation | synthetic fixture |
| a stalled, trickling or slow read, with and without a spare copy | synthetic fixture |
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
that index, omits the signature or lists its signatures in a malformed way (a duplicate, or an entry that is no
signature), every position of that slot in the poll is unknown rather than guessed. A poll never delivers a slot with
only some of its positions, because a replay would put those first. The same holds across polls: after a success without
a position, nothing that comes later for that same slot may claim one. A slot with a listed transaction that the fetcher no longer
remembers is treated the same way, whether it was delivered (5,000 by default) or given up, because nothing could be compared
with it. The fetcher remembers the last 5,000 such slots, and treats every slot up to the newest forgotten one in the same way.
What only a cancelled poll had listed counts like any other listed row. Stored positions stay. So a late trade
that alone has none is replayed last, and the order of its mint counts as uncertain.

**A new process starts without this memory, so the store checks again.** Each batch carries `positionLists`: by slot, the one
list that its positions come from. Before `runOnce` and the scheduler write a batch, `FileEventStore` compares it with every
event that it has of these slots. New positions count only if each of those events stands where the batch or that list
says, and has a position then. Each event counts by itself: if the batch lacks or contradicts one of several trades of a
transaction, no trade of that slot gets a position. The contradiction is recorded as a conflict, as always.
Otherwise the new ones are stored without one, and what is stored stays as it is. So
the trades of a slot without positions can get them later only all at once. A batch without `positionLists` can confirm a slot only by itself.
Events that are passed to `append()` directly are not checked.

**Rows that an earlier process left behind count as well.** A list without one of them is not whole, and its positions would be too low.
So loss rows and `waitingGaps` carry `signatures`: the rows of that slot which they stand for. The scheduler keeps them in
the marker and the gap journal. Such a slot gets positions only if the batch or its list
has every named row. An empty list of names is fine: the gap only bounds a stretch. Without such a list, or with one of more than
100 names, nobody can tell what is missing, and the slot gets none. The marker of the last process counts for as long as the
store is open, even if the journal has no more room for it. Trades are stored in any case. Neither `/health` nor a log line has the names.

The indexer uses these positions to order events, independently of the delivery order; absent or invalid position
evidence is `unknown-position` and any fallback order is provisional.
Optional block and version-sample work shares one `metadataTimeoutMs` deadline per poll (default
2,000ms, starting with the first optional request). Expiry aborts that work and leaves missing
positions/versions unknown; the ready transactions can still be returned if an asynchronous provider
ignores cancellation. The deadline does not preempt synchronous JavaScript or bound the required
signature-list and JSON transaction reads. Outer cancellation still rejects the poll without marking
transactions as delivered.

`spareAfterMs` shortens the wait for a stalled signature-list or JSON transaction read. When such a
read is quiet for that long, the fetcher can send a spare copy of it. The first complete answer wins
and the other connection is closed. Quiet means fewer than 1,024 body bytes in the period, so a slow
but moving download gets no spare.

- A spare is sent only after ten fast answers in a row, over all lists and transactions. Fast means
  never quiet for more than a fifth of `spareAfterMs`. A slower answer, a failure, an incomplete
  spare or a refusal (HTTP 429, or RPC error 429, -32429 or -32005) starts the count
  again. A provider that is always slow, or limits requests, is therefore read exactly as without the
  option.
- All reads share one spare at a time. While it is under way, and for a while after it is closed,
  the fetcher sends four transactions ahead instead of five.
- A spare transaction wins only with its block time, inner instructions and full logs. A spare list
  wins only if it is not shorter or older than the last list used. Otherwise the read itself decides:
  it still fails, retries and leaves gap evidence as without the option.
- A silent spare is replaced, each time after a longer wait.
- A spare makes its poll late, and a spare list is newer than the one it replaces, so rows can be
  missed. Every poll keeps its normal list. Once the provider was fast ten times in a row again, one
  extra list asks for 1,000 rows, back to the last list before the spare. The fetcher does not wait for
  it, but a provider that serves one request at a time makes the next poll wait. There is one such list
  per spare episode, and none after one has failed, until the fetcher is created again. While the
  provider is fast, each poll then reads at most five of the rows it found, beside its own page. Rows that wait are counted in `status().unresolved`. They are not
  `historyGaps`, because nobody has tried to read them. Their slots are `waitingGaps` instead (see below).
- If the extra list fails, takes longer than `spareAfterMs`, brings more rows than asked for or does not reach
  back far enough, rows can stay missing, as without the option. The next batch then carries one loss row in
  `historyGaps`, `{ slot: null, reason: "fetch-expired" }`: an unknown number is missing. So does the batch after
  each later spare.
- **A stop keeps what the extra list found.** It can end after its batch, when no later batch follows. With this
  option or `catchUp`, each batch and each error of a failed poll therefore carry `outstanding()`. It waits for the
  list, unless the signal of that poll is aborted, which ends the list at once. Then it returns the losses that no
  batch has reported, and the slots of all rows that still wait. A list that was cut off or never sent counts as a
  failed one. The scheduler asks when it stops, and writes the answer to disk before its `stop()` resolves. If the
  answer does not come before the deadline of the stop, `stop()` rejects. A crash still loses it.
- **A stop also keeps what a cut-off poll had listed**, with this option or without it. A cancelled poll rejects with the
  reason of its caller and commits nothing. That reason carries the same `outstanding()`, even for the first poll, if it is
  an object. The answer then has the slots of the rows that this poll was shown. `status()` does not count them.
  If the page began above the last listing and nothing listed the rows between them, it also has the slot where that stretch
  begins, and a loss row with a null slot. A row leaves this record when a later poll delivers it, keeps it for a retry or
  reports its slot as lost. A node that is behind the row changes nothing. A crash loses the record.
- **Rows that were listed late.** The extra list can show rows from before the last list, which are not read. If no list
  since the first page had shown them, each of their slots gets a loss row, once. Should the 1,000 loss rows of a process
  run out, the last one has a null slot unless an earlier one had.

The option is unset by default, which leaves only the injected `fetch` to end a stalled read (about
five minutes in Node). `scripts/fetcher-rpc.mjs` sets 25,000ms. One cost stays: a fast
provider that suddenly turns very slow, handles one request at a time and works on after a request is
closed also has to work off the spare. Trades then arrive up to one read later than without the option.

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
`limit` 1000, which has no room for the extra row). By default they stay unread. The batch then carries loss rows, which do
not stand for a single signature: once per process one with a `null` slot, which `/health` shows as `unknownExtent: true`, and for
each such poll the known skipped slot(s) of the stretch. A first poll, a failed listing, an empty answer and a node
that is behind the last listing leave no such gap. Listings are put in newest-slot order before continuity is checked.
A node that is behind can still show more unread rows than the page reads. The slot of such a row is a loss row, unless it
is from before the first page.

**Two rows of one transaction can disagree**, in one listing, in two of them, or while the transaction waits. If one
calls it reverted and another does not, neither is believed, and the transaction is read like any other. What it says counts.
If it cannot be read, it gets a gap after `maxReadAttempts`. Until then the later one of two different slots names it.

**That also holds after the delivery.** The fetcher remembers which transactions it delivered as reverted without a read, for
as long as it remembers the delivery or its last listing has the row, however small its caches are. If any later list does not
call such a row reverted, the row is read after all: at once when the page has room for it, otherwise in its turn with the
rows of the extra list. A whole block counts as such a list for
every row of its slot that it shows with another outcome, also for rows that were listed as reverted in the same poll. If it
shows the success with its logs and time, that is delivered without another read. The same holds for a row that still waits for its turn or
for another try. It counts as soon as the block has arrived,
also when another block of that poll fails or the poll is cancelled. A success is then delivered as a second
transaction of the same signature, with its logs. A confirmed revert is not delivered again. A failed read is retried and ends
in a gap like any other. At most 1,000 such rows wait. The slot of one more gets a loss row. A row that waits
is in `waitingGaps`, which every later batch then carries with any options. What a list said stays on record until the row is read,
also if the extra list ends while a poll is under way that has the row in hand as reverted, or that is then cancelled.
A transaction that was read is not read again, whatever a later list says.

**A listing longer than asked for is refused**, with catch-up on or off. No transaction is read from it, the poll
fails with a loss row, and the next poll starts from the same place. The two extra lists follow the same rule: such
an answer counts as a failed list. Nothing in it is read, and the loss is recorded.

**Incomplete transactions leave a gap.** If the runtime cut the logs of a transaction ("Log truncated"), they stay cut in
every later read. It is delivered once, with its readable trades and a gap. The same holds for event data that cannot
be decoded, and for a trade that moved nothing and so has no price.

**The gap journal has one limit.** Every health check reads all of it. So it holds at most 1,000 rows about lost,
incomplete, undecodable and interrupted transactions, all together and whoever reports them. That includes the marker of an earlier
process. The rows are counted in the file, so a restart brings no new room. A signature is written once per slot: if a
retry says another slot than the listing did, both are on record. A slot without a signature is written once for each
different list of `signatures`. The
last row has a null slot, which says that more is missing than the journal names. A journal that was already longer before this
limit keeps all its rows, and gets one such row if it has none. The limit does not cover conflicting events.

**Lost rows without a gap of their own keep their slots on record.** A later process must not number trades from a list
that lacks a row which an earlier process was shown. Such rows are those inside a given up stretch, those beyond a limit,
and old ones that are not read. The fetcher hands over their slots once, as `forgottenSlots` (`{ from, to }`): on a batch,
on the error of a failed poll, or at the stop. The store adds each slot for which the journal has no room left. They all
stay in `<events>.pending.json` for good, and have a `from`. They are no gaps, so `/health` does not count them. After
a restart, trades stored from such a slot have no position, whatever a list says. At most 100 ranges are kept.
Beyond that the oldest ones become one range, and every slot between them counts as well.

**The most requests of one poll** are `2 * limit + 1` (the listing, and a transaction and a position for each row
of a full page) plus one version sample per `versionSampleEvery` rows of a page: 22 for `scripts/fetcher-rpc.mjs`.
A sample that is due beyond that number waits for the next poll. Two requests come on top for each row left over from an
earlier poll: failed reads, and at most five rows that were found by looking back or that a later list or block contradicts. Spare copies and the one list that looks
back also come on top, but only with a provider that was fast until then. Nothing here needs a larger plan with a provider.

**`catchUp: true`** also reads the rows that a page does not show (`BARK_RPC_CATCH_UP=1` for
`scripts/fetcher-rpc.mjs`; any value but `1`, `0` or empty stops the start). It is off by default for two reasons.
On a busy address it costs up to about 530 MB per minute before compression. And the event store keeps every
event in memory, so it fills up to 25 times sooner. It does not raise the number of requests above.

- The poll lists the missing rows (one request, up to 1,000 rows). If single reads fit, nothing else changes. If not,
  the slots with the most rows are read as **whole blocks**, one request each. The body is taken apart while it
  arrives, and its transactions are parsed one by one. Kept are those with the address among their accounts, the
  loaded ones included, and those that were listed, however the block may write the address. A block is megabytes, so three
  are in flight at most, and reading stops at 16 MiB.
- Only the objects directly in `result.transactions` count as transactions. Anything else in that list refuses
  the block, and so do the same objects under another name. A block that has any transaction twice is refused as well, because
  all positions behind it would be wrong.
- The first block of a poll has 2 seconds, the others 5 together. If the first one fails or is not in order,
  or if the time runs out with fewer than `3 * limit` rows read, blocks are left alone for 5 minutes (10
  seconds if they worked before), doubling up to an hour. From the moment that a block fails, no more are asked for, even if
  an earlier one is still on its way. One that the spacing after refused bursts still holds back is not sent either. Those under way are still used. The poll goes on with single reads, and lists older rows only if it can read some.
- **A block is believed as far as it goes.** A listed success that it shows without metadata, logs or block time,
  without the address among its accounts, or with an error, is read alone. If that answer has no logs or time either,
  the read counts as failed: it is retried, and leaves a gap after `maxReadAttempts`. It is never taken as seen.
  Only cut logs are final.
  Once a block or a read has shown a success, no later list and no later answer that says "reverted" takes it back. That holds with catch-up
  on or off, also if the poll then fails or is cancelled, and also if only the spare copy of the read showed it. If
  something was missing from that answer, the next one must also name the address among its accounts, and one that does
  not is a failed read like the others.
  A block can also show a success for the address that no list has, or that the fetcher has forgotten. It is
  taken as if it were listed.
- **Positions of a slot come from one list**, with catch-up on or off. If that list lacks a signature that the
  fetcher knows to be in the slot, or has one at another position than it was delivered with or says itself, all its
  positions are dropped. A complete signature list replaces those of a whole block if a row of the slot is read alone in
  the same poll. It must have everything that the block had, in the same order, and it may have more. Otherwise they stay unknown.
- **The second list may be out of order.** It is judged as a whole, so new rows behind a known row stay. That holds back
  to the oldest slot of any page, so even behind the end of the last listing: an unknown row there was listed late, and is
  read. A row from before that slot is not read, and its own slot becomes a gap. If the list goes on past the last
  listing, as it does from a provider that ignores `until`, such rows are old history and leave no gap.
- **Newest first.** What does not fit waits for later polls, at most `maxUnresolved` rows and 750 slots
  (5 minutes). `status().unresolved` counts it. After a failed poll the rows that were already in hand wait too,
  under the same limit.
- **Waiting is on record.** Each poll puts the slots of all waiting rows on the batch, or on the error of a
  failed poll, as `waitingGaps` (`{ slot, reason: "fetch-unavailable", signatures }`). The scheduler keeps them in
  `<events>.pending.json` between polls, so `/health` says `degraded` from the end of the poll that leaves rows
  waiting until they are stored. Rows that the extra list after a spare found are included, even without `catchUp`.
  A stop or a crash leaves the file. The next process cannot read those rows any
  more and records them as gaps for good. What a poll had listed when a stop cut it off is in the file as well.
  If only forgotten slots are left (see above), the file stays, and `/health` is not `degraded` because of it.
- Rows that are given up, or that the listing did not reach, leave loss rows: the slots at both ends
  of the stretch, each with its own given up rows in `signatures`. If the second list fails, the page is read as before and the loss is recorded.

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

The script reads a local validator (a loopback host), the public devnet root or a reserved `.invalid` name. Any other
endpoint may be mainnet. For those the import throws before the first request, unless `BARK_MAINNET_READ` is exactly `1`.
The CLI has the same rule. It covers every mode of the script, and it allows public read-only data only.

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

