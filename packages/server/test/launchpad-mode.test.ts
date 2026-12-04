import assert from "node:assert/strict";
import { test } from "node:test";
import { InMemoryIdempotencyStore } from "../src/index.js";
import { startLaunchpad, draftInput, scoped, observed, quote, account, projectId } from "./fixtures/launchpad.synthetic.js";

test("mode is explicit, bound to the authenticated account, and cannot be mixed", async t => {
  const harness = await startLaunchpad();
  t.after(() => harness.close());
  const base = "/launchpad/projects/" + projectId;
  for (const query of ["", "?mode=live", "?mode=paper&mode=live", "?mode=paper&mode=paper", "?mode=unknown"]) {
    const response = await harness.request(base + query);
    assert.equal(response.status, 400);
    assert.equal(response.body.error?.code, "mode-mismatch");
    assert.equal(response.body.mode, "paper");
  }
  assert.equal(harness.counters.readDraft, 0);
  for (const [url, body] of [
    ["/launchpad/projects?mode=paper", { ...draftInput, mode: "live" }],
    [base + "/claims?mode=paper", { beneficiaryInstructionId: "synthetic-ref", account: { mode: "demo" } }],
    [base + "/consent?mode=paper", { quoteId: "synthetic-ref", mode: "event" }],
  ] as const) {
    const response = await harness.request(url, { method: "POST", key: "synthetic-mode-key", body });
    assert.equal(response.status, 400);
    assert.equal(response.body.mode, "paper");
  }
  assert.equal(harness.counters.createDraft, 0);
});

test("all modes have separate idempotency namespaces including event identity", async t => {
  const shared = new InMemoryIdempotencyStore();
  for (const ref of [
    { id: account.id, mode: "paper" },
    { id: account.id, mode: "demo" },
    { id: account.id, mode: "live" },
    { id: account.id, mode: "event", eventId: "synthetic-event-1" },
    { id: account.id, mode: "event", eventId: "synthetic-event-2" },
  ] as const) {
    const harness = await startLaunchpad({ account: ref, idempotency: shared });
    t.after(() => harness.close());
    const path = "/launchpad/projects?mode=" + ref.mode;
    const result = await harness.request(path, { method: "POST", key: "synthetic-mode-replay", body: draftInput });
    assert.equal(result.status, 201);
    assert.equal(result.body.mode, ref.mode);
    assert.equal(harness.counters.createDraft, 1);
    const read = await harness.request("/launchpad/projects/" + projectId + "?mode=" + ref.mode);
    assert.equal(read.status, 200);
    assert.equal(read.body.mode, ref.mode);
  }
});

test("wrong-account or cross-mode port results never expose facts", async t => {
  const harness = await startLaunchpad({
    overridePorts: { readQuote: ctx => scoped({ ...ctx, account: { id: ctx.account.id, mode: "live" } }, observed(quote)) },
  });
  t.after(() => harness.close());
  const result = await harness.request("/launchpad/projects/" + projectId + "/quote?mode=paper");
  assert.equal(result.status, 404);
  assert.equal(result.body.mode, "paper");
  assert.equal(result.body.evidence, undefined);
});

test("rate-limit errors carry account mode without changing the legacy budget", async t => {
  const harness = await startLaunchpad();
  t.after(() => harness.close());
  const path = "/launchpad/projects/" + projectId + "/consent?mode=paper";
  for (let i = 0; i < 20; i++) {
    const response = await harness.request(path, { method: "POST", key: "synthetic-limit-" + i, body: {} });
    assert.equal(response.status, 501);
    assert.equal(response.headers.get("ratelimit-limit"), "20");
  }
  const limited = await harness.request(path, { method: "POST", key: "synthetic-limit-last", body: {} });
  assert.equal(limited.status, 429);
  assert.equal(limited.body.mode, "paper");
  assert.equal(limited.body.error?.code, "rate_limited");
  assert.equal(limited.headers.get("ratelimit-remaining"), "0");
  const health = await fetch(harness.base + "/health");
  assert.equal(health.status, 200);
  // AUD-026 uses the advertised /health route window (600), independent of launchpad.
  assert.equal(health.headers.get("ratelimit-remaining"), "599");
});
