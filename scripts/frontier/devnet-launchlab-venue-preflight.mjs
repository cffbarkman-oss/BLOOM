#!/usr/bin/env node
/**
 * Read-only devnet preflight for the LaunchLab venue. Runbook: docs/runbooks/devnet-launchlab-venue-preflight.md.
 *
 * It answers two questions before anyone funds the rehearsal:
 *   1. Does Bark's zero-fee PlatformConfig exist, and can the rehearsal wallet launch on it?
 *   2. Does GlobalConfig allow the scaled curve, and does the keeper migrate such curves?
 *
 * It only reports. It reads no key and no file. It signs, creates and sends nothing.
 * `readOnly` refuses any RPC method outside READ_METHODS. The transport never sees it.
 * The endpoint is the fixed ENDPOINT of devnet-e2e-rehearsal.mjs. Nothing can override it.
 *
 * Every check ends as one of three verdicts:
 *   supported    observed on chain, and it meets the requirement;
 *   unsupported  observed on chain, and it does not;
 *   unknown      not read, stale, unreadable, or not recorded in this repository.
 * The report passes only when every check is supported. Unknown never counts as a pass.
 *
 * Keeper evidence is about the past. The program lets one wallet sign migrate_to_cpswap, and that
 * wallet belongs to Raydium. So `supported` means "it did this recently", never "it will".
 *
 * Existing decoders are reused, not repeated: checkPlatformProfile, buildLaunchLabInitializeV2,
 * observeVenueFees and observeLaunchLabGraduation (packages/venues), inspectLaunchAccount
 * (packages/frontier-solana), requireCluster (packages/frontier-gates). All of them describe one
 * reviewed deployment. When the live program differs, no layout is decoded.
 *
 * Importing this file runs nothing and needs no build. Workspace packages load inside the check.
 * Same-model review is not an audit. Nothing here is cleared for real funds.
 */
import { createHash } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import { APPROVED_ADDRESS, checkEnvironment, ENDPOINT } from "./devnet-e2e-rehearsal.mjs";

export const REPORT_SCHEMA = "bark.launchlab-venue-preflight.v1";
export const READ_METHODS = Object.freeze(["getGenesisHash", "getSlot", "getBlockTime", "getAccountInfo",
  "getMultipleAccounts", "getProgramAccounts", "getSignaturesForAddress", "getTransaction"]);

/**
 * The deployments whose layouts were reviewed (docs/frontier/devnet-launchlab-layout-review.md).
 * The tests compare both rows with docs/frontier/devnet-plan.launchlab.draft.json.
 */
export const REVIEWED_DEPLOYMENTS = Object.freeze({
  launchLab: Object.freeze({ name: "Raydium LaunchLab", programId: "DRay6fNdQ5J82H7xV6uq2aV3mNrUZ1J4PgSKsWgptcm6",
    programDataSlot: 535460444, executableSha256: "254eca2ed3932f828810c6782f4ce78c24863da7ca26a125b305cf08725d0924" }),
  cpmm: Object.freeze({ name: "Raydium CPMM", programId: "DRaycpLY18LhpbydsBWbVJtxpNv9oXPgjRSfpF2bWpYb",
    programDataSlot: 515685818, executableSha256: "30a9273dda17d7b3513889af1dab1185d9facc4756a6edf36c42f30ba228d8d1" }),
});

/**
 * Bark's own PlatformConfig values, in the BarkPlatformProfile shape of launchlab-platform-profile.ts.
 * The repository records none: no administrator, no wallets, no platform text. While this is null,
 * the ownership of any platform is unknown and the command cannot pass.
 * Recording one names a Bark authority, so it needs its own reviewed pull request.
 */
export const RECORDED_BARK_PROFILE = null;

/**
 * The proposed curve. Only the 0.3 SOL target is a Bark proposal. Supply and base sold are assumed.
 * They come from packages/venues/test/launchlab-launch-ix.synthetic.test.ts.
 */
export const PROPOSED_CURVE = Object.freeze({
  supply: 1_000_000_000_000_000n, totalBaseSell: 793_100_000_000_000n, totalQuoteFundRaising: 300_000_000n,
});

/** Read bounds. A seven-day precedent age keeps an idle keeper from looking active. */
export const BOUNDS = Object.freeze({
  headAgeSeconds: 300, runSlots: 2_250, discoveredPlatforms: 10, listedSignatures: 100, inspectedTransactions: 25,
  precedentAgeSlots: 1_512_000, awaitingCurves: 100,
});

/** Every check the report must hold, in report order. Each one starts as unknown. */
export const REQUIRED_CHECKS = Object.freeze(["cluster", "freshness", "launchlab-deployment", "cpmm-deployment",
  "platform-account", "platform-identity", "platform-zero-fee", "platform-unrestricted", "graduation-route",
  "global-config", "graduation-target", "curve-parameters", "launch-instruction", "keeper-history"]);

// The checks that stay as they are when the LaunchLab deployment is not the reviewed one.
const LAYOUT_FREE_CHECKS = Object.freeze(["cluster", "freshness", "launchlab-deployment", "cpmm-deployment"]);
const ZERO_FEE_FIELDS = Object.freeze(["fee_rate", "creator_fee_rate", "migrate_nft_info.platform_scale",
  "migrate_nft_info.creator_scale", "migrate_nft_info.burn_scale", "platform_vesting_scale", "platform_cp_creator",
  "transfer_fee_extension_authority"]);
const RESTRICTION_FIELDS = Object.freeze(["restrict_global_config", "restrict_curve_param", "curve_rule_manager"]);

const LOADER = "BPFLoaderUpgradeab1e11111111111111111111111";
const PROGRAMDATA_HEADER = 45;
const RATE_SCALE = 1_000_000n;
const U64_MAX = 0xffff_ffff_ffff_ffffn;
/** CPMM, the only graduation route initialize_v2 accepts. */
const MIGRATE_TO_CPMM = 1;
const POOL_AWAITS_MIGRATION = 1;
/** PoolState offsets, discriminator included: status, global_config. Size 429. */
const POOL_SIZE = 429, POOL_STATUS_AT = 17, POOL_GLOBAL_CONFIG_AT = 141;
/** PlatformConfig offset of platform_fee_wallet. Size 944. */
const PLATFORM_SIZE = 944, PLATFORM_FEE_WALLET_AT = 16;
/** sha256("global:migrate_to_cpswap"), first 8 bytes, and its account positions. */
const MIGRATE_DISCRIMINATOR = "885cc8671cda908c", MIGRATE_CURVE_AT = 17, MIGRATE_ACCOUNTS_MIN = 28;
const NO_GUARANTEE = "none: past migrations and configuration do not prove a future migration";

