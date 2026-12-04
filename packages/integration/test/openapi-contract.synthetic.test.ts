import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { test, type TestContext } from "node:test";
import type { Server } from "node:http";
import { ROUTES, matchRoute } from "@bark/api";
import { ApiClientError, BarkApiClient, schemaProblems, type FetchTransport, type Inputs, type Operation, type Schema } from "@bark/api-client";
import { FileEventStore } from "@bark/runner";
import { createServer, type ServerOptions } from "@bark/server";
import { createFixture, draft, token, projectId, bigUnits, now } from "./fixtures/launchpad.synthetic.js";
import { socialFixture } from "./fixtures/social-contract.synthetic.js";
import { marketFixture } from "./fixtures/market-contract.synthetic.js";
import { legacyFixture } from "./fixtures/legacy-contract.synthetic.js";

interface OperationDocument {
  operationId: string;
  security: Record<string, string[]>[];
  "x-required-scopes": string[];
  "x-client": string;
  parameters: { name: string; in: string; required: boolean; schema: Schema }[];
  responses: Record<string, {
    content: Record<string, { schema: Schema }>;
    headers?: Record<string, { required: boolean; schema: Schema }>;
  }>;
}
interface Document {
  openapi: string;
  info: { version: string };
  paths: Record<string, Record<string, OperationDocument>>;
  components: { schemas: Record<string, Schema>; securitySchemes: Record<string, unknown> };
}
const document = JSON.parse(readFileSync("docs/openapi.json", "utf8")) as Document;
const origin = "http://synthetic.invalid";
const docPath = (path: string) => path.replace(/:([A-Za-z][A-Za-z0-9]*)/g, "{$1}");
const operationFor = (method: string, path: string) => document.paths[docPath(path)]?.[method.toLowerCase()];
const fixture = { synthetic: true, origin, clock: () => now };

interface ReadCase {
  path: string;
  params?: Record<string, string>;
  query?: Record<string, string | number>;
  token?: string;
}
function storeFor(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), "bark-openapi-synthetic-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return new FileEventStore(join(dir, "events.synthetic.jsonl"));
}
function serverFor(options: ServerOptions) {
  return createServer({ ...options, logger: { log() {} } });
}

/** Actual request listener, not a second implementation of the contract. The
 * injected FetchTransport builds a Request/Response but never opens a listener
 * or socket. Authentication is owned by this synthetic host transport. */
function transport(server: Server, credential?: string): FetchTransport {
  return async (input, init) => {
    const request = new Request(input, init);
    const url = new URL(request.url);
    assert.equal(url.origin, origin);
    const headers = new Headers(request.headers);
    if (credential) headers.set("authorization", "Bearer " + credential);
    const headerRecord: Record<string, string> = {};
    headers.forEach((value, name) => { headerRecord[name] = value; });
    const bytes = Buffer.from(await request.arrayBuffer());
    const req = Object.assign(Readable.from(bytes.length ? [bytes] : []), {
      method: request.method, url: url.pathname + url.search, headers: headerRecord,
      headersDistinct: Object.fromEntries(Object.entries(headerRecord).map(([name, value]) => [name, [value]])),
    });
    return new Promise<Response>((resolve, reject) => {
      let status = 0;
      let responseHeaders: Record<string, string> = {};
      const res = Object.assign(new EventEmitter(), {
        headersSent: false,
        writeHead(code: number, values: Record<string, string>) {
          status = code;
          responseHeaders = values;
          res.headersSent = true;
          return res;
        },
        end(payload: string) {
          const response = new Response(payload, { status, headers: responseHeaders });
          res.emit("finish");
          res.emit("close");
          resolve(response);
        },
        destroy() { res.emit("close"); reject(new Error("synthetic response closed")); },
      });
      server.emit("request", req, res);
    });
  };
}

async function checkResponse(method: string, path: string, response: Response, status: number): Promise<unknown> {
  assert.equal(response.status, status, method + " " + path);
  const operation = operationFor(method, path);
  assert.ok(operation, method + " " + path + " in document");
  const mime = response.headers.get("content-type")?.split(";")[0] ?? "";
  const content = operation.responses[String(status)]?.content[mime];
  assert.ok(content, method + " " + path + " has documented status and media type");
  if (status === 401) {
    assert.equal(response.headers.get("WWW-Authenticate"), "Bearer");
    const challenge = operation.responses["401"]?.headers?.["WWW-Authenticate"];
    assert.equal(challenge?.required, true);
    assert.deepEqual(schemaProblems(challenge!.schema, response.headers.get("WWW-Authenticate"),
      document.components.schemas), [], "challenge matches OpenAPI");
  }
  assert.ok(response.headers.get("x-request-id"), "server supplies correlation id");
  const body: unknown = mime === "application/json" ? await response.json() : await response.text();
  assert.deepEqual(schemaProblems(content.schema, body, document.components.schemas), [], method + " " + path);
  return body;
}

