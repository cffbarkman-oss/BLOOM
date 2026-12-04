/** Dev-only local reservation-port contract. No handler or effect invocation. */
import assert from "node:assert/strict";
import type { IdempotencyStore } from "../src/routes/launchpad/idempotency.js";

/** A fresh store per invocation. An optional reopen callback must return a new
 * handle to the same storage, preserving both pending and completed records. */
export function idempotencyRepositoryContract(
  fresh: () => IdempotencyStore,
  reopen?: () => IdempotencyStore,
): void {
  let store = fresh();
  const key = "synthetic-key";
  const hash = "synthetic-fingerprint";
  const other = "synthetic-other-fingerprint";
  assert.throws(() => store.complete(key, hash, { status: 201, body: null }));
  assert.deepEqual(store.begin(key, hash), { state: "started" });
  assert.deepEqual(store.begin(key, hash), { state: "pending" });
  assert.deepEqual(store.begin(key, other), { state: "pending" });
  assert.throws(() => store.complete(key, other, { status: 201, body: null }));
  assert.deepEqual(store.begin(key, hash), { state: "pending" });

  // A separate operation has an independent pending state.
  assert.deepEqual(store.begin("synthetic-independent", hash), { state: "started" });
  if (reopen) store = reopen();
  assert.deepEqual(store.begin(key, hash), { state: "pending" });
  assert.deepEqual(store.begin(key, other), { state: "pending" });

  const response = { status: 201, body: { synthetic: true, result: { units: "9007199254740993123", observation: "unknown" } } };
  const expected = { state: "completed", response: structuredClone(response) };
  store.complete(key, hash, response);
  response.body.result.units = "0";
  const replay = store.begin(key, hash);
  assert.deepEqual(replay, expected);
  assert.equal(replay.state, "completed");
  Reflect.set((replay.response.body as typeof response.body).result, "observation", "modified");
  assert.deepEqual(store.begin(key, hash), expected);
  assert.deepEqual(store.begin(key, other), { state: "conflict" });
  assert.throws(() => store.complete(key, hash, response));
  assert.deepEqual(store.begin("synthetic-independent", hash), { state: "pending" });

  if (reopen) store = reopen();
  assert.deepEqual(store.begin(key, hash), expected);
  assert.deepEqual(store.begin(key, other), { state: "conflict" });
  assert.deepEqual(store.begin("synthetic-independent", other), { state: "pending" });
}
