import assert from "node:assert/strict";
import type { IncomingMessage } from "node:http";
import { Readable } from "node:stream";
import { test } from "node:test";
import fc from "fast-check";
import {
  LAUNCHPAD_MODES, LAUNCHPAD_ROUTES, WIRE_ROUTES, WIRE_SCHEMAS, encodeCursor, matchRoute,
  type ApiError, type LaunchpadMode, type LaunchpadScope, type Method,
} from "@bark/api";
import { hashKey, KeyStore } from "@bark/auth";
import type { AccountReference, Evidence } from "@bark/project";
import type { DiscoveryQuery } from "@bark/projection";
import { localizeStoredError } from "../src/localized-error.js";
import { createRateLimiter } from "../src/rate-limit.js";
import { readBody } from "../src/routes/launchpad/body.js";
import { parseDraftInput } from "../src/routes/launchpad/draft.js";
import { frontierPending, validateFrontierBody } from "../src/routes/launchpad/frontier.js";
import { createLaunchpadHandler, type LaunchpadOptions } from "../src/routes/launchpad/http.js";
import { InMemoryIdempotencyStore, fingerprint, namespace } from "../src/routes/launchpad/idempotency.js";
import { KeyIdentityProvider, type LaunchpadIdentity } from "../src/routes/launchpad/identity.js";
import type { AccountContext, DraftInput, DraftRecord, LaunchpadPorts, LaunchpadResult } from "../src/routes/launchpad/ports.js";
import { LaunchpadInputError } from "../src/routes/launchpad/ports.js";
import { readLaunchpad } from "../src/routes/launchpad/read.js";
import { safeView } from "../src/routes/launchpad/view.js";
import { readEmbed, readWatchlist, type R2EmbedPorts, type R2WatchlistPorts } from "../src/routes/r2/conditional.js";
import { allScopes, beneficiaryId, credential, draftInput, observed, projectId, scoped } from "./fixtures/launchpad.synthetic.js";

// All fixtures are generated local test data. No listener or provider transport is used.
const localAccount = (mode: LaunchpadMode): AccountReference => mode === "event"
  ? { mode, id: "synthetic-account", eventId: "synthetic-event" } : { mode, id: "synthetic-account" };
const context = (mode: LaunchpadMode): AccountContext => ({ account: localAccount(mode), beneficiaryId });
const now = 1_700_000_000;
const unknown = { status: "unknown" } as const;
const unavailable = { status: "unavailable", reason: "synthetic fixture has no observation" } as const;
const safeText = fc.string({ unit: fc.constantFrom("a", "Z", "3", "é", "界", "Å", "🙂"), minLength: 1, maxLength: 24 });
const options = (seed: number) => ({ seed, numRuns: 250 });

function message(chunks: readonly Buffer[] = [], headers: Record<string, string> = {}): IncomingMessage {
  // The handler only requires a readable byte stream and already-parsed HTTP headers.
  return Object.assign(Readable.from(chunks), {
    headers, headersDistinct: Object.fromEntries(Object.entries(headers).map(([key, value]) => [key, [value]])),
  }) as unknown as IncomingMessage;
}

const requestBody = (body: unknown) => Buffer.from(JSON.stringify(body));
function record(input: DraftInput): DraftRecord {
  const common = { quoteReference: unknown, poolId: unknown, lpControl: unknown };
  return {
    id: projectId, chain: input.chain, templateVersion: input.templateVersion, identity: input.identity,
    path: input.path === "curve" ? { kind: "curve", ...common, curveStateReference: unknown, migrationTime: unknown }
      : { kind: "directPool", ...common },
    supply: {
      fixedSupply: { units: input.fixedSupply.units, asset: {
        kind: "projectToken", projectId, chain: input.chain, decimals: input.fixedSupply.decimals,
      } },
      team: { kind: "none", allocationBps: 0 }, ecosystemBps: 0,
    },
  };
}

function mockPorts(calls: string[]): LaunchpadPorts {
  return {
    createDraft(ctx, input) { calls.push("createDraft"); return scoped(ctx, observed(record(input))); },
    readDraft(ctx) { calls.push("readDraft"); return scoped(ctx, unknown); },
    readQuote(ctx) { calls.push("readQuote"); return scoped(ctx, unknown); },
    readLifecycle(ctx) { calls.push("readLifecycle"); return scoped(ctx, unknown); },
    readClaimStatus(ctx) { calls.push("readClaimStatus"); return scoped(ctx, unknown); },
    listDiscovery(ctx) { calls.push("listDiscovery"); return scoped(ctx, unknown); },
    listReceipts(ctx) { calls.push("listReceipts"); return scoped(ctx, unknown); },
  };
}

const projectPath = "/launchpad/projects/:projectId";
const consentPath = projectPath + "/consent";
const claimPath = projectPath + "/claims";

