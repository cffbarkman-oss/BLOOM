#!/usr/bin/env node
/** Opt-in, report-only observation of pinned public Solana deployments. */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { inflateSync } from "node:zlib";
import { PublicKey } from "../packages/solana/dist/src/public-key.js";
import { findProgramAddress } from "../packages/solana/dist/src/pda.js";

export const upgradeableLoader = "BPFLoaderUpgradeab1e11111111111111111111111";
const loaderKey = new PublicKey(upgradeableLoader);
const idlDiscriminator = createHash("sha256").update("internal:IdlAccount").digest().subarray(0, 8);
const maxAccountBytes = 10 * 1024 * 1024;
const maxResponseBytes = Math.ceil(maxAccountBytes / 3) * 4 + 64 * 1024;
// An IDL document is bounded on its own, not by the account size: deflate
// expands about 1000:1, so 10 KB of chain data can demand 10 MiB of JSON and
// hundreds of MiB of parsed objects. The largest retained IDL is under 150 KB.
const maxIdlBytes = 2 * 1024 * 1024;
const requestTimeoutMs = 30_000;
const endpoints = Object.freeze({ devnet: "https://api.devnet.solana.com", "mainnet-beta": "https://api.mainnet-beta.solana.com" });
const isRecord = value => value !== null && typeof value === "object" && !Array.isArray(value);
const isSlot = value => Number.isSafeInteger(value) && value >= 0 && !Object.is(value, -0);
const isHash = value => typeof value === "string" && /^[0-9a-f]{64}$/u.test(value) && value.length === 64;
const isVersion = value => typeof value === "string" && value.length <= 64 &&
  /^\d+\.\d+\.\d+(?:[-+][A-Za-z0-9.-]+)?(?![\s\S])/u.test(value);
const sha256 = value => createHash("sha256").update(value).digest("hex");
const isString = value => typeof value === "string" && value.length > 0 && value.trim() === value;

class DriftError extends Error {}
function requireDrift(condition, reason) {
  if (!condition) throw new DriftError(reason);
}
function isAddress(value) {
  if (typeof value !== "string" || !/^[1-9A-HJ-NP-Za-km-z]{32,44}$/u.test(value)) return false;
  try { return new PublicKey(value).toBase58() === value; } catch { return false; }
}

// JSON.parse validates syntax, but permits repeated object members. Reject
// those before hashing or using an account envelope: duplicate members can
// hide inconsistent interpretations between JSON consumers. This scanner only
// tracks already-validated JSON delimiters and string member names.
function parseUnambiguousJson(text, reason) {
  let parsed;
  try { parsed = JSON.parse(text); } catch { throw new DriftError(reason); }
  const containers = [];
  for (let index = 0; index < text.length; index++) {
    const character = text[index];
    if (character === '"') {
      const start = index++;
      for (; index < text.length; index++) {
        if (text[index] === "\\") index++;
        else if (text[index] === '"') break;
      }
      let next = index + 1;
      while (next < text.length && /[ \t\r\n]/u.test(text[next])) next++;
      if (text[next] === ":") {
        const keys = containers.at(-1);
        const key = JSON.parse(text.slice(start, index + 1));
        requireDrift(keys instanceof Set && !keys.has(key), reason);
        keys.add(key);
      }
    } else if (character === "{" || character === "[") {
      requireDrift(containers.length < 128, reason);
      containers.push(character === "{" ? new Set() : null);
    } else if (character === "}" || character === "]") containers.pop();
  }
  return parsed;
}

/** Compare JSON values independently of JSON whitespace and object key ordering.
 * Ordered arrays remain ordered; no IDL field is removed or rewritten.
 * Anything JSON cannot carry unchanged is refused. A Map, Date, hidden member,
 * symbol member or array hole would vanish from the canonical text. Two
 * different values would then share one digest.
 */