const PACE_MS = 350;
const MAX_ATTEMPTS = 5;
const REQUEST_TIMEOUT_MS = 30_000;
const MAX_RESPONSE_BYTES = 32 * 1024 * 1024;

/** A boundary refusal: another cluster or a write method. Never retried, exit 3. */
export class Refused extends Error {
  constructor(message) {
    super(message);
    this.name = "Refused";
  }
}
/** A read that gave no usable answer. The checks that need it stay unknown. */
class ReadFailed extends Error {
  constructor(message) {
    super(message);
    this.name = "ReadFailed";
  }
}

const isRecord = value => value !== null && typeof value === "object" && !Array.isArray(value);
const isWhole = value => typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
const need = (condition, message) => { if (!condition) throw new ReadFailed(message); };
/** Signatures are shortened. The slot and the curve address still identify the transaction. */
const short = signature => signature.slice(0, 8) + "..." + signature.slice(-8);

// ---- Transport ----

/** Wraps any RPC function so that only READ_METHODS reach it. */
export function readOnly(rpc) {
  return async (method, params = []) => {
    if (!READ_METHODS.includes(method)) throw new Refused("RPC method outside the read-only list: " + String(method));
    return rpc(method, params);
  };
}

async function boundedText(response) {
  const decoder = new TextDecoder();
  let size = 0, text = "";
  for await (const chunk of response.body) {
    size += chunk.byteLength;
    need(size <= MAX_RESPONSE_BYTES, "the response is too large");
    text += decoder.decode(chunk, { stream: true });
  }
  return text + decoder.decode();
}

/** One request. Returns { result }, or { failure } with an optional wait before another attempt. */
async function request(fetchImpl, method, params) {
  let reply;
  try {
    const response = await fetchImpl(ENDPOINT, { method: "POST", redirect: "error", credentials: "omit",
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS), headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) });
    if (response.redirected) return { failure: "redirected" };
    if (response.status === 429 || response.status >= 500) {
      await response.body?.cancel();
      const seconds = Number(response.headers.get("retry-after"));
      return { failure: "HTTP " + response.status, retryAfterMs: seconds > 0 && seconds <= 60 ? seconds * 1000 : 0 };
    }
    if (!response.ok) return { failure: "HTTP " + response.status };
    reply = JSON.parse(await boundedText(response));
  } catch (error) {
    return { failure: error instanceof ReadFailed ? error.message : "no valid response" };
  }
  if (!isRecord(reply) || reply.jsonrpc !== "2.0" || reply.id !== 1) return { failure: "not a JSON-RPC reply" };
  if (reply.error !== undefined) {
    const code = isRecord(reply.error) && Number.isSafeInteger(reply.error.code) ? reply.error.code : "without a code";
    // -32016: this node is behind minContextSlot. Another attempt may reach a newer node.
    return { failure: "RPC error " + code, ...(code === -32016 ? { retryAfterMs: 0 } : {}) };
  }
  return reply.result === undefined ? { failure: "no result" } : { result: reply.result };
}

/** The live transport: the fixed devnet endpoint, no redirect, read-only, paced and bounded. */
export function devnetTransport({ fetchImpl = globalThis.fetch, wait = delay } = {}) {
  return readOnly(async (method, params) => {
    for (let tries = 1; ; tries++) {
      await wait(PACE_MS);
      const { result, failure, retryAfterMs } = await request(fetchImpl, method, params);
      if (failure === undefined) return result;
      if (retryAfterMs === undefined || tries === MAX_ATTEMPTS) throw new ReadFailed(failure);
      await wait(Math.max(retryAfterMs, 1000 * 2 ** tries));
    }
  });
}

// ---- Reads ----

/** A reply that names its slot. Slots never go back: a reply older than an earlier one is stale. */
async function readAt(context, method, params) {
  const result = await context.rpc(method, params);
  const slot = isRecord(result) && isRecord(result.context) ? result.context.slot : undefined;
  need(isWhole(slot), method + ": the reply names no slot");
  need(slot >= context.latest, method + ": stale reply, older than an earlier read");
  context.latest = slot;
  return { slot, value: result.value };
}

function parseAccount(value) {
  if (value === null) return null;
  need(isRecord(value) && typeof value.owner === "string" && Array.isArray(value.data) && value.data[1] === "base64"
    && typeof value.data[0] === "string", "malformed account");
  const data = Buffer.from(value.data[0], "base64");
  need(data.toString("base64") === value.data[0], "malformed account data");
  return { owner: value.owner, executable: value.executable === true,
    lamports: isWhole(value.lamports) ? BigInt(value.lamports) : null, data };
}

const readOptions = context => ({ commitment: "finalized", encoding: "base64", minContextSlot: context.latest });

/** Several accounts at one slot, in request order. An absent account is null. */
async function readAccounts(context, addresses, dataSlice) {
  const { slot, value } = await readAt(context, "getMultipleAccounts",
    [addresses, { ...readOptions(context), ...(dataSlice ? { dataSlice } : {}) }]);
  need(Array.isArray(value) && value.length === addresses.length, "getMultipleAccounts: wrong number of accounts");
  return { slot, accounts: value.map(parseAccount) };
}

async function findAccounts(context, programId, filters, dataSlice) {
  const { slot, value } = await readAt(context, "getProgramAccounts",
    [programId, { ...readOptions(context), withContext: true, filters, ...(dataSlice ? { dataSlice } : {}) }]);
  need(Array.isArray(value), "getProgramAccounts: malformed list");
  return { slot, found: value.map(row => {
    need(isRecord(row) && typeof row.pubkey === "string", "getProgramAccounts: malformed row");
    const account = parseAccount(row.account);
    need(account !== null, "getProgramAccounts: malformed row");
    return { address: row.pubkey, ...account };
  }) };
}

/** Runs one group of reads. A failed read becomes { unavailable }. Any other error escapes: it is a defect. */
async function attempt(run) {
  try { return await run(); }
  catch (error) {
    if (error instanceof ReadFailed) return { unavailable: error.message };
    throw error;
  }
}

/** The programdata header: deploy slot and upgrade authority. */
function parseProgramdata({ lib }, account) {
  need(account !== null && account.owner === LOADER && account.data.length >= PROGRAMDATA_HEADER
    && account.data.readUInt32LE(0) === 3, "no readable programdata account");
  const deployed = account.data.readBigUInt64LE(4);
  need(deployed <= BigInt(Number.MAX_SAFE_INTEGER), "the programdata slot is out of range");
  return { programDataSlot: Number(deployed),
    upgradeAuthority: account.data[12] === 1 ? lib.encodeBase58(account.data.subarray(13, PROGRAMDATA_HEADER)) : null };
}

