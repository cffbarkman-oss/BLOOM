import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { request as rawRequest, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import type { ApiError, LaunchpadScope } from "@bark/api";
import { hashKey, KeyStore, type ApiKey } from "@bark/auth";
import { FileEventStore } from "@bark/runner";
import {
  createServer, InMemoryIdempotencyStore, KeyIdentityProvider,
  type AccountContext, type KeyBinding, type LaunchpadPorts,
} from "../src/index.js";
import {
  account, allScopes, beneficiaryId, credential, draftInput, observed, projectId, scoped, startLaunchpad,
} from "./fixtures/launchpad.synthetic.js";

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

const now = 1_700_000_000;
const keyId = "synthetic-key-id";
const UPLOAD_KEY: ApiKey = { id: keyId, prefix: "bk_synthetic", hash: hashKey(credential), scopes: ["read"],
  label: "inert test fixture", createdAt: now, expiresAt: now + 60 };
const BOUND: KeyBinding = { account, beneficiaryId, scopes: allScopes };

/** The real server on a loopback socket. The test holds the second half of an upload back. */
async function uploadHost(t: TestContext, bound: KeyBinding = BOUND) {
  const dir = mkdtempSync(join(tmpdir(), "bark-launchpad-reverify-synthetic-"));
  const clock = { now };
  const keys = new KeyStore([UPLOAD_KEY]);
  const bindings = new Map<string, KeyBinding>([[keyId, bound]]);
  const identity = new KeyIdentityProvider(keys, bindings);
  const authenticate = t.mock.method(identity, "authenticate");
  const calls: string[] = [];
  const drafts: AccountContext[] = [];
  const port = (name: string) => () => { calls.push(name); return null; };
  const unknown = { status: "unknown" } as const;
  const ports: LaunchpadPorts = {
    createDraft(context, input) {
      calls.push("createDraft");
      drafts.push(context);
      return scoped(context, observed({
        id: projectId, chain: input.chain, templateVersion: input.templateVersion, identity: input.identity,
        path: { kind: "directPool" as const, quoteReference: unknown, poolId: unknown, lpControl: unknown },
        supply: { fixedSupply: { units: input.fixedSupply.units, asset: { kind: "projectToken" as const, projectId,
          chain: input.chain, decimals: input.fixedSupply.decimals } },
          team: { kind: "none" as const, allocationBps: 0 as const }, ecosystemBps: 0 as const },
      }));
    },
    readDraft: port("readDraft"), readQuote: port("readQuote"), readLifecycle: port("readLifecycle"),
    listDiscovery: port("listDiscovery"), readClaimStatus: port("readClaimStatus"), listReceipts: port("listReceipts"),
  };
  const memory = new InMemoryIdempotencyStore();
  let reservations = 0;
  const server = createServer({ store: new FileEventStore(join(dir, "events.synthetic.jsonl")), now: () => clock.now, keys,
    launchpad: { identity, ports, idempotency: {
      begin(...args) { reservations++; return memory.begin(...args); },
      complete(...args) { memory.complete(...args); },
    } } });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(async () => {
    server.closeAllConnections();
    await new Promise<void>(resolve => { server.close(() => resolve()); });
    rmSync(dir, { recursive: true, force: true });
  });

  /** Sends half the body, runs `between` once the handler has read that half, then sends the rest. */
  async function upload(write: LaunchpadWrite, key: string, between: () => void, body = JSON.stringify(write.body)) {
    const half = Math.ceil(body.length / 2);
    const request = rawRequest({ host: "127.0.0.1", port: (server.address() as AddressInfo).port, agent: false,
      method: "POST", path: write.path + "?mode=" + bound.account.mode, headers: { authorization: "Bearer " + credential,
        "idempotency-key": key, "content-type": "application/json", "content-length": body.length } });
    const answered = once(request, "response") as Promise<[IncomingMessage]>;
    const received = once(server, "request") as Promise<[IncomingMessage]>;
    const before = authenticate.mock.callCount();
    request.write(body.slice(0, half));
    const [incoming] = await received;
    while (!incoming.readableDidRead) await new Promise(resolve => { setImmediate(resolve); });
    // Both were good when the request started. The handler now waits for the rest.
    assert.equal(incoming.complete, false);
    assert.equal(authenticate.mock.callCount(), before + 1);
    assert.equal(authenticate.mock.calls.at(-1)?.result?.principalId, keyId);
    between();
    request.end(body.slice(half));
    const [response] = await answered;
    let text = "";
    for await (const chunk of response.setEncoding("utf8")) text += chunk;
    return { status: response.statusCode, headers: response.headers,
      body: JSON.parse(text) as Partial<ApiError> & { mode?: string; evidence?: { state: string } } };
  }
  return { clock, keys, bindings, authenticate, calls, drafts, upload, reservations: () => reservations };
}

interface LaunchpadWrite { readonly path: string; readonly scope: LaunchpadScope; readonly body: unknown; readonly status: number }
const DRAFT: LaunchpadWrite = { path: "/launchpad/projects", scope: "launchpad:draft", status: 201,
  body: { ...draftInput, path: "directPool" } };
const WRITES: readonly LaunchpadWrite[] = [DRAFT,
  { path: "/launchpad/projects/" + projectId + "/consent", scope: "launchpad:consent", status: 501, body: { quoteId: "synthetic-quote" } },
  { path: "/launchpad/projects/" + projectId + "/claims", scope: "launchpad:claim", status: 501,
    body: { beneficiaryInstructionId: "synthetic-ref" } },
];
type UploadHost = Awaited<ReturnType<typeof uploadHost>>;

/** Every way the key can stop speaking for the same account and scope while the body arrives. */
const LOST_GRANTS: readonly (readonly [string, number, (host: UploadHost, write: LaunchpadWrite) => void])[] = [
  ["revoked", 401, ({ keys }) => { assert.equal(keys.revoke(keyId), true); }],
  ["expired", 401, ({ clock }) => { clock.now = now + 60; }],
  ["issued again to another principal", 401, ({ keys, bindings }) => {
    keys.revoke(keyId);
    keys.add({ ...UPLOAD_KEY, id: "synthetic-other-key-id" });
    bindings.set("synthetic-other-key-id", BOUND);
  }],
  ["left without a binding", 401, ({ bindings }) => { assert.equal(bindings.delete(keyId), true); }],
  ["bound to another account", 401, ({ bindings }) => {
    bindings.set(keyId, { ...BOUND, account: { mode: "paper", id: "synthetic-other-account" } });
  }],
  ["bound to the same account id in another mode", 401, ({ bindings }) => {
    bindings.set(keyId, { ...BOUND, account: { mode: "demo", id: account.id } });
  }],
  ["bound to another beneficiary", 401, ({ bindings }) => {
    bindings.set(keyId, { ...BOUND, beneficiaryId: "synthetic-other-beneficiary" });
  }],
  // Another account is the stronger refusal, so it wins over the missing scope.
  ["bound to another account without the scope", 401, ({ bindings }) => {
    bindings.set(keyId, { ...BOUND, account: { mode: "paper", id: "synthetic-other-account" }, scopes: [] });
  }],
  ["left without the scope of this write", 403, ({ bindings }, { scope }) => {
    bindings.set(keyId, { ...BOUND, scopes: allScopes.filter(granted => granted !== scope) });
  }],
];

test("a launchpad key lost after half the body reaches no port and no reservation", { timeout: 60_000 }, async t => {
  for (const write of WRITES) for (const [loss, status, lose] of LOST_GRANTS)
    await t.test(write.scope + " with a key " + loss, async t => {
      const host = await uploadHost(t);
      const refused = await host.upload(write, "synthetic-half-body", () => lose(host, write));
      assert.equal(refused.status, status);
      assert.equal(refused.body.error?.code, "unauthorized");
      // A refused binding shows no account mode. A missing scope still belongs to the same account.
      assert.deepEqual(Object.keys(refused.body), status === 401 ? ["error"] : ["mode", "error"]);
      assert.equal(refused.body.mode, status === 401 ? undefined : "paper");
      assert.equal(refused.headers["cache-control"], "no-store");
      assert.equal(refused.headers["www-authenticate"], status === 401 ? "Bearer" : undefined);
      assert.deepEqual(host.calls, []);
      assert.equal(host.reservations(), 0);
      assert.equal(host.authenticate.mock.callCount(), 2);
    });
});

test("an event binding moved to another event mid-body creates no draft", { timeout: 60_000 }, async t => {
  const bound = (eventId: string): KeyBinding => ({ ...BOUND, account: { mode: "event", id: account.id, eventId } });
  const host = await uploadHost(t, bound("synthetic-event-1"));
  const refused = await host.upload(DRAFT, "synthetic-event-upload", () => { host.bindings.set(keyId, bound("synthetic-event-2")); });
  assert.equal(refused.status, 401);
  assert.deepEqual(host.calls, []);
  assert.equal(host.reservations(), 0);
  host.bindings.set(keyId, bound("synthetic-event-1"));
  const created = await host.upload(DRAFT, "synthetic-event-upload", () => {});
  assert.equal(created.status, 201);
  assert.equal(created.body.mode, "event");
  assert.deepEqual(host.drafts, [{ account: bound("synthetic-event-1").account, beneficiaryId }]);
});

test("the second key check comes before body checks and stored receipts", { timeout: 60_000 }, async t => {
  const host = await uploadHost(t);
  const revoke = () => { assert.equal(host.keys.revoke(keyId), true); };
  const first = await host.upload(DRAFT, "synthetic-receipt", () => {});
  assert.equal(first.status, 201);
  const replay = await host.upload(DRAFT, "synthetic-receipt", revoke);
  assert.equal(replay.status, 401);
  assert.deepEqual(Object.keys(replay.body), ["error"]);
  host.keys.add(UPLOAD_KEY);
  const invalid = await host.upload(DRAFT, "synthetic-invalid", revoke, '{"synthetic":true}');
  assert.equal(invalid.status, 401);
  assert.equal(host.reservations(), 1);
  // A refusal leaves nothing uncertain behind: the same key still replays the one recorded result.
  host.keys.add(UPLOAD_KEY);
  const again = await host.upload(DRAFT, "synthetic-receipt", () => {});
  assert.equal(again.status, 201);
  assert.deepEqual(again.body, first.body);
  assert.deepEqual(host.calls, ["createDraft"]);
});

test("a launchpad key that is still valid after a slow body completes every write", { timeout: 60_000 }, async t => {
  for (const write of WRITES) {
    const host = await uploadHost(t);
    const done = await host.upload(write, "synthetic-slow-body", () => {
      // One second before expiry, and only the scope of this write is left.
      host.clock.now = now + 59;
      host.bindings.set(keyId, { ...BOUND, scopes: [write.scope] });
    });
    assert.equal(done.status, write.status);
    assert.equal(done.body.mode, "paper");
    assert.equal(done.body.error?.code, write === DRAFT ? undefined : "frontier-pending");
    assert.equal(done.body.evidence?.state, write === DRAFT ? "observed" : undefined);
    assert.deepEqual(host.calls, write === DRAFT ? ["createDraft"] : []);
    assert.deepEqual(host.drafts, write === DRAFT ? [{ account, beneficiaryId }] : []);
    assert.equal(host.reservations(), 1);
    assert.deepEqual(host.authenticate.mock.calls.map(call => call.arguments[1]), [now, now + 59]);
  }
});
