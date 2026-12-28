import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { ROUTES } from "@bark/api";
import { renderRoutesDoc, validateRoutesDoc } from "./routes-doc.mjs";

// Synthetic contract: no route, scope grant or command below describes a deployed service.
const route = (method, path, extra = {}) => ({ method, path, auth: "key", rateLimit: { windowSeconds: 60, max: 20 }, description: "read a synthetic thing", ...extra });
const policy = (method, scope, idempotencyRequired, status = "requires-configuration") => ({
  cli: null, why: "synthetic reason", method, scope, idempotencyRequired, status, evidenceShape: "synthetic shape",
  ...(status === "requires-configuration" ? { whenUnconfigured: { status: 501, code: "not_implemented" } } : {}),
});
/** One route per shape the reference treats differently. The webhook and watchlist paths match no scoped
 * prefix, so only their scope field puts them in the policy table. */
const contract = () => ({
  routes: [
    route("GET", "/health", { auth: "none", rateLimit: { windowSeconds: 10, max: 600 } }),
    route("GET", "/tokens/:mint/page", { auth: "none", responseType: "html" }),
    route("GET", "/metrics", { requiredScope: "admin", responseType: "text" }),
    route("POST", "/launchpad/projects", { launchpadScope: "launchpad:write", idempotencyRequired: true }),
    route("POST", "/launchpad/projects/:projectId/claims", { launchpadScope: "launchpad:claim", idempotencyRequired: true, description: "claim (frontier pending)" }),
    route("GET", "/market/discovery", { auth: "none", marketScope: "public" }),
    route("GET", "/v1/webhooks", { webhookScope: "read" }),
    route("POST", "/v1/webhooks/:webhookId", { webhookScope: "read+webhook-write", idempotencyRequired: true }),
    route("GET", "/v1/watchlists", { watchlistScope: "read" }),
    route("POST", "/v1/watchlists/:watchlistId", { watchlistScope: "read+watchlist-write", idempotencyRequired: true }),
  ],
  surfaces: {
    "/health": { cli: null, why: "synthetic reason" },
    "/tokens/:mint/page": { cli: "page", why: "same page" },
    "/metrics": { cli: null, why: "synthetic reason" },
    "/launchpad/projects": policy("POST", "launchpad:write", true, "scaffold"),
    "/launchpad/projects/:projectId/claims": policy("POST", "launchpad:claim", true, "frontier-pending"),
    "/market/discovery": policy("GET", "public", false),
    "/v1/webhooks": policy("GET", "read", false),
    "/v1/webhooks/:webhookId": policy("POST", "read+webhook-write", true),
    "/v1/watchlists": policy("GET", "read", false),
    "/v1/watchlists/:watchlistId": policy("POST", "read+watchlist-write", true),
  },
  commands: [{ name: "page" }, { name: "watch" }],
  serve: "Ask GET /health first. Then open GET /tokens/:mint/page.",
});
const realInput = () => {
  const read = path => readFileSync(new URL("../" + path, import.meta.url), "utf8");
  return { routes: ROUTES, surfaces: JSON.parse(read("docs/surfaces.json")).routes, commands: JSON.parse(read("docs/commands.json")).commands, serve: read("docs/serve.md") };
};
/** The contract with one planted fault. */
const broken = edit => {
  const input = contract();
  edit(input);
  return input;
};
const at = (input, path) => input.routes.find(candidate => candidate.path === path);
/** Exactly these problems, twice in a row, and no page from the same input. */
const reports = (input, expected, label) => {
  assert.deepEqual(validateRoutesDoc(input), expected, label);
  assert.deepEqual(validateRoutesDoc(input), expected, label);
  assert.throws(() => renderRoutesDoc(input), { name: "Error", message: "cannot render the route reference: " + expected.join("; ") }, label);
};
const notInTable = endpoint => "docs/serve.md mentions " + endpoint + " but the route table does not have it";
const notACommand = (path, name) => path + " names CLI command " + name + ", which docs/commands.json does not have";
const tableRows = page => page.split("\n").filter(line => /^\| (?:GET|POST) \|/.test(line));
const reversed = value => Object.fromEntries(Object.entries(value).reverse());
const frozen = value => {
  if (value !== null && typeof value === "object") Object.values(Object.freeze(value)).forEach(frozen);
  return value;
};

