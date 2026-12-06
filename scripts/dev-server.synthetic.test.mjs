import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { readFileSync } from "node:fs";
import net from "node:net";
import http from "node:http";
import https from "node:https";
import dns from "node:dns";
import tls from "node:tls";
import dgram from "node:dgram";
import { Readable } from "node:stream";
import { test } from "node:test";
import { R1_ROUTES, R2_ROUTES } from "@bark/api";
import { schemaProblems } from "@bark/api-client";
import { scenarioFromFresh, loadScenarios, SCENARIOS, PARTIAL_FIELDS, STALE_SECONDS } from "./dev-server-scenarios.mjs";
const loadDevServer = async () => (await import("./dev-server.mjs")).createDevServer;

const scenarios = ["fresh", "stale", "partial", "empty", "error", "compliance-pending"];
const routes = [...R1_ROUTES, ...R2_ROUTES];
const openapi = JSON.parse(readFileSync(new URL("../docs/openapi.json", import.meta.url), "utf8"));

function request(server, url, { method = "GET", headers = {}, body, event = "request" } = {}) {
  return new Promise((resolve, reject) => {
    const req = Object.assign(Readable.from(body === undefined ? [] : [Buffer.from(body)]), { method, url, headers });
    const responseHeaders = Object.create(null);
    const res = Object.assign(new EventEmitter(), {
      statusCode: 200,
      headersSent: false,
      setHeader(name, value) { responseHeaders[name.toLowerCase()] = String(value); return res; },
      getHeader(name) { return responseHeaders[name.toLowerCase()]; },
      getHeaders() { return { ...responseHeaders }; },
      removeHeader(name) { delete responseHeaders[name.toLowerCase()]; },
      writeHead(status, message, values) {
        res.statusCode = status;
        const supplied = typeof message === "string" ? values : message;
        for (const [name, value] of Object.entries(supplied ?? {})) res.setHeader(name, value);
        res.headersSent = true;
        return res;
      },
      end(payload) {
        try {
          if (!res.headersSent) res.writeHead(res.statusCode);
          resolve({ status: res.statusCode, headers: { ...responseHeaders }, body: JSON.parse(payload) });
        } catch (cause) { reject(cause); }
        res.emit("finish"); res.emit("close");
      },
      destroy() { reject(new Error("unexpected response abort")); res.emit("close"); },
    });
    try {
      if (!server.emit(event, req, res)) reject(new Error("no request event listener"));
    } catch (cause) { reject(cause); }
  });
}

function assertProvenance(result, scenario) {
  assert.equal(result.headers["x-bark-synthetic"], "true");
  assert.equal(result.headers["x-bark-scenario"], scenario);
  assert.equal(result.headers["cache-control"], "no-store");
  if (result.status === 200) assert.equal(result.body.synthetic, true);
}

function assertContract(route, result) {
  const contractPath = route.path.replace(/:([A-Za-z][A-Za-z0-9]*)/g, "{$1}");
  const operation = openapi.paths[contractPath]?.get;
  assert.ok(operation, `missing declared route ${route.path}`);
  const response = operation.responses[result.status];
  assert.ok(response, `undocumented HTTP status ${result.status}`);
  const mime = result.headers["content-type"]?.split(";")[0];
  assert.ok(response.content[mime], `undocumented response mime ${mime}`);
  assert.deepEqual(schemaProblems(response.content[mime].schema, result.body, openapi.components.schemas), [], `${route.path} status ${result.status}: ${JSON.stringify(result.body)}`);
  for (const [name, header] of Object.entries(response.headers ?? {})) {
    const value = result.headers[name.toLowerCase()];
    if (header.required) assert.notEqual(value, undefined, `required response header ${name}`);
    if (value !== undefined) assert.deepEqual(schemaProblems(header.schema, value, openapi.components.schemas), []);
  }
}