interface ContractRow {
  method: Method;
  path: string;
  scope: LaunchpadScope;
  status: 200 | 201 | 501;
  port?: keyof LaunchpadPorts;
  body?: unknown;
}
const routeMatrix: readonly ContractRow[] = [
  { method: "POST", path: "/launchpad/projects", scope: "launchpad:draft", status: 201, port: "createDraft", body: draftInput },
  { method: "GET", path: projectPath, scope: "launchpad:read", status: 200, port: "readDraft" },
  { method: "GET", path: projectPath + "/quote", scope: "launchpad:read", status: 200, port: "readQuote" },
  { method: "GET", path: projectPath + "/lifecycle", scope: "launchpad:read", status: 200, port: "readLifecycle" },
  { method: "GET", path: "/launchpad/discovery", scope: "launchpad:read", status: 200, port: "listDiscovery" },
  { method: "GET", path: projectPath + "/claim-status", scope: "launchpad:read", status: 200, port: "readClaimStatus" },
  { method: "GET", path: projectPath + "/receipts", scope: "launchpad:read", status: 200, port: "listReceipts" },
  { method: "POST", path: consentPath, scope: "launchpad:consent", status: 501, body: { quoteId: "synthetic-quote" } },
  { method: "POST", path: claimPath, scope: "launchpad:claim", status: 501, body: { beneficiaryInstructionId: "synthetic-ref" } },
];
const keyId = "synthetic-key-id";

function fixtureKeys(expiresAt: number | null = null): KeyStore {
  return new KeyStore([{
    id: keyId, prefix: "bk_synthetic", hash: hashKey(credential), scopes: ["read", "trade", "admin"],
    label: "synthetic identity", createdAt: now - 10, expiresAt,
  }]);
}

test("launchpad grant matrix: all routes, subsets and account modes", async () => {
  assert.deepEqual(LAUNCHPAD_ROUTES.map(({ method, path }) => [method, path]).sort(),
    routeMatrix.map(({ method, path }) => [method, path]).sort());
  assert.deepEqual([...allScopes].sort(), [...new Set(routeMatrix.map(row => row.scope))].sort());
  const subsets = Array.from({ length: 1 << allScopes.length }, (_, bits) =>
    allScopes.filter((_, index) => (bits & (1 << index)) !== 0));
  const keys = fixtureKeys();
  for (const mode of LAUNCHPAD_MODES) {
    for (const row of routeMatrix) {
      const url = new URL(row.path.replace(":projectId", projectId), "http://synthetic.invalid");
      url.searchParams.set("mode", mode);
      if (row.path === "/launchpad/discovery") url.searchParams.set("commitment", "confirmed");
      const match = matchRoute(row.method, url.pathname);
      assert.ok(match);
      assert.equal(match.route.path, row.path);
      // Each independent admission case has fresh local state and no effects.
      for (const grants of [...subsets, null]) {
        const calls: string[] = [];
        const identity = new KeyIdentityProvider(keys, grants === null ? new Map()
          : new Map([[keyId, { ...context(mode), scopes: grants }]]));
        const handle = createLaunchpadHandler({ identity, ports: mockPorts(calls), idempotency: new InMemoryIdempotencyStore() },
          createRateLimiter(now).consumeRoute, () => now);
        const req = message(row.body === undefined ? [] : [requestBody(row.body)], {
          authorization: "Bearer " + credential,
          ...(row.method === "POST" ? { "idempotency-key": "synthetic-admission-test" } : {}),
        });
        const result = await handle(req, url, match, now, "synthetic-request-id");
        const allowed = grants?.includes(row.scope) === true;
        const status = grants === null ? 401 : allowed ? row.status : 403;
        const label = JSON.stringify([mode, row.method, row.path, grants]);
        assert.equal(result.status, status, label);
        assert.deepEqual(calls, allowed && row.port !== undefined ? [row.port] : [], label);
        const body = result.body as Partial<ApiError> & { mode?: string };
        assert.equal(body.mode, grants === null ? undefined : mode, label);
        assert.equal(result.headers["cache-control"], "no-store", label);
        if (status === 501) assert.equal(body.error?.code, "frontier-pending", label);
        if (status === 401 || status === 403) assert.equal(body.error?.code, "unauthorized", label);
      }
    }
  }
});

/** Starts one draft upload. The handler runs up to the body read before `between` changes the host. */
function draftUpload(authenticate: (at: number) => LaunchpadIdentity | null, clock: () => number,
  mode: LaunchpadMode = "paper", duringDraft: () => void = () => {}) {
  const calls: string[] = [];
  const ports = mockPorts(calls);
  const memory = new InMemoryIdempotencyStore();
  const checks: number[] = [];
  const options: LaunchpadOptions = {
    identity: { authenticate(_authorization, at) { checks.push(at); return authenticate(at); } },
    ports: { ...ports, createDraft(ctx, input) { duringDraft(); return ports.createDraft(ctx, input); } },
    idempotency: {
      begin(...args) { calls.push("begin"); return memory.begin(...args); },
      complete(...args) { memory.complete(...args); },
    },
  };
  const handle = createLaunchpadHandler(options, createRateLimiter(now).consumeRoute, clock);
  const url = new URL("http://synthetic.invalid/launchpad/projects?mode=" + mode);
  const match = matchRoute("POST", url.pathname);
  assert.ok(match);
  const send = async (between: () => void) => {
    const pending = handle(message([requestBody(draftInput)], { authorization: "Bearer " + credential,
      "idempotency-key": "synthetic-reverify" }), url, match, now, "synthetic-request-id");
    assert.deepEqual(checks, [now], "the first check runs before the body is read");
    between();
    const { status, body } = await pending;
    return { status, body: body as Partial<ApiError> & { mode?: string } };
  };
  return { calls, checks, send };
}
type LiveIdentity = { principalId: string; account: { mode: string; id: string; eventId?: string }; beneficiaryId: string; scopes: string[] };
/** A record that the host keeps and edits in place, which the type of the provider does not rule out. */
const liveIdentity = (mode: LaunchpadMode): LiveIdentity =>
  ({ principalId: keyId, account: { ...localAccount(mode) }, beneficiaryId, scopes: [...allScopes] });

