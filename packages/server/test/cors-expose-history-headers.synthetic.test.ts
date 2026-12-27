/**
 * A browser hides every response header that Access-Control-Expose-Headers does not name. The
 * chart routes report missing data only in headers, so an unlisted name turns "incomplete" into
 * silence. This suite reads the grant from real server responses that carry those headers.
 *
 * Synthetic and offline: hand-emitted requests and a temporary journal; nothing listens or connects.
 */
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { FileEventStore } from "@bark/runner";
import { createHttpSecurity, type HttpSecurityOptions } from "../src/http-security.js";
import { createServer } from "../src/server.js";

const ORIGIN = "https://synthetic.example";
const OTHER_ORIGIN = "https://other.example";
const CORS: HttpSecurityOptions = { cors: { allowedOrigins: [ORIGIN] } };
const UNAVAILABLE = "x-bark-chart-unavailable";
const UNPRICED = "x-bark-history-unpriced-trades";
const ADDED = [UNAVAILABLE, UNPRICED];

const mint = "synthetic-cors-history";
const CANDLES = "/tokens/" + mint + "/candles";
const CHART_ROUTES = [CANDLES, "/tokens/" + mint + "/chart.svg"];

function trade(slot: number, payload: Record<string, unknown> = { price: slot }) {
  const signature = "synthetic-cors-history-" + slot;
  return {
    synthetic: true as const, id: signature + ":pumpfun:trade:0", signature,
    slot, transactionIndex: 0, index: 0, kind: "trade" as const, source: "pumpfun" as const,
    mint, blockTime: slot * 60, payload: { baseSize: 1n, quoteSize: 1n, ...payload },
  };
}
/** The indexer's unknown-quote row: activity without a chart price. */
const unpriced = (slot: number) => trade(slot, { price: null, quoteMint: "unknown" });
/** A second quote denomination, which makes the chart alone unavailable. */
const otherQuote = (slot: number) => trade(slot, { price: 1, quoteMint: "synthetic-quote", quoteDecimals: 6 });

type Row = ReturnType<typeof trade>;
type Headers = Record<string, string>;