const project = "synthetic-project";
const origin = "https://synthetic-partner.invalid";
function routeUrl(route) {
  const path = route.path.replace(":projectId", project).replace(":principalId", "synthetic-other");
  const query = new URLSearchParams({ mode: path.includes("/r1/") || path.includes("/r2/paper/") ? "paper" : "demo" });
  if (path.endsWith("/discovery")) query.set("commitment", "finalized");
  if (path.endsWith("/moderation")) query.set("projectId", project);
  return `${path}?${query}`;
}
function scenarioRequest(server, route, scenario) {
  return request(server, routeUrl(route), { headers: { origin, ...(scenario === undefined ? {} : { "x-bark-scenario": scenario }) } });
}
function profile(t, value) {
  const prior = process.env.BARK_FRONTIER_PROFILE;
  process.env.BARK_FRONTIER_PROFILE = value;
  t.after(() => {
    if (prior === undefined) delete process.env.BARK_FRONTIER_PROFILE;
    else process.env.BARK_FRONTIER_PROFILE = prior;
  });
}
const r1Error = new Set(["discovery", "studio/:projectId", "project/:projectId", "lifecycle/:projectId", "community/:projectId", "support"]);
function expectedR1(scenario, route) {
  const name = route.path.slice("/v1/views/r1/".length);
  if (scenario === "empty" && ["studio/:projectId", "project/:projectId"].includes(name)) return 404;
  if (scenario === "error" && r1Error.has(name)) return 500;
  if (scenario === "compliance-pending" && name === "community/:projectId") return 501;
  return 200;
}
function expectedR2(scenario, route) {
  if (scenario === "compliance-pending" && route.complianceTag) return 501;
  if (scenario === "error") return 500;
  if (scenario === "empty" && route.path.includes("/embed/")) return 404;
  return 200;
}

// Arm guards before importing the dev-server composition and exercise all ports
// under all scenarios. No real environment value is copied into the guard.
test("dev server: reads no environment secrets and opens no network connections", async t => {
  const attempted = [];
  const forbidden = name => () => {
    attempted.push(name);
    throw new Error("synthetic network guard");
  };
  // Socket.prototype.connect intercepts captured named imports too. The other
  // boundaries catch attempts before dispatch (including errors swallowed by a
  // handler's optional-panel catch); the attempts list must stay empty.
  for (const [object, names] of [[net.Socket.prototype, ["connect"]], [net.Server.prototype, ["listen"]],
    [net, ["connect", "createConnection"]], [http, ["request", "get"]], [https, ["request", "get"]],
    [tls, ["connect"]], [dns, ["lookup", "resolve"]], [dns.promises, ["lookup", "resolve"]],
    [dgram, ["createSocket"]], [globalThis, ["fetch"]]]) {
    for (const name of names) t.mock.method(object, name, forbidden(name));
  }
  const previous = process.env;
  const allowed = Object.freeze({ BARK_FRONTIER_PROFILE: "test", NODE_TEST_CONTEXT: "child-v8",
    BARK_METRICS_ENABLED: undefined, TMPDIR: undefined, TEMP: undefined, TMP: undefined,
    NODE_DEBUG: undefined, NODE_V8_COVERAGE: undefined, WATCH_REPORT_DEPENDENCIES: undefined, FORCE_COLOR: undefined, NO_COLOR: undefined, NODE_DISABLE_COLORS: undefined });
  const reads = [];
  process.env = new Proxy(Object.create(null), {
    get(_target, name) {
      if (typeof name === "symbol") return undefined;
      if (!Object.hasOwn(allowed, name)) reads.push(name);
      return allowed[name];
    },
    has(_target, name) { if (!Object.hasOwn(allowed, name)) reads.push(name); return Object.hasOwn(allowed, name); },
    ownKeys() { reads.push("enumeration"); return []; },
    set(_target, name) { reads.push(`mutation:${String(name)}`); return true; },
    deleteProperty(_target, name) { reads.push(`mutation:${String(name)}`); return true; },
  });
  try {
    const createDevServer = await loadDevServer();
    const server = createDevServer();
    for (const scenario of scenarios) for (const route of routes) {
      const result = await scenarioRequest(server, route, scenario);
      assertProvenance(result, scenario);
      assertContract(route, result);
    }
    const previewRoute = routes.find(route => route.path === "/v1/views/r2/terminal/:projectId");
    const result = await request(server, routeUrl(previewRoute) + "&inputMint=synthetic-quote&outputMint=synthetic-mint&amount=15&network=simulation");
    assertContract(previewRoute, result);
    assert.equal(result.status, 200);
    assertProvenance(result, "fresh");
    assert.equal(result.body.data.preview.data, null);
  } finally { process.env = previous; }
  assert.deepEqual(reads, [], "only explicit nonsecret runtime/test flags may be inspected");
  assert.deepEqual(attempted, [], "even caught network failures are forbidden");
});