async function readDeployment(context, pin) {
  const { lib } = context;
  const programData = lib.findProgramAddress([new lib.PublicKey(pin.programId).toBytes()], new lib.PublicKey(LOADER)).address.toBase58();
  const program = (await readAccounts(context, [pin.programId])).accounts[0];
  need(program?.executable && program.owner === LOADER && program.data.length === 36 && program.data.readUInt32LE(0) === 2
    && lib.encodeBase58(program.data.subarray(4)) === programData, "not an upgradeable program");
  const { slot, value } = await readAt(context, "getAccountInfo", [programData, readOptions(context)]);
  const account = parseAccount(value);
  const header = parseProgramdata(context, account);
  need(account.data.length > PROGRAMDATA_HEADER, "the program has no code");
  return { ...header, programData, slot,
    executableSha256: createHash("sha256").update(account.data.subarray(PROGRAMDATA_HEADER)).digest("hex") };
}

/** Compares one deployment with its reviewed pin, on the opening read and again on the closing read. */
function judgeDeployment(pin, seen, closing) {
  const body = { name: pin.name, programId: pin.programId, reviewedSlot: pin.programDataSlot, reviewedSha256: pin.executableSha256 };
  if (seen.unavailable !== undefined) return { ...body, verdict: "unknown", reason: seen.unavailable, slot: null };
  const observed = { ...body, slot: seen.slot, programDataSlot: seen.programDataSlot, executableSha256: seen.executableSha256,
    upgradeAuthority: seen.upgradeAuthority };
  if (seen.programDataSlot !== pin.programDataSlot || seen.executableSha256 !== pin.executableSha256)
    return { ...observed, verdict: "unsupported", reason: "a different deployment is live; its layouts are not reviewed" };
  if (closing === undefined) return { ...observed, verdict: "supported", reason: "the reviewed deployment" };
  if (closing.unavailable !== undefined) return { ...observed, verdict: "unknown", reason: "closing read: " + closing.unavailable };
  if (closing.programDataSlot !== pin.programDataSlot)
    return { ...observed, verdict: "unsupported", reason: "the program was deployed again during this run" };
  return { ...observed, verdict: "supported", reason: "the reviewed deployment, on the opening and closing reads" };
}

const platformAddress = ({ lib, pins }, admin) => lib.findProgramAddress(
  ["platform_config", new lib.PublicKey(admin).toBytes()], new lib.PublicKey(pins.launchLab.programId)).address.toBase58();

/**
 * Chooses the PlatformConfig to check. The given address comes first. Next is the PDA of the recorded
 * administrator. With neither, a bounded discovery looks in two places. One is the PDA of the rehearsal
 * wallet. The other is any platform that pays its fees to it, at most BOUNDS.discoveredPlatforms.
 * Anyone can name a wallet, so a hit is a candidate and never proof of ownership.
 */
async function findPlatform(context, requested, profile, wallet) {
  if (requested !== null) return { address: requested, foundBy: "given address", candidates: [] };
  if (profile !== null) return { address: platformAddress(context, profile.platformAdmin), foundBy: "recorded administrator", candidates: [] };
  const { lib, pins } = context;
  const own = platformAddress(context, wallet);
  const { accounts: [account] } = await readAccounts(context, [own], { offset: 0, length: 0 });
  const { found } = await findAccounts(context, pins.launchLab.programId,
    [{ dataSize: PLATFORM_SIZE }, { memcmp: { offset: PLATFORM_FEE_WALLET_AT, bytes: wallet } }],
    { offset: PLATFORM_FEE_WALLET_AT, length: 32 });
  need(found.every(row => lib.encodeBase58(row.data) === wallet), "platform discovery: a reply ignored the filter");
  need(found.length <= BOUNDS.discoveredPlatforms, "platform discovery: more candidates than the bound");
  const candidates = [...(account === null ? [] : [{ address: own, basis: "PDA of the rehearsal wallet" }]),
    ...found.filter(row => row.address !== own).map(row => ({ address: row.address, basis: "pays its fees to the rehearsal wallet" }))];
  const chosen = account !== null || candidates.length === 1 ? candidates[0].address : null;
  return { address: chosen, foundBy: "bounded discovery", candidates };
}

function readBalance(list, at) {
  const value = Array.isArray(list) ? list[at] : undefined;
  need(isWhole(value), "a keeper transaction has an unreadable balance");
  return BigInt(value);
}

/** Every migrate_to_cpswap instruction of one finalized keeper transaction, bound to its listed row. */
function parseMigrations({ lib, pins }, listed, tx) {
  need(isRecord(tx) && tx.slot === listed.slot && isRecord(tx.meta) && tx.meta.err === null && isRecord(tx.transaction)
    && isRecord(tx.transaction.message) && Array.isArray(tx.transaction.signatures)
    && tx.transaction.signatures[0] === listed.signature, "a keeper transaction is missing or does not match its listing");
  const { meta, transaction: { message } } = tx;
  const loaded = meta.loadedAddresses ?? { writable: [], readonly: [] };
  need(Array.isArray(message.accountKeys) && Array.isArray(loaded.writable) && Array.isArray(loaded.readonly)
    && Array.isArray(message.instructions), "a keeper transaction is malformed");
  const names = [...message.accountKeys, ...loaded.writable, ...loaded.readonly];
  const required = message.header?.numRequiredSignatures;
  need(names.every(name => typeof name === "string") && isWhole(required) && required >= 1 && required <= message.accountKeys.length,
    "a keeper transaction is malformed");
  const inner = Array.isArray(meta.innerInstructions) ? meta.innerInstructions.flatMap(group => group?.instructions) : null;
  const instructions = [...message.instructions, ...(inner ?? [])].map(row => {
    need(isRecord(row) && isWhole(row.programIdIndex) && row.programIdIndex < names.length && Array.isArray(row.accounts)
      && row.accounts.every(index => isWhole(index) && index < names.length) && typeof row.data === "string" && row.data.length <= 2_048,
    "a keeper instruction is malformed");
    return { programId: names[row.programIdIndex], accounts: row.accounts.map(index => names[index]), text: row.data };
  }).filter(row => row.programId === pins.launchLab.programId).map(({ programId, accounts, text }) => {
    let data;
    try { data = lib.decodeBase58(text); } catch { throw new ReadFailed("a keeper instruction is malformed"); }
    return { programId, accounts, data, slot: listed.slot, signature: listed.signature };
  });
  const migrations = instructions.filter(row => Buffer.from(row.data.subarray(0, 8)).toString("hex") === MIGRATE_DISCRIMINATOR);
  need(migrations.length > 0 || inner !== null, "a keeper transaction does not record its inner instructions");
  return migrations.map(({ accounts }) => {
    need(accounts.length >= MIGRATE_ACCOUNTS_MIN, "a migration has too few accounts");
    const payerAt = names.indexOf(accounts[0]);
    return { curve: accounts[MIGRATE_CURVE_AT],
      payerCost: readBalance(meta.preBalances, payerAt) - readBalance(meta.postBalances, payerAt),
      networkFee: readBalance([meta.fee], 0),
      read: { signature: listed.signature, slot: listed.slot, commitment: "finalized", succeeded: true,
        signers: message.accountKeys.slice(0, required), instructions } };
  });
}

