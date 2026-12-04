#!/usr/bin/env node
/**
 * Serve: one process, three parts.
 *
 * The pieces exist and are tested separately - FileEventStore, startScheduler, createServer - but
 * nothing wired them together, so 'deploy the read path' meant assembling them yourself. This is
 * that assembly, with the two things a deployment needs that a library cannot decide for you:
 * where the data lives, and whether an indexer is running at all.
 *
 * The fetcher is supplied via --fetcher ./my-fetcher.mjs exporting fetchBatch(signal).
 * The AbortSignal requests cancellation during shutdown; legacy zero-argument fetchers still work.
 * Without a fetcher the server runs and /health honestly reports indexer: null.
 *
 * Usage:
 *   node scripts/serve.mjs --self-test        start, hit /health, exit 0/1 (CI)
 *   node scripts/serve.mjs                    serve with an empty indexer
 *   node scripts/serve.mjs --fetcher ./f.mjs  serve and index
 *   node scripts/serve.mjs --patrol           serve to the edge of a small live check, then exit
 */

import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { FileEventStore, startScheduler } from "../packages/runner/dist/src/index.js";
import { issueKey, KeyStore } from "../packages/auth/dist/src/keys.js";
import { createServer } from "../packages/server/dist/src/server.js";
import { parseDexScreenerPairs, summariseDexVenues } from "../packages/venues/dist/src/dexscreener-pairs.js";
import { readFileSync, statSync } from "node:fs";
import { closeGracefully } from "../packages/server/dist/src/shutdown.js";

function arg(name, fallback) {
  const index = process.argv.indexOf("--" + name);
  if (index === -1) return fallback;
  const value = process.argv[index + 1];
  return value === undefined || value.startsWith("--") ? fallback : value;
}

// an unknown flag used to be accepted silently, which is how a documented --store looked like it worked
const KNOWN_FLAGS = new Set(["port", "data", "interval", "fetcher", "self-test", "venues", "venues-max-age"]);
const unknownFlags = [];
for (let index = 2; index < process.argv.length; index += 1) {
  const argument = process.argv[index];
  if (argument === "--" || !argument.startsWith("--")) continue;
  const name = argument.slice(2);
  if (!KNOWN_FLAGS.has(name)) unknownFlags.push(argument);
}
if (unknownFlags.length > 0) {
  console.error("serve: unknown flag(s): " + unknownFlags.join(", "));
  console.error("serve: known flags: " + [...KNOWN_FLAGS].map((name) => "--" + name).join(" "));
  process.exit(2);
}

const selfTest = process.argv.includes("--self-test");
const port = Number(arg("port", "8080"));
const dataDir = arg("data", ".bark-data");
const intervalMs = Number(arg("interval", "3000"));
const fetcherPath = arg("fetcher", null);

mkdirSync(dataDir, { recursive: true });
const store = new FileEventStore(join(dataDir, "events.jsonl"));

// One dev key, printed once. It is not persisted, so a restart issues a new one - which is correct
// for a local process and wrong for a deployment, and the output says so.
const devKey = issueKey({ scopes: ["read", "trade", "admin"], label: "dev", now: Date.now() });
const keys = new KeyStore([devKey.record]);

let indexer = null;
let decode = null;
if (fetcherPath !== null) {
  const module = await import(pathToFileURL(fetcherPath).href);
  if (typeof module.fetchBatch !== "function") {
    console.error("fetcher " + fetcherPath + " must export fetchBatch()");
    process.exit(2);
  }
  if (typeof module.decode !== "function") {
    console.error("fetcher " + fetcherPath + " must export decode(tx)");
    process.exit(2);
  }
  decode = module.decode;
  indexer = startScheduler({
    store,
    fetchBatch: module.fetchBatch,
    decode,
    source: "pumpfun",
    intervalMs,
    onError: (error) => console.error("indexer error:", error instanceof Error ? error.message : error),
  });
}

// venue snapshots are loaded from files at startup, so a page request never calls a third party
const maxAgeAt = process.argv.indexOf("--venues-max-age");
const maxAgeRaw = maxAgeAt >= 0 ? (process.argv[maxAgeAt + 1] ?? "") : null;
const maxAgeSeconds = maxAgeRaw === null ? null : Number(maxAgeRaw);
if (maxAgeRaw !== null && (!Number.isFinite(maxAgeSeconds) || maxAgeSeconds <= 0)) {
  console.error("serve: --venues-max-age expects a positive number of seconds");
  process.exit(2);
}
const venueSnapshots = new Map();
for (let index = 0; index < process.argv.length; index += 1) {
  if (process.argv[index] !== "--venues") continue;
  const spec = process.argv[index + 1] ?? "";
  const split = spec.indexOf("=");
  if (split <= 0) {
    console.error("serve: --venues expects mint=path, got " + spec);
    process.exit(2);
  }
  const mint = spec.slice(0, split);
  const path = spec.slice(split + 1);
  const parsed = parseDexScreenerPairs(JSON.parse(readFileSync(path, "utf8")), mint);
  const summary = summariseDexVenues(parsed.pairs);
  const capturedAt = statSync(path).mtime;
  const ageSeconds = Math.max(0, Math.round((Date.now() - capturedAt.getTime()) / 1000));
  // an old snapshot is refused rather than served with a footnote: a page must not print a price it
  // cannot stand behind, and a startup failure is louder than a line of grey text
  if (maxAgeSeconds !== null && ageSeconds > maxAgeSeconds) {
    console.error("serve: venue snapshot for " + mint + " is " + ageSeconds + "s old, limit " + maxAgeSeconds + "s (" + path + ")");
    process.exit(2);
  }
  venueSnapshots.set(mint, { venues: summary.venues, spread: summary.spread, capturedAt: capturedAt.toISOString() });
  console.log("venues " + mint + ": " + summary.venues.length + " venue(s) from " + path);
}
const server = createServer({ store, keys, indexer: indexer ?? undefined, venueSnapshots });

if (selfTest) {
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (address === null || typeof address === "string") throw new Error("no port");
  const response = await fetch("http://127.0.0.1:" + address.port + "/health");
  const body = await response.json();
  const ok = response.status === 200 && body.status === "ok" && body.indexer === null;
  console.log(ok ? "serve self-test ok: /health answers, indexer null without a fetcher" : "serve self-test failed: " + JSON.stringify(body));
  await closeGracefully(server, { timeoutMs: 2_000 });
  process.exit(ok ? 0 : 1);
}

await new Promise((resolve) => server.listen(port, "127.0.0.1", resolve));
const address = server.address();
const bound = address === null || typeof address === "string" ? port : address.port;

console.log("bark serve");
console.log("");
console.log("  data      : " + dataDir);
console.log("  events    : " + store.size());
console.log("  indexer   : " + (indexer === null ? "none (no --fetcher; /health reports indexer: null)" : "running every " + intervalMs + "ms"));
console.log("  url       : http://127.0.0.1:" + bound);
console.log("  dev key   : " + devKey.key);
console.log("");
console.log("  not persisted; a restart issues a new key. Do not use this key outside localhost.");
console.log("");
console.log("  GET /health  /metrics  /trades  /tokens/search  /launches");

let closing = false;
async function shutdown(signal) {
  if (closing) return;
  closing = true;
  console.log("");
  console.log("  " + signal + ": draining");
  const result = await closeGracefully(server, { indexer: indexer ?? undefined });
  console.log("  drained: " + result.drained + " in " + result.waitedMs + "ms; indexer: " + result.indexerStatus);
  process.exit(result.drained && (result.indexerStatus === "absent" || result.indexerStatus === "stopped") ? 0 : 1);
}
process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));