async function readCase(server: Server, value: ReadCase) {
  const fetch = transport(server, value.token);
  let response: Response | undefined;
  const client = new BarkApiClient(origin, async (input, init) => {
    const raw = await fetch(input, init);
    response = raw.clone();
    return raw;
  });
  const operation = ("GET " + value.path) as Operation;
  const args = { ...(value.params ? { params: value.params } : {}), ...(value.query ? { query: value.query } : {}) };
  let result: unknown;
  let caught: unknown;
  try { result = await client.request(operation, args as Inputs[Operation]); }
  catch (error) { caught = error; }
  assert.ok(response, operation + " reached the actual server");
  const raw = await checkResponse("GET", value.path, response, 200);
  if (caught) throw caught;
  assert.deepEqual(result, raw, operation + " typed client returns validated wire value");
}

test("OpenAPI paths and registered server routes are identical, with matching policy and media types", () => {
  assert.equal(document.openapi, "3.1.0");
  assert.equal(document.info.version, JSON.parse(readFileSync("packages/api/package.json", "utf8")).version);
  const operations = Object.entries(document.paths).flatMap(([path, methods]) =>
    Object.keys(methods).map(method => method.toUpperCase() + " " + path));
  assert.deepEqual(operations.sort(), ROUTES.map(route => route.method + " " + docPath(route.path)).sort());
  const ids = new Set<string>();
  for (const route of ROUTES) {
    const op = operationFor(route.method, route.path)!;
    assert.ok(!ids.has(op.operationId), "unique operation ID");
    ids.add(op.operationId);
    // Real dispatcher resolves the same concrete endpoint, not just a table key.
    const actual = route.path.replace(/:[A-Za-z][A-Za-z0-9]*/g, "synthetic-id");
    assert.equal(matchRoute(route.method, actual)?.route, route);
    const pathNames = [...route.path.matchAll(/:([A-Za-z][A-Za-z0-9]*)/g)].map(m => m[1]);
    assert.deepEqual(op.parameters.filter(p => p.in === "path" && p.required).map(p => p.name), pathNames);
    assert.equal(op.parameters.some(p => p.in === "header" && p.name === "Idempotency-Key" && p.required), route.idempotencyRequired === true);
    assert.equal(op.security.length > 0, route.auth === "key");
    assert.equal(op.responses["401"]?.headers?.["WWW-Authenticate"]?.required, route.auth === "key" ? true : undefined);
    for (const requirement of op.security) for (const key of Object.keys(requirement)) {
      assert.ok(document.components.securitySchemes[key]);
    }
    const requiredScope = route.launchpadScope ?? route.marketScope ?? route.intelScope ?? route.requiredScope;
    if (requiredScope && route.auth === "key") assert.ok(op["x-required-scopes"].includes(requiredScope));
  }
});

test("every registered GET succeeds on seed data via the standalone client and validates against OpenAPI", async t => {
  const store = storeFor(t);
  const legacy = legacyFixture(store, fixture.clock);
  const social = socialFixture(fixture.clock);
  const market = marketFixture(fixture.clock);
  social.keys.add(market.intelKey);
  const launchpad = createFixture();
  launchpad.appendReceiptFixture();
  const wasMetrics = process.env.BARK_METRICS_ENABLED;
  process.env.BARK_METRICS_ENABLED = "1";
  let legacyServer: Server;
  try { legacyServer = serverFor({ store, now: fixture.clock, ...legacy.options }); }
  finally {
    if (wasMetrics === undefined) delete process.env.BARK_METRICS_ENABLED;
    else process.env.BARK_METRICS_ENABLED = wasMetrics;
  }
  const serviceServer = serverFor({ store, now: fixture.clock, keys: social.keys, social: social.social,
    market: market.market, intel: market.intel, launchpad: launchpad.launchpad });

  const draftClient = new BarkApiClient(origin, transport(serviceServer, token));
  await draftClient.request("POST /launchpad/projects", { body: draft.body, query: { mode: "paper" }, idempotencyKey: "synthetic-seed-draft" });
  const launchCases: ReadCase[] = [
    ...["", "/quote", "/lifecycle", "/claim-status", "/receipts"].map(suffix => ({
      path: "/launchpad/projects/:projectId" + suffix, params: { projectId }, query: { mode: "paper" }, token,
    })),
    { path: "/launchpad/discovery", query: { mode: "paper", commitment: "confirmed" }, token },
  ];
  const serviceCases = [...social.cases, ...market.cases, ...launchCases];
  const covered = [...legacy.cases, ...serviceCases].map(c => c.path).sort();
  assert.deepEqual(covered, ROUTES.filter(r => r.method === "GET").map(r => r.path).sort());
  for (const value of legacy.cases) await readCase(legacyServer, value);
  for (const value of serviceCases) await readCase(serviceServer, value);
});