/**
 * Bounded finalized history of the keeper: the newest successful transactions since the reviewed
 * deployment, and the curve each one migrated. One unreadable transaction makes the history unknown.
 */
async function readHistory(context, keeper) {
  const { lib, pins } = context;
  const listing = await context.rpc("getSignaturesForAddress",
    [keeper, { limit: BOUNDS.listedSignatures, commitment: "finalized", minContextSlot: context.latest }]);
  need(Array.isArray(listing) && listing.length <= BOUNDS.listedSignatures, "keeper history: malformed list");
  const listed = listing.map(row => {
    // confirmationStatus is optional in the RPC schema. The request already asked for finalized.
    need(isRecord(row) && typeof row.signature === "string" && /^[1-9A-HJ-NP-Za-km-z]{64,88}$/.test(row.signature) && isWhole(row.slot)
      && (row.err === null || isRecord(row.err) || typeof row.err === "string")
      && (row.confirmationStatus ?? "finalized") === "finalized", "keeper history: malformed row");
    return { signature: row.signature, slot: row.slot, succeeded: row.err === null };
  });
  need(!listed.some((row, at) => listed.slice(at + 1).some(other => other.signature === row.signature)), "keeper history: a signature repeats");
  const current = listed.filter(row => row.slot > pins.launchLab.programDataSlot);
  const inspected = current.filter(row => row.succeeded).slice(0, BOUNDS.inspectedTransactions);
  let pairs = [];
  for (const row of inspected) {
    const tx = await context.rpc("getTransaction",
      [row.signature, { encoding: "json", commitment: "finalized", maxSupportedTransactionVersion: 0 }]);
    pairs = [...pairs, ...parseMigrations(context, row, tx)];
  }
  need(pairs.length < 100, "keeper history: more curves than one read allows");
  const { slot, accounts: [funds, ...curves] } = await readAccounts(context, [keeper, ...pairs.map(pair => pair.curve)]);
  need(funds === null || funds.lamports !== null, "the keeper balance is unreadable");
  const migrations = pairs.map((pair, at) => {
    const account = curves[at];
    const pool = account === null ? undefined : lib.inspectLaunchAccount(account.owner, account.data);
    need(pool?.status === "documented" && pool.kind === "pool_state", "a migrated curve is unreadable");
    const row = { signature: short(pair.read.signature), slot: pair.read.slot, curve: pair.curve,
      platformConfig: lib.encodeBase58(pool.fields.platform_config), globalConfig: lib.encodeBase58(pool.fields.global_config),
      supply: pool.fields.supply, totalBaseSell: pool.fields.total_base_sell, target: pool.fields.total_quote_fund_raising,
      payerCost: pair.payerCost, networkFee: pair.networkFee };
    try {
      const seen = lib.observeLaunchLabGraduation({ curve: { address: pair.curve, owner: account.owner, slot, data: account.data }, migration: pair.read });
      need(seen.migration.state === "observed", "a keeper migration is unreadable");
      // The observer refuses a curve that is not migrated after its migration, so this one is.
      return { ...row, scaled: true, payer: seen.migration.payer };
    } catch (error) {
      if (!(error instanceof lib.LaunchLabGraduationError)) throw error;
      // Another quote mint or a target above 0.5 SOL: a real migration, but no scaled precedent.
      need(error.code === "not-devnet-scaled", "a keeper migration is unreadable");
      return { ...row, scaled: false, payer: null };
    }
  });
  return { slot, keeperLamports: funds === null ? 0n : funds.lamports, listedTransactions: listed.length,
    failedTransactions: current.filter(row => !row.succeeded).length, inspectedTransactions: inspected.length, migrations,
    fromSlot: inspected.at(-1)?.slot ?? null, toSlot: inspected[0]?.slot ?? null,
    reachesDeployment: inspected.length === current.filter(row => row.succeeded).length
      && (listed.length < BOUNDS.listedSignatures || current.length < listed.length) };
}

/** Curves that finished on this GlobalConfig and still wait for the keeper: the evidence against it. */
async function readAwaiting(context, globalConfig) {
  const { lib, pins } = context;
  const { slot, found } = await findAccounts(context, pins.launchLab.programId, [{ dataSize: POOL_SIZE },
    { memcmp: { offset: POOL_STATUS_AT, bytes: lib.encodeBase58(Uint8Array.of(POOL_AWAITS_MIGRATION)) } },
    { memcmp: { offset: POOL_GLOBAL_CONFIG_AT, bytes: globalConfig } }]);
  need(found.length <= BOUNDS.awaitingCurves, "more curves await migration than the bound");
  const scaled = found.filter(row => {
    const pool = lib.inspectLaunchAccount(row.owner, row.data);
    need(pool.status === "documented" && pool.kind === "pool_state" && pool.fields.status === POOL_AWAITS_MIGRATION
      && lib.encodeBase58(pool.fields.global_config) === globalConfig, "awaiting curves: a reply ignored the filter");
    return pool.fields.migrate_type === MIGRATE_TO_CPMM && pool.fields.total_quote_fund_raising <= lib.DEVNET_SCALED_TARGET_CAP_LAMPORTS;
  });
  return { slot, count: found.length, scaledCurves: scaled.map(row => row.address) };
}

/** Fields of the index 0 wrapped-SOL GlobalConfig, or why it cannot be used. */
function parseGlobalConfig({ lib, pins }, account) {
  if (account === null) return { refusal: "no account exists at the GlobalConfig address" };
  if (account.owner !== pins.launchLab.programId) return { refusal: "LaunchLab does not own the GlobalConfig account" };
  const decoded = lib.inspectLaunchAccount(account.owner, account.data);
  if (decoded.status !== "documented" || decoded.kind !== "global_config") return { refusal: "the account is not a GlobalConfig" };
  const fields = Object.fromEntries(Object.entries(decoded.fields).map(([name, value]) =>
    [name, value instanceof Uint8Array && value.length === 32 ? lib.encodeBase58(value) : value]));
  if (fields.curve_type !== 0 || fields.index !== 0 || fields.quote_mint !== lib.NATIVE_SOL_MINT)
    return { refusal: "the account does not hold the seeds of its own address" };
  return { fields };
}

