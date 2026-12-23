#!/usr/bin/env node
/** Opt-in public transaction observation; no execution, signing or account reads. */
import { link, lstat, mkdtemp, rm, writeFile } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { decodeBase58 } from "../packages/solana/dist/src/base58.js";
import { isDeepStrictEqual } from "node:util";
import { captureProfileFor, captureSourceHost, fixtureDigest, isAddress, isSignature, requireOrdinaryAncestors, sha256, validateRecordedFixture, validateRecordedFixturePath } from "./check-recorded-fixtures.mjs";

class CaptureError extends Error {}
function requireCapture(condition, message) {
  if (!condition) throw new CaptureError(message);
}
const isRecord = value => value !== null && typeof value === "object" && !Array.isArray(value);
const isIndex = value => Number.isSafeInteger(value) && value >= 0 && !Object.is(value, -0);
const amountPattern = /^(?:0|[1-9][0-9]*)(?![\s\S])/u;
const opaqueDataPattern = /^[1-9A-HJ-NP-Za-km-z]*(?![\s\S])/u;

export function endpointFor(cluster, env) {
  requireCapture(isRecord(env) && env.BARK_CAPTURE_ENABLED === "1", "Set BARK_CAPTURE_ENABLED=1 to enable public transaction capture");
  requireCapture(cluster === "devnet" || cluster === "mainnet-beta", "Declare devnet or mainnet-beta as the cluster");
  requireCapture(cluster !== "mainnet-beta" || env.BARK_MAINNET_READ === "1",
    "Mainnet-beta public reads require BARK_MAINNET_READ=1");
  // Check the exact original string, before URL normalization can discard a
  // path or authority detail. No custom provider, port, query, or credentials.
  const root = "https://" + captureSourceHost(cluster);
  const value = env.BARK_RPC_URL;
  requireCapture(value === root || value === root + "/",
    "Set BARK_RPC_URL to the official public HTTPS cluster root without credentials");
  return new URL(root + "/");
}

async function getTransaction(url, fetchImpl, signature, encoding, id) {
  let payload;
  try {
    const response = await fetchImpl(url.href, {
      method: "POST",
      headers: { "content-type": "application/json" },
      redirect: "error",
      credentials: "omit",
      signal: AbortSignal.timeout(30_000),
      body: JSON.stringify({
        jsonrpc: "2.0", id, method: "getTransaction", params: [signature, { encoding, commitment: "finalized", maxSupportedTransactionVersion: 1 }],
      }),
    });
    requireCapture(response.ok === true && response.redirected !== true, "Public RPC HTTP failure");
    payload = await response.json();
  } catch (error) {
    if (error instanceof CaptureError) throw error;
    // Request URLs, returned text and transport exception messages may contain secrets.
    throw new CaptureError("Public RPC transport or JSON failure");
  }
  requireCapture(isRecord(payload) && payload.jsonrpc === "2.0" && payload.id === id &&
    !Object.hasOwn(payload, "error") && isRecord(payload.result), "Public RPC returned an error, missing transaction or invalid envelope");
  versionOf(payload.result); // before any field is read: the first view refuses v1 or an unknown format, no second read
  return payload.result;
}

function slotOf(result) {
  requireCapture(isIndex(result.slot), "RPC slot is absent or not a safe nonnegative integer");
  return String(result.slot);
}
function blockTimeOf(result) {
  if (result.blockTime == null) return null;
  requireCapture(Number.isSafeInteger(result.blockTime) && !Object.is(result.blockTime, -0), "RPC block time is not a safe integer");
  return String(result.blockTime);
}
function versionOf(result) { // reads ask for v1 (0 got -32015), but the digest reads legacy/v0 layout: v1 is refused, not mis-parsed
  const version = result.version ?? null;
  requireCapture(version === null || version === "legacy" || version === 0, version === 1 ? "Unsupported transaction version: v1 capture is not supported" : "Unsupported transaction version");
  return version;
}
function metadata(result) {
  const meta = result.meta ?? null;
  requireCapture(meta === null || isRecord(meta), "Invalid transaction metadata");
  return meta;
}
// A view states its outcome twice, in `err` and in the older `status`.
// A view that contradicts itself is evidence of neither outcome.
function outcomeOf(meta) {
  const outcome = observationStatus(meta), status = meta?.status ?? null;
  requireCapture(status === null || isDeepStrictEqual(status, meta.err === null ? { Ok: null } : { Err: meta.err }),
    "Transaction error and status observations disagree");
  return outcome;
}
// The runtime records one lamport balance per account key, including loaded ones, in order.
// Balances are not retained, and may exceed the safe integer range, so only shape is checked.
function requireAccountBalances(meta, accounts) {
  for (const field of ["preBalances", "postBalances"]) {
    const balances = meta?.[field] ?? null;
    requireCapture(balances === null || (Array.isArray(balances) && balances.length === accounts.length &&
      balances.every(amount => Number.isInteger(amount) && amount >= 0)), "Account balances do not match the account list");
  }
}

