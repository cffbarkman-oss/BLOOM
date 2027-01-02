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
import { closeSync, constants, fchmodSync, fstatSync, linkSync, lstatSync, mkdirSync, openSync, readdirSync, readFileSync, readlinkSync, unlinkSync, writeFileSync } from "node:fs";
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
// It goes to <data>/dev-key with mode 0600, whatever the umask.
// No trailing newline follows.
// The output names the path and a short fingerprint.
// That is the first 16 hex digits of the file's SHA-256.
// Exit removes the file again.
// --self-test keeps the key in memory and writes no file.
//
// Every start publishes its key in the same order.
// A <tag> is <pid>-<scope>-<fingerprint>, so each name below belongs to exactly one serve.
//   1. Make the empty record dev-key.owner-<tag>. It stays while the serve runs.
//   2. Write the whole key to dev-key.new-<tag>. Check its mode and bytes.
//   3. Stop at the dev-key.replace-* mark of any serve that is not proven gone.
//   4. Hard-link the new file to dev-key. A link never replaces an existing file.
// A killed serve cannot remove its dev-key, so step 4 may find one in the way.
// Then, and only then, the start goes on:
//   5. Make the empty mark dev-key.replace-<tag>.
//   6. Prove that every other owner record is of a gone serve.
//      Prove that exactly one of them has the fingerprint of the bytes in dev-key.
//   7. Remove dev-key, then link as in step 4.
// Anything unknown at step 3 or 6 counts as a running serve and ends the start.
//
// Step 7 cannot hit the key of another serve that follows these steps.
// That holds even if a person clears dev-key just before it.
// A serve whose record was there at step 6 has already ended this start.
// A serve with a later record only looks for marks after step 5.
// So it stops at the mark, or finds the finished key in its way.
// Each start makes its record before it lists the others.
// So of two starts at step 6, at least one stops.
//
// A kill at any point leaves a whole key at dev-key, or none.
// All else it leaves has a tag, so the next start can judge it.
const TAG = /^([1-9]\d{0,9})-([0-9a-f]{16})-([0-9a-f]{16})$/;
const shortSha256 = (bytes) => createHash("sha256").update(bytes).digest("hex").slice(0, 16);

// The server's key clock counts whole Unix seconds (createServer's default now()).
// A millisecond createdAt put the key far in the future.
// Every keyed route then answered "key expired".
const devKey = issueKey({ scopes: ["read", "trade", "admin"], label: "dev", now: Math.floor(Date.now() / 1000) });
const devKeyFingerprint = shortSha256(devKey.key);
const keyFile = join(dataDir, "dev-key");
const scope = pidScope();
// Zeros stand for an unknown scope. No serve can judge such a record, so all treat it as unknown.
const ownTag = process.pid + "-" + (scope ?? "0".repeat(16)) + "-" + devKeyFingerprint;
const sideFile = (kind, tag) => keyFile + "." + kind + "-" + tag;
const reasonOf = (error) => error?.code ?? error?.message ?? "unknown error";

// The processes whose PIDs mean something here: one boot, one PID namespace.
// The same number in another container or on another host is another process.
// Null where Linux /proc does not say. Then no key file is ever replaced.
function pidScope() {
  try {
    const boot = readFileSync("/proc/sys/kernel/random/boot_id", "utf8").trim();
    const namespace = readlinkSync("/proc/self/ns/pid");
    return /^[0-9a-f-]{36}$/.test(boot) && /^pid:\[\d+\]$/.test(namespace) ? shortSha256(boot + " " + namespace) : null;
  } catch {
    return null;
  }
}

// Only "no such process" proves it. A process that may not be signalled still runs.
// A record with this process's own PID is from an earlier holder of that PID.
function isGone(pid) {
  if (pid === process.pid) return true;
  try {
    process.kill(pid, 0);
    return false;
  } catch (error) {
    return error?.code === "ESRCH";
  }
}

// Sorts the other serves that have a file of this kind, "owner" or "replace".
// `gone` lists those that are proven gone.
// `doubt` says why one of them may still be running, or is null.
function otherServes(kind) {
  const prefix = "dev-key." + kind + "-";
  const found = { gone: [], doubt: null };
  let names;
  try {
    names = readdirSync(dataDir).sort();
  } catch (error) {
    found.doubt = "The data directory cannot be listed (" + reasonOf(error) + ").";
    return found;
  }
  for (const name of names) {
    if (!name.startsWith(prefix) || name === prefix + ownTag) continue;
    const match = TAG.exec(name.slice(prefix.length));
    if (match === null) found.doubt ??= JSON.stringify(name) + " is not readable.";
    else if (match[2] !== scope) found.doubt ??= name + " cannot be tied to this boot and container, so its PID proves nothing here.";
    else if (!isGone(Number(match[1]))) found.doubt ??= "Process " + match[1] + " may still be a running serve (" + name + ").";
    else found.gone.push({ tag: match[0], pid: match[1], fingerprint: match[3] });
  }
  return found;
}