test("the real tables validate and render the committed page exactly", () => {
  assert.deepEqual(validateRoutesDoc(realInput()), []);
  const committed = readFileSync(new URL("../docs/routes.md", import.meta.url), "utf8");
  // A plain comparison keeps a failure short, because the page is about 67 kB.
  assert.ok(renderRoutesDoc(realInput()) === committed, "docs/routes.md differs from the rendered page");
});

test("no real route is exempt from the surfaces check", () => {
  const input = realInput();
  assert.ok(input.routes.length > 100);
  for (const { path } of input.routes) {
    const { [path]: removed, ...surfaces } = input.surfaces;
    assert.ok(removed !== undefined, path);
    assert.deepEqual(validateRoutesDoc({ ...input, surfaces }), ["route " + path + " has no entry in docs/surfaces.json"]);
  }
});

test("every kind of route renders its exact rows in table order", () => {
  assert.deepEqual(validateRoutesDoc(contract()), []);
  const page = renderRoutesDoc(contract());
  const [reference, policies] = page.split("\n## ");
  assert.deepEqual(tableRows(reference), [
    "| GET | /health | none | 600 / 10s | json | none | read a synthetic thing |",
    "| GET | /tokens/:mint/page | none | 20 / 60s | html | page | read a synthetic thing |",
    "| GET | /metrics | key | 20 / 60s | text | none | read a synthetic thing |",
    "| POST | /launchpad/projects | key | 20 / 60s | json | none | read a synthetic thing |",
    "| POST | /launchpad/projects/:projectId/claims | key | 20 / 60s | json | none | claim (frontier pending) |",
    "| GET | /market/discovery | none | 20 / 60s | json | none | read a synthetic thing |",
    "| GET | /v1/webhooks | key | 20 / 60s | json | none | read a synthetic thing |",
    "| POST | /v1/webhooks/:webhookId | key | 20 / 60s | json | none | read a synthetic thing |",
    "| GET | /v1/watchlists | key | 20 / 60s | json | none | read a synthetic thing |",
    "| POST | /v1/watchlists/:watchlistId | key | 20 / 60s | json | none | read a synthetic thing |",
  ]);
  const configured = "requires-configuration; 501 not_implemented when unconfigured";
  assert.deepEqual(tableRows(policies), [
    "| POST | /launchpad/projects | launchpad:write | yes | scaffold | synthetic shape |",
    "| POST | /launchpad/projects/:projectId/claims | launchpad:claim | yes | frontier-pending (501) | synthetic shape |",
    "| GET | /market/discovery | public | no | " + configured + " | synthetic shape |",
    "| GET | /v1/webhooks | read | no | " + configured + " | synthetic shape |",
    "| POST | /v1/webhooks/:webhookId | read+webhook-write | yes | " + configured + " | synthetic shape |",
    "| GET | /v1/watchlists | read | no | " + configured + " | synthetic shape |",
    "| POST | /v1/watchlists/:watchlistId | read+watchlist-write | yes | " + configured + " | synthetic shape |",
  ]);
  assert.ok(page.startsWith("# Routes\n\nGenerated from the route table"));
  assert.ok(page.endsWith(" |\n") && !page.includes("\r") && !page.includes("undefined"));
});

test("repeated runs give identical bytes and leave the input alone", () => {
  const expected = renderRoutesDoc(contract());
  const input = frozen(contract());
  for (let run = 0; run < 5; run += 1) assert.equal(renderRoutesDoc(input), expected);
  assert.deepEqual(input, contract());
});