function requireMatchingObservations(parsed, raw) {
  requireCapture(slotOf(parsed) === slotOf(raw) && blockTimeOf(parsed) === blockTimeOf(raw) &&
    versionOf(parsed) === versionOf(raw), "RPC encodings disagree on transaction context");
  const parsedMeta = metadata(parsed), rawMeta = metadata(raw);
  requireCapture((parsedMeta === null) === (rawMeta === null), "RPC encodings disagree on metadata availability");
  for (const field of ["err", "status", "fee", "preBalances", "postBalances", "preTokenBalances", "postTokenBalances", "logMessages"]) {
    requireCapture(isDeepStrictEqual(parsedMeta?.[field] ?? null, rawMeta?.[field] ?? null),
      "RPC encodings disagree on transaction observations");
  }
  // The loop above reads an absent field as null; an unknown outcome is not a success.
  requireCapture(outcomeOf(parsedMeta) === outcomeOf(rawMeta), "RPC encodings disagree on transaction status");
}

function requireMatchingInner(projected, rawGroups, accounts) {
  const matches = condition => requireCapture(condition, "RPC encodings disagree on inner instructions");
  if (projected === null) {
    matches(rawGroups == null);
    return;
  }
  matches(Array.isArray(rawGroups) && rawGroups.length === projected.length);
  const byIndex = new Map();
  for (const group of rawGroups) {
    matches(isRecord(group) && isIndex(group.index) && Array.isArray(group.instructions) && !byIndex.has(group.index));
    byIndex.set(group.index, group.instructions);
  }
  const used = new Set();
  for (const group of projected) {
    const rawInstructions = byIndex.get(group.index);
    matches(!used.has(group.index) && rawInstructions?.length === group.instructions.length);
    used.add(group.index);
    for (const [index, instruction] of group.instructions.entries()) {
      const raw = rawInstructions[index];
      matches(isRecord(raw) && isIndex(raw.programIdIndex) && raw.programIdIndex < accounts.length &&
        accounts[raw.programIdIndex] === instruction.programId &&
        Array.isArray(raw.accounts) && raw.accounts.every(i => isIndex(i) && i < accounts.length) &&
        typeof raw.data === "string" && opaqueDataPattern.test(raw.data));
      const stackHeight = raw.stackHeight ?? null;
      matches(stackHeight === null || isIndex(stackHeight));
      // Parsed representations need not carry every compiled account/payload detail.
      // Compare these witnesses only when both representations provide them.
      if (stackHeight !== null && instruction.stackHeight !== null) {
        matches(stackHeight === instruction.stackHeight);
      }
      if (instruction.accounts !== null) {
        matches(isDeepStrictEqual(raw.accounts.map(i => accounts[i]), instruction.accounts) &&
          sha256(raw.data) === instruction.dataSha256);
      }
    }
  }
}

/** Hash the observed bytes only after binding the public signatures to the parsed response.
 * This reads the compact signature-count prefix; it does not deserialize or build a message.
 */
function transactionDigest(transaction, signatures) {
  requireCapture(Array.isArray(transaction) && transaction.length === 2 && transaction[1] === "base64" &&
    typeof transaction[0] === "string" && transaction[0].length > 0 && transaction[0].length <= 1024 * 1024,
    "Invalid base64 transaction observation");
  const wire = Buffer.from(transaction[0], "base64");
  requireCapture(wire.toString("base64") === transaction[0], "Invalid base64 transaction observation");
  // Solana compact-u16: at most three bytes, no overlong or overflow encoding.
  let count = 0, offset = 0;
  for (; offset < 3; offset++) {
    requireCapture(offset < wire.length, "Invalid transaction signature prefix");
    const byte = wire[offset];
    requireCapture(offset < 2 || byte <= 3, "Invalid transaction signature prefix");
    count |= (byte & 127) << (7 * offset);
    if ((byte & 128) === 0) {
      requireCapture(offset === 0 || byte !== 0, "Invalid transaction signature prefix");
      offset++;
      break;
    }
  }
  requireCapture(count > 0 && count === signatures.length && offset + count * 64 < wire.length,
    "RPC encodings disagree on transaction signatures");
  for (const signature of signatures) {
    const observed = wire.subarray(offset, offset + 64);
    requireCapture(observed.equals(decodeBase58(signature)), "RPC encodings disagree on transaction signatures");
    offset += 64;
  }
  return sha256(wire);
}