// Compare the runtime route registry with the committed OpenAPI route inventory,
// rather than maintaining a second hand-written list that can silently drift.
test("dev server: published R1/R2 read routes and runtime registry match", () => {
  const declared = Object.entries(openapi.paths).filter(([path]) => /^\/v1\/views\/r[12]\//.test(path));
  assert.deepEqual(new Set(declared.map(([path, ops]) => {
    assert.ok(ops.get && !ops.post);
    return path.replace(/\{([^}]+)\}/g, ":$1");
  })), new Set(routes.map(route => route.path)));
  assert.equal(routes.length, 21);
  assert.ok(routes.every(route => route.method === "GET"));
});

for (const scenario of scenarios) {
  test(`dev server: ${scenario} on every R1/R2 read route satisfies OpenAPI and scenario semantics`, async t => {
    profile(t, "test");
    const createDevServer = await loadDevServer();
    const server = createDevServer({ scenario });
    for (const route of routes) {
      const result = await scenarioRequest(server, route);
      const expected = route.r1Scope ? expectedR1(scenario, route) : expectedR2(scenario, route);
      assert.equal(result.status, expected, `${scenario} ${route.path}: ${JSON.stringify(result.body)}`);
      assertProvenance(result, scenario);
      assertContract(route, result);
      if (result.status === 200) assert.equal(result.body.action, "blocked");
      if (result.status === 501) assert.equal(result.body.error.code, "compliance-pending");
      if (result.status === 500) assert.equal(result.body.error.code, "internal");
    }
  });
}

const findRoute = path => routes.find(route => route.path === path);
const r1 = name => findRoute(`/v1/views/r1/${name}`);
const r2 = name => findRoute(`/v1/views/r2/${name}`);

test("dev server: switching scenarios changes observations, preserves missing facts and never creates authority", async t => {
  profile(t, "test");
  const createDevServer = await loadDevServer();
  const server = createDevServer();
  const read = async (route, scenario) => {
    const result = await scenarioRequest(server, route, scenario);
    assert.equal(result.status, 200);
    assertProvenance(result, scenario ?? "fresh");
    assertContract(route, result);
    return result.body;
  };
  // Different scenarios share one listener, even in concurrent read requests.
  const [fresh, stale, partial, empty] = await Promise.all([undefined, "stale", "partial", "empty"].map(scenario => read(r1("discovery"), scenario)));
  const f = fresh.data.projects.evidence, s = stale.data.projects.evidence, p = partial.data.projects.evidence, e = empty.data.projects.evidence;
  for (const observed of [f, s, p, e]) assert.equal(observed.state, "observed");
  assert.equal(f.value.items[0].id, project);
  assert.equal(f.value.items[0].synthetic, true);
  assert.equal(s.value.items[0].id, project);
  assert.ok(Date.parse(f.observedAt) - Date.parse(s.observedAt) >= 86_400_000);
  // R1 has no qualified age policy: its actual timestamps change, not its policy.
  assert.equal(stale.freshness, "not-established");
  assert.equal(f.value.items[0].facts.tokenId.state, "observed");
  assert.equal(p.value.items[0].facts.tokenId.state, "unknown");
  assert.equal(p.value.items[0].facts.tokenId.value, null);
  assert.deepEqual(e.value.items, []);
  assert.equal(empty.state, "empty");
  assert.deepEqual(await read(r1("discovery")), fresh, "override must not mutate the default seed or selection");

  const catalog = await read(r2("marketplace"));
  const agedCatalog = await read(r2("marketplace"), "stale");
  const partialCatalog = await read(r2("marketplace"), "partial");
  const emptyCatalog = await read(r2("marketplace"), "empty");
  assert.equal(catalog.state, "observed");
  assert.equal(catalog.data.results[0].id, project);
  assert.equal(agedCatalog.state, "stale");
  assert.equal(agedCatalog.freshness, "stale");
  assert.ok(agedCatalog.data.results[0].projectionAge.ageSeconds > catalog.data.results[0].projectionAge.ageSeconds);
  assert.equal(partialCatalog.state, "partial");
  assert.equal(partialCatalog.data.results[0].name.state, "unknown");
  assert.equal(partialCatalog.data.results[0].name.value, null);
  assert.equal(emptyCatalog.state, "empty");
  assert.equal(emptyCatalog.data.sourceState, "observed");
  assert.deepEqual(emptyCatalog.data.results, []);

  const activity = await read(r1("activity/:projectId"), "error");
  assert.equal(activity.data.receipts.evidence.state, "unavailable");
  assert.equal(activity.data.receipts.evidence.value, null);
  assert.equal(activity.data.lifecycle.evidence.state, "unavailable");
  const account = await read(r1("account"));
  assert.equal(account.action, "blocked");
  const quote = await read(r1("quote-review/:projectId"));
  assert.equal(quote.state, "frontier-pending");
  const paper = await read(r2("paper/trade"));
  assert.equal(paper.action, "blocked");
});