function canonicalJson(value, depth = 0) {
  requireDrift(depth <= 128, "invalid-idl-json");
  if (value === null || typeof value === "boolean" || typeof value === "string") return JSON.stringify(value);
  if (typeof value === "number") {
    requireDrift(Number.isFinite(value) && (!Number.isInteger(value) || Number.isSafeInteger(value)), "invalid-idl-json");
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    // Own keys are the indices plus "length". Array.from visits holes, which are refused as undefined.
    requireDrift(Reflect.ownKeys(value).length === value.length + 1, "invalid-idl-json");
    return "[" + Array.from(value, child => canonicalJson(child, depth + 1)).join(",") + "]";
  }
  requireDrift(isRecord(value) && [Object.prototype, null].includes(Object.getPrototypeOf(value)), "invalid-idl-json");
  const keys = Object.keys(value);
  requireDrift(Reflect.ownKeys(value).length === keys.length, "invalid-idl-json");
  return "{" + keys.sort().map(key => JSON.stringify(key) + ":" + canonicalJson(value[key], depth + 1)).join(",") + "}";
}
/** SHA-256 of the canonical JSON text. Throws "invalid-idl-json" for a value that is not plain JSON. */
export function canonicalIdlSha256(idl) {
  return sha256(canonicalJson(idl));
}

// Accept only the canonical base58 text of a 32-byte key. The reason is constant.
// The base58 decoder's own error carries the refused input. That input may be
// a misplaced endpoint URL with a credential.
function programKey(programId) {
  requireDrift(isAddress(programId), "invalid-program-id");
  return new PublicKey(programId);
}

/** Only public account addresses are derived; no transaction or signing material.
 * Both helpers throw "invalid-program-id" for anything but a base58 address string.
 */
export function programDataAddress(programId) {
  const key = programKey(programId);
  return findProgramAddress([key.toBytes()], loaderKey).address.toBase58();
}
export function anchorIdlAddress(programId) {
  const key = programKey(programId);
  const base = findProgramAddress([], key).address;
  // Anchor uses create_with_seed(base, "anchor:idl", programId), not a second PDA.
  const address = createHash("sha256").update(base.toBytes()).update("anchor:idl").update(key.toBytes()).digest();
  return new PublicKey(address).toBase58();
}

const idlKinds = new Set(["anchor", "program-metadata", "non-anchor", "unknown"]);
const addressBases = new Set(["documented-devnet", "cluster-agnostic-standard", "repo-pin-unverified-devnet", "unverified-devnet-candidate", "unavailable-devnet-binding"]);
function validatePin(row, unavailable = false) {
  requireDrift(isRecord(row) && (unavailable ? !Object.hasOwn(row, "cluster") : Object.hasOwn(endpoints, row.cluster)) &&
    isAddress(row.programId) && isString(row.name) && Array.isArray(row.decoderModules) && row.decoderModules.length > 0 &&
    row.decoderModules.every(isString) && Array.isArray(row.provenance) && row.provenance.every(isString) &&
    (row.idlAccountKind === undefined || idlKinds.has(row.idlAccountKind)) &&
    (row.addressBasis === undefined || addressBases.has(row.addressBasis)) &&
    (!unavailable || isString(row.reason)), "invalid-program-manifest");
  const expected = row.expected;
  requireDrift(isRecord(expected) && (expected.executableSha256 === null || isHash(expected.executableSha256)) &&
    (expected.deployedSlot === null || isSlot(expected.deployedSlot)) &&
    (expected.upgradeAuthority === null || expected.upgradeAuthority === "immutable" || isAddress(expected.upgradeAuthority)) &&
    (expected.idlVersion === null || isVersion(expected.idlVersion)) &&
    (expected.idlSha256 === null || isHash(expected.idlSha256)) &&
    (expected.sourceIdlSha256 === null || isHash(expected.sourceIdlSha256)) &&
    (expected.sourceIdlAddress === undefined || expected.sourceIdlAddress === null || isAddress(expected.sourceIdlAddress)),
  "invalid-program-manifest");
  // Copy exactly the public comparison fields before any injected I/O can run.
  return {
    cluster: unavailable ? "devnet" : row.cluster, programId: row.programId, name: row.name,
    decoderModules: [...row.decoderModules], idlAccountKind: row.idlAccountKind ?? "anchor",
    ...(row.addressBasis !== undefined ? { addressBasis: row.addressBasis } : {}),
    ...(unavailable ? { bindingNote: row.reason } : {}),
    expected: {
      executableSha256: expected.executableSha256, deployedSlot: expected.deployedSlot,
      upgradeAuthority: expected.upgradeAuthority, idlVersion: expected.idlVersion,
      idlSha256: expected.idlSha256, sourceIdlSha256: expected.sourceIdlSha256,
      ...(expected.sourceIdlAddress !== undefined ? { sourceIdlAddress: expected.sourceIdlAddress } : {}),
    },
    unavailable: unavailable || row.addressBasis === "unverified-devnet-candidate",
  };
}
function pinsFrom(manifest) {
  requireDrift(isRecord(manifest) && manifest.schemaVersion === 1 && Array.isArray(manifest.programs) &&
    (manifest.unavailableDevnet === undefined || Array.isArray(manifest.unavailableDevnet)), "invalid-program-manifest");
  const pins = [...manifest.programs.map(row => validatePin(row)), ...(manifest.unavailableDevnet ?? []).map(row => validatePin(row, true))];
  const keys = pins.map(row => row.cluster + ":" + row.programId);
  requireDrift(keys.length > 0 && new Set(keys).size === keys.length, "invalid-program-manifest");
  return pins;
}