/** `null` builds the server without any `httpSecurity` option. */
function fixture(t: TestContext, rows: readonly Row[], httpSecurity: HttpSecurityOptions | null = CORS) {
  const dir = mkdtempSync(join(tmpdir(), "bark-cors-history-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const journal = join(dir, "events.synthetic.jsonl");
  const store = new FileEventStore(journal);
  store.append([...rows]);
  const server = createServer({
    store, now: () => 1_700_000_000, logger: { log() {} },
    ...(httpSecurity === null ? {} : { httpSecurity }),
  });
  const request = (method: string, url: string, headers: Headers, distinct?: Record<string, string[]>) => {
    let status = 0;
    let sent: Headers = {};
    const res = Object.assign(new EventEmitter(), {
      headersSent: false,
      writeHead(code: number, values: Headers) { status = code; sent = values; res.headersSent = true; },
      end() { res.emit("finish"); res.emit("close"); },
      destroy() { res.emit("close"); },
    });
    server.emit("request", { method, url, headers, ...(distinct ? { headersDistinct: distinct } : {}) }, res);
    assert.notEqual(status, 0, "the route answers synchronously: " + url);
    // Header names are case-insensitive on the wire, so compare them in one case.
    return { status, headers: Object.fromEntries(Object.entries(sent).map(([name, value]) => [name.toLowerCase(), value])) };
  };
  return { journal, request, get: (url: string, origin?: string) => request("GET", url, origin === undefined ? {} : { origin }) };
}

/** The names a browser would let a script read, exactly as the Fetch standard splits the list. */
const exposedNames = (headers: Headers): string[] =>
  (headers["access-control-expose-headers"] ?? "").split(",").map(name => name.trim().toLowerCase());
const corsNames = (headers: Headers): string[] =>
  Object.keys(headers).filter(name => name.toLowerCase().startsWith("access-control-"));

function assertExposed(headers: Headers, label: string) {
  assert.equal(headers["access-control-allow-origin"], ORIGIN, label);
  const names = exposedNames(headers);
  for (const added of ADDED) assert.equal(names.filter(name => name === added).length, 1, label + " " + added);
  assert.deepEqual(names.slice(-2), ADDED, label + ": appended in this order");
  assert.equal(new Set(names).size, names.length, label + ": no name is listed twice");
}

test("an allowed origin can read the unpriced-trade count on chart routes", t => {
  const h = fixture(t, [trade(1), unpriced(2), unpriced(3)]);
  for (const path of CHART_ROUTES) {
    const { status, headers } = h.get(path, ORIGIN);
    assert.equal(status, 200, path);
    assert.equal(headers[UNPRICED], "2", path);
    assert.equal(headers[UNAVAILABLE], undefined, path);
    assertExposed(headers, path);
  }
});

test("an allowed origin can read why a chart is unavailable", t => {
  for (const [reason, rows] of [
    ["mixed-denominations", [trade(1), otherQuote(2)]],
    ["unpriced-only", [unpriced(1)]],
  ] as const) {
    const h = fixture(t, rows);
    for (const path of CHART_ROUTES) {
      const { status, headers } = h.get(path, ORIGIN);
      assert.equal(status, 404, reason + " " + path);
      assert.equal(headers[UNAVAILABLE], reason, path);
      assertExposed(headers, reason + " " + path);
    }
  }
});

test("the grant is the same constant when no chart warning applies", t => {
  const h = fixture(t, [trade(1)]);
  for (const [path, expected] of [["/health", 200], [CANDLES, 200], ["/synthetic-unknown", 404]] as const) {
    const { status, headers } = h.get(path, ORIGIN);
    assert.equal(status, expected, path);
    for (const name of ADDED) assert.equal(headers[name], undefined, path + " " + name);
    assertExposed(headers, path);
  }
  for (const credentials of [false, true]) {
    const security = createHttpSecurity({ cors: { allowedOrigins: [ORIGIN], credentials } });
    assertExposed(security.headers(ORIGIN), "credentials " + credentials);
  }
});

test("every x-bark header the history routes send is readable by an allowed origin", t => {
  const sent = new Set<string>();
  const collect = (headers: Headers) => {
    const exposed = exposedNames(headers);
    for (const name of Object.keys(headers).filter(header => header.startsWith("x-bark-"))) {
      assert.ok(exposed.includes(name), name + " is sent but a browser cannot read it");
      sent.add(name);
    }
  };
  const priced = fixture(t, [trade(1), trade(2), unpriced(3)]);
  const mixed = fixture(t, [trade(1), otherQuote(2)]);
  for (const h of [priced, mixed]) {
    h.get(CANDLES, ORIGIN);
    rmSync(h.journal); // the retained view is now served as explicitly stale
    for (const path of CHART_ROUTES) for (const query of ["", "?limit=1"]) collect(h.get(path + query, ORIGIN).headers);
  }
  // All five names were really observed, so the loop above did not pass on empty input.
  assert.deepEqual([...sent].sort(), [
    UNAVAILABLE, "x-bark-history-cursor", "x-bark-history-partial", "x-bark-history-stale", UNPRICED,
  ]);
});

test("an admitted preflight carries both names exactly once", t => {
  const h = fixture(t, [trade(1)]);
  for (const path of CHART_ROUTES) {
    const { status, headers } = h.request("OPTIONS", path, { origin: ORIGIN, "access-control-request-method": "GET" });
    assert.equal(status, 204, path);
    assert.equal(headers["access-control-allow-methods"], "GET", path);
    assertExposed(headers, "preflight " + path);
  }
  const direct = createHttpSecurity(CORS).preflight(ORIGIN, "GET", "authorization", ["GET"]);
  assert.ok(direct);
  assertExposed(direct, "direct preflight");
});

test("disallowed, missing and unconfigured origins get no access-control header at all", t => {
  const rows = [trade(1), unpriced(2)];
  const configured = fixture(t, rows);
  const unconfigured = fixture(t, rows, {});
  const defaults = fixture(t, rows, null);
  const cases: readonly (readonly [string, ReturnType<typeof fixture>, string | undefined])[] = [
    ["disallowed", configured, OTHER_ORIGIN],
    ["trailing slash", configured, ORIGIN + "/"],
    ["other case", configured, ORIGIN.toUpperCase()],
    ["opaque", configured, "null"],
    ["missing", configured, undefined],
    ["empty options", unconfigured, ORIGIN],
    ["no options", defaults, ORIGIN],
  ];
  for (const [label, h, origin] of cases) {
    // The warning itself is still sent; only the cross-origin grant is absent.
    const normal = h.get(CANDLES, origin);
    assert.equal(normal.status, 200, label);
    assert.equal(normal.headers[UNPRICED], "1", label);
    assert.deepEqual(corsNames(normal.headers), [], label);
    const failed = h.get("/synthetic-unknown", origin);
    assert.equal(failed.status, 404, label);
    assert.deepEqual(corsNames(failed.headers), [], label + " error");
    const preflight = h.request("OPTIONS", CANDLES,
      { ...(origin === undefined ? {} : { origin }), "access-control-request-method": "GET" });
    assert.equal(preflight.status, 403, label);
    assert.deepEqual(corsNames(preflight.headers), [], label + " preflight");
  }
  // Two Origin values are ambiguous: neither one is trusted, even though the first is allowed.
  const twice = configured.request("GET", CANDLES, { origin: ORIGIN }, { origin: [ORIGIN, OTHER_ORIGIN] });
  assert.equal(twice.status, 200);
  assert.deepEqual(corsNames(twice.headers), []);
  for (const options of [undefined, {}, { tlsTerminated: true }]) {
    const security = createHttpSecurity(options);
    assert.deepEqual(corsNames(security.headers(ORIGIN)), []);
    assert.equal(security.preflight(ORIGIN, "GET", undefined, ["GET"]), null);
  }
  assert.deepEqual(corsNames(createHttpSecurity({ cors: { allowedOrigins: [] } }).headers(ORIGIN)), []);
});