// ---- Judgements (no reads below this line) ----

/** Verdict of a group of field results: a mismatch outweighs an unknown, and both outweigh a match. */
function groupVerdict(fields) {
  if (fields.some(row => row.verdict === "mismatch")) return "unsupported";
  return fields.length > 0 && fields.every(row => row.verdict === "match") ? "supported" : "unknown";
}
const namesOf = (fields, verdict) => fields.filter(row => row.verdict === verdict).map(row => row.field).join(", ");

/** The 19 profile fields. Without a recorded profile, only values fixed by the specification count. */
function platformFields({ lib, ammConfig }, reading, profile) {
  if (profile !== null) return lib.checkPlatformProfile(reading, profile).fields;
  return lib.LAUNCHLAB_PLATFORM_PROFILE_FIELDS.map(row => {
    const required = row.field === "cpswap_config" ? ammConfig : row.fixed;
    const value = row.property === null ? reading.address : reading.config[row.property];
    const observed = value instanceof Uint8Array ? Buffer.from(value).toString("hex").replace(/(?:00)+$/, "") : String(value);
    return { field: row.field, section: row.section, required: required === null ? null : String(required), observed,
      verdict: required === null ? "unknown" : observed === String(required) ? "match" : "mismatch" };
  });
}

function judgePlatform(context, { settle, report }, choice, state, profile, wallet) {
  const { lib } = context;
  const { address } = choice;
  const sdkDefault = lib.LAUNCHLAB_SDK_DEFAULT_PLATFORMS.some(row => row.address === address);
  report.platform = { state: "unknown", address, foundBy: choice.foundBy, candidates: choice.candidates, sdkDefault, slot: null,
    administrator: address !== null && address === platformAddress(context, wallet) ? wallet : null, fields: [] };
  if (sdkDefault) settle("platform-identity", "unsupported", "this is the SDK default platform, which is not Bark's");
  if (address === null) {
    return void settle("platform-account", "unknown", choice.candidates.length > 0 ? "several candidates; pass one with --platform"
      : "no platform was found through the rehearsal wallet; another administrator cannot be ruled out");
  }
  const account = state.platform;
  if (account === null) {
    report.platform.state = "absent";
    return void settle("platform-account", "unsupported", "no account exists at the PlatformConfig address", state.slot);
  }
  const reading = lib.decodeLaunchLabPlatformConfig({ address, owner: account.owner, data: account.data, slot: state.slot });
  if (reading.state !== "observed")
    return void settle("platform-account", "unsupported", "not a LaunchLab PlatformConfig: " + reading.reason, state.slot);
  const fields = platformFields(context, reading, profile);
  Object.assign(report.platform, { state: "observed", slot: state.slot, padding: reading.padding, fields });
  settle("platform-account", "supported", "LaunchLab owns it, and its size and discriminator are right", state.slot);
  const group = names => fields.filter(row => names.includes(row.field));

  const own = fields.filter(row => ![...ZERO_FEE_FIELDS, ...RESTRICTION_FIELDS, "cpswap_config"].includes(row.field));
  if (!sdkDefault && profile === null) {
    settle("platform-identity", "unknown", "the repository records no Bark platform administrator, so ownership is unknown", state.slot);
  } else if (!sdkDefault) {
    const verdict = groupVerdict(own);
    settle("platform-identity", verdict, verdict === "supported" ? "the address is the PDA of Bark's recorded administrator, and wallets and text match"
      : "differs from the recorded Bark profile: " + namesOf(own, "mismatch"), state.slot);
  }
  const fees = group(ZERO_FEE_FIELDS), feeVerdict = groupVerdict(fees);
  settle("platform-zero-fee", feeVerdict, feeVerdict === "supported" ? "every platform and creator take is exactly 0"
    : "not the zero-fee profile: " + namesOf(fees, "mismatch"), state.slot);
  const limits = group(RESTRICTION_FIELDS), limitVerdict = reading.padding === "zero" ? groupVerdict(limits) : "unsupported";
  settle("platform-unrestricted", limitVerdict, limitVerdict === "supported" ? "no allowlist and no launch-parameter rule applies"
    : "restricted or unreviewed fields are set: " + (namesOf(limits, "mismatch") || "padding"), state.slot);
  return { fields, address };
}

/** CPMM is the route. The platform must name AmmConfig index 0, and CPMM must own that account. */
function judgeRoute(context, { settle, report }, platform, state) {
  const { lib, pins, ammConfig } = context;
  const reviewed = report.deployments.cpmm.verdict === "supported";
  const owned = state.ammConfig !== null && state.ammConfig.owner === pins.cpmm.programId;
  const fees = (kind, data) => {
    try { return lib.observeVenueFees(kind, data, state.slot); }
    catch (error) {
      if (error instanceof lib.VenueFeeConfigError) return lib.observeVenueFees(kind, undefined, state.slot);
      throw error;
    }
  };
  const usable = (account, programId) => account !== null && account?.owner === programId ? account.data : undefined;
  report.venueFees = { state: "see each field", note: "set by Raydium and the platform, not by Bark; rates are over 1,000,000",
    launchLabGlobalConfig: fees("launchlab-global-config", usable(state.globalConfig, pins.launchLab.programId)),
    launchLabPlatformConfig: fees("launchlab-platform-config", usable(state.platform, pins.launchLab.programId)),
    cpmmAmmConfigAddress: ammConfig,
    cpmmAmmConfig: fees("cpmm-amm-config", reviewed && owned ? state.ammConfig.data : undefined) };
  if (platform === undefined) return;
  const named = platform.fields.find(row => row.field === "cpswap_config");
  if (named.verdict !== "match") return void settle("graduation-route", "unsupported", "the platform does not graduate to CPMM AmmConfig index 0", state.slot);
  if (!reviewed) return void settle("graduation-route", "unknown", "the live CPMM deployment is not the reviewed one", state.slot);
  const readable = report.venueFees.cpmmAmmConfig.createPoolFee.state === "observed";
  // Byte 9 is disable_create_pool. While it is set, CPMM refuses initialize_with_permission, the call a migration makes.
  if (readable && state.ammConfig.data[9] !== 0)
    return void settle("graduation-route", "unsupported", "CPMM pool creation is disabled in AmmConfig index 0", state.slot);
  settle("graduation-route", readable ? "supported" : "unsupported", readable ? "graduates to CPMM through AmmConfig index 0"
    : "CPMM AmmConfig index 0 is absent or unreadable", state.slot);
}