// Offline readers can compare a report against the exact current pin inventory
// and the monitor's status contract without invoking any RPC.
export { pinsFrom as programDriftPins, classify as classifyDrift, parseUnambiguousJson };

// Official public cluster roots only. No hostname guess, custom endpoint,
// authentication, path, userinfo, query, port, redirect or fallback cluster.
function endpointFor(cluster, env) {
  const candidate = cluster === "devnet" ? env.BARK_DRIFT_DEVNET_RPC_URL ?? env.BARK_RPC_URL : env.BARK_DRIFT_MAINNET_RPC_URL;
  requireDrift(candidate !== undefined && candidate !== "", "missing-rpc-url");
  const root = endpoints[cluster];
  requireDrift(candidate === root || candidate === root + "/", "invalid-rpc-url");
  return root + "/";
}

/** Bound response bodies before interpreting provider JSON. */
async function readPayload(response) {
  requireDrift(response.ok === true && response.redirected !== true, "rpc-http-failure");
  const reader = response.body?.getReader();
  requireDrift(reader, "rpc-invalid-response");
  const chunks = [];
  let length = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      // Only bytes can be counted against the bound; a text chunk has no byteLength.
      requireDrift(value instanceof Uint8Array, "rpc-invalid-response");
      length += value.byteLength;
      requireDrift(length <= maxResponseBytes, "rpc-response-too-large");
      chunks.push(Buffer.from(value));
    }
  } finally {
    // Drop an unfinished body; never wait for the provider here.
    reader.cancel().catch(() => {});
    reader.releaseLock();
  }
  try { return parseUnambiguousJson(new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(Buffer.concat(chunks)), "rpc-invalid-response"); }
  catch { throw new DriftError("rpc-invalid-response"); }
}

function accountData(value) {
  requireDrift(isRecord(value) && isAddress(value.owner) && typeof value.executable === "boolean" &&
    Array.isArray(value.data) && value.data.length === 2 && value.data[1] === "base64" &&
    typeof value.data[0] === "string" && value.data[0].length <= Math.ceil(maxAccountBytes / 3) * 4,
  "invalid-account-data");
  const bytes = Buffer.from(value.data[0], "base64");
  requireDrift(bytes.length <= maxAccountBytes && bytes.toString("base64") === value.data[0] &&
    (value.space === undefined || value.space === bytes.length), "invalid-account-data");
  return { owner: value.owner, executable: value.executable, bytes };
}

