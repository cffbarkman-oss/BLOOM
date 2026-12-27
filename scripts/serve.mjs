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
import { closeSync, constants, fchmodSync, fstatSync, lstatSync, mkdirSync, openSync, readdirSync, readFileSync, readlinkSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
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
// The mode is 0600 whatever the umask. No trailing newline follows.
// The output names the path and a short fingerprint.
// That is the first 16 hex digits of the file's SHA-256.
// Exit removes the file again.
// --self-test keeps the key in memory and writes no file.
//
// A serve that is killed cannot remove its file.
// So each serve first makes an empty owner record next to it:
//   dev-key.owner-<pid>-<scope>-<fingerprint>
// All of the record is in its name, so it is never half-written.
// Whatever is already at the key path is left alone, with one exception.
// That is a key file whose serve is proven gone. It takes all of this:
// - A record holds the fingerprint of the bytes in that file.
// - That record has the PID scope of this process (see pidScope).
// - The system knows no process with that PID.
// - Every other record of this scope is of a gone process too.
// Anything unknown counts as a running owner.
// The last rule keeps two starters from replacing the same file.
// Both make their record before they look, so one always sees the other.
const OWNER_PREFIX = "dev-key.owner-";
const OWNER_NAME = /^dev-key\.owner-([1-9]\d{0,9})-([0-9a-f]{16})-([0-9a-f]{16})$/;
const shortSha256 = (bytes) => createHash("sha256").update(bytes).digest("hex").slice(0, 16);

// The server's key clock counts whole Unix seconds (createServer's default now()).
// A millisecond createdAt put the key far in the future.
// Every keyed route then answered "key expired".
const devKey = issueKey({ scopes: ["read", "trade", "admin"], label: "dev", now: Math.floor(Date.now() / 1000) });
const devKeyFingerprint = shortSha256(devKey.key);
const keyFile = join(dataDir, "dev-key");
const scope = pidScope();
const ownTag = scope === null ? null : process.pid + "-" + scope + "-" + devKeyFingerprint;
const ownerFile = (tag) => join(dataDir, OWNER_PREFIX + tag);
const replacementFile = (tag) => join(dataDir, "dev-key.new-" + tag);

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

// Sorts the records of other serves.
// `blocker` says why no key file may be replaced now, or is null.
// A record from another scope is no blocker. Only a serve of the key's own scope may replace it.
function otherOwners() {
  const found = { gone: [], elsewhere: [], blocker: null };
  let names;
  try {
    names = readdirSync(dataDir);
  } catch (error) {
    found.blocker = "The data directory cannot be listed (" + (error?.code ?? "unknown error") + ").";
    return found;
  }
  for (const name of names) {
    if (!name.startsWith(OWNER_PREFIX) || name === OWNER_PREFIX + ownTag) continue;
    const match = OWNER_NAME.exec(name);
    if (match === null) {
      found.blocker ??= "Owner record " + JSON.stringify(name) + " is not readable.";
      continue;
    }
    const owner = { tag: name.slice(OWNER_PREFIX.length), pid: Number(match[1]), fingerprint: match[3] };
    if (match[2] !== scope) found.elsewhere.push(owner);
    else if (isGone(owner.pid)) found.gone.push(owner);
    else found.blocker ??= "Process " + owner.pid + " may still be a running serve (owner record " + name + ").";
  }
  return found;
}

// Null for anything but a readable regular file of a key's size.
// O_NONBLOCK keeps a named pipe at the path from hanging the start.
function keyFileFingerprint() {
  let fd;
  try {
    fd = openSync(keyFile, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    const info = fstatSync(fd);
    return info.isFile() && info.size === devKey.key.length ? shortSha256(readFileSync(fd)) : null;
  } catch {
    return null;
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

// The gone serve that wrote the key file, or the reason why none is proven.
// The PID checks come before the read, and that order matters.
// A serve that is just stopping still removes its own key file.
// Once it is gone, a file that holds its key stays until a serve replaces it.
function goneOwner() {
  if (scope === null) return { reason: "This system cannot tell which serve wrote it." };
  const { gone, elsewhere, blocker } = otherOwners();
  if (blocker !== null) return { reason: blocker };
  const fingerprint = keyFileFingerprint();
  const owner = gone.find((entry) => entry.fingerprint === fingerprint);
  if (owner !== undefined) return { owner };
  return {
    reason: elsewhere.some((entry) => entry.fingerprint === fingerprint)
      ? "Its serve ran before a reboot, or in another container or host, so its PID proves nothing here."
      : "No owner record matches it.",
  };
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
function removeOwner(tag) {
  if (removeFile(replacementFile(tag))) removeFile(ownerFile(tag));
}

// Creates the file, never opens an existing one. Returns its identity.
function writeKeyFile(path) {
  const fd = openSync(path, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
  try {
    fchmodSync(fd, 0o600);
    writeFileSync(fd, devKey.key, "utf8");
    const { dev, ino, mode } = fstatSync(fd);
    if ((mode & 0o777) !== 0o600) throw new Error("mode " + (mode & 0o777).toString(8) + " instead of 600");
    return { dev, ino };
  } catch (error) {
    // Never leave a partial or loosely permissioned key behind.
    // It would block the next start.
    removeFile(path);
    throw error;
  } finally {
    closeSync(fd);
  }
}

function refuse(message) {
  console.error("serve: " + message);
  process.exit(2);
}
const reasonOf = (error) => error?.code ?? error?.message ?? "unknown error";

let devKeyPath = null;
if (!selfTest) {
  let written = null;
  // The key dies with this process, so its file goes too.
  // This runs on every exit that Node handles.
  // That covers a drained stop, a refused fetcher and an uncaught error too.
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
    if (ownTag !== null) removeOwner(ownTag);
  });

  if (ownTag !== null) {
    try {
      closeSync(openSync(ownerFile(ownTag), constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600));
    } catch (error) {
      refuse("cannot create the owner record " + ownerFile(ownTag) + ": " + reasonOf(error));
    }
  }
  try {
    written = writeKeyFile(keyFile);
  } catch (error) {
    if (error?.code !== "EEXIST") refuse("cannot write the dev key file " + keyFile + ": " + reasonOf(error));
    const { owner, reason } = goneOwner();
    if (owner === undefined) {
      refuse(keyFile + " already exists. " + reason + " Stop that serve or remove the file, then start again. " +
        "Without proof that its serve is gone, it is never overwritten.");
    }
    try {
      // A complete 0600 file takes the place of the old one in a single step.
      const replacement = writeKeyFile(replacementFile(ownTag));
      renameSync(replacementFile(ownTag), keyFile);
      written = replacement;
    } catch (failure) {
      refuse("cannot replace the stale dev key file " + keyFile + ": " + reasonOf(failure));
    }
    console.error("serve: replaced the dev key file that process " + owner.pid + " left behind. That process is gone.");
  }
  devKeyPath = keyFile;
  // Records of gone serves have no more use, now that the key file is this one's.
  for (const { tag } of otherOwners().gone) removeOwner(tag);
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