test("key order and command order never reach the page, but route order does", () => {
  const input = contract();
  const shuffled = {
    routes: input.routes.map(item => reversed({ ...item, rateLimit: reversed(item.rateLimit) })),
    surfaces: reversed(Object.fromEntries(Object.entries(input.surfaces).map(([path, entry]) => [path, reversed(entry)]))),
    commands: input.commands.toReversed(),
    serve: input.serve,
  };
  assert.notEqual(JSON.stringify(shuffled), JSON.stringify(input));
  assert.equal(renderRoutesDoc(shuffled), renderRoutesDoc(input));
  const moved = renderRoutesDoc({ ...input, routes: input.routes.toReversed() });
  assert.notEqual(moved, renderRoutesDoc(input));
  assert.deepEqual(tableRows(moved).toSorted(), tableRows(renderRoutesDoc(input)).toSorted());
});

test("a path declared twice is reported, whatever its method", () => {
  const repeat = "the route table repeats /health";
  reports(broken(input => input.routes.push(route("GET", "/health"))), [repeat]);
  // docs/surfaces.json is keyed by path, so a second method would share the first entry.
  reports(broken(input => input.routes.push(route("POST", "/health"))), [repeat]);
  reports(broken(input => input.routes.push(route("GET", "/health"), route("GET", "/health"))), [repeat, repeat]);
});

test("surfaces entries and the route table describe the same paths", () => {
  reports(broken(input => { delete input.surfaces["/health"]; }), ["route /health has no entry in docs/surfaces.json"]);
  reports(broken(input => { delete input.surfaces["/v1/webhooks"]; }), ["route /v1/webhooks has no entry in docs/surfaces.json"]);
  reports(broken(input => { input.surfaces["/gone"] = { cli: null, why: "synthetic reason" }; }), ["docs/surfaces.json describes /gone, which is not a route"]);
  // An inherited key is not a declaration.
  reports(broken(input => {
    const { "/health": inherited, ...own } = input.surfaces;
    input.surfaces = Object.assign(Object.create({ "/health": inherited }), own);
  }), ["route /health has no entry in docs/surfaces.json"]);
});

test("a CLI counterpart is a documented command or null with a reason, nothing else", () => {
  const noReason = "/health has no CLI counterpart and no reason";
  const notAName = "/health has a cli value that is not text or null";
  const malformed = "/health has a malformed entry in docs/surfaces.json";
  for (const [entry, problem] of [
    [{ cli: "invented", why: "synthetic reason" }, notACommand("/health", "invented")],
    [{ cli: "Page", why: "synthetic reason" }, notACommand("/health", "Page")],
    [{ cli: "", why: "synthetic reason" }, notACommand("/health", "")],
    [{ cli: null }, noReason],
    [{ cli: null, why: "too short" }, noReason],
    [{ cli: null, why: " ".repeat(20) }, noReason],
    [{ cli: null, why: ["synthetic reason"] }, noReason],
    [{ why: "synthetic reason" }, notAName],
    [{ cli: ["page"], why: "synthetic reason" }, notAName],
    [{ cli: { toString: 1, valueOf: 1 }, why: "synthetic reason" }, notAName],
    [null, malformed],
    ["page", malformed],
    [["page"], malformed],
  ]) reports(broken(input => { input.surfaces["/health"] = entry; }), [problem], JSON.stringify(entry));
  reports(broken(input => { input.commands = [{ name: "watch" }]; }), [notACommand("/tokens/:mint/page", "page")]);
});