/** Bound one whole request, body included, even if the transport ignores its signal. */
async function withinDeadline(request) {
  const controller = new AbortController();
  let timer;
  const expired = new Promise((_resolve, reject) => {
    timer = setTimeout(() => {
      reject(new DriftError("rpc-timeout"));
      controller.abort();
    }, requestTimeoutMs);
  });
  try { return await Promise.race([request(controller.signal), expired]); }
  finally {
    clearTimeout(timer);
    // Also release a refused response whose body was never read.
    controller.abort();
  }
}

function accountReader(endpoint, fetchImpl) {
  let id = 0;
  return async (address, minContextSlot) => {
    const requestId = ++id;
    const options = { encoding: "base64", commitment: "finalized" };
    if (minContextSlot !== undefined) options.minContextSlot = minContextSlot;
    let payload;
    try {
      payload = await withinDeadline(async signal => {
        const response = await fetchImpl(endpoint, {
          method: "POST", headers: { "content-type": "application/json" }, redirect: "error", credentials: "omit", signal,
          body: JSON.stringify({ jsonrpc: "2.0", id: requestId, method: "getAccountInfo", params: [address, options] }),
        });
        requireDrift(response.status !== 401 && response.status !== 403, "rpc-auth-required-or-denied");
        return readPayload(response);
      });
    } catch (error) {
      if (error instanceof DriftError) throw error;
      throw new DriftError("rpc-transport-failure");
    }
    requireDrift(isRecord(payload) && payload.jsonrpc === "2.0" && payload.id === requestId &&
      !Object.hasOwn(payload, "error") && isRecord(payload.result) && isRecord(payload.result.context) &&
      isSlot(payload.result.context.slot) && Object.hasOwn(payload.result, "value"), "rpc-invalid-response");
    const slot = payload.result.context.slot;
    requireDrift(minContextSlot === undefined || slot >= minContextSlot, "rpc-context-regression");
    return { slot, account: payload.result.value === null ? null : accountData(payload.result.value) };
  };
}

function parseProgram(account, address) {
  requireDrift(account !== null, "program-account-missing");
  requireDrift(account.owner === upgradeableLoader, "unsupported-program-loader");
  requireDrift(account.executable && account.bytes.length === 36 && account.bytes.readUInt32LE(0) === 2,
    "invalid-program-account");
  const programData = new PublicKey(account.bytes.subarray(4, 36)).toBase58();
  requireDrift(programData === programDataAddress(address), "invalid-program-data-pointer");
  return programData;
}

function parseProgramData(account, contextSlot) {
  requireDrift(account !== null, "program-data-missing");
  requireDrift(account.owner === upgradeableLoader && !account.executable && account.bytes.length > 45 &&
    account.bytes.readUInt32LE(0) === 3, "invalid-program-data");
  const slot = account.bytes.readBigUInt64LE(4);
  requireDrift(slot <= BigInt(contextSlot), "invalid-deployment-slot");
  const option = account.bytes[12];
  requireDrift(option === 0 || option === 1, "invalid-upgrade-authority");
  // The metadata allocation is always 45 bytes even when authority is None.
  // Hash the entire observed payload, including allocation padding; do not
  // trim zero bytes or hash only the unchanged Program account pointer.
  return {
    deployedSlot: Number(slot),
    upgradeAuthority: option === 0 ? "immutable" : new PublicKey(account.bytes.subarray(13, 45)).toBase58(),
    executableSha256: sha256(account.bytes.subarray(45)),
  };
}