test("the key check after the body needs a readable clock and never goes back", async () => {
  const grant = liveIdentity("paper") as LaunchpadIdentity;
  // This provider accepts any time, so the handler itself must refuse an unreadable clock.
  for (const unreadable of [Number.NaN, Number.POSITIVE_INFINITY, now + 0.5, undefined as unknown as number]) {
    const upload = draftUpload(() => grant, () => unreadable);
    const refused = await upload.send(() => {});
    assert.equal(refused.status, 401, String(unreadable));
    assert.deepEqual(Object.keys(refused.body), ["error"]);
    assert.deepEqual(upload.calls, []);
    assert.deepEqual(upload.checks, [now]);
  }
  const broken = draftUpload(() => grant, () => { throw new Error("synthetic clock failure"); });
  const failed = await broken.send(() => {});
  assert.equal(failed.status, 500);
  assert.ok(!JSON.stringify(failed.body).includes("clock"));
  assert.deepEqual(broken.calls, []);
  // A host clock that was set back is held at the request start.
  for (const [clock, checkedAt] of [[now - 3600, now], [now, now], [now + 1, now + 1]] as const) {
    const upload = draftUpload(() => grant, () => clock);
    assert.equal((await upload.send(() => {})).status, 201);
    assert.deepEqual(upload.checks, [now, checkedAt]);
    assert.deepEqual(upload.calls, ["begin", "createDraft"]);
  }
});

test("a host record edited in place mid-body is compared with the first binding", async () => {
  const edits: readonly (readonly [string, number, (live: LiveIdentity) => void])[] = [
    ["principal", 401, live => { live.principalId = "synthetic-other-key-id"; }],
    ["account id", 401, live => { live.account.id = "synthetic-other-account"; }],
    ["account mode", 401, live => { live.account.mode = "demo"; }],
    ["account", 401, live => { live.account = undefined as unknown as LiveIdentity["account"]; }],
    ["beneficiary", 401, live => { live.beneficiaryId = "synthetic-other-beneficiary"; }],
    ["scopes", 403, live => { live.scopes = ["launchpad:read", "launchpad:consent", "launchpad:claim"]; }],
    ["nothing", 201, () => {}],
  ];
  for (const [name, status, edit] of edits) {
    const live = liveIdentity("event");
    const upload = draftUpload(() => live as LaunchpadIdentity, () => now, "event");
    const result = await upload.send(() => edit(live));
    assert.equal(result.status, status, name);
    assert.deepEqual(upload.calls, status === 201 ? ["begin", "createDraft"] : [], name);
  }
  const live = liveIdentity("event");
  const moved = draftUpload(() => live as LaunchpadIdentity, () => now, "event");
  assert.equal((await moved.send(() => { live.account.eventId = "synthetic-other-event"; })).status, 401);
  assert.deepEqual(moved.calls, []);
  // Once the draft has started, its result belongs to the account that was checked.
  const late = liveIdentity("paper");
  const started = draftUpload(() => late as LaunchpadIdentity, () => now, "paper", () => { late.account.id = "synthetic-other-account"; });
  const done = await started.send(() => {});
  assert.equal(done.status, 201);
  assert.equal(done.body.mode, "paper");
});

test("an identity provider that fails after the body leaves no draft and no reservation", async () => {
  const grant = liveIdentity("paper") as LaunchpadIdentity;
  for (const [answer, status] of [
    [() => null, 401], [() => undefined as unknown as null, 401],
    [() => { throw new Error("synthetic provider diagnostic"); }, 500],
  ] as const) {
    let answers = 0;
    const upload = draftUpload(() => answers++ === 0 ? grant : answer(), () => now);
    const result = await upload.send(() => {});
    assert.equal(result.status, status);
    assert.ok(!JSON.stringify(result.body).includes("diagnostic"));
    assert.deepEqual(upload.calls, []);
    assert.equal(answers, 2);
  }
});

test("seeded local draft decoding preserves metadata and detaches exact base-unit configuration", () => {
  fc.assert(fc.property(safeText, safeText, safeText, safeText, fc.constantFrom("curve", "directPool"),
    fc.bigInt({ min: 1n, max: 2n ** 128n }), fc.nat({ max: 30 }),
    (name, symbol, description, templateVersion, path, units, decimals) => {
      const body = { identity: { name, symbol, description }, chain: "localnet", templateVersion,
        path, fixedSupply: { units: units.toString(), decimals } };
      const result = parseDraftInput(body);
      assert.deepEqual(result, { ...body, fixedSupply: { units, decimals } });
      body.identity.name += " edited";
      body.fixedSupply.units = "1";
      assert.equal(result.identity.name, name);
      assert.equal(result.fixedSupply.units, units);
    }), options(490701));
});

test("seeded draft decoder rejects wrong closed shapes, enum values and non-integer configuration", () => {
  const malformed = [
    null, [], 3, { ...draftInput, identity: null }, { ...draftInput, identity: { ...draftInput.identity, name: "" } },
    { ...draftInput, identity: { ...draftInput.identity, extra: true } },
    { ...draftInput, path: "curvе" }, // Cyrillic e is not the ASCII enum.
    { ...draftInput, fixedSupply: { units: 10, decimals: 6 } },
    { ...draftInput, fixedSupply: { units: "0", decimals: 6 } },
    { ...draftInput, fixedSupply: { units: "1.0", decimals: 6 } },
    { ...draftInput, fixedSupply: { units: "01", decimals: 6 } },
    { ...draftInput, fixedSupply: { units: "1", decimals: -0 } },
    { ...draftInput, fixedSupply: { units: "1", decimals: Number.MAX_SAFE_INTEGER + 1 } },
  ];
  for (const body of malformed) assert.throws(() => parseDraftInput(body), LaunchpadInputError);
  fc.assert(fc.property(safeText, fc.integer({ min: -100, max: -1 }), (name, decimals) => {
    assert.throws(() => parseDraftInput({ ...draftInput, identity: { ...draftInput.identity, name },
      fixedSupply: { units: "1", decimals } }), LaunchpadInputError);
  }), options(490702));
});

