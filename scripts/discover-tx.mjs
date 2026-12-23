#!/usr/bin/env node
/** Opt-in discovery of already-public devnet transactions; no sends, keys or simulation. */
import { link, lstat, mkdir, mkdtemp, rename, rm, writeFile } from "node:fs/promises";
import { basename, dirname, join, parse, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { setTimeout as sleep } from "node:timers/promises";
import { captureTransactionEvidence, endpointFor, observationStatus } from "./capture-tx.mjs";
import { isSignature, maxFileBytes, recordedManifestFilename } from "./check-recorded-fixtures.mjs";
import { candidatePrograms, classifyTransaction } from "./devnet-programs.mjs";
import {
  corpusRecordDigest, corpusRecordFilename, manifestFromValidatedRecords, readProgramCorpus, validateCorpusRecord,
} from "./recorded-corpus.mjs";

const root = fileURLToPath(new URL("../fixtures/recorded/devnet", import.meta.url));
const pageSize = 100;
const maxLimit = 1000;
const minimumDelayMs = 500;
class DiscoveryError extends Error {}
function requireDiscovery(condition, message) {
  if (!condition) throw new DiscoveryError(message);
}
const usage = "expected --cluster devnet --program <candidate> --limit N [--before <signature>]";
const isRecord = value => value !== null && typeof value === "object" && !Array.isArray(value);

function parseArgs(args) {
  const values = new Map();
  for (let index = 0; index < args.length; index += 2) {
    const [flag, value] = args.slice(index, index + 2);
    // Name the kind of mistake only. A pasted flag or value may be a credential.
    requireDiscovery(["--cluster", "--program", "--limit", "--before"].includes(flag), "Unknown flag; " + usage);
    requireDiscovery(!values.has(flag), "Repeated flag; " + usage);
    requireDiscovery(typeof value === "string" && value !== "" && !value.startsWith("-"), "Missing flag argument; " + usage);
    values.set(flag, value);
  }
  const cluster = values.get("--cluster"), programId = values.get("--program");
  const size = values.get("--limit"), before = values.get("--before");
  requireDiscovery(cluster === "devnet", "Discovery is devnet-only");
  requireDiscovery(typeof programId === "string" && Object.hasOwn(candidatePrograms, programId),
    "Expected a pinned candidate devnet program address");
  requireDiscovery(typeof size === "string" && /^[1-9][0-9]{0,3}$/u.test(size) &&
    Number(size) <= maxLimit, "Expected --limit between 1 and 1000");
  requireDiscovery(before === undefined || isSignature(before), "Expected a public --before signature");
  return { cluster, programId, limit: Number(size), before };
}

// Throttle every request, not just discovery pages: each captured signature
// also makes two requests. Sequential use, no automatic retries on 429/errors.
// The first failed request ends the run. Resume with --before.
function rateLimitedFetch(fetchImpl, wait) {
  let first = true;
  return async (...args) => {
    if (!first) await wait(minimumDelayMs);
    first = false;
    return fetchImpl(...args);
  };
}

async function getSignatures(endpoint, fetchImpl, programId, limit, before) {
  const options = { commitment: "finalized", limit };
  if (before !== undefined) options.before = before;
  let payload;
  try {
    const response = await fetchImpl(endpoint.href, {
      method: "POST",
      headers: { "content-type": "application/json" },
      redirect: "error",
      credentials: "omit",
      signal: AbortSignal.timeout(30_000),
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getSignaturesForAddress", params: [programId, options] }),
    });
    requireDiscovery(response.ok === true && response.redirected !== true, "Public RPC HTTP failure; resume after provider recovery");
    payload = await response.json();
  } catch (error) {
    if (error instanceof DiscoveryError) throw error;
    throw new DiscoveryError("Public discovery RPC transport or JSON failure");
  }
  requireDiscovery(isRecord(payload) && payload.jsonrpc === "2.0" && payload.id === 1 &&
    !Object.hasOwn(payload, "error") && Array.isArray(payload.result) && payload.result.length <= limit,
  "Public discovery RPC returned an error or invalid page");
  return payload.result;
}

function validatePage(page, seen, previousSlot) {
  return page.map(row => {
    requireDiscovery(isRecord(row) && isSignature(row.signature) && !seen.has(row.signature) &&
      Number.isSafeInteger(row.slot) && row.slot >= 0 && !Object.is(row.slot, -0) &&
      (previousSlot === undefined || row.slot <= previousSlot) &&
      (row.confirmationStatus == null || row.confirmationStatus === "finalized"),
    "Invalid, unordered, repeated or non-finalized signature observation");
    seen.add(row.signature);
    previousSlot = row.slot;
    // Never retain or print provider error bodies, memos or arbitrary fields.
    return { signature: row.signature, slot: row.slot, status: observationStatus(row) };
  });
}

// Decide the output location before touching the disk. Resolving first would
// silently erase a ".." segment, so inspect the caller's original spelling.
function outputDirectory(corpusRoot, programId) {
  requireDiscovery(typeof corpusRoot === "string" && corpusRoot !== "" && !corpusRoot.includes("\0") &&
    !corpusRoot.split(/[\\/]/u).includes("..") && basename(resolve(corpusRoot)) === "devnet",
  "Corpus output root must be a devnet directory without parent-directory segments");
  return join(resolve(corpusRoot), programId);
}

async function ensureDirectory(directory) {
  const absolute = resolve(directory);
  const base = parse(absolute).root;
  let path = base;
  for (const part of absolute.slice(base.length).split(sep).filter(Boolean)) {
    path = join(path, part);
    try { await mkdir(path); } catch (error) {
      if (error?.code !== "EEXIST") throw error;
    }
    requireDiscovery((await lstat(path)).isDirectory(), "Nonregular corpus directory");
  }
}

async function directoryIdentity(path) {
  const info = await lstat(path, { bigint: true });
  requireDiscovery(info.isDirectory(), "Nonregular corpus directory");
  return info.dev + ":" + info.ino;
}

// Null means absent. Publishing by link or rename keeps these fields.
async function fileIdentity(path) {
  try {
    const info = await lstat(path, { bigint: true });
    requireDiscovery(info.isFile(), "Nonregular corpus file");
    return [info.dev, info.ino, info.size, info.mtimeNs].join(":");
  } catch (error) {
    if (error?.code === "ENOENT") return null;
    throw error;
  }
}

// Exclusive publication for each observation; complete atomic replacement for
// the derived manifest. A crash between publications can leave a stale manifest,
// recovered by recomputation from validated immutable records on the next run.
function serialized(value) {
  const json = JSON.stringify(value, null, 2) + "\n";
  requireDiscovery(Buffer.byteLength(json, "utf8") <= maxFileBytes, "Corpus output exceeds validation size limit");
  return json;
}

// A run lasts minutes, so its first path checks go stale. Every write first
// proves that the program directory is still the validated one. Staging lives
// inside it, so a swap after staging also makes the link or rename fail.
// `replaces` identifies the only file it may overwrite. Null means no file may
// exist there. Returns the identity of the published file.
async function publish(path, json, { directoryId, replaces = null }) {
  let staging;
  try {
    requireDiscovery(await directoryIdentity(dirname(path)) === directoryId, "Corpus directory changed");
    staging = await mkdtemp(join(dirname(path), ".bark-discover-"));
    const staged = join(staging, basename(path));
    await writeFile(staged, json, { mode: 0o600, flag: "wx" });
    const published = await fileIdentity(staged);
    if (replaces === null) {
      await link(staged, path);
    } else {
      requireDiscovery(await fileIdentity(path) === replaces, "Manifest changed by another writer");
      await rename(staged, path);
    }
    return published;
  } catch {
    throw new DiscoveryError("Corpus output unavailable, changed or already exists");
  } finally {
    if (staging !== undefined) await rm(staging, { recursive: true, force: true });
  }
}

function checkListing(record, listing) {
  requireDiscovery(record.fixture.slot === String(listing.slot) &&
    (record.status === "unknown" || listing.status === "unknown" || record.status === listing.status),
  "Discovery and capture disagree on transaction observation");
}

export async function runDiscovery(args, {
  env = process.env, fetchImpl = globalThis.fetch, now = () => new Date(),
  wait = sleep, corpusRoot = root, onProgress = () => {},
} = {}) {
  try {
    const { cluster, programId, limit, before } = parseArgs(args);
    const directory = outputDirectory(corpusRoot, programId);
    const endpoint = endpointFor(cluster, env);
    // The shared endpoint policy admits only the pinned public devnet root.
    const pacedFetch = rateLimitedFetch(fetchImpl, wait);
    await ensureDirectory(directory);
    const directoryId = await directoryIdentity(directory);
    const manifestPath = join(directory, recordedManifestFilename);
    // Taken before validation, so later changes are detected.
    let manifestId = await fileIdentity(manifestPath);
    const { records, manifest: retainedManifest } = readProgramCorpus(directory, programId, { checkManifest: false });
    const bySignature = new Map(records.map(record => [record.fixture.signature, record]));
    let manifest = retainedManifest;
    manifestId = await publish(manifestPath, serialized(manifest), { directoryId, replaces: manifestId });

    let remaining = limit, cursor = before, previousSlot;
    const seen = new Set(before === undefined ? [] : [before]);
    while (remaining > 0) {
      const page = await getSignatures(endpoint, pacedFetch, programId, Math.min(pageSize, remaining), cursor);
      if (page.length === 0) break;
      const listings = validatePage(page, seen, previousSlot);
      for (const listing of listings) {
        const existing = bySignature.get(listing.signature);
        if (existing !== undefined) {
          checkListing(existing, listing);
        } else {
          const evidence = await captureTransactionEvidence({ cluster, programId, signature: listing.signature },
            { env, fetchImpl: pacedFetch, now });
          const record = {
            schemaVersion: 1, recorded: true, synthetic: false, programId, captureProfile: evidence.fixture.captureProfile,
            ...evidence,
            classification: classifyTransaction(programId, evidence.status, evidence.observations),
          };
          record.recordSha256 = corpusRecordDigest(record);
          validateCorpusRecord(record, programId);
          checkListing(record, listing);
          // All prior on-disk records and the new wrapper were validated.
          const nextManifest = manifestFromValidatedRecords(programId, [...records, record]);
          // Refuse an out-of-bounds derived manifest before publishing its record.
          const manifestJson = serialized(nextManifest);
          await publish(join(directory, corpusRecordFilename(listing.signature)), serialized(record), { directoryId });
          records.push(record);
          bySignature.set(listing.signature, record);
          manifestId = await publish(manifestPath, manifestJson, { directoryId, replaces: manifestId });
          manifest = nextManifest;
        }
        previousSlot = listing.slot;
        cursor = listing.signature;
        remaining--;
        // A cursor is exposed only after the observation and manifest are complete.
        onProgress(cursor);
      }
    }
    return manifest;
  } catch (error) {
    if (error instanceof DiscoveryError) throw error;
    // Do not leak arbitrary RPC bodies, credentials or filesystem path errors.
    throw new DiscoveryError("Discovery rejected: invalid or unavailable observation, configuration or corpus; resume with the last processed cursor");
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const manifest = await runDiscovery(process.argv.slice(2), {
      onProgress: signature => console.log("Processed public signature (resume --before): " + signature),
    });
    console.log("Corpus manifest counts: " + JSON.stringify(manifest.counts) + " (observations, not qualified parity)");
  } catch (error) {
    console.error(error instanceof DiscoveryError ? error.message : "Public discovery failed");
    process.exitCode = 1;
  }
}