test("dev server: fresh seed is carried through real read ports, with missing and empty panels distinct", async t => {
  profile(t, "test");
  const createDevServer = await loadDevServer();
  const server = createDevServer();
  const { fresh } = loadScenarios();
  const read = async (route, scenario = "fresh", suffix = "") => {
    const result = await request(server, routeUrl(route) + suffix, { headers: { origin, "x-bark-scenario": scenario } });
    assert.equal(result.status, 200, route.path);
    assertProvenance(result, scenario);
    assertContract(route, result);
    assert.equal(result.body.action, "blocked");
    return result.body;
  };
  for (const route of [r1("studio/:projectId"), r1("project/:projectId")]) {
    const draft = (await read(route)).data.draft.evidence;
    assert.equal(draft.state, "observed");
    assert.equal(draft.value.id, project);
    assert.deepEqual(draft.value.identity, fresh.r1.draft.identity);
    assert.equal(draft.value.supply.fixedSupply.status, "frontier-pending");
  }
  const lifecycle = (await read(r1("lifecycle/:projectId"))).data.lifecycle.evidence;
  const partialLifecycle = (await read(r1("lifecycle/:projectId"), "partial")).data.lifecycle.evidence;
  assert.equal(lifecycle.value.step.confirmation.state, "observed");
  assert.equal(partialLifecycle.value.step.confirmation.state, "unknown");
  assert.equal(partialLifecycle.value.step.confirmation.value, null);
  assert.equal(partialLifecycle.value.step.finality.state, "observed");
  assert.deepEqual((await read(r1("lifecycle/:projectId"), "stale")).data.lifecycle.evidence.observedAt,
    new Date(Date.parse(fresh.observedAt) - STALE_SECONDS * 1000).toISOString());
  for (const route of [r1("activity/:projectId"), r1("claims/:projectId")]) {
    const receipts = (await read(route)).data.receipts.evidence;
    assert.equal(receipts.state, "observed");
    assert.deepEqual(receipts.value.items.map(item => item.id).sort(), fresh.r1.receipts.map(item => item.id).sort());
    assert.ok(receipts.value.items.every(item => item.synthetic === true && item.amount.status === "frontier-pending"));
    const empty = (await read(route, "empty")).data.receipts.evidence;
    assert.equal(empty.state, "observed");
    assert.deepEqual(empty.value.items, []);
  }
  const r1Community = (await read(r1("community/:projectId"))).data.snapshot.evidence;
  assert.equal(r1Community.state, "observed");
  assert.equal(r1Community.value.announcements[0].content[0].text, fresh.r1.community.find(row => row.kind === "announcement").text);
  const absentCommunity = (await read(r1("community/:projectId"), "partial")).data.snapshot.evidence;
  assert.equal(absentCommunity.state, "unavailable");
  assert.equal(absentCommunity.value, null);
  const support = (await read(r1("support"))).data.snapshot.evidence;
  assert.equal(support.state, "observed");
  assert.equal(support.value.items[0].summary, fresh.r1.support[0].summary);
  assert.deepEqual((await read(r1("support"), "empty")).data.snapshot.evidence.value.items, []);

  const terminal = (await read(r2("terminal/:projectId"))).data;
  assert.equal(terminal.priceUsd.value, fresh.r2.market.priceUsd);
  assert.equal(terminal.chart.state, "observed");
  assert.equal(terminal.chart.value.candles[0].time, fresh.r2.market.chart.candles[0].time);
  const preview = await read(r2("terminal/:projectId"), "fresh", "&inputMint=synthetic-quote&outputMint=synthetic-mint&amount=15&network=simulation");
  assert.equal(preview.data.preview.state, "unavailable");
  assert.equal(preview.data.preview.data, null);
  assert.equal(preview.data.executableQuote.status, "frontier-pending");
  assert.equal(preview.data.execution.status, "frontier-pending");
  const embed = (await read(r2("embed/:projectId"))).data;
  assert.equal(embed.publicRelease, "not-approved");
  assert.equal(embed.observations.chart.state, "observed");
  assert.equal(embed.observations.chartCoverage, "partial");
  assert.equal((await read(r2("listing-ops/:projectId"))).data.listing.value.status, "listed");
  assert.equal((await read(r2("intelligence/:projectId"))).data.address.value.address, fresh.r2.market.mint);
  assert.equal((await read(r2("watchlist"))).data.lists[0].projects[0].projectId, project);
  assert.deepEqual((await read(r2("watchlist"), "empty")).data.lists, []);
  const community = (await read(r2("community/:projectId"))).data;
  assert.equal(community.announcements.value[0].content[0].text, fresh.r2.social.announcement);
  assert.equal(community.discussion.value[0].content[0].text, fresh.r2.social.discussion);
  const partial = (await read(r2("community/:projectId"), "partial")).data;
  assert.equal(partial.announcements.state, "unavailable");
  assert.equal(partial.announcements.value, null);
  assert.deepEqual(partial.discussion, community.discussion);
  const empty = await read(r2("community/:projectId"), "empty");
  assert.equal(empty.state, "empty");
  assert.deepEqual(empty.data.announcements.value, []);
  assert.equal((await read(r2("profile/:principalId"))).data.identity.value.displayName, fresh.r2.social.profile.displayName);
  const moderation = (await read(r2("moderation"))).data.community;
  assert.equal(moderation.value.actions[0].action.reason, fresh.r2.social.caseReason);
  assert.equal(moderation.value.appeals[0].state, "pending");
  const paper = (await read(r2("paper/account"))).data;
  assert.equal(paper.balance.value.quoteUnits, fresh.r2.paper.quoteUnits);
  assert.equal(paper.verification, "not-verified");
  assert.equal(paper.performance.status, "unknown");
  assert.equal((await read(r2("paper/account"), "empty")).data.accountStatus, "not-created");
  const trade = (await read(r2("paper/trade"), "fresh", "&receiptId=paper:receipt:synthetic-order")).data;
  assert.equal(trade.receipt.value.kind, "order-recorded");
  assert.equal(trade.receipt.value.order.baseUnits, fresh.r2.paper.baseUnits);
  assert.equal(trade.simulate.status, "frontier-pending");
  assert.equal(trade.settlement.status, "unavailable");
});