test("seeded byte-stream JSON decoder preserves valid Unicode across arbitrary chunk boundaries", async () => {
  await fc.assert(fc.asyncProperty(fc.array(safeText, { maxLength: 12 }), fc.nat(), async (values, splitAt) => {
    const body = { synthetic: true, values };
    const bytes = requestBody(body);
    const cut = splitAt % (bytes.length + 1);
    assert.deepEqual(await readBody(message([bytes.subarray(0, cut), bytes.subarray(cut)])),
      { body, hasBody: true });
  }), options(490703));
});

test("bounded JSON transport distinguishes empty, malformed, oversized and invalid UTF-8 streams", async () => {
  assert.deepEqual(await readBody(message()), { body: {}, hasBody: false });
  const limit = 64 * 1024;
  const exact = '"' + "a".repeat(limit - 2) + '"';
  assert.deepEqual(await readBody(message([Buffer.from(exact)])), { body: exact.slice(1, -1), hasBody: true });
  for (const bytes of [Buffer.from('{"synthetic":'), Buffer.from(' '),
    Buffer.from([0xc3, 0x28]), Buffer.from(exact + " ")]) {
    await assert.rejects(readBody(message([bytes])), { name: "LaunchpadInputError", code: "bad_request" });
  }
  await fc.assert(fc.asyncProperty(fc.array(safeText, { minLength: 1, maxLength: 8 }), async values => {
    const truncated = requestBody({ synthetic: true, values }).subarray(0, -1);
    await assert.rejects(readBody(message([truncated])), { name: "LaunchpadInputError", code: "bad_request" });
  }), options(490704));
});

test("bounded nested JSON metadata survives transport decoding", async () => {
  // Ordinary nested metadata wholly within the documented byte budget; this
  // checks the decoder's contract without exercising resource exhaustion.
  await fc.assert(fc.asyncProperty(safeText, fc.integer({ min: 1, max: 48 }), async (label, depth) => {
    let value: unknown = label;
    for (let level = 0; level < depth; level++) value = { values: [value] };
    const body = { synthetic: true, value };
    const bytes = requestBody(body);
    assert.ok(bytes.length < 64 * 1024);
    const decoded = await readBody(message([bytes]));
    assert.deepEqual(decoded, { body, hasBody: true });
  }), { seed: 5501, numRuns: 40 });
});

test("seeded frontier input validation accepts only optional opaque references and still denies every effect", () => {
  fc.assert(fc.property(safeText, fc.boolean(), (ref, withReference) => {
    for (const [path, field, decision] of [[consentPath, "quoteId", "F3"], [claimPath, "beneficiaryInstructionId", "F5"]] as const) {
      validateFrontierBody(path, withReference ? { [field]: ref } : {});
      const pending = frontierPending(path);
      assert.equal(pending.status, 501);
      assert.equal(pending.code, "frontier-pending");
      assert.ok(pending.message.includes(decision));
      assert.ok(pending.message.includes("F9"));
      assert.ok(pending.message.includes("financial effects are not implemented"));
      assert.ok(pending.message.includes("wallet authority is not implemented"));
      for (const body of [null, [], { [field]: " " }, { [field]: 0 }, { extra: ref }]) {
        assert.throws(() => validateFrontierBody(path, body), LaunchpadInputError);
      }
    }
  }), options(490705));
  assert.throws(() => validateFrontierBody(projectPath, {}), LaunchpadInputError);
});

test("seeded local reservation state machine never replaces completed results and isolates returned values", () => {
  const actions = fc.array(fc.record({
    action: fc.constantFrom("begin", "complete"), id: fc.nat({ max: 3 }), version: fc.nat({ max: 3 }), content: safeText,
  }), { minLength: 12, maxLength: 70 });
  fc.assert(fc.property(actions, steps => {
    const store = new InMemoryIdempotencyStore();
    const model = new Map<number, { version: number; content?: string }>();
    for (const step of steps) {
      const key = "synthetic-reservation-" + step.id;
      const hash = "synthetic-fingerprint-" + step.version;
      const entry = model.get(step.id);
      if (step.action === "begin") {
        const result = store.begin(key, hash);
        if (entry === undefined) {
          assert.deepEqual(result, { state: "started" });
          model.set(step.id, { version: step.version });
        } else if (entry.content === undefined) {
          assert.deepEqual(result, { state: "pending" });
        } else if (entry.version !== step.version) {
          assert.deepEqual(result, { state: "conflict" });
        } else {
          assert.deepEqual(result, { state: "completed", response: { status: 201, body: { synthetic: true, value: entry.content } } });
          assert.equal(result.state, "completed");
          if (result.state === "completed") (result.response.body as { value: string }).value = "local edit";
        }
      } else {
        const body = { synthetic: true, value: step.content };
        if (entry !== undefined && entry.version === step.version && entry.content === undefined) {
          store.complete(key, hash, { status: 201, body });
          entry.content = step.content;
          body.value = "local edit";
        } else {
          assert.throws(() => store.complete(key, hash, { status: 201, body }));
        }
      }
    }
    for (const [id, entry] of model) {
      const result = store.begin("synthetic-reservation-" + id, "synthetic-fingerprint-" + entry.version);
      if (entry.content === undefined) assert.deepEqual(result, { state: "pending" });
      else assert.deepEqual(result, { state: "completed", response: { status: 201, body: { synthetic: true, value: entry.content } } });
    }
  }), options(490706));
});