function projectAccounts(message) {
  requireCapture(Array.isArray(message.accountKeys), "Invalid account list");
  return message.accountKeys.map(entry => {
    const address = isRecord(entry) ? entry.pubkey : entry;
    requireCapture(isAddress(address), "Invalid public account identity");
    return address;
  });
}

function projectBalances(rows, accounts) {
  if (rows == null) return null;
  requireCapture(Array.isArray(rows), "Invalid token balance snapshot");
  return rows.map(row => {
    requireCapture(isRecord(row) && isIndex(row.accountIndex) && row.accountIndex < accounts.length &&
      isAddress(row.mint) && isAddress(row.programId) && isRecord(row.uiTokenAmount) &&
      typeof row.uiTokenAmount.amount === "string" && amountPattern.test(row.uiTokenAmount.amount) &&
      isIndex(row.uiTokenAmount.decimals) && row.uiTokenAmount.decimals <= 255,
      "Token balance row is incomplete or invalid");
    return {
      tokenAccount: accounts[row.accountIndex],
      mint: row.mint,
      tokenProgramId: row.programId,
      decimals: row.uiTokenAmount.decimals,
      amount: row.uiTokenAmount.amount,
    };
  });
}

function projectInstruction(row) {
  requireCapture(isRecord(row) && isAddress(row.programId), "Invalid instruction program identity");
  const stackHeight = row.stackHeight ?? null;
  requireCapture(stackHeight === null || isIndex(stackHeight), "Invalid instruction stack height");
  let accounts = null, dataSha256 = null, parsedType = null;
  if (Object.hasOwn(row, "parsed")) {
    // Some parsed instructions (e.g. a memo) have text instead of a typed object.
    // Only retain a parsed type label, not the parsed info or memo content.
    requireCapture(!Object.hasOwn(row, "data") && !Object.hasOwn(row, "accounts") &&
      (isRecord(row.parsed) || typeof row.parsed === "string"), "Invalid parsed instruction observation");
    if (isRecord(row.parsed)) {
      parsedType = row.parsed.type ?? null;
      requireCapture(parsedType === null || typeof parsedType === "string", "Invalid parsed instruction type");
    }
  } else {
    requireCapture(Array.isArray(row.accounts) && row.accounts.every(isAddress) &&
      typeof row.data === "string" && opaqueDataPattern.test(row.data), "Invalid opaque instruction observation");
    accounts = [...row.accounts];
    // The digest commits to the provider's encoded Base58 text, not executable instruction bytes.
    dataSha256 = sha256(row.data);
  }
  return { programId: row.programId, accounts, dataSha256, parsedType, stackHeight };
}

function projectOuter(message) {
  requireCapture(Array.isArray(message.instructions) && message.instructions.length > 0, "Missing outer instructions");
  return message.instructions.map(projectInstruction);
}
function projectInner(groups, outerCount) {
  if (groups == null) return null;
  requireCapture(Array.isArray(groups), "Invalid inner instructions");
  return groups.map(group => {
    requireCapture(isRecord(group) && isIndex(group.index) && group.index < outerCount &&
      Array.isArray(group.instructions), "Invalid inner instruction group");
    return { index: group.index, instructions: group.instructions.map(projectInstruction) };
  });
}