function parseIdlAccount(account, programId) {
  requireDrift(account !== null, "idl-account-missing");
  requireDrift(account.owner === programId && !account.executable && account.bytes.length >= 44 &&
    account.bytes.subarray(0, 8).equals(idlDiscriminator), "invalid-idl-account");
  const compressedLength = account.bytes.readUInt32LE(40);
  requireDrift(compressedLength > 0 && compressedLength <= account.bytes.length - 44, "invalid-idl-length");
  let json;
  try {
    // Only the Borsh vector's declared bytes are compressed JSON. The
    // remaining account allocation is not part of the document digest.
    const result = inflateSync(account.bytes.subarray(44, 44 + compressedLength), { maxOutputLength: maxIdlBytes, info: true });
    requireDrift(result.engine.bytesWritten === compressedLength, "invalid-idl-compression");
    json = parseUnambiguousJson(new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(result.buffer), "invalid-idl-json");
  } catch (error) {
    if (error instanceof DriftError) throw error;
    throw new DriftError(error?.code === "ERR_BUFFER_TOO_LARGE" ? "idl-payload-too-large" : "invalid-idl-payload");
  }
  requireDrift(isRecord(json) && Array.isArray(json.instructions) &&
    (json.metadata === undefined || isRecord(json.metadata)), "invalid-idl-json");
  const versions = [json.version, json.metadata?.version].filter(value => value !== undefined);
  requireDrift(versions.every(isVersion) && new Set(versions).size <= 1, "invalid-idl-version");
  const addresses = [json.address, json.metadata?.address].filter(value => value !== undefined);
  requireDrift(addresses.every(isAddress), "invalid-idl-address");
  return {
    idlVersion: versions[0] ?? null, idlSha256: canonicalIdlSha256(json),
    idlAddressMatches: addresses.length === 0 ? null : addresses.every(value => value === programId),
  };
}

function emptyObservation() {
  return {
    programAccountContextSlot: null, programDataAddress: null, programDataContextSlot: null,
    executableSha256: null, deployedSlot: null, upgradeAuthority: null,
    idlAccountAddress: null, idlAccountContextSlot: null, idlVersion: null, idlSha256: null, idlAddressMatches: null,
  };
}
function reasonOf(error) { return error instanceof DriftError ? error.message : "observation-unavailable"; }
function classify(expected, observed, reasons) {
  let upgraded = false, authorityChanged = false, idlMismatch = false;
  const compare = (field, missingPin, missingObservation, changed, onChange) => {
    if (expected[field] === null) reasons.push(missingPin);
    else if (observed[field] === null) reasons.push(missingObservation);
    else if (expected[field] !== observed[field]) {
      reasons.push(changed);
      onChange();
    }
  };
  compare("executableSha256", "missing-executable-pin", "executable-unavailable", "executable-changed", () => { upgraded = true; });
  compare("deployedSlot", "missing-deployment-slot-pin", "deployment-slot-unavailable", "deployment-slot-changed", () => { upgraded = true; });
  compare("upgradeAuthority", "missing-upgrade-authority-pin", "upgrade-authority-unavailable", "upgrade-authority-changed", () => { authorityChanged = true; });
  compare("idlVersion", "missing-idl-version-pin", "idl-version-unavailable", "idl-version-changed", () => { idlMismatch = true; });
  compare("idlSha256", "missing-idl-hash-pin", "idl-hash-unavailable", "idl-hash-changed", () => { idlMismatch = true; });
  if (observed.idlAddressMatches === false) {
    reasons.push("idl-address-mismatch");
    idlMismatch = true;
  }
  if (upgraded) return "upgraded";
  if (authorityChanged) return "authority-changed";
  if (idlMismatch) return "idl-mismatch";
  return reasons.length > 0 ? "unavailable" : "unchanged";
}