test("seeded request identity is canonical for object order and separated by route, record and account mode", () => {
  fc.assert(fc.property(safeText, safeText, (name, key) => {
    const left = { synthetic: true, data: { name, values: [name, key] } };
    const right = { data: { values: [name, key], name }, synthetic: true };
    const base = fingerprint(projectPath, projectId, left);
    assert.equal(fingerprint(projectPath, projectId, right), base);
    assert.notEqual(fingerprint(projectPath, projectId + "-other", left), base);
    assert.notEqual(fingerprint(consentPath, projectId, left), base);
    assert.notEqual(fingerprint(projectPath, projectId, { ...left, data: { ...left.data, values: [name, key, name] } }), base);
    const namespaces = [...LAUNCHPAD_MODES.map(mode => localAccount(mode)),
      { mode: "event", id: "synthetic-account", eventId: "synthetic-other-event" } as const,
      { mode: "paper", id: "synthetic-other-account" } as const].map(account => namespace(account, key));
    assert.equal(new Set(namespaces).size, namespaces.length);
    assert.notEqual(namespace(localAccount("paper"), key), namespace(localAccount("paper"), key + "-other"));
  }), options(490707));
});

test("seeded key identity lookup respects expiry and does not alias configured account bindings", () => {
  fc.assert(fc.property(fc.nat({ max: 10_000 }), fc.constantFrom(...LAUNCHPAD_MODES), (duration, mode) => {
    const expiresAt = now + duration + 1;
    const ctx = context(mode);
    const provider = new KeyIdentityProvider(fixtureKeys(expiresAt), new Map([[keyId, { ...ctx, scopes: ["launchpad:read"] }]]));
    const authorization = "Bearer " + credential;
    assert.equal(provider.authenticate(undefined, now), null);
    assert.equal(provider.authenticate(authorization, expiresAt), null);
    assert.equal(provider.authenticate(authorization, expiresAt + 1), null);
    const authenticated = provider.authenticate(authorization, expiresAt - 1);
    assert.deepEqual(authenticated, { ...ctx, principalId: keyId, scopes: ["launchpad:read"] });
    assert.ok(authenticated);
    (authenticated.account as { id: string }).id = "synthetic-local-edit";
    assert.deepEqual(provider.authenticate(authorization, now), { ...ctx, principalId: keyId, scopes: ["launchpad:read"] });
  }), options(490708));
});

test("seeded discovery and receipt query decoding preserves declared filters, limit and scoped cursors", async () => {
  const discoveryPath = "/launchpad/discovery";
  const receiptsPath = projectPath + "/receipts";
  await fc.assert(fc.asyncProperty(safeText, fc.nat({ max: 500 }), fc.constantFrom("confirmed", "finalized"),
    fc.constantFrom("new", "near-graduation", "graduated", "unknown"),
    fc.constantFrom("lastObservedActivity", "migrationTime", "stageObservedAt", "projectId"),
    fc.array(safeText, { minLength: 1, maxLength: 4 }),
    async (id, limit, commitment, group, sort, programIds) => {
      const calls: string[] = [];
      let selected: DiscoveryQuery | undefined;
      const ports: LaunchpadPorts = { ...mockPorts(calls), listDiscovery(ctx, query) {
        selected = query; calls.push("listDiscovery"); return scoped(ctx, unknown);
      } };
      const url = new URL(discoveryPath, "http://synthetic.invalid");
      for (const [key, value] of [["mode", "paper"], ["limit", String(limit)], ["cursor", encodeCursor(id, discoveryPath)],
        ["commitment", commitment], ["group", group], ["sort", sort], ["chain", "localnet"]] as const) url.searchParams.set(key, value);
      for (const programId of programIds) url.searchParams.append("programId", programId);
      const discovery = await readLaunchpad(ports, context("paper"), discoveryPath, {}, url);
      assert.equal(discovery.kind, "discovery");
      assert.deepEqual(selected, { limit: Math.min(200, Math.max(1, limit)), cursor: encodeCursor(id),
        commitment, groups: [group], sort, chain: "localnet", programIds });
      const receipts = new URL("http://synthetic.invalid/launchpad/projects/" + projectId + "/receipts");
      receipts.searchParams.set("mode", "paper");
      receipts.searchParams.set("limit", String(limit));
      receipts.searchParams.set("cursor", encodeCursor(id, receiptsPath));
      const result = await readLaunchpad(ports, context("paper"), receiptsPath, { projectId }, receipts);
      assert.equal(result.kind, "receipts");
      if (result.kind === "receipts") assert.deepEqual(result.page,
        { limit: Math.min(200, Math.max(1, limit)), cursor: encodeCursor(id) });
      assert.deepEqual(calls, ["listDiscovery", "listReceipts"]);
    }), options(490709));
});