async function captureObservation({ cluster, signature, programId }, {
  env = process.env, fetchImpl = globalThis.fetch, now = () => new Date(),
} = {}) {
  try {
    const endpoint = endpointFor(cluster, env);
    requireCapture(isSignature(signature), "Expected a public transaction signature");
    const parsed = await getTransaction(endpoint, fetchImpl, signature, "jsonParsed", 1);
    const tx = parsed.transaction;
    requireCapture(isRecord(tx) && Array.isArray(tx.signatures) && tx.signatures[0] === signature &&
      tx.signatures.every(isSignature) && isRecord(tx.message), "Invalid parsed transaction or signature mismatch");

    // A malformed first view is refused without a second read.
    const slot = slotOf(parsed), blockTime = blockTimeOf(parsed);
    const meta = metadata(parsed), status = outcomeOf(meta);
    const accounts = projectAccounts(tx.message);
    requireAccountBalances(meta, accounts);
    const outerInstructions = projectOuter(tx.message);
    const innerInstructions = projectInner(meta?.innerInstructions, outerInstructions.length);
    const preTokenBalances = projectBalances(meta?.preTokenBalances, accounts);
    const postTokenBalances = projectBalances(meta?.postTokenBalances, accounts);
    const logMessages = meta?.logMessages ?? null;
    requireCapture(logMessages === null || (Array.isArray(logMessages) &&
      logMessages.every(line => typeof line === "string")), "Invalid log message observations");
    // Opaque event/return bodies may carry arbitrary data. Retain only a digest
    // of the original complete log string, with an explicit omission marker.
    const projectedLogs = logMessages && logMessages.map(line => {
      const prefix = ["Program data:", "Program return:"].find(value => line.startsWith(value));
      return prefix === undefined ? line : prefix + " [omitted " + sha256(line) + "]";
    });

    const raw = await getTransaction(endpoint, fetchImpl, signature, "base64", 2);
    requireMatchingObservations(parsed, raw);
    requireMatchingInner(innerInstructions, metadata(raw)?.innerInstructions, accounts);
    const transactionSha256 = transactionDigest(raw.transaction, tx.signatures);

    const programIds = [...new Set([...outerInstructions,
      ...(innerInstructions ?? []).flatMap(group => group.instructions)].map(row => row.programId))];
    const fixture = {
      schemaVersion: 2,
      recorded: true,
      synthetic: false,
      cluster,
      captureProfile: captureProfileFor(cluster),
      signature,
      slot,
      blockTime,
      programId: programIds[0],
      programIds,
      preTokenBalances,
      postTokenBalances,
      providerIntegers: null,
      outerInstructions,
      innerInstructions,
      logMessages: projectedLogs,
      // TODO(frontier: F2) Qualified historical account evidence is not available.
      // getTransaction does not return historical account bytes. Current account
      // reads or the signed transaction wire hash cannot stand in for that evidence.
      rawAccountDataHashes: null,
      source: "Solana JSON-RPC getTransaction",
      licenceNote: "Public chain data; no program source or signed transaction bytes retained.",
      capturedAt: now().toISOString(),
      sourceHost: endpoint.hostname,
      provenance: {
        method: "getTransaction",
        encodings: ["jsonParsed", "base64"],
        commitment: "finalized",
        transactionSha256,
      },
    };
    fixture.provenance.fixtureSha256 = fixtureDigest(fixture);
    validateRecordedFixture(fixture);
    if (programId === undefined) return { fixture };
    // Retain only eight-byte discriminators for the nominated program.
    // Neither instruction arguments nor error bodies enter the corpus.
    requireCapture(isAddress(programId), "Invalid discovery program");
    const observations = [];
    const observe = (row, outerIndex, innerIndex) => {
      if (row.programId !== programId) return;
      let discriminator = null;
      if (typeof row.data === "string") {
        requireCapture(row.data.length <= 2048, "Oversized instruction observation");
        const bytes = decodeBase58(row.data);
        if (bytes.length >= 8) discriminator = Buffer.from(bytes.subarray(0, 8)).toString("hex");
      }
      observations.push({ outerIndex, innerIndex, discriminator });
    };
    tx.message.instructions.forEach((row, index) => observe(row, index, null));
    for (const group of meta?.innerInstructions ?? []) {
      group.instructions.forEach((row, index) => observe(row, group.index, index));
    }
    return { fixture, observations, status };
  } catch (error) {
    if (error instanceof CaptureError) throw error;
    throw new CaptureError("Capture rejected: invalid or sensitive observation, or unavailable timestamp");
  }
}

// Unknown metadata is distinct from an explicit successful or failed outcome.
export function observationStatus(record) {
  if (record == null) return "unknown";
  requireCapture(isRecord(record), "Invalid transaction outcome observation");
  if (!Object.hasOwn(record, "err")) return "unknown";
  if (record.err === null) return "succeeded";
  // A TransactionError is a variant name, or an object with exactly one variant key.
  requireCapture((typeof record.err === "string" && record.err.length > 0) ||
    (isRecord(record.err) && Object.keys(record.err).length === 1), "Invalid transaction error observation");
  return "failed";
}