/**
 * The curve against the published GlobalConfig rules (raydium-docs-v1, products/launchlab/global-config.mdx).
 * Rates are compared exactly, by cross-multiplying. The program's rounding is not public, so an amount
 * that passes only after rounding down is unknown. min_base_supply is stated without decimals.
 */
function curveRules(fields, curve, decimals) {
  const { supply, totalBaseSell: sold, totalQuoteFundRaising: target } = curve;
  const left = supply - sold;
  const atLeast = (rule, amount, minimum) => ({ rule, proposed: amount, limit: minimum, verdict: amount >= minimum ? "supported" : "unsupported" });
  const share = (rule, amount, rate) => {
    const scaled = supply * rate;
    return { rule, proposed: amount, limit: (scaled + RATE_SCALE - 1n) / RATE_SCALE,
      verdict: amount * RATE_SCALE >= scaled ? "supported" : amount >= scaled / RATE_SCALE ? "unknown" : "unsupported" };
  };
  // The curve must end at the price the pool opens with. Its virtual reserves are positive only
  // when sold * (target - migrate_fee) is above target * left. Recorded devnet pools store exactly these reserves.
  const reserve = sold * (target - fields.migrate_fee) - target * left;
  return [
    atLeast("supply >= min_base_supply, in base units", supply, fields.min_base_supply * 10n ** BigInt(decimals)),
    share("base sold / supply >= min_base_sell_rate", sold, fields.min_base_sell_rate),
    share("base left for the pool / supply >= min_base_migrate_rate", left, fields.min_base_migrate_rate),
    atLeast("base left for the pool is above 0", left, 1n),
    atLeast("the virtual reserves are positive", reserve, 1n),
    { rule: "locked base / supply <= max_lock_rate", proposed: 0n, limit: supply * fields.max_lock_rate / RATE_SCALE, verdict: "supported" },
  ];
}

function judgeCurve({ lib, globalConfig }, { settle, report }, parsed, curve, slot) {
  report.globalConfig = { address: globalConfig, slot, state: "unknown" };
  if (parsed.refusal !== undefined) return void settle("global-config", "unsupported", parsed.refusal, slot);
  const { fields } = parsed;
  report.globalConfig = { address: globalConfig, slot, state: "observed", curveType: fields.curve_type, index: fields.index,
    quoteMint: fields.quote_mint, migrateToCpswapWallet: fields.migrate_to_cpswap_wallet,
    migrationAuthority: { signer: fields.migrate_to_cpswap_wallet, rule: "published IDL: only this wallet can sign migrate_to_cpswap",
      vaultAuthority: report.vaultAuthority },
    migrateFeeLamports: fields.migrate_fee, minBaseSupplyTokens: fields.min_base_supply, minQuoteFundRaisingLamports: fields.min_quote_fund_raising,
    minBaseSellRate: fields.min_base_sell_rate, minBaseMigrateRate: fields.min_base_migrate_rate, maxLockRate: fields.max_lock_rate };
  settle("global-config", "supported", "the wrapped-SOL constant-product config at index 0", slot);
  const target = curve.totalQuoteFundRaising, minimum = fields.min_quote_fund_raising;
  const permitted = target >= minimum && target <= lib.DEVNET_SCALED_TARGET_CAP_LAMPORTS;
  settle("graduation-target", permitted ? "supported" : "unsupported", permitted ? "at or above min_quote_fund_raising and within Bark's 0.5 SOL limit"
    : target < minimum ? "below min_quote_fund_raising" : "above Bark's 0.5 SOL limit for a scaled curve", slot);
  report.curveRules = curveRules(fields, curve, lib.LAUNCHLAB_BASE_MINT_DECIMALS);
  const broken = report.curveRules.find(row => row.verdict === "unsupported") ?? report.curveRules.find(row => row.verdict === "unknown");
  settle("curve-parameters", broken?.verdict ?? "supported", broken === undefined ? "every published GlobalConfig rule holds" : "fails or cannot confirm: " + broken.rule, slot);
}

/** Builds the unsigned launch of the rehearsal, then drops it. The mint is a PDA, so it has no key. */
function judgeLaunch({ lib, pins, globalConfig }, { settle }, platform, state, curve, wallet) {
  const program = new lib.PublicKey(pins.launchLab.programId);
  try {
    lib.buildLaunchLabInitializeV2({ programId: pins.launchLab.programId, creator: wallet,
      mint: lib.findProgramAddress(["bark-preflight-placeholder"], program).address.toBase58(),
      globalConfig, globalConfigData: state.globalConfig.data, platformConfig: platform.address, platformConfigData: state.platform.data,
      token: { name: "Bark preflight", symbol: "PRE", uri: "unused" }, curve,
      plan: { platformConfig: platform.address, platformFeeRate: 0n, creatorFeeRate: 0n } });
    settle("launch-instruction", "supported", "the reviewed builder accepts this wallet, platform, config and curve", state.slot);
  } catch (error) {
    if (!(error instanceof lib.LaunchLabLaunchIxError)) throw error;
    settle("launch-instruction", "unsupported", "the reviewed builder refuses: " + error.code, state.slot);
  }
}

/**
 * Keeper evidence. `supported` needs a recent migration by this wallet, on this GlobalConfig and the
 * reviewed deployment, of a curve whose target is at or below the proposed one. It also needs no
 * scaled curve left waiting and enough SOL for the dearest migration seen.
 */