test("read-query validation refuses unsupported filters, malformed limits and ambiguous parameters before the port", async () => {
  const calls: string[] = [];
  const ports = mockPorts(calls);
  const ctx = context("paper");
  for (const query of ["mode=paper", "mode=paper&commitment=processed", "mode=paper&commitment=confirmed&sort=unknown",
    "mode=paper&commitment=confirmed&group=other", "mode=paper&commitment=confirmed&chain=",
    "mode=paper&commitment=confirmed&programId=", "mode=paper&commitment=confirmed&limit=1.5",
    "mode=paper&commitment=confirmed&limit=9007199254740992", "mode=paper&commitment=confirmed&limit=1&limit=2",
    "mode=paper&commitment=confirmed&sort=projectId&sort=projectId", "mode=paper&commitment=confirmed&extra=1"]) {
    await assert.rejects(readLaunchpad(ports, ctx, "/launchpad/discovery", {},
      new URL("http://synthetic.invalid/launchpad/discovery?" + query)), LaunchpadInputError);
  }
  await assert.rejects(readLaunchpad(ports, ctx, projectPath, {}, new URL("http://synthetic.invalid/launchpad/projects")),
    LaunchpadInputError);
  await assert.rejects(readLaunchpad(ports, ctx, projectPath + "/unknown", { projectId },
    new URL("http://synthetic.invalid/launchpad/projects/" + projectId + "/unknown?mode=paper")), LaunchpadInputError);
  assert.deepEqual(calls, []);
});

test("seeded evidence view preserves absent observations consistently across all launchpad read result kinds", () => {
  fc.assert(fc.property(fc.constantFrom(...LAUNCHPAD_MODES), fc.constantFrom(unknown, unavailable), safeText, (mode, evidence, source) => {
    const ctx = { account: { ...localAccount(mode), id: source }, beneficiaryId };
    const missing: Evidence<never> = evidence;
    const result = scoped<never>(ctx, missing);
    const cases: readonly LaunchpadResult[] = [
      { kind: "draft", record: result }, { kind: "quote", record: result }, { kind: "lifecycle", record: result },
      { kind: "discovery", record: result }, { kind: "claimStatus", record: result },
      { kind: "receipts", record: result, page: { limit: 50 } },
    ];
    for (const item of cases) {
      assert.deepEqual(safeView(item, ctx, projectId), { synthetic: true,
        evidence: { state: missing.status, value: null, source: null, observedAt: null, coverage: "unknown" } });
    }
  }), options(490710));
});

const scan = (json: string) => readBody(message([Buffer.from(json)]));
// The message is fixed, so a refusal cannot echo any part of the request.
const refused = { name: "LaunchpadInputError", code: "secret-fields-forbidden", message: "forbidden request field" };
const marker = "synthetic-secret-marker";
const unicodeEscape = (text: string) => Array.from({ length: text.length },
  (_, index) => "\\u" + text.charCodeAt(index).toString(16).padStart(4, "0")).join("");

test("secret field scanner rejects disguised property names at every depth", async () => {
  // Raw JSON member names, so escapes reach the scanner exactly as written here.
  const names = [
    "seeds", "\uff53\uff45\uff45\uff44", "\u{1d42c}\u{1d41e}\u{1d41e}\u{1d41d}", "se\u0301ed", "s\u00e9ed",
    "\u0455\u0435\u0435\u0501", "\u0440rivate_key", "pr\u0131vate.key", "\u03a1RIVATE KEY", "mne\u200cmonic",
    "privKey", "priv-keys", "keypair", "Key Pair", "seed_words", "master-seed", "secretRecoveryPhrase",
    "recovery phrase", "wallet.seed", "rawTx", "raw_tx_base64", "signedRawTx", "serialized-tx",
    "signed_transaction", "signedTxn",
    // Accents and lookalikes must not hide a name that plain NFKC already refuses.
    "see\u00e9d", "se\u043eed", "private\u00e9key",
  ];
  const tokens = [
    '"\\u0073eed"', '"\\u0053EED\\u0053"', '"private\\u005fkey"', '"private\\/key"', '"seed\\u200bphrase"',
    '"' + unicodeEscape("\u0455\u0435\u0435\u0501") + '"', ...names.map(name => JSON.stringify(name)),
  ];
  const wrappers = [
    (key: string) => "{" + key + ':"' + marker + '"}',
    (key: string) => '{"metadata":[[{"deep":{' + key + ':"' + marker + '"}}]]}',
    // A later duplicate overwrites the object that carried the field.
    (key: string) => '{"metadata":{' + key + ':"' + marker + '"},"metadata":{}}',
    (key: string) => "{" + key + '\t\r\n :"' + marker + '",' + key + ":1}",
  ];
  for (const token of tokens) {
    for (const wrap of wrappers) await assert.rejects(scan(wrap(token)), refused, wrap(token));
  }
});