// Preserve the version-2 single-signature API; current admission requires explicit capture profile.
export async function captureTransaction(input, options) {
  requireCapture(isRecord(input), "Expected a cluster and a public transaction signature");
  const { fixture } = await captureObservation({ cluster: input.cluster, signature: input.signature }, options);
  return fixture;
}

export async function captureTransactionEvidence(input, options) {
  requireCapture(isRecord(input) && isAddress(input.programId), "Expected a public discovery program address");
  return captureObservation(input, options);
}

function parseArgs(args) {
  const opts = new Map();
  for (let i = 0; i < args.length; i += 2) {
    const [arg, value] = args.slice(i, i + 2);
    requireCapture(["--cluster", "--signature", "--out"].includes(arg) && !opts.has(arg) &&
      typeof value === "string" && value.length > 0 && !value.startsWith("-"), "Expected --cluster, --signature and --out exactly once");
    opts.set(arg, value);
  }
  requireCapture(opts.size === 3, "Expected --cluster, --signature and --out exactly once");
  const cluster = opts.get("--cluster"), signature = opts.get("--signature"), out = opts.get("--out");
  requireCapture(captureSourceHost(cluster) !== null && isSignature(signature),
    "Expected a public transaction signature and supported cluster");
  // Read the raw argument: resolving it first would hide the traversal.
  requireCapture(!out.split(/[\\/]/u).includes(".."), "Output path must not contain parent directory segments");
  const name = basename(out), suffix = "-" + signature.slice(0, 12) + ".recorded.json";
  requireCapture(out.endsWith(suffix) && name.endsWith(suffix) &&
    isAddress(name.slice(0, -suffix.length)) && basename(dirname(resolve(out))) === cluster,
    "Output must use the declared cluster directory and primary-program/signature recorded filename");
  return { cluster, signature, out };
}

// The offline gate applies the same rule: no ancestor may be a symlink.
// The returned identity reveals a directory swapped while RPC requests are in flight.
async function outputDirectory(out) {
  try {
    requireOrdinaryAncestors(out);
    const { dev, ino } = await lstat(dirname(resolve(out)), { bigint: true });
    return dev + ":" + ino;
  } catch {
    throw new CaptureError("Capture output directory must already exist without symbolic links");
  }
}

export async function runCapture(args, opts = {}) {
  const { cluster, signature, out } = parseArgs(args);
  const directory = await outputDirectory(out);
  // Fail before making requests if the output already exists. Exclusive creation
  // also prevents overwriting a file/symlink added while the RPC requests are in flight.
  try {
    await lstat(out);
    throw new CaptureError("Capture output already exists");
  } catch (error) {
    if (error instanceof CaptureError) throw error;
    if (error?.code !== "ENOENT") throw new CaptureError("Capture output path unavailable");
  }
  const fixture = await captureTransaction({ cluster, signature }, opts);
  try { validateRecordedFixturePath(out, fixture); } catch {
    throw new CaptureError("Output filename does not match the captured fixture");
  }
  // Stage in the destination filesystem, then publish by an exclusive hard link.
  // The final path is never overwritten or left partially written by a write failure.
  let staging;
  try {
    staging = await mkdtemp(join(dirname(resolve(out)), ".bark-capture-"));
    // Checked after staging exists: a later swap leaves the staged path unresolvable,
    // so nothing is published through a replaced directory.
    requireCapture(await outputDirectory(out) === directory, "Capture output directory changed during capture");
    const staged = join(staging, basename(out));
    await writeFile(staged, JSON.stringify(fixture, null, 2) + "\n", { flag: "wx", mode: 0o600 });
    await link(staged, out);
  } catch (error) {
    if (error instanceof CaptureError) throw error;
    throw new CaptureError("Capture output unavailable or already exists");
  } finally {
    if (staging !== undefined) {
      try { await rm(staging, { recursive: true, force: true }); } catch {
        throw new CaptureError("Capture staging cleanup failed");
      }
    }
  }
  return fixture;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    await runCapture(process.argv.slice(2));
    console.log("Recorded public transaction fixture written (not qualified parity evidence)");
  } catch (error) {
    console.error(error instanceof CaptureError ? error.message : "Capture failed");
    process.exitCode = 1;
  }
}
