#!/usr/bin/env node
/**
 * Synthetic-only local R1/R2 contract server. Compose the actual server, not hand-written DTOs.
 * No external services, provider configuration, wallet, transaction or user principal.
 */
import { createServer as httpServer } from "node:http";
import { pathToFileURL } from "node:url";
import { apiError, matchRoute } from "@bark/api";
import { issueKey, KeyStore } from "@bark/auth";
import { createServer } from "@bark/server";
import { loadScenarios, SCENARIOS } from "./dev-server-scenarios.mjs";
import { createR1Options } from "./dev-server-r1.mjs";
import { createR2Options } from "./dev-server-r2.mjs";

export const SCENARIO_HEADER = "x-bark-scenario";
export const SYNTHETIC_HEADER = "x-bark-synthetic";
function loopback(host) {
  // Literal addresses only: DNS, Unix sockets, unspecified addresses and passed handles are not allowed.
  if (host !== "127.0.0.1" && host !== "::1") throw new Error("Contract dev server requires a literal loopback address");
  return host;
}

export function createDevServer({ scenario = "fresh", host = "127.0.0.1" } = {}) {
  loopback(host);
  if (!SCENARIOS.includes(scenario)) throw new Error("Unknown synthetic scenario");
  const scenarios = loadScenarios();
  const started = performance.now();
  const compositions = Object.create(null);
  for (const name of SCENARIOS) {
    const seed = scenarios[name];
    // Ephemeral in-process API authentication only, not a stored or displayed key, and no trade scope.
    const issued = issueKey({ scopes: ["read", "admin"], label: "synthetic contract dev server", now: seed.now });
    const keys = new KeyStore([{ ...issued.record, id: "synthetic-dev-principal" }]);
    const context = { principalId: "synthetic-dev-principal", projectId: seed.projectId, now: seed.now };
    const compose = (allowModerationRead = false) => createServer({
      // The R1/R2 routes use the explicitly injected stores below, not the legacy event store.
      // Fail if a future route inadvertently reaches a legacy store rather than opening any file.
      store: Object.freeze({}),
      keys,
      now: () => seed.now + Math.floor((performance.now() - started) / 1000),
      logger: { log() {} }, // Do not construct the default logger that can read a host wallet salt.
      r1: createR1Options(seed, keys, context.principalId),
      r2: createR2Options(seed, { ...context, allowModerationRead }),
    });
    compositions[name] = { handler: compose(), authorization: "Bearer " + issued.key,
      // The pending social grant refuses publication at the shared bind. Own
      // moderation is not a publication route; keep its separate fixture bind
      // available so its real handler and contract are not overwritten.
      moderation: name === "compliance-pending" ? compose(true) : null,
    };
  }
  function envelope(req, res) {
    const requested = req.headers[SCENARIO_HEADER];
    const valid = requested === undefined || SCENARIOS.includes(requested);
    const selected = valid ? requested ?? scenario : scenario;
    // Transport-level envelope preserves the closed OpenAPI JSON schemas, including error bodies.
    res.setHeader(SYNTHETIC_HEADER, "true");
    res.setHeader(SCENARIO_HEADER, selected);
    res.setHeader("cache-control", "no-store");
    return { valid, selected };
  }
  function reject(res, status, code, message) {
    res.writeHead(status, { "content-type": "application/json; charset=utf-8" });
    res.end(JSON.stringify(apiError(code, message, "synthetic-dev-request")));
  }
  const server = httpServer((req, res) => {
    const { valid, selected } = envelope(req, res);
    if (!valid) return reject(res, 400, "bad_request", "unknown synthetic scenario");
    let match;
    try {
      // Only origin-form requests to the declared GET view routes can be dispatched.
      if (req.method === "GET" && req.url?.startsWith("/") && !req.url.startsWith("//") && !req.url.includes("\\")) {
        const url = new URL(req.url, "http://127.0.0.1");
        match = matchRoute("GET", url.pathname);
      }
    } catch {
      return reject(res, 400, "bad_request", "invalid view request");
    }
    if (!match || (match.route.r1Scope === undefined && match.route.r2Scope === undefined))
      return reject(res, 404, "not_found", "only contract read-model routes are available");
    const { handler, authorization, moderation } = compositions[selected];
    const target = match.route.path === "/v1/views/r2/moderation" && moderation ? moderation : handler;
    // Untrusted incoming auth is never verified against host credentials, persisted, or forwarded.
    req.headers.authorization = authorization;
    target.emit("request", req, res);
  });
  const listen = server.listen.bind(server);
  server.listen = (port, address = host, callback) => {
    if (!Number.isInteger(port) || port < 0 || port > 65535)
      throw new Error("Contract dev server requires a numeric TCP port");
    if (typeof address === "function") return listen(port, host, address);
    return listen(port, loopback(address), callback);
  };
  // Read-only requests never need a body negotiation. Suppress Node's automatic
  // unlabelled 100 Continue or 417 responses as well.
  const rejectExpectation = (req, res) => {
    envelope(req, res);
    res.setHeader("connection", "close");
    reject(res, 400, "bad_request", "read-model routes do not accept expectations");
  };
  server.on("checkContinue", rejectExpectation);
  server.on("checkExpectation", rejectExpectation);
  // Avoid Node's unlabelled automatic 400/431 on parser errors, and don't echo request bytes.
  server.on("clientError", (_error, socket) => {
    socket.destroy();
  });
  return server;
}

function args(argv) {
  const options = { host: "127.0.0.1", port: 4174, scenario: "fresh" };
  const seen = new Set();
  for (let i = 0; i < argv.length; i += 2) {
    const flag = argv[i];
    const value = argv[i + 1];
    if (!["--host", "--port", "--scenario"].includes(flag) || value === undefined || seen.has(flag))
      throw new Error("Usage: node scripts/dev-server.mjs [--host 127.0.0.1|::1] [--port 4174] [--scenario fresh]");
    seen.add(flag);
    if (flag === "--port") {
      if (!/^(0|[1-9][0-9]{0,4})$/.test(value) || Number(value) > 65535)
        throw new Error("Invalid TCP port");
      options.port = Number(value);
    } else {
      options[flag.slice(2)] = value;
    }
  }
  return options;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const { port, ...options } = args(process.argv.slice(2));
    const server = createDevServer(options);
    server.on("error", () => { console.error("Synthetic contract dev server could not listen"); process.exitCode = 1; });
    server.listen(port, () => {
      const address = server.address();
      const display = address.family === "IPv6" ? "[" + address.address + "]" : address.address;
      console.log("Synthetic contract dev server: http://" + display + ":" + address.port + " (scenario " + options.scenario + ")");
    });
    for (const signal of ["SIGINT", "SIGTERM"]) process.once(signal, () => server.close());
  } catch (error) {
    console.error(error.message);
    process.exitCode = 2;
  }
}