test("webhook and watchlist routes report every policy drift by path", () => {
  const unconfigured = " must document the unconfigured-service 501 not_implemented response";
  for (const path of ["/v1/webhooks", "/v1/webhooks/:webhookId", "/v1/watchlists", "/v1/watchlists/:watchlistId"]) {
    const entry = contract().surfaces[path];
    for (const [change, problem] of [
      [{ method: entry.method === "GET" ? "POST" : "GET" }, " has a method that disagrees with the route table"],
      [{ scope: "admin" }, " has a scope that disagrees with the route table"],
      [{ scope: undefined }, " has a scope that disagrees with the route table"],
      [{ idempotencyRequired: !entry.idempotencyRequired }, " has an idempotency requirement that disagrees with the route table"],
      [{ idempotencyRequired: undefined }, " has an idempotency requirement that disagrees with the route table"],
      [{ status: "scaffold" }, " has an incorrect implementation status; expected requires-configuration"],
      [{ whenUnconfigured: undefined }, unconfigured],
      [{ whenUnconfigured: { status: 503, code: "not_implemented" } }, unconfigured],
      [{ whenUnconfigured: { status: 501, code: "frontier-pending" } }, unconfigured],
      [{ evidenceShape: undefined }, " has no evidence shape"],
      [{ evidenceShape: "  " }, " has no evidence shape"],
      [{ evidenceShape: "observed | unknown" }, " has an evidence shape that breaks the table"],
    ]) reports(broken(input => { Object.assign(input.surfaces[path], change); }), [path + problem], path + " " + JSON.stringify(change));
  }
});

test("a scoped route that loses its scope in the table is reported, not dropped", () => {
  for (const [path, field] of [["/v1/webhooks", "webhookScope"], ["/v1/watchlists", "watchlistScope"]]) {
    reports(broken(input => { delete at(input, path)[field]; }),
      ["method", "scope", "idempotencyRequired", "status", "whenUnconfigured", "evidenceShape"]
        .map(declared => path + " documents " + declared + " but the route table gives it no policy scope"));
  }
  // The path prefix alone keeps a market route in the policy table, with or without a scope.
  reports(broken(input => { delete at(input, "/market/discovery").marketScope; }), ["/market/discovery has a scope that disagrees with the route table"]);
});

test("a scope field the reference cannot place is refused", () => {
  reports(broken(input => { at(input, "/health").inventedScope = "read"; }), ["GET /health has an unknown scope field: inventedScope"]);
  reports(broken(input => { at(input, "/v1/webhooks").watchlistScope = "read"; }), ["GET /v1/webhooks has more than one policy scope: webhookScope, watchlistScope"]);
  for (const value of [null, "", " ", 7, "read | admin"]) {
    reports(broken(input => { at(input, "/v1/webhooks").webhookScope = value; }), ["GET /v1/webhooks has no usable value for webhookScope"], String(value));
  }
});

test("a launchpad route keeps its frontier denial apart from missing configuration", () => {
  const claims = "/launchpad/projects/:projectId/claims";
  reports(broken(input => { input.surfaces[claims].status = "scaffold"; }), [claims + " has an incorrect implementation status; expected frontier-pending"]);
  reports(broken(input => { input.surfaces["/launchpad/projects"].status = "frontier-pending"; }), ["/launchpad/projects has an incorrect implementation status; expected scaffold"]);
  for (const whenUnconfigured of [{ status: 501, code: "not_implemented" }, null]) {
    reports(broken(input => { input.surfaces[claims].whenUnconfigured = whenUnconfigured; }), [claims + " must distinguish a launchpad denial from the service configuration error"]);
  }
});

test("serve.md may only mention endpoints of the route table", () => {
  const mentions = (serve, expected) => reports(broken(input => { input.serve = serve; }), expected, serve);
  mentions("GET /gone and GET /health", [notInTable("GET /gone")]);
  mentions("POST /health", [notInTable("POST /health")]);
  mentions("DELETE /health", [notInTable("DELETE /health")]);
  mentions("GET /healthz.", [notInTable("GET /healthz")]);
  mentions("This page lists no endpoint.", ["docs/serve.md mentions no route"]);
  assert.deepEqual(validateRoutesDoc({ ...contract(), serve: "`GET /health`, (GET /metrics), GET /health..." }), []);
});