test("dev server: invalid scenario/header and non-read paths cannot reach an effect handler", async t => {
  profile(t, "test");
  const createDevServer = await loadDevServer();
  const server = createDevServer();
  const route = r1("discovery");
  for (const header of ["unknown", "", "fresh, stale", ["fresh", "stale"], "../fresh"]) {
    const invalid = await request(server, routeUrl(route), { headers: { "x-bark-scenario": header } });
    assert.equal(invalid.status, 400);
    assertProvenance(invalid, "fresh");
    assertContract(route, invalid);
    assert.equal(invalid.body.error.code, "bad_request");
  }
  for (const path of ["/orders", `/launchpad/projects/${project}/consent`, `/launchpad/projects/${project}/claims`, routeUrl(route), "/social/posts"]) {
    for (const method of ["POST", "PUT", "DELETE"]) {
      const result = await request(server, path, { method, body: "{}", headers: { "x-bark-scenario": "stale" } });
      assert.equal(result.status, 404);
      assertProvenance(result, "stale");
      assert.deepEqual(schemaProblems(openapi.components.schemas.ApiError, result.body, openapi.components.schemas), []);
    }
  }
  const unknown = await request(server, "/health");
  assert.equal(unknown.status, 404);
  assertProvenance(unknown, "fresh");
  const bodyDenied = await request(server, routeUrl(route), { body: "{}" });
  assert.equal(bodyDenied.status, 400);
  assertProvenance(bodyDenied, "fresh");
  assertContract(route, bodyDenied);
  for (const [event, expect] of [["checkContinue", "100-continue"], ["checkExpectation", "synthetic-unknown"]]) {
    const rejected = await request(server, routeUrl(route), { event, headers: { expect, "x-bark-scenario": "stale" } });
    assert.equal(rejected.status, 400);
    assertProvenance(rejected, "stale");
    assertContract(route, rejected);
    assert.equal(rejected.headers.connection, "close");
  }
  // A request that is not parseable HTTP cannot carry a trustworthy scenario
  // header, so the server must close instead of automatically emitting an
  // unlabelled HTTP response. Never echo malformed request bytes.
  const socket = { destroy: t.mock.fn(), write: t.mock.fn(), end: t.mock.fn() };
  assert.equal(server.emit("clientError", new Error("synthetic parser failure"), socket), true);
  assert.equal(socket.destroy.mock.callCount(), 1);
  assert.equal(socket.write.mock.callCount(), 0);
  assert.equal(socket.end.mock.callCount(), 0);
});