test("seeded disguises of forbidden names are refused before any route", async () => {
  const names = ["seed", "seeds", "privatekey", "privkey", "secretkey", "keypair", "seedphrase", "seedwords",
    "masterseed", "walletseed", "recoveryphrase", "mnemonic", "signedtransaction", "signedtx", "signedrawtx",
    "rawtx", "rawtransaction", "serializedtransaction", "serializedtx"];
  // Hand-picked imitations, deliberately written apart from the scanner's table.
  const imitations: Readonly<Record<string, string>> = { a: "\u0430", c: "\u0441", e: "\u0435",
    i: "\u0456", k: "\u043a", o: "\u043e", p: "\u0440", s: "\u0455", x: "\u0445", y: "\u0443" };
  const disguise = (letter: string, kind: number) => [letter, letter.toUpperCase(),
    String.fromCodePoint(letter.codePointAt(0)! + 0xfee0), letter + "\u0301", imitations[letter] ?? letter][kind]!;
  const choice = fc.record({ kind: fc.nat({ max: 4 }), escaped: fc.boolean(),
    gap: fc.constantFrom("", "", "_", "-", ".", " ", "/", "\u00ad", "\u200b") });
  await fc.assert(fc.asyncProperty(fc.constantFrom(...names), fc.array(choice, { minLength: 24, maxLength: 24 }),
    async (name, choices) => {
      const token = '"' + Array.from(name, (letter, index) => {
        const { kind, escaped, gap } = choices[index]!;
        const text = disguise(letter, kind) + gap;
        return escaped ? unicodeEscape(text) : text;
      }).join("") + '"';
      await assert.rejects(scan('{"synthetic":[{' + token + ":0}]}"), refused, token);
    }), options(490711));
});

test("secret field scanner ignores values and admits documented request fields", async () => {
  // Values may say anything, including text shaped like a forbidden property.
  for (const json of [
    '"seed_phrase"', '["seed",["privateKey"]]', '{"note":"seed"}', '{"tags":["mnemonic","signedTransaction"]}',
    '{"note":"{\\"privateKey\\":0}"}', '{"note":"\\"seed\\":"}', '{"note":"\\u0073eed","other":"rawTx"}',
  ]) assert.deepEqual(await scan(json), { body: JSON.parse(json), hasBody: true }, json);
  const documented = new Set<string>();
  const visited = new Set<string>();
  const walk = (node: unknown): void => {
    if (node === null || typeof node !== "object") return;
    const { $ref, properties } = node as { $ref?: unknown; properties?: object };
    if (properties) for (const name of Object.keys(properties)) documented.add(name);
    const target = typeof $ref === "string" ? $ref.slice($ref.lastIndexOf("/") + 1) : undefined;
    if (target !== undefined && !visited.has(target)) { visited.add(target); walk(WIRE_SCHEMAS[target]); }
    Object.values(node).forEach(walk);
  };
  for (const route of Object.values(WIRE_ROUTES)) walk(route.body);
  assert.ok(documented.has("walletId") && documented.has("quoteId") && documented.size > 50);
  // Near misses, plus ordinary words written in other scripts.
  const ordinary = ["seedLiquidity", "seedFunding", "reseed", "withdrawTx", "drawTxId", "signature",
    "signedMessage", "publicKey", "keyId", "idempotencyKey", "transactionId", "secret",
    "\u043d\u0430\u0437\u0432\u0430\u043d\u0438\u0435", "\u03cc\u03bd\u03bf\u03bc\u03b1", "__proto__"];
  for (const name of [...documented, ...ordinary]) {
    await assert.doesNotReject(scan("{" + JSON.stringify(name) + ":0}"), name);
  }
});

test("secret field scanner refuses overlong property names before folding them", async () => {
  const invalid = { name: "LaunchpadInputError", code: "bad_request", message: "invalid JSON record" };
  const marks = "\u0301".repeat(257);
  // An overlong forbidden name gets the length refusal, which shows the bound runs first.
  for (const name of [marks, "a".repeat(257), "privateKey" + marks]) {
    const token = JSON.stringify(name);
    for (const json of ["{" + token + ":0}", '{"metadata":[{' + token + " :0}]}", "{" + token + ":0," + token + ":1}"]) {
      await assert.rejects(scan(json), invalid);
    }
  }
  await assert.rejects(scan('{"' + unicodeEscape(marks) + '":0}'), invalid);
  // The bound counts decoded characters, not the raw escapes.
  const longest = "a".repeat(256);
  await assert.doesNotReject(scan('{"' + longest + '":0}'));
  await assert.doesNotReject(scan('{"' + unicodeEscape(longest) + '":0}'));
  await assert.rejects(scan('{"seedPhrase' + "\u0301".repeat(246) + '":0}'), refused);
  // Values keep their own limits.
  await assert.doesNotReject(scan(JSON.stringify({ note: marks, tags: [marks] })));
});

test("conditional watchlist reads fail closed on absent ports and unusable bindings", () => {
  let binds = 0;
  let reads = 0;
  let selected: unknown;
  const store = { forAccount(account: AccountReference) { reads++; selected = account; return { list: () => [] }; } };
  const bind = () => { binds++; return null; };
  for (const ports of [undefined, {}, { store }, { bind }, { bind, store: {} }]) {
    assert.throws(() => readWatchlist(ports as unknown as R2WatchlistPorts | undefined, "demo", "synthetic-credential"),
      { name: "R2ReadError", code: "not_implemented" });
  }
  assert.equal(binds, 0);
  const read = (binding: unknown, mode: LaunchpadMode) =>
    readWatchlist({ bind: () => binding, store } as unknown as R2WatchlistPorts, mode, "synthetic-credential");
  for (const mode of LAUNCHPAD_MODES) {
    const account = localAccount(mode);
    const otherMode = LAUNCHPAD_MODES.find(other => other !== mode)!;
    const rejected: unknown[] = [null, undefined, {}, "synthetic", { synthetic: false, account },
      { synthetic: "true", account }, { account }, { synthetic: true }, { synthetic: true, account: null },
      { synthetic: true, account: localAccount(otherMode) },
      ...["", " \t", 7, null, undefined].map(id => ({ synthetic: true, account: { ...account, id } }))];
    if (mode === "event") rejected.push(...["", " ", 7, null, undefined]
      .map(eventId => ({ synthetic: true, account: { ...account, eventId } })));
    for (const binding of rejected) {
      assert.throws(() => read(binding, mode), { name: "R2ReadError", code: "unauthorized" },
        JSON.stringify([mode, binding]));
    }
  }
  assert.equal(reads, 0, "no refused binding may reach the store");
  for (const mode of LAUNCHPAD_MODES) {
    const account = localAccount(mode);
    let accountReads = 0;
    const view = read({ synthetic: true, get account() { accountReads++; return account; } }, mode);
    assert.equal(view.screen, "R2-04");
    assert.equal(accountReads, 1);
    assert.equal(selected, account);
  }
  assert.equal(reads, LAUNCHPAD_MODES.length);
});

