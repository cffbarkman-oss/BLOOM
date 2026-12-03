import assert from "node:assert/strict";
import { test } from "node:test";
import { credential, draftInput, startLaunchpad, projectId } from "./fixtures/launchpad.synthetic.js";

test("reject private-key, seed-phrase and signed-transaction fields recursively before draft writes", async t => {
  const harness = await startLaunchpad();
  t.after(() => harness.close());
  for (const fields of [
    { privateKey: "synthetic-rejected-marker" },
    { metadata: { "seed_phrase": "synthetic-rejected-marker" } },
    { nested: [{ "signed-transaction": "synthetic-rejected-marker" }] },
  ]) {
    const result = await harness.request("/launchpad/projects?mode=paper", {
      method: "POST", key: "synthetic-request-key", body: { ...draftInput, ...fields },
    });
    assert.equal(result.status, 400);
    assert.equal(result.body.error?.code, "secret-fields-forbidden");
    assert.equal(result.body.mode, "paper");
    assert.ok(!JSON.stringify(result.body).includes("synthetic-rejected-marker"));
    assert.equal(harness.counters.createDraft, 0);
  }
  // Rejections neither reserve the idempotency key nor create a draft.
  const result = await harness.request("/launchpad/projects?mode=paper", {
    method: "POST", key: "synthetic-request-key", body: draftInput,
  });
  assert.equal(result.status, 201);
  assert.equal(harness.counters.createDraft, 1);
});

test("frontier routes reject nested secret-shaped fields rather than acknowledging a pending effect", async t => {
  const harness = await startLaunchpad();
  t.after(() => harness.close());
  for (const [endpoint, body] of [
    ["consent", { requests: [{ Private_Key: "synthetic-secret-shaped-marker" }] }],
    ["claims", { payload: { signedTransaction: "synthetic-secret-shaped-marker" } }],
  ] as const) {
    const result = await harness.request("/launchpad/projects/" + projectId + "/" + endpoint + "?mode=paper", {
      method: "POST", key: "synthetic-key-" + endpoint, body,
    });
    assert.equal(result.status, 400);
    assert.equal(result.body.error?.code, "secret-fields-forbidden");
    assert.ok(!JSON.stringify(result.body).includes("synthetic-secret-shaped-marker"));
  }
  assert.ok(Object.values(harness.counters).every(count => count === 0));
});

test("overwritten duplicate JSON fields do not conceal forbidden escaped property names", async t => {
  const harness = await startLaunchpad();
  t.after(() => harness.close());
  const response = await fetch(harness.base + "/launchpad/projects/" + projectId + "/consent?mode=paper", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Authorization": "Bearer " + credential,
      "Idempotency-Key": "synthetic-duplicate-key",
    },
    body: '{"metadata":{"private\\u004bey":"synthetic-overwritten-marker"},"metadata":{}}',
  });
  assert.equal(response.status, 400);
  const body = await response.json() as { error: { code: string } };
  assert.equal(body.error.code, "secret-fields-forbidden");
  assert.ok(!JSON.stringify(body).includes("synthetic-overwritten-marker"));
  assert.ok(Object.values(harness.counters).every(count => count === 0));
});