function judgeKeeper(context, { settle, report }, keeper, history, awaiting, curve) {
  const { globalConfig, unset, opening } = context;
  report.keeper = { state: "observed", wallet: keeper, guarantee: NO_GUARANTEE, precedents: 0, history: history ?? null, awaiting: awaiting ?? null };
  if (keeper === unset) return void settle("keeper-history", "unsupported", "GlobalConfig names no migration wallet");
  if (history.unavailable !== undefined || awaiting.unavailable !== undefined)
    return void settle("keeper-history", "unknown", history.unavailable ?? awaiting.unavailable);
  const precedents = history.migrations.filter(row => row.scaled && row.payer === keeper && row.globalConfig === globalConfig
    && row.target <= curve.totalQuoteFundRaising && opening - row.slot <= BOUNDS.precedentAgeSlots);
  report.keeper.precedents = precedents.length;
  if (precedents.length === 0) return void settle("keeper-history", "unknown", "no recent migration of a curve this small was seen", history.slot);
  const costs = precedents.map(row => row.payerCost);
  const dearest = costs.reduce((most, cost) => cost > most ? cost : most), cheapest = costs.reduce((least, cost) => cost < least ? cost : least);
  report.migrationCosts.keeperCost = { state: "observed", minLamports: cheapest, maxLamports: dearest, migrations: costs.length, paidBy: keeper,
    note: "balance change of the migration signer: network fee, rent and the CPMM pool fee" };
  if (awaiting.scaledCurves.length > 0) return void settle("keeper-history", "unknown", "scaled curves are waiting for this keeper now", awaiting.slot);
  if (history.keeperLamports < dearest) return void settle("keeper-history", "unknown", "the keeper holds less SOL than one migration cost", history.slot);
  settle("keeper-history", "supported", "recently migrated " + precedents.length + " curve(s) this small; not a guarantee", history.slot);
}

// ---- The check ----

async function workspace() {
  const [solana, venues, profile, layout, cluster] = await Promise.all([import("@bark/solana"), import("@bark/venues"),
    import("../../packages/venues/dist/src/launchlab-platform-profile.js"),
    import("../../packages/frontier-solana/dist/src/launchlab-layout.js"), import("@bark/frontier-gates/cluster")]);
  return { ...solana, ...venues, ...profile, ...layout, ...cluster };
}

function checkedCurve(curve) {
  const { supply, totalBaseSell, totalQuoteFundRaising } = curve;
  for (const amount of [supply, totalBaseSell, totalQuoteFundRaising])
    if (typeof amount !== "bigint" || amount <= 0n || amount > U64_MAX) throw new TypeError("curve amounts must be u64 bigints above 0");
  return { supply, totalBaseSell, totalQuoteFundRaising };
}

/** Plain JSON: bigints become decimal strings, so no amount is rounded. */
const plain = value => JSON.parse(JSON.stringify(value, (_name, item) => typeof item === "bigint" ? item.toString() : item));

/**
 * The whole check, for this command and a later integrated one. `rpc(method, params)` returns the
 * JSON-RPC result; it is wrapped in `readOnly`. Returns a plain JSON report. Its `status` is `passed`,
 * `not-passed` or `refused`. A failed read never throws. A malformed input does.
 *
 * `profile` and `pins` default to what this repository records. Only tests pass other values.
 */