test("dev server: explicit non-test profile preserves actual compliance fences", async t => {
  profile(t, "production");
  const createDevServer = await loadDevServer();
  const server = createDevServer();
  for (const route of routes.filter(route => route.complianceTag)) {
    const result = await scenarioRequest(server, route);
    assert.equal(result.status, 501, route.path);
    assert.equal(result.body.error.code, "compliance-pending");
    assertContract(route, result);
    assertProvenance(result, "fresh");
  }
  const factual = await scenarioRequest(server, r1("discovery"));
  assert.equal(factual.status, 200);
  assertContract(r1("discovery"), factual);
  assert.equal(process.env.BARK_FRONTIER_PROFILE, "production");
});


test("dev server: only literal loopback binds are accepted; omitted host cannot become wildcard", async t => {
  const createDevServer = await loadDevServer();
  for (const host of ["0.0.0.0", "::", "192.0.2.1", "example.invalid", "localhost", "", "127.0.0.1.example.invalid"]) {
    assert.throws(() => createDevServer({ host }));
  }
  assert.throws(() => createDevServer({ scenario: "unlisted" }));
  const listen = t.mock.method(net.Server.prototype, "listen", function (...args) { return this; });
  const server = createDevServer({ host: "127.0.0.1" });
  assert.throws(() => server.listen(0, "0.0.0.0"));
  assert.throws(() => server.listen(0, "::"));
  assert.throws(() => server.listen({ port: 0, host: "192.0.2.1" }));
  assert.throws(() => server.listen("synthetic-socket-path"));
  assert.equal(listen.mock.callCount(), 0, "unsafe bind never reaches Node listen");
  server.listen(0);
  assert.equal(listen.mock.callCount(), 1);
  const args = listen.mock.calls[0].arguments;
  assert.equal(typeof args[0] === "object" ? args[0].host : args[1], "127.0.0.1");
  createDevServer({ host: "::1" }).listen(0);
  assert.equal(listen.mock.calls[1].arguments[1], "::1");
});

test("dev server: scenarios are deterministic pure transforms, not independent response fixtures", () => {
  assert.deepEqual(SCENARIOS, scenarios);
  const loaded = loadScenarios(); // derives all six in memory from the single synthetic seed
  const original = structuredClone(loaded.fresh);
  const fresh = loaded.fresh;
  for (const name of SCENARIOS) {
    const scene = scenarioFromFresh(fresh, name);
    assert.deepEqual(scene, loaded[name]);
    assert.equal(scene.synthetic, true);
    assert.equal(scene.r1.synthetic, true);
    assert.equal(scene.r2.synthetic, true);
    assert.equal(scene.scenario, name);
    assert.equal(scene.now, fresh.now);
    assert.notEqual(scene, fresh);
    assert.notEqual(scene.r1, fresh.r1);
    assert.notEqual(scene.r2, fresh.r2);
  }
  const stale = scenarioFromFresh(fresh, "stale");
  assert.equal(Date.parse(fresh.observedAt) - Date.parse(stale.observedAt), STALE_SECONDS * 1000);
  assert.equal(fresh.r2.observedAt - stale.r2.observedAt, STALE_SECONDS);
  assert.ok(fresh.r2.market.chart.candles.length > 0);
  for (const [index, candle] of fresh.r2.market.chart.candles.entries()) {
    assert.equal(candle.time - stale.r2.market.chart.candles[index].time, STALE_SECONDS);
  }
  const expectedPartial = structuredClone(fresh);
  expectedPartial.scenario = "partial";
  assert.ok(PARTIAL_FIELDS.length > 0);
  for (const field of PARTIAL_FIELDS) {
    const parts = field.split(".");
    const name = parts.pop();
    const parent = parts.reduce((node, part) => node[part], expectedPartial);
    assert.ok(Object.hasOwn(parent, name), `partial field ${field} must exist in fresh seed`);
    delete parent[name];
  }
  assert.deepEqual(scenarioFromFresh(fresh, "partial"), expectedPartial, "remove precisely the declared fields");
  assert.deepEqual(fresh, original, "transforms do not mutate their input");
  const reloaded = loadScenarios();
  assert.deepEqual(reloaded, loaded, "in-memory loads are deterministic");
  reloaded.fresh.r1.discovery[0].id = "synthetic-mutated";
  assert.deepEqual(loadScenarios(), loaded, "loads do not share mutable seed state");
  assert.throws(() => scenarioFromFresh({ ...fresh, synthetic: false }, "stale"));
  assert.throws(() => scenarioFromFresh(fresh, "unknown"));
});
