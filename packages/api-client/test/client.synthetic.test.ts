import assert from "node:assert/strict";
import { test } from "node:test";
import { ApiClientError, BarkApiClient, schemaProblems, type FrontierPending, type Inputs } from "../src/index.js";

const fixture = { synthetic: true, origin: "http://synthetic.invalid" } as const;

test("standalone client exposes typed reads and drafts, denies financial operations without fetch", async () => {
  let calls = 0;
  const client = new BarkApiClient(fixture.origin, async () => { calls++; throw new Error("unexpected transport"); });
  const order: FrontierPending = await client.request("POST /orders", {});
  assert.equal(order.status, 501);
  assert.equal(order.error.code, "frontier-pending");
  for (const operation of ["POST /launchpad/projects/:projectId/consent", "POST /launchpad/projects/:projectId/claims"] as const) {
    const denial: FrontierPending = await client.request(operation, { params: { projectId: "synthetic-project" }, query: { mode: "paper" } });
    assert.equal(denial.status, 501);
    assert.equal(denial.error.code, "frontier-pending");
  }
  assert.equal(calls, 0);
  // Compile-time assertions, never executed. No signing material or write API is accepted.
  if (false) {
    // @ts-expect-error social authoring is not a read or draft route
    await client.request("POST /social/posts", {});
    // @ts-expect-error financial methods accept no body
    await client.request("POST /orders", { body: {} });
    // @ts-expect-error transport credentials are not method parameters
    await client.request("GET /health", { key: "synthetic-placeholder" });
    // @ts-expect-error a numeric base-unit amount loses precision
    await client.request("POST /launchpad/projects", { query: { mode: "paper" }, idempotencyKey: "synthetic", body: { identity: { name: "x", symbol: "x", description: "" }, chain: "localnet", path: "curve", templateVersion: "synthetic", fixedSupply: { units: 3, decimals: 9 } } });
  }
});

test("closed runtime inputs reject unknown and nested forbidden fields before transport", async () => {
  let requests = 0;
  const client = new BarkApiClient(fixture.origin, async () => { requests++; return new Response(); });
  const draft: Inputs["POST /launchpad/projects"] = {
    query: { mode: "paper" }, idempotencyKey: "synthetic-draft", body: {
      identity: { name: "Synthetic", symbol: "SYN", description: "Synthetic fixture" },
      chain: "localnet", templateVersion: "synthetic-template", path: "curve", fixedSupply: { units: "9007199254740993123", decimals: 9 },
    },
  };
  for (const field of ["privateKey", "seedPhrase", "signedTransaction", "key"]) {
    const input = { ...draft, body: { ...draft.body, identity: { ...draft.body.identity, [field]: "synthetic-placeholder" } } };
    await assert.rejects(client.request("POST /launchpad/projects", input), /invalid client input/);
  }
  await assert.rejects(client.request("POST /orders", { body: {} } as never), /invalid client input/);
  await assert.rejects(client.request("POST /social/profile" as never, {} as never), /operation is not available/);
  await assert.rejects(client.request("GET /tokens/:mint", { params: { mint: ".." } }), /invalid path parameter/);
  await assert.rejects(client.request("POST /launchpad/projects", { ...draft, idempotencyKey: "synthetic,duplicate" }), /invalid client input/);
  assert.equal(requests, 0);
});

test("client distinguishes typed API errors from invalid wire responses and transport errors", async () => {
  const errorClient = new BarkApiClient(fixture.origin, async () => new Response(JSON.stringify({
    error: { code: "not_found", message: "record not found", requestId: "synthetic-id" },
  }), { status: 404, headers: { "content-type": "application/json" } }));
  await assert.rejects(errorClient.request("GET /tokens/:mint", { params: { mint: "synthetic-missing" } }),
    (error: unknown) => error instanceof ApiClientError && error.status === 404 && error.code === "not_found" && error.requestId === "synthetic-id");
  const malformed = new BarkApiClient(fixture.origin, async () => new Response("{}", { status: 200,
    headers: { "content-type": "application/json", "cache-control": "no-store" } }));
  await assert.rejects(malformed.request("GET /health", {}), (error: unknown) =>
    error instanceof ApiClientError && error.code === "invalid-response" && error.status === 200);
  const offline = new BarkApiClient(fixture.origin, async () => { throw new Error("synthetic transport details"); });
  await assert.rejects(offline.request("GET /health", {}), (error: unknown) =>
    error instanceof ApiClientError && error.code === "transport-failure" && !error.message.includes("details"));
});

test("JSON schema validator rejects missing shape, numeric amounts, malformed absence and unsupported keywords", () => {
  const decimal = { type: "string", pattern: "^[0-9]+$" };
  assert.deepEqual(schemaProblems(decimal, "9007199254740993123", {}), []);
  assert.notEqual(schemaProblems(decimal, 9007199254740992, {}).length, 0);
  const schema = { type: "object", required: ["state", "value"], additionalProperties: false,
    properties: { state: { const: "unknown" }, value: { type: "null" } } };
  assert.deepEqual(schemaProblems(schema, { state: "unknown", value: null }, {}), []);
  for (const value of [{ state: "unknown" }, { state: "unknown", value: 0 }, { state: "unknown", value: null, extra: false }]) {
    assert.notEqual(schemaProblems(schema, value, {}).length, 0);
  }
  assert.notEqual(schemaProblems({ type: "string", unsupported: true } as never, "x", {}).length, 0);
});

test.todo("FRONTIER-WORK F3: quote-specific consent remains unavailable to the client");
test.todo("FRONTIER-WORK F5: authoritative claims remain unavailable to the client");
test.todo("FRONTIER-WORK F9: independent wallet authority remains out of the client");

test("room eligibility response preserves explicit unknown denial", async () => {
  const denied = { eligible: false, reason: "eligibility-unknown" } as const;
  const client = new BarkApiClient(fixture.origin, async () => new Response(JSON.stringify(denied), {
    status: 200, headers: { "content-type": "application/json", "cache-control": "no-store" },
  }));
  assert.deepEqual(await client.request("GET /social/rooms/:roomId/eligibility", {
    params: { roomId: "synthetic-room" },
  }), denied);
});

test("social labels are report metadata, not reporter disclosures", async () => {
  const profile = {
    id: "synthetic-owner", handle: "synthetic", displayName: "Synthetic profile",
    bio: [], links: [], privacy: { visibility: "public" }, wallets: [],
    moderationLabels: [{ ground: "scam-report", status: "reported-not-verified" }],
  } as const;
  let body: unknown = profile;
  const client = new BarkApiClient(fixture.origin, async () => new Response(JSON.stringify(body), {
    status: 200, headers: { "content-type": "application/json", "cache-control": "no-store" },
  }));
  assert.deepEqual(await client.request("GET /social/profiles/:principalId", {
    params: { principalId: "synthetic-owner" },
  }), profile);
  body = { ...profile, moderationLabels: [{ ...profile.moderationLabels[0], reporterId: "synthetic-private" }] };
  await assert.rejects(client.request("GET /social/profiles/:principalId", {
    params: { principalId: "synthetic-owner" },
  }), (error: unknown) => error instanceof ApiClientError && error.code === "invalid-response");
});