test("all registered POSTs are gated by the actual server; existing financial stubs deny with documented 501", async t => {
  const launchpad = createFixture();
  const identity = launchpad.launchpad.identity;
  const server = serverFor({ store: storeFor(t), now: fixture.clock,
    launchpad: { ...launchpad.launchpad, identity: {
      authenticate(authorization, at) {
        const authenticated = identity.authenticate(authorization, at);
        return authenticated && { ...authenticated, scopes: [...authenticated.scopes, "launchpad:consent", "launchpad:claim"] };
      },
    } },
  });
  const unauth = transport(server);
  for (const route of ROUTES.filter(r => r.method === "POST")) {
    const concrete = route.path.replace(/:[A-Za-z][A-Za-z0-9]*/g, "synthetic-id");
    const reply = await unauth(origin + concrete, { method: "POST" });
    await checkResponse("POST", route.path, reply, 401);
  }
  const auth = transport(server, token);
  for (const effect of ["consent", "claims"] as const) {
    const route = "/launchpad/projects/:projectId/" + effect;
    const result = await auth(origin + route.replace(":projectId", projectId) + "?mode=paper", {
      method: "POST", headers: { "Idempotency-Key": "synthetic-denial-" + effect },
    });
    const body = await checkResponse("POST", route, result, 501) as { error: { code: string } };
    assert.equal(body.error.code, "frontier-pending");
  }
  assert.equal(launchpad.drafts.history(projectId).length, 0);

  // Unconfigured read services and the legacy order POST have a distinct existing
  // not_implemented response. The generator must not present them as financial stubs.
  const store = storeFor(t);
  const legacy = legacyFixture(store, fixture.clock);
  const unconfigured = serverFor({ store, ...legacy.options });
  const call = transport(unconfigured, legacy.token);
  for (const [method, path, url] of [
    ["POST", "/orders", "/orders"],
    ["GET", "/market/discovery", "/market/discovery"],
    ["GET", "/intel/tokens/:mint/evidence", "/intel/tokens/synthetic-mint/evidence"],
    ["GET", "/social/relations", "/social/relations"],
  ] as const) {
    const body = await checkResponse(method, path, await call(origin + url, { method }), 501) as { error: { code: string } };
    assert.equal(body.error.code, "not_implemented");
  }
});

test("client draft replay preserves exact decimal amounts and maps actual server errors", async t => {
  const setup = createFixture();
  const server = serverFor({ store: storeFor(t), launchpad: setup.launchpad, now: fixture.clock });
  const fetch = transport(server, token);
  let recorded: Response | undefined;
  const client = new BarkApiClient(origin, async (input, init) => {
    const result = await fetch(input, init);
    recorded = result.clone();
    return result;
  });
  const args = { body: draft.body, query: { mode: "paper" }, idempotencyKey: "synthetic-replay-key" } as const;
  const first = await client.request("POST /launchpad/projects", args);
  assert.ok(recorded);
  await checkResponse("POST", "/launchpad/projects", recorded, 201);
  const replay = await client.request("POST /launchpad/projects", args);
  assert.deepEqual(replay, first);
  assert.equal(setup.drafts.history(projectId).length, 1);
  assert.equal(first.evidence.state, "observed");
  if (first.evidence.state === "observed") {
    const amount = first.evidence.value.supply.fixedSupply;
    assert.equal(amount.units, bigUnits.toString());
    assert.equal(amount.asset.decimals, draft.body.fixedSupply.decimals);
  }
  const changed = { ...args, body: { ...draft.body, identity: { ...draft.body.identity, name: "Changed synthetic draft" } } };
  await assert.rejects(client.request("POST /launchpad/projects", changed), (error: unknown) =>
    error instanceof ApiClientError && error.status === 409 && error.code === "idempotency-conflict" && typeof error.requestId === "string");
  assert.ok(recorded);
  await checkResponse("POST", "/launchpad/projects", recorded, 409);
  assert.equal(setup.drafts.history(projectId).length, 1);

  await assert.rejects(client.request("GET /launchpad/projects/:projectId", { params: { projectId: "synthetic-missing" }, query: { mode: "paper" } }),
    (error: unknown) => error instanceof ApiClientError && error.code === "not_found" && error.status === 404);
  assert.ok(recorded);
  await checkResponse("GET", "/launchpad/projects/:projectId", recorded, 404);
  const anonymous = new BarkApiClient(origin, transport(server));
  await assert.rejects(anonymous.request("GET /launchpad/projects/:projectId", { params: { projectId }, query: { mode: "paper" } }),
    (error: unknown) => error instanceof ApiClientError && error.code === "unauthorized" && error.status === 401);
});
