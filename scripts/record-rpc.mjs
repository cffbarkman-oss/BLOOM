#!/usr/bin/env node
/**
 * Manual localnet/devnet recording via the projection adapter. Never run in CI.
 * Output is a synthetic structural replay, not a faithful copy of chain data:
 * identifiers are replaced, opaque fields discarded, account bytes fabricated.
 * Usage (after npm run build): node scripts/record-rpc.mjs capture.synthetic.json
 * Set BARK_RPC_URL and BARK_ADDRESS in the environment, never in the output.
 */
import { lstat, writeFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { RpcEventSource } from "../packages/projection/dist/src/index.js";

function requireShape(condition) {
  if (!condition) throw new Error("Invalid RPC recording shape");
}

const record = value => value !== null && typeof value === "object" && !Array.isArray(value);
const slot = value => Number.isSafeInteger(value) && value >= 0;
const blockTime = value => value === null || (Number.isSafeInteger(value) && value > 0 &&
  Number.isFinite(new Date(value * 1000).getTime()));
const identifier = value => typeof value === "string" && value.length > 0 && value.length <= 128 && /^[A-Za-z0-9_-]+$/.test(value);
const commitment = value => value === "confirmed" || value === "finalized";
const statusCode = value => Number.isInteger(value) && value >= 100 && value <= 599;
const has = (value, property) => Object.hasOwn(value, property);
const readVersion = 1;
const transactionVersions = ["legacy", 0, 1];

/** Never copy an identifier, even if it is ostensibly public. Keep equality only. */
function aliaser(kind) {
  const aliases = new Map();
  return value => {
    requireShape(identifier(value));
    if (!aliases.has(value)) aliases.set(value, `synthetic-${kind}-${aliases.size + 1}`);
    return aliases.get(value);
  };
}

/** The wrapper records only known fields, never a recursive copy of arbitrary provider JSON. */
export function createRpcRecorder(fetchImpl, address) {
  const account = aliaser("address");
  const signature = aliaser("signature");
  const syntheticAddress = account(address);
  const responses = [];

  function safeParams(request) {
    requireShape(record(request) && request.jsonrpc === "2.0" && request.id === 1 && Array.isArray(request.params));
    const [target, options] = request.params;
    const config = request.method === "getSlot" ? target : options;
    requireShape(record(config) && commitment(config.commitment));
    const common = { commitment: config.commitment };
    switch (request.method) {
      case "getSlot":
        return [common];
      case "getSignaturesForAddress":
        requireShape(Number.isSafeInteger(config.limit) && config.limit >= 1 && config.limit <= 1000);
        return [account(target), { limit: config.limit, ...common,
          ...(config.before === undefined ? {} : { before: signature(config.before) }) }];
      // Read paths request v1: a lower maximum makes the provider refuse every v1 transaction (-32015).
      case "getTransaction":
        requireShape(config.encoding === "json" && config.maxSupportedTransactionVersion === readVersion);
        return [signature(target), { encoding: "json", maxSupportedTransactionVersion: readVersion, ...common }];
      case "getBlock":
        requireShape(slot(target) && config.transactionDetails === "signatures" && config.rewards === false &&
          config.maxSupportedTransactionVersion === readVersion);
        return [target, { ...common, transactionDetails: "signatures", rewards: false, maxSupportedTransactionVersion: readVersion }];
      case "getAccountInfo":
        requireShape(config.encoding === "base64");
        return [account(target), { encoding: "base64", ...common }];
      default:
        throw new Error("RPC method is not recordable");
    }
  }

  // Failure details may contain arbitrary provider strings. Preserve only null vs non-null.
  const safeErr = value => value === null ? null : { synthetic: true, reason: "transaction error" };

  function safeResult(method, result) {
    switch (method) {
      case "getSlot":
        requireShape(slot(result));
        return result;
      case "getSignaturesForAddress":
        requireShape(Array.isArray(result) && result.length <= 1000);
        return result.map(row => {
          requireShape(record(row) && slot(row.slot) && blockTime(row.blockTime ?? null) && has(row, "err"));
          requireShape(!has(row, "confirmationStatus") || ["processed", "confirmed", "finalized", null].includes(row.confirmationStatus));
          return { signature: signature(row.signature), slot: row.slot, blockTime: row.blockTime ?? null,
            err: safeErr(row.err), ...(has(row, "confirmationStatus") ? { confirmationStatus: row.confirmationStatus } : {}) };
        });
      case "getTransaction":
        if (result === null) return null;
        requireShape(record(result) && slot(result.slot) && blockTime(result.blockTime) && record(result.transaction) &&
          Array.isArray(result.transaction.signatures) && result.transaction.signatures.length <= 256 &&
          record(result.transaction.message) && Array.isArray(result.transaction.message.accountKeys) &&
          result.transaction.message.accountKeys.length <= 1024);
        requireShape(result.meta === null || (record(result.meta) && has(result.meta, "err")));
        // Keep only a known format label so a replay cannot pass an unknown format off as v0.
        requireShape(!has(result, "version") || transactionVersions.includes(result.version));
        return {
          slot: result.slot, blockTime: result.blockTime,
          ...(has(result, "version") ? { version: result.version } : {}),
          transaction: { signatures: result.transaction.signatures.map(signature), message: {
            accountKeys: result.transaction.message.accountKeys.map(account),
          } },
          meta: result.meta === null ? null : { err: safeErr(result.meta.err) },
        };
      case "getBlock":
        if (result === null) return null;
        requireShape(record(result) && Array.isArray(result.signatures) && result.signatures.length <= 50_000);
        return { signatures: result.signatures.map(signature) };
      case "getAccountInfo": {
        requireShape(record(result) && record(result.context) && slot(result.context.slot));
        const value = result.value;
        if (value === null) return { context: { slot: result.context.slot }, value: null };
        requireShape(record(value) && typeof value.executable === "boolean" && Array.isArray(value.data) &&
          value.data.length === 2 && typeof value.data[0] === "string" && value.data[0].length <= 14_000_000 && value.data[1] === "base64" &&
          Buffer.from(value.data[0], "base64").toString("base64") === value.data[0]);
        // Never retain live bytes (or amounts), even in fields whose names look harmless.
        return { context: { slot: result.context.slot }, value: {
          owner: account(value.owner), executable: value.executable, data: ["AA==", "base64"],
        } };
      }
      default:
        throw new Error("RPC method is not recordable");
    }
  }

  function safeBody(method, text) {
    const envelope = { jsonrpc: "2.0", id: 1 };
    let payload;
    try { payload = JSON.parse(text); }
    catch { return "synthetic malformed JSON"; }
    // Keep invalid responses invalid, but never copy their arbitrary fields or text.
    try {
      requireShape(record(payload) && payload.jsonrpc === "2.0" && payload.id === 1);
      if (has(payload, "error")) {
        requireShape(!has(payload, "result") && record(payload.error) && Number.isSafeInteger(payload.error.code) &&
          typeof payload.error.message === "string");
        return { ...envelope, error: { code: payload.error.code, message: "synthetic RPC error" } };
      }
      requireShape(has(payload, "result"));
      return { ...envelope, result: safeResult(method, payload.result) };
    } catch { return envelope; } // missing result is an invalid RPC envelope
  }

  return {
    async fetchImpl(url, init) {
      let request;
      try { request = JSON.parse(init.body); } catch { throw new Error("Invalid RPC recording request"); }
      const params = safeParams(request);
      // Reserve a capture before I/O so a failed or timed-out read is not silently lost.
      // No URL, request headers, thrown value or response text is ever retained here.
      const entry = { method: request.method, params, status: null, failure: "transport" };
      responses.push(entry);
      const response = await fetchImpl(url, init);
      const status = statusCode(response.status) ? response.status : null;
      entry.status = status;
      entry.failure = "body";
      return {
        ok: response.ok,
        status: response.status,
        async text() {
          const text = await response.text();
          // HTTP failure diagnostics are arbitrary text; do not examine or keep them.
          entry.body = response.ok ? safeBody(request.method, text) : "synthetic HTTP failure";
          delete entry.failure;
          return text;
        },
      };
    },
    fixture() { return structuredClone({ synthetic: true, address: syntheticAddress, responses }); },
  };
}

function requireLocalOrDevnet(url) {
  let parsed;
  try { parsed = new URL(url); } catch { throw new Error("Set BARK_RPC_URL to a localnet/devnet endpoint"); }
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(parsed.hostname) &&
    ["http:", "https:"].includes(parsed.protocol);
  const devnet = parsed.hostname === "api.devnet.solana.com" && parsed.protocol === "https:" && parsed.port === "";
  if (!local && !devnet) throw new Error("RPC fixture recording is restricted to localnet/devnet");
}

/** A single recent-window capture. fetchImpl and timing overrides are injectable for offline tests. */
export async function recordRpc(path, { env = process.env, fetchImpl = fetch,
  minIntervalMs, backoffMs, maxAttempts } = {}) {
  if (typeof path !== "string" || !path.endsWith(".synthetic.json")) {
    throw new Error("Output must end in .synthetic.json");
  }
  // Fail early when a destination exists, and still use exclusive creation at the write.
  try {
    await lstat(path);
    throw new Error("RPC fixture output already exists");
  } catch (error) { if (error?.code !== "ENOENT") throw error; }
  requireLocalOrDevnet(env.BARK_RPC_URL);
  const address = env.BARK_ADDRESS;
  if (typeof address !== "string" || address.trim().length === 0) throw new Error("Set BARK_ADDRESS to a public observation address");
  const recorder = createRpcRecorder(fetchImpl, address);
  const source = new RpcEventSource({ env: { ...env, BARK_RPC_ALLOW_MAINNET: "" }, address,
    fetchImpl: recorder.fetchImpl, minIntervalMs, backoffMs, maxAttempts });
  await source.refresh();
  const fixture = recorder.fixture();
  await writeFile(path, JSON.stringify(fixture, null, 2) + "\n", { flag: "wx", mode: 0o600 });
  return fixture;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    if (process.argv.length !== 3) throw new Error("Expected an output filename");
    await recordRpc(process.argv[2]);
    process.stdout.write("Synthetic RPC fixture written (localnet/devnet only)\n");
  } catch {
    // File paths, environment values and raw provider exceptions must not be printed.
    process.stderr.write("RPC recording failed: check localnet/devnet configuration and use a new .synthetic.json output path\n");
    process.exitCode = 1;
  }
}
