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
import { closeGracefully } from "../packages/server/dist/src/shutdown.js";

import { parseServeArgs } from "./serve-args.mjs";

let config;
try {
  config = parseServeArgs(process.argv.slice(2));
} catch (error) {
  console.error("serve: " + error.message);
  process.exit(2);
}
const { selfTest, port, dataDir, intervalMs, fetcherPath } = config;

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

const server = createServer({ store, keys, indexer: indexer ?? undefined });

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