test("a missing or malformed document is a problem, not a crash", () => {
  const missing = {
    routes: "the route table is missing or empty",
    surfaces: "docs/surfaces.json has no routes object",
    commands: "docs/commands.json has no commands",
    serve: "docs/serve.md is missing or empty",
  };
  for (const input of [undefined, null, {}, [], "text"]) reports(input, Object.values(missing), String(input));
  for (const [field, problem] of Object.entries(missing)) {
    for (const value of [undefined, null, 7, "", " ", [], field === "surfaces" ? "text" : {}]) {
      reports({ ...contract(), [field]: value }, [problem], field + " " + JSON.stringify(value));
    }
  }
});

test("malformed route entries are named by position or endpoint", () => {
  const second = (change, problem) => reports(broken(input => { input.routes[1] = change(input.routes[1]); }), [problem], problem);
  for (const value of [null, undefined, "GET /health", ["GET"]]) second(() => value, "route table entry 2 is not a route");
  for (const path of [undefined, 7, "", "health", "/a b", "/a|b", "/a\nb"]) second(item => ({ ...item, path }), "route table entry 2 has no usable path");
  for (const method of [undefined, "get", "DELETE", Symbol("GET")]) second(item => ({ ...item, method }), "/tokens/:mint/page has an unknown method");
  const name = "GET /tokens/:mint/page";
  for (const auth of [undefined, "admin", "None"]) second(item => ({ ...item, auth }), name + " has an unknown auth mode");
  for (const rateLimit of [undefined, null, {}, { max: 5 }, { max: 0, windowSeconds: 60 }, { max: 5, windowSeconds: -1 }, { max: NaN, windowSeconds: 60 }, { max: "5", windowSeconds: 60 }, { max: 1.5, windowSeconds: 60 }]) {
    second(item => ({ ...item, rateLimit }), name + " has no usable rate limit");
  }
  for (const responseType of [null, "", "xml"]) second(item => ({ ...item, responseType }), name + " has an unknown response type");
  for (const description of [undefined, "", "short", " ".repeat(12), 12345678]) second(item => ({ ...item, description }), name + " has no description");
  for (const description of ["one | two cells", "one line\nand another", "one line\rand another"]) second(item => ({ ...item, description }), name + " has a description that breaks the table");
  for (const idempotencyRequired of [null, "true", 1]) second(item => ({ ...item, idempotencyRequired }), name + " has an idempotency flag that is not a boolean");
  // A hole in the list counts as a missing route.
  reports(broken(input => { delete input.routes[1]; }), ["route table entry 2 is not a route"]);
});

test("malformed command entries are named by position", () => {
  for (const entry of [null, undefined, "watch", {}, { name: "" }, { name: 7 }, { name: "a|b" }]) {
    reports(broken(input => { input.commands[1] = entry; }), ["docs/commands.json entry 2 has no usable name"], JSON.stringify(entry));
  }
});

test("independent faults are all reported in one run", () => {
  reports(broken(input => {
    input.routes.push(route("GET", "/health"));
    delete input.surfaces["/metrics"];
    input.surfaces["/tokens/:mint/page"].cli = "invented";
    input.surfaces["/v1/webhooks"].scope = "admin";
    input.surfaces["/v1/watchlists"].method = "POST";
    input.serve += " Never GET /gone.";
  }), [
    "the route table repeats /health",
    "route /metrics has no entry in docs/surfaces.json",
    notACommand("/tokens/:mint/page", "invented"),
    "/v1/webhooks has a scope that disagrees with the route table",
    "/v1/watchlists has a method that disagrees with the route table",
    notInTable("GET /gone"),
  ]);
});