// Null for anything but a readable regular file of a key's size.
// O_NONBLOCK keeps a named pipe at the path from hanging the start.
function fingerprintOf(path) {
  let fd;
  try {
    fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    const info = fstatSync(fd);
    return info.isFile() && info.size === devKey.key.length ? shortSha256(readFileSync(fd)) : null;
  } catch {
    return null;
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

// Steps 5 and 6: the gone serve that wrote dev-key, or the reason why none is proven.
// The PID checks come before the read, and that order matters.
// A serve that is just stopping still removes its own key file.
// Once it is gone, a file that holds its key stays until a serve replaces it.
function goneOwner() {
  if (scope === null) return { reason: "This system cannot tell which serve wrote it." };
  createEmpty(sideFile("replace", ownTag));
  const { gone, doubt } = otherServes("owner");
  if (doubt !== null) return { reason: doubt };
  const fingerprint = fingerprintOf(keyFile);
  const owners = gone.filter((entry) => entry.fingerprint === fingerprint);
  if (owners.length === 1) return { owner: owners[0] };
  return { reason: owners.length === 0 ? "No owner record matches it." : "More than one owner record matches it." };
}

function removeFile(path) {
  try {
    unlinkSync(path);
  } catch (error) {
    if (error?.code === "ENOENT") return true;
    console.error("serve: could not remove " + path + ": " + (error?.code ?? "unknown error"));
    return false;
  }
  return true;
}

// The record goes last. While it is there, a later start can finish the job.
function removeSideFiles(tag) {
  const cleared = [removeFile(sideFile("new", tag)), removeFile(sideFile("replace", tag))];
  if (!cleared.includes(false)) removeFile(sideFile("owner", tag));
}

function createEmpty(path) {
  closeSync(openSync(path, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600));
}

// Step 2. Returns the identity of the file, which a hard link keeps.
function writeNewKey(path) {
  const fd = openSync(path, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
  let info;
  try {
    fchmodSync(fd, 0o600);
    writeFileSync(fd, devKey.key, "utf8");
    info = fstatSync(fd);
  } finally {
    closeSync(fd);
  }
  if ((info.mode & 0o777) !== 0o600) throw new Error("mode " + (info.mode & 0o777).toString(8) + " instead of 600");
  if (fingerprintOf(path) !== devKeyFingerprint) throw new Error("the written key does not read back");
  return { dev: info.dev, ino: info.ino };
}

// The only way a key gets to dev-key. Returns false if anything is there already, even a dangling symlink.
function publish() {
  try {
    linkSync(sideFile("new", ownTag), keyFile);
    return true;
  } catch (error) {
    if (error?.code === "EEXIST") return false;
    throw error;
  }
}

function refuse(message) {
  console.error("serve: " + message);
  process.exit(2);
}

let devKeyPath = null;
if (!selfTest) {
  let written = null;
  // The key dies with this process, so its file goes too.
  // This runs on every exit that Node handles.
  // That covers a drained stop, a refused start and an uncaught error too.
  // Only a kill that skips exit handlers leaves the files behind.
  // Only the key file this process wrote is removed.
  // Inode numbers get reused, so the bytes must match the key as well.
  process.on("exit", () => {
    try {
      if (written !== null) {
        const now = lstatSync(keyFile);
        if (now.isFile() && now.dev === written.dev && now.ino === written.ino && readFileSync(keyFile, "utf8") === devKey.key) unlinkSync(keyFile);
      }
    } catch (error) {
      if (error?.code !== "ENOENT") {
        // The record stays too, so the next start can replace the key file.
        console.error("serve: could not remove " + keyFile + ": " + (error?.code ?? "unknown error"));
        return;
      }
    }
    removeSideFiles(ownTag);
  });

  try {
    createEmpty(sideFile("owner", ownTag));
    written = writeNewKey(sideFile("new", ownTag));
    const { doubt } = otherServes("replace");
    if (doubt !== null) {
      refuse("another serve may be replacing " + keyFile + " right now. " + doubt + " Let it finish, then start again. " +
        "If no serve uses this directory, remove every dev-key file in it first.");
    }
    if (!publish()) {
      const { owner, reason } = goneOwner();
      if (owner === undefined) {
        refuse(keyFile + " already exists. " + reason + " Stop that serve or remove the file, then start again. " +
          "Without proof that its serve is gone, it is never overwritten.");
      }
      // A person may have removed the old file by now. That is fine.
      if (!removeFile(keyFile)) refuse("cannot replace the stale dev key file " + keyFile + ".");
      // Only a program that does not follow these steps can have put a file there since.
      if (!publish()) refuse(keyFile + " came back during its replacement. The new file is left alone.");
      console.error("serve: replaced the dev key file that process " + owner.pid + " left behind. That process is gone.");
    }
  } catch (error) {
    refuse("cannot write the dev key file " + keyFile + ": " + reasonOf(error));
  }
  devKeyPath = keyFile;
  removeFile(sideFile("new", ownTag));
  removeFile(sideFile("replace", ownTag));
  // Records of gone serves have no more use, now that the key file is this one's.
  for (const { tag } of otherServes("owner").gone) removeSideFiles(tag);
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
