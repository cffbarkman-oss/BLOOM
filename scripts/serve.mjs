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

import { createHash } from "node:crypto";
import { closeSync, constants, fchmodSync, fstatSync, lstatSync, mkdirSync, openSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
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

// One dev key per process, kept in memory only.
// A restart issues a new key, which suits a local process.
// It would be wrong for a deployment; the output says so.
// AUD-126: the full key never reaches stdout or stderr.
// Terminal scrollback and CI logs would keep it there.
// It goes once to <data>/dev-key, created exclusively with mode 0600.
// An existing file or symlink there is refused, never overwritten.
// The mode is 0600 whatever the umask. No trailing newline follows.
// The output names the path and a short fingerprint.
// That is the first 16 hex digits of the file's SHA-256.
// Exit removes the file again.
// A file left by a running or killed serve blocks the next start.
// --self-test keeps the key in memory and writes no file.
// The server's key clock counts whole Unix seconds (createServer's default now()).
// A millisecond createdAt put the key far in the future.
// Every keyed route then answered "key expired".
const devKey = issueKey({ scopes: ["read", "trade", "admin"], label: "dev", now: Math.floor(Date.now() / 1000) });
const devKeyFingerprint = createHash("sha256").update(devKey.key, "utf8").digest("hex").slice(0, 16);
let devKeyPath = null;
if (!selfTest) {
  const path = join(dataDir, "dev-key");
  let fd;
  try {
    fd = openSync(path, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
  } catch (error) {
    console.error(error?.code === "EEXIST"
      ? "serve: " + path + " already exists. Another serve owns it, or one did not stop cleanly. Stop it or remove the file, then start again. It is never overwritten."
      : "serve: cannot create the dev key file " + path + ": " + (error?.code ?? "unknown error"));
    process.exit(2);
  }
  try {
    fchmodSync(fd, 0o600);
    writeFileSync(fd, devKey.key, "utf8");
    const { dev, ino, mode } = fstatSync(fd);
    if ((mode & 0o777) !== 0o600) throw new Error("mode " + (mode & 0o777).toString(8) + " instead of 600");
    devKeyPath = path;
    // The key dies with this process, so its file goes too.
    // This runs on every exit that Node handles.
    // That covers a drained stop, a refused fetcher and an uncaught error too.
    // Only a kill that skips exit handlers leaves the file behind.
    // Only the file this process wrote is removed.
    // Inode numbers get reused, so the bytes must match the key as well.
    process.on("exit", () => {
      try {
        const now = lstatSync(path);
        if (now.isFile() && now.dev === dev && now.ino === ino && readFileSync(path, "utf8") === devKey.key) unlinkSync(path);
      } catch (error) {
        if (error?.code !== "ENOENT") console.error("serve: could not remove " + path + ": " + (error?.code ?? "unknown error"));
      }
    });
  } catch (error) {
    closeSync(fd);
    // Never leave a partial or loosely permissioned key behind.
    // It would block the next start.
    let removed = true;
    try { unlinkSync(path); } catch { removed = false; }
    console.error("serve: cannot write the dev key file " + path + ": " + (error?.code ?? error?.message ?? "unknown error") +
      (removed ? "" : "; delete the partial file by hand"));
    process.exit(2);
  }
  closeSync(fd);
}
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

// The handlers go in before the banner.
// A caller that waits for the banner, then signals, always gets a drain.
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

console.log("bark serve");
console.log("");
console.log("  data      : " + dataDir);
console.log("  events    : " + store.size());
console.log("  indexer   : " + (indexer === null ? "none (no --fetcher; /health reports indexer: null)" : "running every " + intervalMs + "ms"));
console.log("  url       : http://127.0.0.1:" + bound);
console.log("  dev key   : " + devKeyPath + " (mode 0600; scopes read, trade, admin)");
console.log("  key sha256: " + devKeyFingerprint + " (first 16 hex digits of the file's SHA-256)");
console.log("");
console.log("  not persisted: a restart issues a new key. Exit removes the file.");
console.log("  Send it as: Authorization: Bearer <contents of the file>. Do not use this key outside localhost.");
console.log("");
console.log("  GET /health  /metrics  /trades  /tokens/search  /launches");
