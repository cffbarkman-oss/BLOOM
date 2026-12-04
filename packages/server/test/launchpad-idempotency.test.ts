import assert from "node:assert/strict";
import { test } from "node:test";
import { InMemoryIdempotencyStore, type LaunchpadPorts } from "../src/index.js";
import { startLaunchpad, draftInput, projectId } from "./fixtures/launchpad.synthetic.js";

const path = "/launchpad/projects?mode=paper";
const request = { method: "POST", body: draftInput, key: "synthetic-draft-replay" } as const;

test("a mutation requires one idempotency key, and replays the original draft result", async t => {
  const harness = await startLaunchpad();
  t.after(() => harness.close());
  const missing = await harness.request(path, { method: "POST", body: draftInput });
  assert.equal(missing.status, 400);
  assert.equal(missing.body.error?.code, "bad_request");
  assert.equal(harness.counters.createDraft, 0);
  const first = await harness.request(path, request);
  assert.equal(first.status, 201);
  const repeated = await harness.request(path, { ...request, body: { ...draftInput, fixedSupply: { decimals: 6, units: draftInput.fixedSupply.units } } });
  assert.equal(repeated.status, 201);
  assert.deepEqual(repeated.body, first.body);
  assert.equal(harness.counters.createDraft, 1);
  const conflict = await harness.request(path, { ...request, body: { ...draftInput, identity: { ...draftInput.identity, name: "Changed" } } });
  assert.equal(conflict.status, 409);
  assert.equal(conflict.body.error?.code, "idempotency-conflict");
  assert.equal(harness.counters.createDraft, 1);
});

test("an unknown draft outcome stays reconciliation-required, without another port call", async t => {
  const harness = await startLaunchpad({ overridePorts: { createDraft() { throw new Error("synthetic-hidden-provider-error"); } } });
  t.after(() => harness.close());
  for (let n = 0; n < 2; n++) {
    const result = await harness.request(path, request);
    assert.equal(result.status, 409);
    assert.equal(result.body.error?.code, "reconciliation-required");
    assert.equal(result.body.mode, "paper");
    assert.ok(!JSON.stringify(result.body).includes("synthetic-hidden-provider-error"));
    assert.equal(harness.counters.createDraft, 1);
  }
});

test("same key concurrently reserved returns reconciliation-required instead of executing twice", async t => {
  let resolve!: (value: Awaited<ReturnType<LaunchpadPorts["createDraft"]>>) => void;
  let entered!: () => void;
  const enteredPort = new Promise<void>(r => { entered = r; });
  const harness = await startLaunchpad({ overridePorts: { createDraft() {
    entered();
    return new Promise(r => { resolve = r; });
  } } });
  t.after(() => harness.close());
  const first = harness.request(path, request);
  await enteredPort;
  try {
    const second = await harness.request(path, request);
    assert.equal(second.status, 409);
    assert.equal(second.body.error?.code, "reconciliation-required");
    assert.equal(harness.counters.createDraft, 1);
  } finally {
    resolve(null); // an ambiguous fake outcome, not an executed effect
    await first;
  }
  assert.equal((await harness.request(path, request)).body.error?.code, "reconciliation-required");
  assert.equal(harness.counters.createDraft, 1);
});

test("a reservation-store failure is quarantined for the current process", async t => {
  const store = new InMemoryIdempotencyStore();
  let begins = 0;
  const harness = await startLaunchpad({ idempotency: {
    begin(key, hash) {
      if (++begins === 1) throw new Error("synthetic unavailable store");
      return store.begin(key, hash);
    },
    complete: (key, hash, response) => store.complete(key, hash, response),
  } });
  t.after(() => harness.close());
  for (let i = 0; i < 2; i++) {
    const result = await harness.request(path, request);
    assert.equal(result.status, 409);
    assert.equal(result.body.error?.code, "reconciliation-required");
  }
  assert.equal(begins, 1);
  assert.equal(harness.counters.createDraft, 0);
});

test("frontier-pending is an idempotent typed result, not authorization to move funds", async t => {
  const harness = await startLaunchpad();
  t.after(() => harness.close());
  for (const endpoint of ["consent", "claims"]) {
    const url = "/launchpad/projects/" + projectId + "/" + endpoint + "?mode=paper";
    const noKey = await harness.request(url, { method: "POST", body: {} });
    assert.equal(noKey.status, 400);
    const options = { method: "POST", key: "synthetic-" + endpoint, body: {} } as const;
    const result = await harness.request(url, options);
    assert.equal(result.status, 501);
    assert.equal(result.body.error?.code, "frontier-pending");
    assert.equal(result.body.error?.message, (endpoint === "consent" ? "TODO(frontier: F3)" : "TODO(frontier: F5)") +
      ": financial effects are not implemented; TODO(frontier: F9): wallet authority is not implemented");
    assert.ok(result.body.error?.requestId);
    assert.equal(result.body.mode, "paper");
    assert.deepEqual((await harness.request(url, options)).body, result.body);
  }
  assert.ok(Object.values(harness.counters).every(count => count === 0));
});

test("launchpad grants are separate from legacy key scopes and from each other", async t => {
  const read = await startLaunchpad({ scopes: ["launchpad:read"] });
  t.after(() => read.close());
  assert.equal((await read.request("/launchpad/projects/" + projectId + "?mode=paper")).status, 200);
  assert.equal((await read.request(path, request)).status, 403);
  for (const endpoint of ["consent", "claims"]) {
    const denied = await read.request("/launchpad/projects/" + projectId + "/" + endpoint + "?mode=paper", {
      method: "POST", key: "synthetic-denied", body: {},
    });
    assert.equal(denied.status, 403);
    assert.equal(denied.body.error?.code, "unauthorized");
  }
  const consent = await startLaunchpad({ scopes: ["launchpad:consent"] });
  t.after(() => consent.close());
  const url = "/launchpad/projects/" + projectId;
  assert.equal((await consent.request(url + "/claims?mode=paper", { method: "POST", key: "synthetic-denied", body: {} })).status, 403);
  assert.equal((await consent.request(url + "/consent?mode=paper", { method: "POST", key: "synthetic-consent", body: {} })).status, 501);
  assert.equal((await consent.request(url + "?mode=paper")).status, 403);
  assert.equal((await consent.request(url + "?mode=paper", { token: null })).status, 401);
});

test("an uncertain response-store completion never re-runs the draft port", async t => {
  const store = new InMemoryIdempotencyStore();
  let completions = 0;
  const harness = await startLaunchpad({ idempotency: {
    begin: (key, hash) => store.begin(key, hash),
    complete() { completions++; throw new Error("synthetic completion failure"); },
  } });
  t.after(() => harness.close());
  for (let i = 0; i < 2; i++) {
    const result = await harness.request(path, request);
    assert.equal(result.status, 409);
    assert.equal(result.body.error?.code, "reconciliation-required");
  }
  assert.equal(completions, 1);
  assert.equal(harness.counters.createDraft, 1);
});