export async function preflightLaunchLabVenue({ rpc, now = Date.now, wallet = APPROVED_ADDRESS, platformConfig = null,
  profile = RECORDED_BARK_PROFILE, curve: proposed = PROPOSED_CURVE, pins = REVIEWED_DEPLOYMENTS }) {
  const lib = await workspace();
  const curve = checkedCurve(proposed);
  for (const address of [wallet, ...(platformConfig === null ? [] : [platformConfig])])
    if (typeof address !== "string" || new lib.PublicKey(address).toBase58() !== address) throw new TypeError("an address is not base58");
  const guarded = readOnly(rpc);
  const program = new lib.PublicKey(pins.launchLab.programId);
  const context = { lib, pins, opening: 0, latest: 0, unset: lib.encodeBase58(new Uint8Array(32)),
    globalConfig: lib.findProgramAddress([lib.LAUNCHLAB_GLOBAL_CONFIG_SEED.prefix, new lib.PublicKey(lib.NATIVE_SOL_MINT).toBytes(),
      Uint8Array.of(0), Uint8Array.of(0, 0)], program).address.toBase58(),
    ammConfig: lib.findProgramAddress(["amm_config", Uint8Array.of(0, 0)], new lib.PublicKey(pins.cpmm.programId)).address.toBase58(),
    // A transport failure is a failed read. A refused method is not: it ends the run.
    rpc: async (method, params) => {
      try { return await guarded(method, params); }
      catch (error) {
        if (error instanceof Refused) throw error;
        throw new ReadFailed(method + " failed" + (error instanceof ReadFailed ? ": " + error.message : ""));
      }
    } };
  const report = { schema: REPORT_SCHEMA, status: "not-passed", exitCode: 2, label: lib.DEVNET_SCALED_LABEL, cluster: "unknown",
    endpoint: ENDPOINT, genesisHash: null, observedAt: new Date(now()).toISOString(), openingSlot: null, openingBlockTime: null, closingSlot: null,
    proposal: { wallet, requestedPlatform: platformConfig, globalConfig: context.globalConfig, curve, curveLabel: lib.DEVNET_SCALED_LABEL },
    checks: REQUIRED_CHECKS.map(id => ({ id, verdict: "unknown", reason: "not checked: something it needs is missing", slot: null })),
    deployments: { state: "unknown" }, platform: { state: "unknown" }, globalConfig: { state: "unknown" }, curveRules: [],
    keeper: { state: "unknown", guarantee: NO_GUARANTEE }, venueFees: { state: "unknown" },
    migrationCosts: { migrateFee: { state: "unknown" }, createPoolFee: { state: "unknown" }, keeperCost: { state: "unknown" } },
    vaultAuthority: lib.findProgramAddress([lib.LAUNCHLAB_TRADE_SEEDS.authority.prefix], program).address.toBase58() };
  const settle = (id, verdict, reason, slot = null) => Object.assign(report.checks.find(row => row.id === id), { verdict, reason, slot });
  const finish = () => {
    if (report.status !== "refused" && report.checks.every(row => row.verdict === "supported")) Object.assign(report, { status: "passed", exitCode: 0 });
    return plain(report);
  };

  // Genesis first. Nothing else is read until it is devnet.
  let genesis;
  try {
    await lib.requireCluster({ getGenesisHash: async () => genesis = await context.rpc("getGenesisHash", []) }, "devnet");
  } catch (error) {
    if (!(error instanceof lib.ClusterNotAllowed)) throw error;
    if (genesis === undefined) settle("cluster", "unknown", "the genesis hash could not be read");
    else {
      settle("cluster", "unsupported", "the genesis hash or the frontier profile is not devnet; nothing else was read");
      Object.assign(report, { status: "refused", exitCode: 3 });
    }
    return finish();
  }
  Object.assign(report, { cluster: "devnet", genesisHash: genesis });
  settle("cluster", "supported", "the genesis hash is devnet");

  const head = await attempt(async () => {
    const slot = await context.rpc("getSlot", [{ commitment: "finalized" }]);
    need(isWhole(slot) && slot > 0, "getSlot: malformed slot");
    const blockTime = await context.rpc("getBlockTime", [slot]);
    need(isWhole(blockTime), "getBlockTime: no time for the opening slot");
    return { slot, blockTime };
  });
  if (head.unavailable !== undefined) {
    settle("freshness", "unknown", head.unavailable);
    return finish();
  }
  context.opening = context.latest = head.slot;
  Object.assign(report, { openingSlot: head.slot, openingBlockTime: head.blockTime });
  const age = Math.abs(Math.floor(now() / 1000) - head.blockTime);
  if (age > BOUNDS.headAgeSeconds) {
    settle("freshness", "unknown", "the newest finalized block is " + age + " seconds from this clock; the node may be stale");
    return finish();
  }

  const seen = { launchLab: await attempt(() => readDeployment(context, pins.launchLab)), cpmm: await attempt(() => readDeployment(context, pins.cpmm)) };
  let choice, state, history, awaiting, parsed, keeper;
  if (judgeDeployment(pins.launchLab, seen.launchLab).verdict === "supported") {
    choice = await attempt(() => findPlatform(context, platformConfig, profile, wallet));
    const address = choice.unavailable === undefined ? choice.address : null;
    state = await attempt(async () => {
      const { slot, accounts } = await readAccounts(context, [context.globalConfig, context.ammConfig, ...(address === null ? [] : [address])]);
      return { slot, globalConfig: accounts[0], ammConfig: accounts[1], platform: address === null ? undefined : accounts[2] };
    });
    if (state.unavailable === undefined) {
      parsed = parseGlobalConfig(context, state.globalConfig);
      keeper = parsed.fields?.migrate_to_cpswap_wallet;
      if (keeper !== undefined && keeper !== context.unset) {
        history = await attempt(() => readHistory(context, keeper));
        awaiting = await attempt(() => readAwaiting(context, context.globalConfig));
      }
    }
  }

  // The closing read proves that no program changed while the accounts above were decoded.
  const programs = [seen.launchLab, seen.cpmm].map(row => row.programData);
  const closing = await attempt(async () => {
    need(programs.every(address => address !== undefined), "a program was not read at the start");
    const { slot, accounts } = await readAccounts(context, programs, { offset: 0, length: PROGRAMDATA_HEADER });
    return { slot, rows: accounts.map(account => parseProgramdata(context, account)) };
  });
  const closed = at => closing.unavailable === undefined ? closing.rows[at] : closing;
  report.deployments = { launchLab: judgeDeployment(pins.launchLab, seen.launchLab, closed(0)), cpmm: judgeDeployment(pins.cpmm, seen.cpmm, closed(1)) };
  for (const [id, row] of [["launchlab-deployment", report.deployments.launchLab], ["cpmm-deployment", report.deployments.cpmm]])
    settle(id, row.verdict, row.reason, row.slot);
  if (closing.unavailable !== undefined) settle("freshness", "unknown", "closing read: " + closing.unavailable);
  else {
    report.closingSlot = closing.slot;
    const inTime = closing.slot - head.slot <= BOUNDS.runSlots;
    settle("freshness", inTime ? "supported" : "unknown", inTime ? "every account read lies between the opening and closing slots" : "the run took too long; the first reads are stale", closing.slot);
  }
  if (report.deployments.launchLab.verdict !== "supported") {
    for (const row of report.checks) if (!LAYOUT_FREE_CHECKS.includes(row.id)) row.reason = "needs the reviewed LaunchLab deployment";
    return finish();
  }

  const out = { settle, report };
  if (choice.unavailable !== undefined) settle("platform-account", "unknown", choice.unavailable);
  if (state.unavailable !== undefined) {
    for (const id of ["platform-account", "global-config"]) settle(id, "unknown", state.unavailable);
    return finish();
  }
  const platform = choice.unavailable === undefined ? judgePlatform(context, out, choice, state, profile, wallet) : undefined;
  judgeRoute(context, out, platform, state);
  judgeCurve(context, out, parsed, curve, state.slot);
  if (parsed.fields !== undefined) {
    const { cpmmAmmConfig, launchLabGlobalConfig } = report.venueFees;
    Object.assign(report.migrationCosts, { migrateFee: launchLabGlobalConfig.migrateFee, createPoolFee: cpmmAmmConfig.createPoolFee });
    if (platform !== undefined) judgeLaunch(context, out, platform, state, curve, wallet);
    judgeKeeper(context, out, keeper, history, awaiting, curve);
  }
  return finish();
}

// ---- Command line ----

const USAGE = "node scripts/frontier/devnet-launchlab-venue-preflight.mjs [--platform <PlatformConfig address>]";

function parse(argv) {
  let platform = null;
  for (let at = 0; at < argv.length; at += 2) {
    if (argv[at] !== "--platform" || argv[at + 1] === undefined || platform !== null) return undefined;
    platform = argv[at + 1];
  }
  return platform === null || /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(platform) ? { platform } : undefined;
}

/**
 * Runs the command and returns its exit code: 0 passed, 1 usage or defect, 2 not passed, 3 refused.
 * The JSON report goes to `print`, and one line per check to `note`. Only tests pass the
 * last argument.
 */
export async function main(argv, environment, { fetchImpl, wait, now, profile, pins, print = console.log, note = console.error } = {}) {
  const options = parse(argv);
  if (options === undefined) {
    note("Usage: " + USAGE);
    note("The endpoint is fixed to devnet. No option changes it, and nothing is ever sent.");
    return 1;
  }
  try {
    checkEnvironment(environment);
    const report = await preflightLaunchLabVenue({ rpc: devnetTransport({ fetchImpl, wait }), now, profile, pins, platformConfig: options.platform });
    print(JSON.stringify(report, null, 2));
    for (const row of report.checks) note(row.verdict.toUpperCase().padEnd(12) + row.id + ": " + row.reason);
    note("Result: " + report.status + ". Devnet only, report only, no guarantee of a future migration.");
    return report.exitCode;
  } catch (error) {
    // Stop comes from checkEnvironment, OwnerDecisionPending from an unset frontier profile.
    if (["Stop", "Refused", "OwnerDecisionPending"].includes(error?.name)) {
      note("REFUSED: " + error.message);
      return 3;
    }
    note("Unexpected error (" + (error?.name ?? "unknown") + "). Nothing was sent, and nothing is reported as passed.");
    return 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  // Literal reads, so the review-surface gate lists every environment name this script touches.
  process.exitCode = await main(process.argv.slice(2), Object.freeze({
    mainnetRead: process.env.BARK_MAINNET_READ, rpcUrl: process.env.BARK_RPC_URL, devnetRpc: process.env.BARK_DEVNET_RPC,
  }));
}