const script = fileURLToPath(new URL("./routes-doc.mjs", import.meta.url));
const run = (cwd, ...args) => {
  const { status, signal, stdout, stderr } = spawnSync(process.execPath, args, { cwd, encoding: "utf8" });
  assert.equal(signal, null);
  return { status, stdout, stderr };
};
/** A temporary checkout that holds only what the command reads. */
const checkout = (t, { routes, surfaces, commands, serve } = contract()) => {
  const root = mkdtempSync(join(tmpdir(), "routes-doc-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const write = (path, text) => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  };
  write("package.json", JSON.stringify({ type: "module" }));
  write("packages/api/dist/src/routes.js", "export const ROUTES = " + JSON.stringify(routes) + ";\n");
  write("docs/surfaces.json", JSON.stringify({ routes: surfaces }));
  write("docs/commands.json", JSON.stringify({ commands }));
  write("docs/serve.md", serve);
  return { root, write, page: () => readFileSync(join(root, "docs/routes.md"), "utf8") };
};

test("importing the module reads, writes and prints nothing", t => {
  const root = mkdtempSync(join(tmpdir(), "routes-doc-import-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const load = "await import(" + JSON.stringify(new URL("./routes-doc.mjs", import.meta.url).href) + ")";
  // The empty directory has none of the files the command needs.
  assert.deepEqual(run(root, "--input-type=module", "-e", load), { status: 0, stdout: "", stderr: "" });
  assert.deepEqual(readdirSync(root), []);
});

test("the command writes the page once and --check then accepts it", t => {
  const { root, write, page } = checkout(t);
  assert.deepEqual(run(root, script), { status: 0, stdout: "wrote docs/routes.md: 10 routes\n", stderr: "" });
  assert.equal(page(), renderRoutesDoc(contract()));
  assert.deepEqual(run(root, script, "--check"), { status: 0, stdout: "route reference ok: 10 routes described\n", stderr: "" });
  write("docs/routes.md", page() + "\n");
  const stale = page();
  assert.deepEqual(run(root, script, "--check"), { status: 1, stdout: "docs/routes.md is stale; run node scripts/routes-doc.mjs\n", stderr: "" });
  assert.equal(page(), stale);
});

test("the command lists every problem and leaves the page untouched", t => {
  const { root, write, page } = checkout(t, broken(input => {
    delete input.surfaces["/health"];
    input.serve = "GET /gone";
  }));
  write("docs/routes.md", "previous page\n");
  const stdout = ["route reference failed:", "route /health has no entry in docs/surfaces.json", notInTable("GET /gone")].join("\n  - ") + "\n";
  assert.deepEqual(run(root, script, "--check"), { status: 1, stdout, stderr: "" });
  assert.deepEqual(run(root, script), { status: 1, stdout, stderr: "" });
  assert.equal(page(), "previous page\n");
});

test("an unreadable input fails the command and names the file", t => {
  for (const [path, text] of [
    ["docs/surfaces.json", "{"], ["docs/commands.json", "{"], ["docs/surfaces.json", null], ["docs/commands.json", null],
    ["docs/serve.md", null], ["docs/routes.md", null], ["packages/api/dist/src/routes.js", null],
  ]) {
    const { root, write } = checkout(t);
    write("docs/routes.md", renderRoutesDoc(contract()));
    if (text === null) rmSync(join(root, path));
    else write(path, text);
    const { status, stdout, stderr } = run(root, script, "--check");
    assert.equal(status, 1, path);
    assert.equal(stdout, "", path);
    assert.ok(stderr.startsWith("route reference failed: ") && stderr.includes(path), path + ": " + stderr);
  }
  for (const [path, problem] of [["docs/surfaces.json", "docs/surfaces.json has no routes object"], ["docs/commands.json", "docs/commands.json has no commands"]]) {
    const { root, write } = checkout(t);
    write(path, "null");
    assert.deepEqual(run(root, script), { status: 1, stdout: "route reference failed:\n  - " + problem + "\n", stderr: "" });
    assert.ok(!readdirSync(join(root, "docs")).includes("routes.md"));
  }
});
