# Local synthetic journal

A single-writer, bounded, local-filesystem journal for the new overnight offline window. It reuses Node built-ins and an injected deterministic reducer; no package, database service, transport, wallet or financial adapter is added. This is not production financial durability or custody evidence.

```js
const journal = await openJournal({ directory: absoluteLocalDirectory, initialState, reduce });
const result = await journal.dispatch({ requestId, expectedVersion, action, payload });
// result: { state: currentState, resultState: thisRequestAcknowledgedState, duplicate }
const state = journal.getState();
const records = journal.exportRecords();
await journal.close();
```

The reducer receives a cloned state and `{ action, version: expectedVersion, payload }`. It must deterministically return a plain JSON object whose integer `version` advances by exactly one. Exact retries retain one event. If a later event already exists, `state` is current and `resultState` is the historical acknowledged result; a UI must not replace current state with the older result.

The log has canonical JSON hash-chained records. A separately atomically replaced and directory-synced manifest records the acknowledged head. A successful dispatch is returned only after the transition and head are synced. A complete record beyond a lagging head may be replayed forward after an interrupted acknowledgment; `recovery.recoveredUnacknowledgedRecords` exposes this. Torn tails, absent logs/manifests and missing acknowledged suffixes fail closed rather than creating a new state or discarding bytes. All records replay through the reducer and must reproduce their stored state.

One writer lock and a separate atomic recovery guard serialize ordinary ownership and absent-process lock recovery on one local host. A live/reused PID blocks recovery. An abandoned recovery guard is an explicit manual-recovery blocker. It is never silently removed. These are not distributed locks and do not defend against another same-privilege process maliciously rewriting all local state.

Errors have explicit `JOURNAL_*` messages. An uncertain write or observed storage change poisons the open handle; stop requests and close it, then diagnose/reopen. No automatic retry, reset, rollback or truncation runs. The owner must preserve a broken directory for inspection. `close()` waits for admitted dispatches and releases its own lock. `getState()` and `exportRecords()` return detached copies; they do not perform asynchronous disk checks.

Limits: 1 MiB per encoded JSON/record, 16 MiB log, 40 levels and 100,000 JSON nodes; strict plain JSON, bounded request/action IDs. These bound a synthetic harness, not customer orders, transaction sizes, product limits or production capacity. There is no compaction or backup system. Disk sync behavior relies on the local OS/filesystem; simultaneous loss/rollback of every file, disk failure, malicious OS, nonlocal filesystems and production load are outside this evidence. Files hold synthetic data only, without encryption or secrets.

Run the local checks:

```sh
node --test phase-a/launchpad/overnight/journal/journal.test.mjs
```

The checks include original accepted curve/direct session reducers, unknown-state restart, exact/conflicting retries, stale/concurrent requests, abrupt process exit, racing processes, hash/replay corruption, missing log/suffix, torn-tail preservation, strict JSON, symlink refusal and close/poison behavior. Independent review remains separate from implementer checks.

Lock-publication diagnostic clarification

A contender can observe `writer.lock` after the owner creates it with exclusive-create but before owner metadata is written/synced. That contender fails closed with `JOURNAL_LOCK_INVALID`; it does not remove the incomplete lock or acquire a second writer. The multiprocess race oracle now permits this safe refusal alongside active-writer/recovery-guard refusal, while still requiring exactly one acquired writer and exactly one final record/value1. A deterministic empty/partial/invalid lock fixture verifies refusal preserves lock bytes, acknowledged log/manifest and guard cleanup; a completed live-owner lock remains protected. Only explicit test-owned cleanup allows subsequent acquisition. No lock algorithm was changed.