test("conditional embed reads fail closed before any project lookup", () => {
  let binds = 0;
  let lookups = 0;
  const projects = { project() { lookups++; return null; } };
  const origin = "https://synthetic-partner.invalid";
  const grant = { synthetic: true, projectId, origin, expiresAt: now + 10 };
  const bind = () => { binds++; return grant; };
  for (const ports of [undefined, {}, { projects }, { bind }, { bind, projects: {} }]) {
    assert.throws(() => readEmbed(ports as unknown as R2EmbedPorts | undefined, "demo", "synthetic-credential",
      projectId, origin, now), { name: "R2ReadError", code: "not_implemented" });
  }
  const read = (approval: unknown, requestOrigin: string | undefined = origin, at = now, mode: LaunchpadMode = "demo") =>
    readEmbed({ bind: () => { binds++; return approval; }, projects } as unknown as R2EmbedPorts, mode,
      "synthetic-credential", projectId, requestOrigin, at);
  for (const mode of LAUNCHPAD_MODES.filter(other => other !== "demo")) {
    assert.throws(() => read(grant, origin, now, mode), { name: "R2ReadError", code: "mode-mismatch" }, mode);
  }
  assert.equal(binds, 0, "an absent port or wrong mode never asks the host");
  const unauthorized = { name: "R2ReadError", code: "unauthorized" };
  for (const approval of [null, undefined, {}, "synthetic", { ...grant, synthetic: false },
    { ...grant, synthetic: "true" }, { ...grant, projectId: projectId + "-other" }, { ...grant, origin: undefined },
    ...[now, now - 1, Number.NaN, Number.POSITIVE_INFINITY, now + 0.5, String(now + 10), undefined]
      .map(expiresAt => ({ ...grant, expiresAt })),
  ]) assert.throws(() => read(approval), unauthorized, JSON.stringify(approval));
  for (const at of [Number.NaN, -1, now + 0.5, now + 10]) assert.throws(() => read(grant, origin, at), unauthorized);
  for (const other of ["", "https://other.invalid", origin + "/"]) {
    assert.throws(() => read(grant, other), unauthorized, other);
  }
  // Passing undefined to the helper would select its default, so call the route directly.
  assert.throws(() => readEmbed({ bind, projects } as unknown as R2EmbedPorts, "demo", "synthetic-credential",
    projectId, undefined, now), unauthorized);
  // Even a matching host approval must name a canonical https origin.
  for (const bad of ["null", "http://synthetic.invalid", "https://Synthetic.invalid", "https://synthetic.invalid/",
    "https://synthetic.invalid:443", "https://user@synthetic.invalid", "https://synthetic.invalid/path"]) {
    assert.throws(() => read({ ...grant, origin: bad }, bad), unauthorized, bad);
  }
  assert.equal(lookups, 0);
  // Control: the last second of a valid grant reaches the lookup.
  // The compliance gate admits synthetic reads under node:test by default.
  assert.throws(() => read(grant, origin, now + 9), { name: "R2ReadError", code: "not_found" });
  assert.equal(lookups, 1);
});

function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === "object") Object.values(value).forEach(deepFreeze);
  return Object.freeze(value);
}

test("stored error localization changes only an exact own canonical message", () => {
  const canonical = "synthetic canonical refusal";
  const localized = "synthetic localized refusal";
  // Parsed as a store would, with an own __proto__ field.
  const stored = deepFreeze(JSON.parse('{"mode":"paper","__proto__":{"kept":true},"error":{"code":"not_found",' +
    '"message":"' + canonical + '","requestId":"req-synthetic","extra":[1,{"b":null}]},"tail":"last"}') as object);
  const before = JSON.stringify(stored);
  const result = localizeStoredError(stored, "not_found", canonical, localized);
  // Every other byte on the wire, including order and correlation id, is unchanged.
  assert.equal(JSON.stringify(result), before.replace(canonical, localized));
  assert.equal(JSON.stringify(stored), before);
  // Nothing that only resembles a stored wire receipt is rewritten.
  const error = { code: "not_found", message: canonical };
  for (const body of [
    Object.assign([], { error }), { error: Object.assign([], error) }, Object.create({ error }) as object,
    { error: Object.create(error) as object },
    { error: Object.assign(Object.create({ code: "not_found" }) as object, { message: canonical }) },
    { error: Object.assign(Object.create({ message: canonical }) as object, { code: "not_found" }) },
    { error: { ...error, message: "prefix " + canonical } }, { error: { ...error, message: canonical + "." } },
    { error: { ...error, code: "bad_request" } }, { message: canonical, code: "not_found" },
  ]) assert.equal(localizeStoredError(body, "not_found", canonical, localized), body);
});