async function observe(pin, readAccount, configurationReason) {
  const { unavailable, ...identity } = pin;
  const observed = emptyObservation();
  const reasons = [];
  if (unavailable) reasons.push("unavailable-devnet-binding");
  else if (configurationReason !== undefined) reasons.push(configurationReason);
  else {
    if (pin.addressBasis === "repo-pin-unverified-devnet") reasons.push("not-proven-devnet-identity");
    try {
      const program = await readAccount(pin.programId);
      observed.programAccountContextSlot = program.slot;
      observed.programDataAddress = parseProgram(program.account, pin.programId);
      const data = await readAccount(observed.programDataAddress, program.slot);
      observed.programDataContextSlot = data.slot;
      Object.assign(observed, parseProgramData(data.account, data.slot));
      // A deployment written at the observed bank's slot becomes active next slot.
      if (observed.deployedSlot === data.slot) reasons.push("deployment-not-yet-active");
      if (pin.idlAccountKind !== "anchor") reasons.push("unsupported-idl-account-kind");
      else {
        observed.idlAccountAddress = anchorIdlAddress(pin.programId);
        const idl = await readAccount(observed.idlAccountAddress, data.slot);
        observed.idlAccountContextSlot = idl.slot;
        Object.assign(observed, parseIdlAccount(idl.account, pin.programId));
      }
    } catch (error) { reasons.push(reasonOf(error)); }
  }
  const status = classify(pin.expected, observed, reasons);
  // TODO(frontier: F6) A matching sample alone cannot qualify a runtime
  // decoder, bind executable behaviour, or enforce a pause through inclusion.
  // This boolean describes only the comparison result; no runtime gate is changed.
  return { ...identity, status, reasons, pinsMatch: status === "unchanged", observed };
}

/** Read-only JSON report: no auto-updated pins or automatic runtime/registry changes. */
export async function runDrift({ env = process.env, fetchImpl = globalThis.fetch,
  manifest = parseUnambiguousJson(readFileSync(new URL("../docs/programs.json", import.meta.url), "utf8"), "invalid-program-manifest"), now = () => new Date() } = {}) {
  // An injected transport or explicitly synthetic manifest is never recorded
  // as a live observation, including in its individual rows.
  const synthetic = fetchImpl !== globalThis.fetch || manifest?.synthetic === true;
  // Separate runner authorization and tool opt-in are both mandatory.
  // Neither inventory entries nor a configured URL grant permission.
  const mainnetReadAllowed = env.BARK_MAINNET_READ === "1" && env.BARK_DRIFT_MAINNET_READ === "1";
  const pins = pinsFrom(manifest).filter(pin => pin.cluster !== "mainnet-beta" || mainnetReadAllowed);
  const readers = new Map();
  let configurationReason;
  if (env.BARK_DRIFT_ENABLED !== "1") configurationReason = "disabled";
  else {
    try {
      for (const cluster of new Set(pins.filter(pin => !pin.unavailable).map(pin => pin.cluster))) {
        readers.set(cluster, accountReader(endpointFor(cluster, env), fetchImpl));
      }
    } catch (error) { configurationReason = reasonOf(error); }
  }
  const generatedAt = now().toISOString();
  const rows = [];
  // Stop the entire probe on an endpoint that requests authentication or
  // denies access. No fallback URL, credential, or automatic retry.
  let denied = false;
  for (const pin of pins) {
    const reason = configurationReason ?? (denied ? "stopped-after-rpc-denial" : undefined);
    const row = await observe(pin, readers.get(pin.cluster), reason);
    if (row.reasons.includes("rpc-auth-required-or-denied")) denied = true;
    rows.push({ ...row, synthetic });
  }
  return { schemaVersion: 1, synthetic, enabled: configurationReason === undefined && readers.size > 0, generatedAt,
    // A refusal is evidence to stop, not a request for credentials.
    stopped: denied, rows };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    if (process.argv.length !== 2) throw new DriftError("unexpected-arguments");
    console.log(JSON.stringify(await runDrift(), null, 2));
  } catch {
    // Malformed local manifest/config is not a successful report. Never print
    // provider bodies, URI values, raw IDLs, executable bytes or exception text.
    console.error("Program drift report unavailable; validate local configuration and pins.");
    process.exitCode = 1;
  }
}
