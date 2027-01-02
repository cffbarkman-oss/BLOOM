#!/usr/bin/env node
/**
 * Capped-wallet devnet end-to-end rehearsal (spec: docs/bark/backend/DEVNET-E2E-REHEARSAL.md).
 * Devnet and localnet only. Same-model review is not an audit; nothing here is cleared for real funds.
 *
 * Three modes:
 *   offline plan   `--dry-run`, or no `--target`: prints every step and check. No network, no file.
 *   read-only      `--target devnet` without `--send`: read-only RPC and the existing read-only
 *                  scripts; every record says `mode: "dry-run"`.
 *   send           `--send`: refused today before any step and before any key access (see
 *                  sendBlockers). The close-out that follows a refusal still makes read-only
 *                  devnet reads (genesis, balance, slot) for the summary.
 *
 * A v2 plan names its own disposable wallet and limits (docs/frontier/devnet-signer.md). A v1 plan stays
 * readable and keeps the read-only steps with the pinned wallet. It can never lead to a send.
 * `--draft-wallet-plan --plan <file> [--wallet <address>]` prints a v2 draft and its digest, offline.
 *
 * This file contains no signing code and no send call. The only key access is `loadDevnetSigner` or
 * `openDevnetWallet` (packages/frontier-gates), used to compare the key file's address with the pinned
 * address or the plan's; neither signs a transaction, so no devnet transaction can be signed until a reviewed signer
 * and a reviewed venue message builder exist (spec section 6, B1 and B5). The guards a send must
 * pass (S2, S4, S5, S6, S7) are exported here so that item composes them and independently
 * written money checks can test them.
 *
 * Exit codes: 0 every step of the run is recorded passed, skipped or unsupported (a call for
 * selected steps that writes no summary exits 0 when those steps are); 1 unexpected error;
 * 2 blocked before any send (toolchain or decision), which includes a close-out of a run that is
 * `not-run` (no step ran) or `incomplete` (a step has no passing record); 3 hard stop. A summary
 * says `passed` only on exit 0, and its `exitCode` is the process exit code. Sends are never retried.
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath, pathToFileURL } from "node:url";

// The one endpoint (spec 3.1). No option or environment variable can change it.
export const ENDPOINT = "https://api.devnet.solana.com";
// The capped devnet wallet (6 Dec 2026 #3; pinned under 8 Dec R8 and 10 Dec Money 6 A). Public.
export const APPROVED_ADDRESS = "FFJ3H7Dc1ardw88RuG9ErhQtBN5xvNmqJFuFYhjKRHpv";
// SHA-256 of the plan file Charlie approved. None is recorded yet, so `--send` is refused.
// Changing this line is the recorded go-ahead and needs its own reviewed PR.
export const APPROVED_PLAN_SHA256 = null;
// Owner limits (6 Dec #3, 7 Dec 23:15 Q13 a, 8 Dec R1-R5), in lamports. A plan may be tighter.
export const LIMITS = Object.freeze({
  balanceCap: 10_000_000_000n, floorMin: 2_000_000_000n, runTotalMax: 1_500_000_000n,
  transactionMax: 500_000_000n, scaledTargetMax: 500_000_000n, barkFeeBps: 0,
});
// Owner decision Money 15 A (11 Dec 2026), lamports per transaction: see checkPriorityPlusTip at the end.
export const PRIORITY_PLUS_TIP = Object.freeze({ max: 10_000_000n, warnAbove: 1_000_000n });
// Where the pinned signer finds the Solana CLI (docs/frontier/devnet-signer.md). Only its presence
// is checked here, to tell a missing toolchain from a refused key. This script never runs `solana`.
const SIGNER_CLI = "/opt/bark/solana/bin/solana-keygen";
const UPGRADEABLE_LOADER = "BPFLoaderUpgradeab1e11111111111111111111111";
const STANDARD_PROGRAMS = Object.freeze({
  "11111111111111111111111111111111": "System",
  TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA: "SPL Token",
  TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb: "SPL Token-2022",
  ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL: "Associated Token",
  ComputeBudget111111111111111111111111111111: "Compute Budget",
});
// Devnet deployments, invoked as deployed; no program code is copied (8 Dec R3, 10 Dec Money 1 A).
const VENUES = Object.freeze({
  "meteora-dbc-damm-v2": { legalConfirmation: true, programs: {
    dbcij3LWUppWqq96dh6gJWwBifmcGfLSB5D4DuSMaqN: "Meteora DBC",
    cpamdpZCGKUy5JxQXB4dcpGPiikHawvSWAd6mEn1sGG: "Meteora DAMM v2" } },
  "raydium-launchlab": { legalConfirmation: false, programs: {
    DRay6fNdQ5J82H7xV6uq2aV3mNrUZ1J4PgSKsWgptcm6: "Raydium LaunchLab",
    DRaycpLY18LhpbydsBWbVJtxpNv9oXPgjRSfpF2bWpYb: "Raydium CPMM" } },
});
const LABELS = Object.freeze({
  devnet: "devnet rehearsal: not production, not qualification evidence",
  localnet: "localnet rehearsal: synthetic",
});
const RUN_ID = /^devnet-e2e-\d{8}T\d{4}Z$/;
// The step statuses that count toward a passed run. Anything else, `not-run` included, does not.
const PASSING = Object.freeze(["passed", "skipped", "unsupported"]);
const repo = fileURLToPath(new URL("../../", import.meta.url));

/** A hard stop (spec section 5): nothing further is sent, close-out runs, exit 3. */
export class Stop extends Error {
  constructor(id, stopClass, reason, facts = {}) {
    super(reason);
    this.name = "Stop";
    Object.assign(this, { id, stopClass, facts });
  }
}
/** Blocked before any send by a missing tool, decision or precondition: exit 2. */
export class Blocked extends Error {
  constructor(stopClass, reasons, facts = {}) {
    super([reasons].flat().join("; "));
    this.name = "Blocked";
    Object.assign(this, { stopClass, reasons: [reasons].flat(), facts });
  }
}
class Usage extends Error {}

const isRecord = value => value !== null && typeof value === "object" && !Array.isArray(value);
const sha256 = bytes => createHash("sha256").update(bytes).digest("hex");
const sol = lamports => {
  const text = lamports.toString().padStart(10, "0");
  return text.slice(0, -9) + "." + text.slice(-9) + " SOL";
};

// ---- Refusals that need no network (spec section 7) ----

/** W6, S1, S9: mainnet reads have no role here and the endpoint cannot be overridden. */
export function checkEnvironment({ mainnetRead, rpcUrl, devnetRpc }) {
  if (mainnetRead !== undefined && mainnetRead !== "" && mainnetRead !== "0")
    throw new Stop("S9", "boundary", "BARK_MAINNET_READ is set; mainnet has no role in this rehearsal");
  if (rpcUrl !== undefined || devnetRpc !== undefined)
    throw new Stop("S1", "boundary", "An RPC override variable is set; the devnet endpoint is fixed");
}

/** True when `path`, or its nearest existing ancestor, lies inside any Git repository or worktree. */
export function insideGitWorktree(path) {
  let at = resolve(path);
  while (!existsSync(at) && dirname(at) !== at) at = dirname(at);
  for (at = realpathSync(at); ; at = dirname(at)) {
    if (existsSync(join(at, ".git"))) return true;
    if (dirname(at) === at) return false;
  }
}

/** S10: evidence lives at an absolute, normalised path outside every repository. */
export function checkEvidenceDirectory(directory) {
  let inside = true;
  try { inside = !isAbsolute(directory) || resolve(directory) !== directory || insideGitWorktree(directory); }
  catch { /* An unreadable path is refused like a path inside a repository. */ }
  if (inside) throw new Stop("S10", "process", "The evidence directory must be an absolute path outside every repository");
}

/** Spec 4.3: the keypair path is absolute and outside every Git worktree. The path is never reported. */
export function checkKeypairLocation(path) {
  let refused = true;
  try { refused = !isAbsolute(path) || resolve(path) !== path || insideGitWorktree(dirname(path)); }
  catch { /* Refused without naming the path. */ }
  if (refused) throw new Stop("W2", "boundary", "The keypair path is refused (it must be absolute and outside every Git worktree)");
}

// ---- Plan (approved by digest; spec section 7 and owner decisions 8 Dec R1-R5) ----

const STEP_NAMES = ["launch", "buy", "sell", "migrate", "recovery-drill"];
function shape(value, keys, name) {
  if (!isRecord(value) || Object.keys(value).some(key => !keys.includes(key)))
    throw new Stop("S6", "process", "Plan: " + name + " is missing or has a field this script does not know");
  return value;
}
function lamports(value, name) {
  if (!Number.isSafeInteger(value) || value < 0)
    throw new Stop("S6", "process", "Plan: " + name + " must be a whole number of lamports");
  return BigInt(value);
}

/**
 * Validates a parsed plan against the owner limits. Unknown fields are refused: the file is
 * approved by digest. Amounts are whole lamports (JSON integers). Shape:
 *   { "schema": "bark.devnet-e2e-plan.v1", "feeConfig": { "barkFeeBps": 0 },
 *     "floorLamports": n, "runTotalLamports": n,
 *     "venue": { "name": "meteora-dbc-damm-v2" | "raydium-launchlab",
 *                "legalConfirmation": null | { "source": "...", "date": "YYYY-MM-DD" } },
 *     "graduation": null | { "scaledQuoteTargetLamports": n },
 *     "programs": [ { "id", "owner", "programDataSlot": n | null, "executableSha256" } ],
 *     "steps": { "launch" | "buy" | "sell" | "migrate" | "recovery-drill": { "budgetLamports": n,
 *       "transactions": [ { "amountLamports", "networkFeeLamports", "priorityFeeLamports", "rentLamports" } ] } } }
 * `programs` holds the five standard programs and the venue's two, each with the owner, programdata
 * slot (null when the program is not upgradeable) and executable hash that D0 must observe again.
 * `migrate` is present exactly when `graduation` is. There is no claim step: D10 sends nothing.
 * For a v2 plan `wallet` is what readWalletPlan returned. The plan then has a `wallet` member in place of
 * `floorLamports` and `runTotalLamports`, and each transaction also has `tipLamports`.
 */
export function validatePlan(json, wallet) {
  shape(json, ["schema", "feeConfig", ...(wallet ? ["wallet"] : ["floorLamports", "runTotalLamports"]), "venue", "graduation", "programs", "steps"], "the plan");
  if (json.schema !== (wallet ? "bark.devnet-e2e-plan.v2" : "bark.devnet-e2e-plan.v1")) throw new Stop("S6", "process", "Plan: unknown schema");
  if (shape(json.feeConfig, ["barkFeeBps"], "feeConfig").barkFeeBps !== LIMITS.barkFeeBps)
    throw new Stop("S11", "evidence", "Plan: the fee configuration is not the approved 0% Bark fee");
  if (!wallet && json.floorLamports === undefined) throw new Stop("S7", "process", "Plan: no balance floor");
  const floor = wallet ? wallet.limits.floor : lamports(json.floorLamports, "floorLamports");
  if (!wallet && floor < LIMITS.floorMin) throw new Stop("S7", "process", "Plan: the floor is below " + sol(LIMITS.floorMin));
  const runTotal = wallet ? wallet.limits.cumulative : lamports(json.runTotalLamports, "runTotalLamports");
  if (runTotal === 0n || runTotal > LIMITS.runTotalMax)
    throw new Stop("S6", "process", "Plan: the run total must be above 0 and at most " + sol(LIMITS.runTotalMax));

  const venue = shape(json.venue, ["name", "legalConfirmation"], "venue");
  // A string, not something that only converts to one: an array would pass the lookup below.
  if (typeof venue.name !== "string" || !Object.hasOwn(VENUES, venue.name)) throw new Stop("S2", "boundary", "Plan: unknown venue");
  let legalConfirmation = null;
  if (venue.legalConfirmation !== undefined && venue.legalConfirmation !== null) {
    const { source, date } = shape(venue.legalConfirmation, ["source", "date"], "venue.legalConfirmation");
    if (typeof source !== "string" || !source.trim() || typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(date))
      throw new Stop("S12", "decision", "Plan: venue.legalConfirmation needs a source and a date");
    legalConfirmation = { source, date };
  }
  let graduation = null;
  if (json.graduation !== null) {
    const target = lamports(shape(json.graduation, ["scaledQuoteTargetLamports"], "graduation").scaledQuoteTargetLamports,
      "graduation.scaledQuoteTargetLamports");
    if (target === 0n || target > LIMITS.scaledTargetMax)
      throw new Stop("S6", "process", "Plan: the devnet-scaled graduation target must be above 0 and at most " + sol(LIMITS.scaledTargetMax));
    graduation = { scaledQuoteTarget: target, label: "devnet-scaled: not Config A" };
  }

  // S2: the allowlist is exactly the five standard programs plus the named venue's programs.
  const expected = { ...STANDARD_PROGRAMS, ...VENUES[venue.name].programs };
  if (!Array.isArray(json.programs)) throw new Stop("S2", "boundary", "Plan: no program allowlist");
  const programs = json.programs.map(row => {
    shape(row, ["id", "owner", "programDataSlot", "executableSha256"], "a program row");
    if (typeof row.id !== "string" || !Object.hasOwn(expected, row.id) || typeof row.owner !== "string" || !/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(row.owner)
        || !(row.programDataSlot === null || Number.isSafeInteger(row.programDataSlot) && row.programDataSlot >= 0)
        || typeof row.executableSha256 !== "string" || !/^[0-9a-f]{64}$/.test(row.executableSha256))
      throw new Stop("S2", "boundary", "Plan: a program row is not an admitted program with an owner, slot and hash");
    return { id: row.id, name: expected[row.id], owner: row.owner, programDataSlot: row.programDataSlot,
      executableSha256: row.executableSha256 };
  });
  if (programs.length !== Object.keys(expected).length || new Set(programs.map(row => row.id)).size !== programs.length)
    throw new Stop("S2", "boundary", "Plan: the allowlist must hold each standard and venue program exactly once");

  const wanted = STEP_NAMES.filter(name => name !== "migrate" || graduation !== null);
  shape(json.steps, STEP_NAMES, "steps");
  if (Object.keys(json.steps).length !== wanted.length || wanted.some(name => !Object.hasOwn(json.steps, name)))
    throw new Stop("S6", "process", "Plan: steps must be exactly " + wanted.join(", "));
  const steps = {}, warnings = [];
  let budgets = 0n;
  for (const name of wanted) {
    const step = shape(json.steps[name], ["budgetLamports", "transactions"], "steps." + name);
    const budget = lamports(step.budgetLamports, "steps." + name + ".budgetLamports");
    if (!Array.isArray(step.transactions) || step.transactions.length < 1 || step.transactions.length > 16)
      throw new Stop("S6", "process", "Plan: steps." + name + " needs 1 to 16 transactions");
    const transactions = step.transactions.map((row, index) => {
      const at = "steps." + name + ".transactions[" + index + "]";
      shape(row, ["amountLamports", "networkFeeLamports", "priorityFeeLamports", "rentLamports", ...(wallet ? ["tipLamports"] : [])], at);
      const transaction = { amount: lamports(row.amountLamports, at + ".amountLamports"),
        networkFee: lamports(row.networkFeeLamports, at + ".networkFeeLamports"),
        priorityFee: lamports(row.priorityFeeLamports, at + ".priorityFeeLamports"),
        rent: lamports(row.rentLamports, at + ".rentLamports"), tip: wallet ? lamports(row.tipLamports, at + ".tipLamports") : 0n };
      warnings.push(...checkPriorityPlusTip(transaction.priorityFee + transaction.tip, at)); // S6 above the Money 15 A ceiling
      transaction.worstCase = worstCaseDebit(transaction);
      if (transaction.worstCase > LIMITS.transactionMax)
        throw new Stop("S6", "process", "Plan: " + at + " is above " + sol(LIMITS.transactionMax) + " for one transaction");
      return transaction;
    });
    const worstCase = transactions.reduce((sum, row) => sum + row.worstCase, 0n);
    if (worstCase > budget) throw new Stop("S6", "process", "Plan: steps." + name + " can spend more than its budget");
    steps[name] = { budget, transactions, worstCase };
    budgets += budget;
  }
  if (budgets > runTotal) throw new Stop("S6", "process", "Plan: the step budgets add up to more than the run total");
  return { floor, runTotal, venue: { name: venue.name, legalConfirmation }, graduation, programs, steps, warnings };
}

/** Reads the plan file and binds it to the SHA-256 of its exact bytes. A v2 plan also needs `rules`, the built wallet rules. */
export function loadPlan(file, rules, bytes) {
  let json;
  try { bytes ??= readFileSync(file); json = JSON.parse(bytes.toString("utf8")); }
  catch { throw new Stop("S6", "process", "The plan file cannot be read as JSON"); }
  const digest = sha256(bytes);
  // A wallet rule of packages/frontier-gates refuses with a fixed text that holds no path.
  const ruled = run => { try { return run(); } catch (error) {
    throw error?.name === "DevnetWalletRefused" ? new Stop("S6", "process", "Plan: " + error.message) : error; } };
  const wallet = rules && json?.schema === rules.WALLET_PLAN_SCHEMA ? ruled(() => rules.readWalletPlan(bytes)) : undefined;
  if (wallet?.address === APPROVED_ADDRESS) throw new Stop("W2", "boundary", "Plan: the old pinned wallet is not a disposable wallet");
  const plan = validatePlan(json, wallet);
  // Every planned transaction must fit what the wallet has left: each one, their number, the total and the floor.
  const admit = start => ruled(() => Object.values(plan.steps).flatMap(step => step.transactions)
    .reduce((at, transaction) => rules.admitDebit(wallet.limits, at, transaction), start));
  if (wallet) admit({ balance: wallet.limits.funding, spent: 0n, transactions: 0n });
  return { ...plan, wallet, admit, bytes, json, sha256: digest, approved: APPROVED_PLAN_SHA256 !== null && digest === APPROVED_PLAN_SHA256 };
}

// ---- Guards (spec sections 4.2 and 5) ----

/** Spec 4.2: amount + network fee + priority fee + rent of the accounts created. */
export function worstCaseDebit({ amount, networkFee, priorityFee, rent, tip = 0n }) {
  return amount + networkFee + priorityFee + rent + tip;
}

/**
 * S6 and S7, checked against a balance read immediately before the send. Fails closed: every value
 * must be a non-negative bigint of lamports, so a missing, negative or non-bigint value switches no
 * check off. The owner limits (8 Dec R1) hold here whatever the caller passes: the floor is at least
 * LIMITS.floorMin and the run total at most LIMITS.runTotalMax, as in validatePlan.
 */
export function checkSpend(values) {
  const { balance, worstCase, stepSpent, stepBudget, runSpent, runTotal, floor } = isRecord(values) ? values : {};
  for (const [name, value] of Object.entries({ balance, worstCase, stepSpent, stepBudget, runSpent, runTotal, floor }))
    if (typeof value !== "bigint" || value < 0n)
      throw new Stop(name === "balance" || name === "floor" ? "S7" : "S6", "process",
        "Spend check refused: " + name + " is not a non-negative bigint of lamports");
  if (floor < LIMITS.floorMin) throw new Stop("S7", "process", "The floor is below " + sol(LIMITS.floorMin));
  if (runTotal > LIMITS.runTotalMax) throw new Stop("S6", "process", "The run total is above " + sol(LIMITS.runTotalMax));
  if (balance > LIMITS.balanceCap) throw new Stop("S7", "process", "The balance is above the 10 SOL cap; ask Charlie");
  if (worstCase > LIMITS.transactionMax) throw new Stop("S6", "process", "One transaction would exceed " + sol(LIMITS.transactionMax));
  if (stepSpent + worstCase > stepBudget) throw new Stop("S6", "process", "The step would exceed its budget");
  if (runSpent + worstCase > runTotal) throw new Stop("S6", "process", "The run would exceed the plan total");
  if (balance - worstCase < floor) throw new Stop("S7", "process", "The balance would fall below the floor");
}

/** S3: a program differs from what the plan (or the earlier preflight) recorded. */
export function checkPrograms(expected, observed) {
  for (const pin of expected) {
    const now = observed.find(row => row.id === pin.id);
    if (!now || now.status !== "observed") throw new Stop("S3", "evidence", "Program unavailable: " + pin.id);
    if (now.owner !== pin.owner || now.programDataSlot !== pin.programDataSlot || now.executableSha256 !== pin.executableSha256)
      throw new Stop("S3", "evidence", "Detected program change; this integration is paused: " + pin.id, { expected: pin, observed: now });
  }
}

function compact(bytes, at) {
  let value = 0;
  for (let shift = 0; ; shift += 7) {
    if (shift > 14 || at >= bytes.length) throw new Error("malformed length");
    const byte = bytes[at++];
    value |= (byte & 0x7f) << shift;
    if ((byte & 0x80) === 0) return [value, at];
  }
}
/** Signers and top-level program IDs of a legacy or v0 message. `encode` is base58 (@bark/solana). */
export function inspectMessage(message, encode) {
  let at = 0;
  if ((message[0] & 0x80) !== 0) {
    if (message[0] !== 0x80) throw new Error("unsupported message version");
    at = 1;
  }
  const required = message[at];
  let count, instructions;
  [count, at] = compact(message, at + 3);
  if (!required || required > count || at + count * 32 + 32 > message.length) throw new Error("malformed header");
  const keys = Array.from({ length: count }, (_, index) => encode(message.subarray(at + index * 32, at + index * 32 + 32)));
  [instructions, at] = compact(message, at + count * 32 + 32);
  const programs = new Set();
  for (let index = 0; index < instructions; index++) {
    // A program must be a static key: one loaded through a lookup table cannot be named here.
    if (at >= message.length || message[at] >= count) throw new Error("program is not a static account key");
    programs.add(keys[message[at]]);
    let length;
    [length, at] = compact(message, at + 1);
    [length, at] = compact(message, at + length);
    at += length;
  }
  if (instructions === 0 || at > message.length) throw new Error("malformed instructions");
  return { signers: keys.slice(0, required), programs: [...programs] };
}

/** S2 and S4, before anything is signed: only admitted programs, and exactly the expected signers. */
export function checkMessage(message, { allowlist, expectedSigners }, encode) {
  let found;
  try { found = inspectMessage(message, encode); }
  catch { throw new Stop("S2", "boundary", "The message cannot be parsed; an unparsed message is never signed"); }
  const unknown = found.programs.filter(id => !allowlist.includes(id));
  if (unknown.length) throw new Stop("S2", "boundary", "Unknown program in the message", { unknown });
  if (found.signers.length !== expectedSigners.length || found.signers.some(key => !expectedSigners.includes(key)))
    throw new Stop("S4", "boundary", "Unexpected signer set", { signers: found.signers });
  return found;
}

/**
 * S2 for a simulation or a landed transaction: every invoked program, CPI included, is admitted.
 * Missing evidence is never "checked": a log list that is absent, truncated, holds a non-string
 * entry or shows no `invoke` line at all (an empty list included) leaves the invoked programs
 * unknown, and that stops.
 */
export function checkInvokedPrograms(logs, allowlist) {
  if (!Array.isArray(logs) || logs.some(line => typeof line !== "string") || logs.includes("Log truncated"))
    throw new Stop("S2", "evidence", "Program logs unavailable or truncated; the invoked programs are unknown");
  const invoked = logs.map(line => /^Program ([1-9A-HJ-NP-Za-km-z]{32,44}) invoke \[\d+\]$/.exec(line)?.[1]).filter(Boolean);
  if (invoked.length === 0)
    throw new Stop("S2", "evidence", "The program logs show no invoked program; the invoked programs are unknown");
  const unknown = [...new Set(invoked)].filter(id => !allowlist.includes(id));
  if (unknown.length) throw new Stop("S2", "boundary", "Unknown program invoked", { unknown });
}

/**
 * S5 (6 Dec 2026 #7, 8 Dec evening B2): "Outcome unknown. Don't retry." A verdict needs both
 * proofs: the transaction can no longer land (finalized height past its last valid height) and
 * whether it executed (finalized status with history searched, and the balance comparison).
 * Expiry alone is never proof. `signatureStatus` is the RPC's entry, or null when it has none.
 *
 * Landing is not executing. A finalized entry whose `err` is not null is a transaction that failed
 * on-chain: the network fee was paid (so the payer's balance changed) and the trade did not happen.
 * That is its own verdict, `landed-failed` (the full quantity remains; the fee is a cost to show),
 * never `executed`. Only `err: null` is success: an entry without an `err` field stops.
 */
export function recoveryVerdict({ lastValidBlockHeight, finalizedBlockHeight, signatureStatus, balancesChanged }) {
  if (!Number.isSafeInteger(lastValidBlockHeight) || !Number.isSafeInteger(finalizedBlockHeight)
      || finalizedBlockHeight <= lastValidBlockHeight)
    throw new Stop("S5", "evidence", "Outcome unknown. Don't retry. The transaction can still land");
  if (signatureStatus === undefined || typeof balancesChanged !== "boolean")
    throw new Stop("S5", "evidence", "Outcome unknown. Don't retry. Expiry alone is not proof");
  const landed = signatureStatus !== null;
  if (landed && (!isRecord(signatureStatus) || signatureStatus.confirmationStatus !== "finalized"))
    throw new Stop("S5", "evidence", "Outcome unknown. Don't retry. The status is not finalized");
  if (landed && signatureStatus.err === undefined)
    throw new Stop("S5", "evidence", "Outcome unknown. Don't retry. The status has no err field; success is never assumed");
  if (landed !== balancesChanged)
    throw new Stop("S5", "evidence", "Outcome unknown. Don't retry. Status and balances disagree; notify Charlie");
  if (!landed) return "not-executed";
  return signatureStatus.err === null ? "executed" : "landed-failed";
}

/**
 * Why no transaction can be sent. The first two entries do not depend on the plan: they end only
 * with the reviewed items that add a transaction signer and a venue message builder.
 */
export function sendBlockers({ plan, send, keypairSet, phaseLPassed }) {
  const blockers = [
    "no reviewed devnet transaction signer: loadDevnetSigner signs off-chain messages only (spec B1)",
    "no reviewed message builder for the launch venue; its devnet deployment is unqualified, G7 open (spec B5)",
  ];
  if (plan && VENUES[plan.venue.name].legalConfirmation && !plan.venue.legalConfirmation)
    blockers.push("the plan records no legal confirmation that the deployed Meteora programs may be invoked (8 Dec R3, B9)");
  if (send) {
    if (!plan?.wallet?.address) blockers.push("the plan names no disposable wallet: a v1 plan or an unbound draft can never lead to a send");
    if (!plan?.approved) blockers.push("the plan digest is not the one Charlie approved (none is recorded in this script)");
    if (!keypairSet) blockers.push("BARK_DEVNET_KEYPAIR is not set");
    if (!phaseLPassed) blockers.push("Phase L (L1, L2, L3) has not passed in this run");
  }
  return blockers;
}

// ---- Step table (spec section 3) ----

const SEND_NOTE = "Blocked before any send today (see the send path below).";
export const STEPS = Object.freeze([
  { id: "L1", name: "test-localnet", target: "localnet", kind: "existing", file: "L1-test-localnet",
    what: "Run `npm run test:localnet` (profile test, BARK_LOCALNET=1) and keep every stdout JSON line.",
    stops: "non-zero exit; toolchain block; a JSON line without the test profile or the synthetic label" },
  { id: "L2", name: "localnet-wallet", target: "localnet", kind: "existing", file: "L2-localnet-wallet",
    what: "Run scripts/frontier/localnet-wallet.mjs: exact signed simulation of legacy and v0 transfers; it has no send.",
    stops: "non-zero exit; either version missing from the output" },
  { id: "L3", name: "localnet-dress", target: "localnet", kind: "send", file: "L3-localnet-dress",
    what: "Dress rehearsal of D5-D11 on a private loopback validator. " + SEND_NOTE,
    stops: "any hard stop; a result that differs from the plan" },
  { id: "D0", name: "preflight", target: "devnet", kind: "read", file: "D0-preflight",
    what: "Wallet rules W1-W6, the opening balance, and each allowlisted program's owner, programdata slot and hash.",
    stops: "any of W1-W6; a program that differs from the plan (S3)" },
  { id: "D1", name: "r1-smoke", target: "devnet", kind: "existing", file: "D1-r1-smoke",
    what: "Run scripts/frontier/r1-devnet-smoke.mjs (read-only). Optional: a register stop is recorded as skipped (8 Dec R11).",
    stops: "wrong cluster (S1); any other failure" },
  { id: "D2", name: "wallet-fence", target: "devnet", kind: "existing", file: "D2-wallet-fence",
    what: "Run scripts/frontier/devnet-wallet.mjs: Q05 must block the wallet rehearsal with 0 signs, 0 simulations, 0 dispatches.",
    stops: "any non-zero exit (the fence leaked or could not be checked): notify Charlie" },
  { id: "D3", name: "venue-idl", target: "devnet", kind: "existing", file: "D3-venue-idl",
    what: "Run scripts/frontier/devnet-meteora.mjs when the plan uses Meteora: the published IDLs match the pins. Not executable parity.",
    stops: "IDL mismatch (S3): the integration is paused" },
  { id: "D4", name: "program-drift", target: "devnet", kind: "existing", file: "D4-program-drift",
    what: "Run scripts/program-drift.mjs against devnet and compare the allowlisted programs with D0.",
    stops: "drift or an unavailable venue program (S3); any mainnet row (S9)" },
  { id: "D5", name: "launch", target: "devnet", kind: "send", file: "D5-launch",
    what: "Create the test mint and its curve pool in one transaction, signed by the approved address and the fresh mint key only. " + SEND_NOTE,
    stops: "S1-S12; debit above the launch budget" },
  { id: "D6", name: "buy", target: "devnet", kind: "send", file: "D6-buy",
    what: "Buy on a bound quote (amount in, minimum out, expiry, all charges) after one-use consent. Bark fee leg must be 0. " + SEND_NOTE,
    stops: "S1-S12; received below minimum out; a non-zero Bark fee leg (S11)" },
  { id: "D7", name: "sell", target: "devnet", kind: "send", file: "D7-sell",
    what: "Sell no more than was bought in D6, on a bound quote. Bark fee leg must be 0. " + SEND_NOTE,
    stops: "as D6" },
  { id: "D8", name: "migrate", target: "devnet", kind: "send", file: "D8-migrate",
    what: "Reach the devnet-scaled target (labelled `devnet-scaled: not Config A`) and migrate. Recorded `unsupported` when the plan has no scaled target. "
      + "Afterwards read the DAMM v2 pool's live fee and record it; expected Customizable 0.10% (Meteora 20%, LP owner 80%, Bark 0), never assumed (10 Dec Money 12 A, F5). " + SEND_NOTE,
    stops: "S1-S12; successor not found at finalized; a deposit that differs from the plan; an unreadable fee is `unknown`, never 0" },
  { id: "D9", name: "receipt", target: "devnet", kind: "read", file: "D9-receipt",
    what: "Fetch every signature of this run at finalized, check the invoked programs, and replay the balance from D0 with no gap.",
    stops: "any unmatched or unknown disposition" },
  { id: "D10", name: "claim", target: "devnet", kind: "send", file: "D10-claim",
    what: "Zero-amount claim drill (8 Dec R5): read the claim balance, record `nothing to claim`, send nothing. " + SEND_NOTE,
    stops: "a claim amount that is negative, unreadable or shown as 0 when unknown" },
  { id: "D11", name: "recovery-drill", target: "devnet", kind: "send", file: "D11-recovery-drill",
    what: "`Outcome unknown. Don't retry.` drills: A signed but never broadcast, B broadcast with the response dropped; "
      + "verdict (`executed`, `not-executed` or `landed-failed`: finalized with an error, fee paid, trade not done) only by recoveryVerdict. " + SEND_NOTE,
    stops: "a verdict on expiry alone (S5); status and balances disagree; any resend" },
  { id: "D12", name: "closeout", target: "devnet", kind: "read", file: "summary",
    what: "Final balance, cumulative spend against the plan, the floor check and a status for every step. Runs after a stop too. "
      + "The summary is `passed` only when every step is passed, skipped or unsupported; otherwise `not-run` or `incomplete`, exit 2.",
    stops: "a summary that would pass stops with S7 if the closing balance is below the plan floor, else with S6 if the cumulative spend is "
      + "above the plan total (exit 3); otherwise it is `incomplete`, exit 2, if either check is `unknown`; an unreadable balance is `unknown`, never 0; "
      + "a summary that cannot be written is never a pass (S10)" },
]);
const WALLET_CHECKS = Object.freeze([
  ["W1", "cluster", "getGenesisHash from the fixed endpoint is the devnet hash, through requireCluster; mainnet and testnet are refused"],
  ["W2", "address", "the key file's address, read through BARK_DEVNET_KEYPAIR, equals the approved v2 plan's wallet, or for a v1 plan the full pinned address " + APPROVED_ADDRESS],
  ["W3", "balance cap", "balance <= " + sol(LIMITS.balanceCap) + ", or for a v2 plan its one funding of 4 SOL"],
  ["W4", "room for the plan", "balance - plan total >= floor (floor >= " + sol(LIMITS.floorMin) + "); for a v2 plan the verified balance - (plan total - spent) >= its own floor, and all planned debits still fit the wallet's budget"],
  ["W5", "no airdrop", "this script has no airdrop or faucet call; its RPC client refuses every method outside a read-only list"],
  ["W6", "no mainnet", "BARK_MAINNET_READ unset or 0; BARK_RPC_URL and BARK_DEVNET_RPC unset; endpoint fixed to " + ENDPOINT],
]);
const hardStops = (priorityPlusTip, source) => Object.freeze([
  ["S1", "boundary", "wrong cluster or RPC host"], ["S2", "boundary", "unknown program ID in a message or a landed transaction"],
  ["S3", "evidence", "detected program change (slot, hash or IDL)"], ["S4", "boundary", "unexpected signer"],
  ["S5", "evidence", "outcome unknown without both proofs; expiry alone is not proof"],
  ["S6", "process", "spend above the step budget, the per-transaction limit or the plan total, or a priority fee plus tip above " + sol(priorityPlusTip) + " in one transaction (" + source + ")"],
  ["S7", "process", "balance below the floor, or above 10 SOL (4 SOL for a v2 plan)"], ["S8", "boundary", "any airdrop or replenish attempt"],
  ["S9", "boundary", "any mainnet endpoint, genesis or BARK_MAINNET_READ"], ["S10", "process", "evidence cannot be written"],
  ["S11", "evidence", "a non-zero Bark fee leg, or a fee configuration other than 0%"],
  ["S12", "decision", "a required owner decision, flag or assumption is missing"],
]);

function describe(options, plan) {
  const lines = ["Devnet end-to-end rehearsal: offline plan. No network is contacted, nothing is signed or sent, no file is written.",
    "Label: " + LABELS.devnet, "Endpoint (fixed): " + ENDPOINT, ...(plan?.wallet ? walletLines(plan.wallet) : ["Approved wallet (pinned): " + APPROVED_ADDRESS,
    "Owner limits: start 5 SOL, cap " + sol(LIMITS.balanceCap) + ", no top-up; run total <= " + sol(LIMITS.runTotalMax)
      + "; one transaction <= " + sol(LIMITS.transactionMax) + "; floor >= " + sol(LIMITS.floorMin) + "; Bark fees 0% (configuration only)"
      + "; priority fee plus tip <= " + sol(PRIORITY_PLUS_TIP.max) + " per transaction, with a warning above " + sol(PRIORITY_PLUS_TIP.warnAbove) + " (owner decision Money 15 A)"]),
    "Approved plan digest: " + (APPROVED_PLAN_SHA256 ?? "none recorded, so --send is refused")];
  lines.push(...planLines(plan), "", "Pre-send checks (D0, and again immediately before every send):");
  for (const [id, name, rule] of WALLET_CHECKS) lines.push("  " + id + " " + name + ": " + rule);
  // Only a v2 plan states tips. Its own limits replace the older ceiling of Money 15 A.
  lines.push("  Before each send: worst case = amount + network fee + priority fee + " + (plan?.wallet ? "tip + " : "") + "rent; stop if it exceeds the step budget, "
    + "the per-transaction limit or the plan total (S6), or leaves the balance below the floor (S7).",
    "  Before each send: only admitted programs in the message (S2), exactly the expected signers (S4), programs unchanged since D0 (S3).",
    "", "Planned steps:");
  for (const step of STEPS) {
    if (options.step !== "all" && step.name !== options.step && !(options.step === "preflight" && /^D[0-4]$/.test(step.id))) continue;
    lines.push("  " + step.id + " " + step.name + " [" + step.target + ", " + (step.kind === "send" ? "sends" : "read-only") + "]",
      "      " + step.what, "      evidence: " + step.file + "." + step.target + ".json; stops: " + step.stops);
  }
  lines.push("", "Hard stops (no retry, STOP record, close-out, exit 3):");
  const stops = plan?.wallet ? hardStops(plan.wallet.limits.priorityPlusTip, "the plan's own limit") : hardStops(PRIORITY_PLUS_TIP.max, "Money 15 A");
  for (const [id, stopClass, text] of stops) lines.push("  " + id + " [" + stopClass + "] " + text);
  lines.push("", "Send path today: blocked.");
  for (const reason of sendBlockers({ plan, send: true, keypairSet: false, phaseLPassed: false })) lines.push("  - " + reason);
  lines.push("", "Dry run only. Devnet only, capped wallet, no key material read or printed; same-model review is not an audit.");
  return lines;
}

// ---- Network modes ----

const READ_METHODS = ["getGenesisHash", "getSlot", "getBalance", "getAccountInfo", "getSignaturesForAddress", "getTransaction",
  "getEpochInfo", "isBlockhashValid", "getSignatureStatuses"];
/** Read-only JSON-RPC against the fixed endpoint. Any other method is refused (S8 covers airdrops). */
async function rpc(method, params = []) {
  if (!READ_METHODS.includes(method)) throw new Stop("S8", "boundary", "RPC method outside the read-only list: " + method);
  let reply;
  // Reads only: the public endpoint rate-limits bursts (HTTP 429), so a read waits and asks again.
  for (let attempt = 0; attempt < 4 && reply === undefined; attempt++) {
    try {
      const response = await fetch(ENDPOINT, { method: "POST", redirect: "error", signal: AbortSignal.timeout(30000),
        headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) });
      if (response.status === 429 && attempt < 3) await delay(2000 * 2 ** attempt);
      else reply = response.ok ? await response.json() : null;
    } catch { reply = null; }
  }
  if (!isRecord(reply) || reply.id !== 1 || reply.jsonrpc !== "2.0" || reply.error)
    throw new Stop("READ", "evidence", "Devnet read unavailable (" + method + "); a missing result stays unknown");
  return reply.result;
}

async function gates() {
  try {
    const [{ profile }, { requireCluster }] = await Promise.all([
      import("@bark/frontier-gates/profile"), import("@bark/frontier-gates/cluster")]);
    return { profile, requireCluster };
  } catch (error) {
    if (error?.name === "OwnerDecisionPending") throw new Blocked("decision", "BARK_FRONTIER_PROFILE is unset or unsupported (S12)");
    throw new Blocked("toolchain", "the workspace is not built: run npm ci && npm run build");
  }
}

/** W1. Returns the verified genesis hash. */
async function verifyCluster(context) {
  context.genesis = undefined; // Verified means verified by the latest attempt in this process.
  const { profile, requireCluster } = await gates();
  if (profile !== "devnet") throw new Blocked("decision", "BARK_FRONTIER_PROFILE=devnet is required for --target devnet (S12)");
  let hash;
  try {
    await requireCluster({ async getGenesisHash() { return hash = await rpc("getGenesisHash"); } }, "devnet");
  } catch (error) {
    if (error instanceof Stop) throw error;
    throw new Stop("S1", "boundary", "Wrong or unverifiable cluster: the genesis hash is not devnet");
  }
  context.genesis = hash;
  return hash;
}

async function readBalance(address = APPROVED_ADDRESS, minContextSlot = 0) {
  const result = await rpc("getBalance", [address, { commitment: "finalized", minContextSlot }]);
  if (!Number.isSafeInteger(result?.value) || result.value < 0 || !Number.isSafeInteger(result?.context?.slot) || result.context.slot < minContextSlot)
    throw new Stop("READ", "evidence", "The balance is unreadable; it stays unknown, never 0");
  return { lamports: BigInt(result.value), slot: result.context.slot };
}

/**
 * One finalized snapshot: the balance, and the wallet's lamports before and after every transaction that names it, the
 * oldest first. Anything unreadable stops. checkChain (packages/frontier-gates) then follows the balances from zero.
 */
async function readWallet(address, minContextSlot) {
  const { lamports: balance, slot } = await readBalance(address, minContextSlot);
  const listed = await rpc("getSignaturesForAddress", [address, { commitment: "finalized", limit: 1000, minContextSlot: slot }]);
  const unreadable = () => new Stop("READ", "evidence", "The wallet history is unreadable or too long; it stays unknown, never empty");
  if (!Array.isArray(listed) || listed.length >= 1000) throw unreadable();
  const history = [];
  for (const { signature, slot: landed, err, confirmationStatus } of listed.reverse()) { // The RPC lists the newest first.
    if (confirmationStatus !== "finalized" || err === undefined) throw unreadable();
    const found = await rpc("getTransaction", [signature, { commitment: "finalized", encoding: "json", maxSupportedTransactionVersion: 0 }]);
    if (found?.transaction?.signatures?.[0] !== signature || found.slot !== landed || found.meta?.err === undefined
        || (found.meta.err === null) !== (err === null)) throw unreadable();
    const loaded = found.meta.loadedAddresses;
    const at = [...found?.transaction?.message?.accountKeys ?? [], ...loaded?.writable ?? [], ...loaded?.readonly ?? []].indexOf(address);
    const [before, after] = [found.meta.preBalances?.[at], found.meta.postBalances?.[at]];
    if (!Number.isSafeInteger(before) || !Number.isSafeInteger(after)) throw unreadable();
    history.push({ signature, slot: landed, failed: err !== null, paid: at === 0, before: BigInt(before), after: BigInt(after) });
  }
  return { slot, balance, history };
}

/** A finalized block height and its slot, no older than `minContextSlot`. When that is unknown, this refuses too. */
async function readHeight(minContextSlot) {
  const { blockHeight, absoluteSlot: slot } = await rpc("getEpochInfo", [{ commitment: "finalized", minContextSlot }]) ?? {};
  if (!Number.isSafeInteger(blockHeight) || !Number.isSafeInteger(slot) || !(slot >= minContextSlot))
    throw new Stop("READ", "evidence", "The finalized block height is unreadable; it stays unknown");
  return { blockHeight, slot };
}
/** The height comes second. The blockhash was valid in a finalized block. So its own block is no later than this height. */
async function readBlockhash(blockhash) {
  const found = await rpc("isBlockhashValid", [blockhash, { commitment: "finalized" }]);
  const { blockHeight } = await readHeight(found?.context?.slot);
  return { valid: found?.value, blockHeight };
}
/** The height comes first. A transaction that is past its limit by then, and absent from the later reads, can no longer land. */
async function readOutcome({ reservation, wallet, message, signature }) {
  const { blockHeight, slot } = await readHeight(0);
  const found = signature === null ? undefined : await rpc("getSignatureStatuses", [[signature], { searchTransactionHistory: true }]);
  return { reservation, wallet, message, signature, blockHeight, slot, status: found?.value?.[0], statusSlot: found?.context?.slot,
    chain: await readWallet(wallet, slot) };
}
/** The reader that a disposable wallet trusts (DevnetWalletReader): reads at the fixed endpoint only. */
export const walletReader = Object.freeze({ getGenesisHash: () => rpc("getGenesisHash"), readWallet, readBlockhash, readOutcome });

async function readAccount(address) {
  const result = await rpc("getAccountInfo", [address, { encoding: "base64", commitment: "finalized" }]);
  const value = result?.value;
  if (value === null) return null;
  if (!isRecord(value) || typeof value.owner !== "string" || !Array.isArray(value.data) || value.data[1] !== "base64")
    throw new Error("Account unavailable");
  return { owner: value.owner, executable: value.executable === true, data: Buffer.from(value.data[0], "base64") };
}

/** Owner, programdata slot and executable hash of each program. A failed read is `unavailable`, never a match. */
async function observePrograms(ids) {
  const [{ encodeBase58 }, { programDataAddress }] = await Promise.all([import("@bark/solana"), import("../program-drift.mjs")]);
  const rows = [];
  for (const id of ids) {
    try {
      const program = await readAccount(id);
      if (!program?.executable) throw new Error("not an executable account");
      if (program.owner !== UPGRADEABLE_LOADER) {
        rows.push({ id, status: "observed", owner: program.owner, programDataSlot: null, executableSha256: sha256(program.data) });
        continue;
      }
      const pointer = program.data.length === 36 && program.data.readUInt32LE(0) === 2 ? encodeBase58(program.data.subarray(4, 36)) : null;
      const data = pointer === programDataAddress(id) ? await readAccount(pointer) : null;
      if (!data || data.owner !== UPGRADEABLE_LOADER || data.data.length <= 45 || data.data.readUInt32LE(0) !== 3)
        throw new Error("invalid programdata");
      rows.push({ id, status: "observed", owner: program.owner, programDataSlot: Number(data.data.readBigUInt64LE(4)),
        executableSha256: sha256(data.data.subarray(45)) });
    } catch { rows.push({ id, status: "unavailable" }); }
  }
  return rows;
}

// Evidence (spec 3.1): mode 0600, exclusive create, never overwritten, never inside a repository.
function write(context, name, text) {
  if (context.keypair && text.includes(context.keypair)) throw new Stop("S10", "boundary", "Evidence would name the keypair path");
  try {
    mkdirSync(context.evidence, { recursive: true, mode: 0o700 });
    writeFileSync(join(context.evidence, name), text, { mode: 0o600, flag: "wx" });
  } catch { throw new Stop("S10", "process", "Evidence cannot be written (it exists already, or the directory is unusable): " + name); }
  return join(context.evidence, name);
}
async function record(context, target, file, body) {
  let slot = "unknown";
  if (target === "devnet" && context.genesis) {
    try { slot = await rpc("getSlot", [{ commitment: "finalized" }]); } catch { /* stays unknown */ }
  }
  // `target` is what was asked for. On devnet, `cluster` and `profile` are observations: they say
  // devnet only while verifyCluster (profile and genesis hash) has succeeded in this process, and
  // `unknown` otherwise. On localnet they name the private loopback validator and the test profile
  // this script gives its drivers; there is no public genesis to verify.
  const verified = target === "devnet" && context.genesis !== undefined;
  const full = { target, cluster: target === "localnet" ? "localnet" : verified ? "devnet" : "unknown",
    genesis: target === "devnet" ? context.genesis ?? "unknown" : "per driver: see lines",
    profile: target === "localnet" ? "test" : verified ? "devnet" : "unknown", label: LABELS[target], synthetic: target === "localnet",
    observedAt: new Date().toISOString(), slot, commitment: "finalized", rpc: target === "devnet" ? ENDPOINT : "loopback",
    sourceCommit: context.sourceCommit, scriptSha256: context.scriptSha256, runId: context.runId, mode: context.mode,
    planSha256: context.plan.sha256, planApproved: context.plan.approved, planWarnings: context.plan.warnings, ...body };
  return write(context, file + "." + target + ".json", JSON.stringify(full,
    (_key, value) => typeof value === "bigint" ? value.toString() : value, 2) + "\n");
}
/** An earlier record of this run, or undefined. A record from another run, plan or mode ends the run. */
function earlier(context, step) {
  const path = join(context.evidence, step.file + "." + step.target + ".json");
  if (!existsSync(path)) return undefined;
  let found;
  try { found = JSON.parse(readFileSync(path, "utf8")); } catch { /* refused below */ }
  if (found?.runId !== context.runId || found.planSha256 !== context.plan.sha256 || found.mode !== context.mode)
    throw new Stop("S10", "process", "An earlier record belongs to another run id, plan or mode; start a new run id: " + step.id);
  return found;
}

/** Gate to Phase D: the Phase L summary of this run id and plan says passed, with L1, L2 and L3 each passed. */
function phaseLPassed(context) {
  try {
    const found = JSON.parse(readFileSync(join(context.evidence, "L3-summary.localnet.json"), "utf8"));
    return found.runId === context.runId && found.planSha256 === context.plan.sha256 && found.status === "passed"
      && found.exitCode === 0 && ["L1", "L2", "L3"].every(id => found.steps?.[id] === "passed");
  } catch { return false; }
}

// The existing scripts run as child processes with an explicit environment: no keypair variable,
// no RPC override, no mainnet permission. For the devnet steps raw stderr is classified, not
// recorded. Phase L (L1, L2) keeps the driver's raw stdout and stderr in its `.localnet.log`.
function child(context, command, args, env, timeout = 120000) {
  const result = spawnSync(command, args, { cwd: repo, encoding: "utf8", timeout, maxBuffer: 64 * 1024 * 1024,
    stdio: ["ignore", "pipe", "pipe"], env: { PATH: context.path ?? "", HOME: homedir(), ...env } });
  const stderr = result.stderr ?? "";
  const marker = ["ClusterNotAllowed", "OwnerDecisionPending", "Assumption unavailable", "UnqualifiedDeployment",
    "ENOENT", "blocked: toolchain", "ToolchainUnavailable"].filter(text => stderr.includes(text) || (result.stdout ?? "").includes(text));
  if (result.error?.code === "ENOENT") marker.push("ENOENT");
  return { exit: result.status, stdout: (result.stdout ?? "").split("\n").filter(Boolean), marker, raw: (result.stdout ?? "") + stderr };
}
const node = process.execPath;

async function preflight(context, step) {
  const checks = [];
  const pass = (id, facts) => checks.push({ check: id, result: "passed", ...facts });
  try {
    checkEnvironment(context.env);
    pass("W6");
    pass("W5", { readOnlyMethods: READ_METHODS });
    pass("W1", { genesis: await verifyCluster(context) });
    const { wallet } = context.plan;
    if (wallet?.address === null) throw new Blocked("decision", "W2 not checked: the plan is an unbound draft and names no wallet");
    let balance = await readBalance(wallet?.address);
    if (balance.lamports > (wallet?.limits.funding ?? LIMITS.balanceCap))
      throw new Stop("S7", "process", "The balance is above the " + (wallet ? "one funding of 4 SOL" : "10 SOL cap") + "; ask Charlie");
    pass("W3", { balanceLamports: balance.lamports, balanceSlot: balance.slot });
    if (!wallet && balance.lamports - context.plan.runTotal < context.plan.floor)
      throw new Stop("S7", "process", "W4 failed: balance - plan total is below the floor");
    if (!wallet) pass("W4", { planTotalLamports: context.plan.runTotal, floorLamports: context.plan.floor });
    const programs = await observePrograms(context.plan.programs.map(row => row.id));
    context.programs = programs;
    checkPrograms(context.plan.programs, programs);
    // W2 last: the key file is opened only on the verified cluster. Only its public address is used.
    if (wallet && !context.plan.approved) throw new Blocked("decision", "W2 not checked: the digest of the plan is not the one Charlie approved");
    if (!context.keypair) throw new Blocked("decision", "W2 not checked: BARK_DEVNET_KEYPAIR is not set");
    if (!existsSync(SIGNER_CLI)) throw new Blocked("toolchain", "W2 not checked: the signer's Solana CLI is not installed (docs/frontier/devnet-signer.md)");
    const { loadDevnetSigner, openDevnetWallet } = await import("@bark/frontier-gates/keys");
    let address;
    if (wallet) {
      balance = await preflightWallet(context, balance.lamports, openDevnetWallet, pass);
      address = wallet.address;
    } else {
      try {
        const signer = loadDevnetSigner(context.keypair);
        address = signer.publicKey;
        signer.close();
      } catch { /* refused below */ }
      if (address !== APPROVED_ADDRESS) throw new Stop("W2", "boundary", "W2 failed: the key file was refused or is not the approved wallet");
    }
    pass("W2", { address });
    console.log("D0 preflight passed. Address " + address + "; balance " + balance.lamports + " lamports; plan total "
      + context.plan.runTotal + "; floor " + context.plan.floor + "; programs " + programs.map(row => row.id).join(", ") + ". No signature was produced.");
    await record(context, "devnet", step.file, { step: step.id, status: "passed", address, openingBalanceLamports: balance.lamports,
      balanceSlot: balance.slot, checks, programs, walletBudget: context.budget });
  } catch (error) {
    if (error instanceof Stop || error instanceof Blocked) Object.assign(error.facts, { checks, programs: context.programs });
    throw error;
  }
}

/**
 * W2 and W4 for a v2 plan. Opening the wallet proves that it is fresh and funded once, and that its budget is intact. The
 * snapshot checked there decides everything here. Returns its balance. `first` is D0's own earlier read and must agree.
 */
async function preflightWallet(context, first, openDevnetWallet, pass) {
  const { bytes, runTotal, floor, admit } = context.plan;
  let bound;
  try {
    bound = await openDevnetWallet(bytes, context.keypair, walletReader);
    context.budget = bound.budget();
  } catch (error) {
    throw new Stop("W2", "boundary", "W2 failed: " + (["DevnetWalletRefused", "ClusterNotAllowed"].includes(error?.name) ? error.message
      : "the key file was refused or is not the plan's wallet"));
  }
  const { funded, spent, transactions, pending } = context.budget;
  const { balance, slot } = bound.opened;
  if (balance !== first) throw new Stop("READ", "evidence", "W4 failed: two finalized reads of the balance disagree, so nothing was projected");
  if (!funded) throw new Blocked("decision", "the wallet is recorded as fresh and not funded: send exactly 4 SOL once, then start a new run id");
  if (pending) throw new Stop("S5", "evidence", "Outcome unknown. Don't retry. The wallet's last reservation has no proven outcome");
  // The plan total is the cumulative cap, so what is left of it is all that can still be debited.
  if (balance - (runTotal - spent) < floor)
    throw new Stop("S7", "process", "W4 failed: the balance less what is left of the plan total is below the floor");
  admit({ balance, spent, transactions: BigInt(transactions) });
  pass("W4", { balanceLamports: balance, balanceSlot: slot, planTotalLamports: runTotal, spentLamports: spent, floorLamports: floor });
  return { lamports: balance, slot };
}

async function existing(context, step) {
  const profile = { BARK_FRONTIER_PROFILE: "devnet" };
  if (step.id === "D1") {
    const run = child(context, node, ["scripts/frontier/r1-devnet-smoke.mjs"], { ...profile, BARK_FRONTIER_F12: "devnet" });
    const passed = run.exit === 0 && run.stdout.includes("Devnet genesis verified. Buy unavailable pending F3 consent and F4 reconciliation.");
    if (!passed && run.marker.includes("ClusterNotAllowed")) throw new Stop("S1", "boundary", "D1: the smoke refused the cluster");
    // Optional step: a register that records recon Q13 or Q05 as answered stops the smoke, not the rehearsal.
    const skipped = !passed && (run.marker.includes("OwnerDecisionPending") || run.marker.includes("Assumption unavailable"));
    if (!passed && !skipped) throw new Stop("D1", "evidence", "D1: the read-only smoke failed", { exit: run.exit });
    return record(context, "devnet", step.file, { step: step.id, status: passed ? "passed" : "skipped",
      reason: passed ? undefined : "decision: the frontier register stopped the smoke (S12); D0 verified the cluster itself", exit: run.exit, stdout: run.stdout });
  }
  if (step.id === "D2") {
    const run = child(context, node, ["scripts/frontier/devnet-wallet.mjs"], profile);
    if (run.exit !== 0 || !run.stdout.includes("Devnet genesis verified. Q05 blocked the wallet rehearsal before signing."))
      throw new Stop("D2", "boundary", "D2: the wallet fence did not hold or could not be checked; notify Charlie", { exit: run.exit });
    return record(context, "devnet", step.file, { step: step.id, status: "passed", exit: run.exit, stdout: run.stdout,
      counts: { signs: 0, simulations: 0, dispatches: 0 } });
  }
  if (step.id === "D3") {
    if (context.plan.venue.name !== "meteora-dbc-damm-v2")
      return record(context, "devnet", step.file, { step: step.id, status: "skipped", reason: "the plan does not use the Meteora path" });
    const run = child(context, node, ["scripts/frontier/devnet-meteora.mjs"], { ...profile, BARK_FRONTIER_F06: "devnet" }, 180000);
    const rows = run.stdout.filter(line => line.startsWith("{")).map(line => {
      try { return JSON.parse(line); } catch { return {}; }
    });
    if (run.marker.includes("UnqualifiedDeployment") || rows.some(row => row.idlMatches !== true))
      throw new Stop("S3", "evidence", "D3: a published IDL differs from its pin; the integration is paused", { rows });
    if (run.marker.includes("ENOENT")) throw new Blocked("toolchain", "D3: the anchor CLI is not installed");
    if (run.exit !== 0 || rows.length !== 2) throw new Stop("D3", "evidence", "D3: the IDL check failed", { exit: run.exit });
    return record(context, "devnet", step.file, { step: step.id, status: "passed", exit: run.exit, rows,
      note: "IDL hash match only: not executable parity; G7 stays open" });
  }
  // D4
  const run = child(context, node, ["scripts/program-drift.mjs"], { BARK_DRIFT_ENABLED: "1", BARK_DRIFT_DEVNET_RPC_URL: ENDPOINT + "/" }, 300000);
  let report;
  try { report = JSON.parse(run.stdout.join("\n")); } catch { /* refused below */ }
  if (run.exit !== 0 || report?.enabled !== true || !Array.isArray(report.rows) || report.synthetic !== false)
    throw new Stop("D4", "evidence", "D4: no program drift report", { exit: run.exit });
  if (report.rows.some(row => row.cluster !== "devnet")) throw new Stop("S9", "boundary", "D4: the drift report holds a non-devnet row");
  const baseline = context.programs ?? earlier(context, STEPS.find(row => row.id === "D0"))?.programs ?? [];
  const rows = [];
  for (const pin of context.plan.programs) {
    const row = report.rows.find(candidate => candidate.programId === pin.id);
    const venueProgram = Object.hasOwn(VENUES[context.plan.venue.name].programs, pin.id);
    if (!row && !venueProgram) continue; // The drift manifest does not list every standard program.
    const before = baseline.find(candidate => candidate.id === pin.id);
    rows.push({ programId: pin.id, status: row?.status ?? "missing", reasons: row?.reasons, observed: row?.observed });
    // An upgradeable program the report could not read is unavailable, which stops like a change.
    if (!row || pin.programDataSlot !== null && (row.observed?.deployedSlot == null || row.observed?.executableSha256 == null))
      throw new Stop("S3", "evidence", "D4: the drift report could not observe " + pin.id + "; unavailable is not unchanged", { rows });
    if (["upgraded", "authority-changed", "idl-mismatch"].includes(row.status) || pin.programDataSlot !== null
        && (row.observed.deployedSlot !== before?.programDataSlot || row.observed.executableSha256 !== before?.executableSha256))
      throw new Stop("S3", "evidence", "D4: detected program change; the integration is paused: " + pin.id, { rows });
  }
  return record(context, "devnet", step.file, { step: step.id, status: "passed", exit: run.exit, generatedAt: report.generatedAt, rows });
}

const passedOrSkipped = found => PASSING.includes(found?.status);
function requireEarlier(context, step) {
  const index = STEPS.indexOf(step);
  const needed = step.id === "D12" ? [] : step.id === "D10" || step.id === "D11" ? ["D9"]
    : STEPS.slice(0, index).filter(row => row.target === "devnet").map(row => row.id);
  const missing = needed.filter(id => !context.done.has(id) && !passedOrSkipped(earlier(context, STEPS.find(row => row.id === id))));
  if (missing.length) throw new Blocked("process", step.id + " needs " + missing.join(", ") + " recorded as passed in this run id");
}

/** D5-D8, D10, D11: every pre-send check that can run today, then the send boundary. */
async function effectful(context, step) {
  if (step.id === "D8" && !context.plan.graduation)
    return record(context, "devnet", step.file, { step: step.id, status: "unsupported",
      reason: "the plan has no approved devnet-scaled graduation target" });
  checkEnvironment(context.env);
  await verifyCluster(context);
  const baseline = context.programs ?? earlier(context, STEPS.find(row => row.id === "D0")).programs;
  checkPrograms(baseline, await observePrograms(context.plan.programs.map(row => row.id)));
  const facts = { step: step.id, checks: ["W1", "W6", "S3"] };
  const planned = context.plan.steps[step.name];
  // D0 already projected a v2 plan against its wallet's budget. A sender reserves each debit there again.
  if (planned && !context.plan.wallet) {
    const balance = await readBalance();
    let projected = balance.lamports, stepSpent = 0n;
    for (const transaction of planned.transactions) {
      checkSpend({ balance: projected, worstCase: transaction.worstCase, stepSpent, stepBudget: planned.budget,
        runSpent: context.runSpent + stepSpent, runTotal: context.plan.runTotal, floor: context.plan.floor });
      projected -= transaction.worstCase;
      stepSpent += transaction.worstCase;
    }
    Object.assign(facts, { checks: [...facts.checks, "W3", "S6", "S7"], balanceLamports: balance.lamports,
      projection: { note: "from the plan; nothing was built, signed or sent", worstCaseLamports: stepSpent, balanceAfterLamports: projected } });
  }
  throw new Blocked("decision", sendBlockers({ plan: context.plan, send: context.mode === "send",
    keypairSet: Boolean(context.keypair), phaseLPassed: phaseLPassed(context) }), facts);
}

async function localnet(context, step) {
  const env = { BARK_FRONTIER_PROFILE: "test", BARK_LOCALNET: "1", BARK_VALIDATOR_BIN: context.validator };
  if (step.id === "L3") throw new Blocked("decision", [
    ...sendBlockers({ plan: context.plan, send: false }),
    "the loopback harness (packages/frontier-localnet) admits the test profile only and has no venue program"]);
  const run = step.id === "L1" ? child(context, "npm", ["run", "test:localnet"], env, 3600000)
    : child(context, node, ["scripts/frontier/localnet-wallet.mjs", context.validator], { BARK_FRONTIER_PROFILE: "test" }, 600000);
  write(context, step.file + ".localnet.log", run.raw);
  if (run.exit === 2 || run.marker.some(text => ["ENOENT", "blocked: toolchain", "ToolchainUnavailable"].includes(text))
      || run.raw.includes("Local validator did not start")) throw new Blocked("toolchain", step.id + ": the localnet toolchain is unavailable");
  if (run.exit !== 0) throw new Stop(step.id, "test-contract", step.id + " failed", { exit: run.exit });
  const lines = [];
  if (step.id === "L1") {
    for (const line of run.stdout.filter(text => text.startsWith("{"))) {
      let row;
      try { row = JSON.parse(line); } catch { continue; }
      if (row.profile !== "test" || row.synthetic !== true)
        throw new Stop("L1", "evidence", "L1: a JSON line lacks the test profile or the synthetic label");
      lines.push(row);
    }
  } else {
    const versions = ["legacy", "0"].filter(version => run.stdout.includes("Pinned localnet " + version
      + " exact signed simulation and recipient check passed. Dispatch intent consumed in fixture."));
    if (versions.length !== 2) throw new Stop("L2", "evidence", "L2: a transaction version is missing from the output");
    lines.push({ versions });
  }
  return record(context, "localnet", step.file, { step: step.id, status: "passed", exit: run.exit, lines });
}

/**
 * The status and exit code of a summary, from the status of every step of the target. Missing
 * evidence is never a pass: `passed` (exit 0) needs every step recorded passed, skipped or
 * unsupported. A run that ended in a stop, a block or an error keeps that outcome. Otherwise a run
 * in which no step ran is `not-run`, and one with any step short of a passing record is
 * `incomplete`; both exit 2 (nothing was sent, and the run is not a pass).
 */
export function summaryOutcome(steps, outcome = {}) {
  const statuses = isRecord(steps) ? Object.values(steps) : [];
  if (outcome.status !== "passed" && Number.isInteger(outcome.exitCode) && outcome.exitCode !== 0
      && typeof outcome.status === "string")
    return { status: outcome.status, exitCode: outcome.exitCode };
  if (statuses.length > 0 && statuses.every(status => PASSING.includes(status))) return { status: "passed", exitCode: 0 };
  return { status: statuses.every(status => status === "not-run") ? "not-run" : "incomplete", exitCode: 2 };
}

/**
 * D12, and the Phase L summary: always attempted; an unreadable balance is `unknown`, never 0. A
 * devnet pass also needs `closeOutCheck` (end of file). Returns the exit code the summary records.
 */
async function closeOut(context, target, outcome) {
  const steps = {};
  for (const step of STEPS.filter(row => row.target === target && row.id !== "D12")) {
    let found;
    try { found = earlier(context, step); } catch { found = { status: "unknown" }; }
    const status = context.statuses.get(step.id) ?? (found ? found.status : "not-run");
    steps[step.id] = typeof status === "string" ? status : "unknown";
  }
  const body = { step: target === "devnet" ? "D12" : "L3-summary", ...summaryOutcome(steps, outcome), stop: outcome.stop, steps };
  if (target === "devnet") {
    let closing = "unknown", opening = "unknown";
    try {
      await verifyCluster(context);
      closing = (await readBalance(context.plan.wallet?.address)).lamports;
    } catch { /* unknown */ }
    try { opening = BigInt(earlier(context, STEPS.find(row => row.id === "D0")).openingBalanceLamports); } catch { /* unknown */ }
    // A balance difference hides spending behind proceeds, so a v2 plan counts the wallet's own budget instead.
    const spend = context.plan.wallet ? context.budget?.spent ?? "unknown"
      : typeof closing === "bigint" && typeof opening === "bigint" ? opening - closing : "unknown";
    Object.assign(body, { openingBalanceLamports: opening, closingBalanceLamports: closing,
      cumulativeSpendLamports: spend, planTotalLamports: context.plan.runTotal,
      floorLamports: context.plan.floor, floorHeld: typeof closing === "bigint" ? closing >= context.plan.floor : "unknown",
      withinPlan: typeof spend === "bigint" ? spend <= context.plan.runTotal : "unknown",
      transactionsSent: 0 }); // This file has no send call; the count changes only with the send path.
    if (body.status === "passed") Object.assign(body, closeOutCheck(body)); // The figures above stay as observed.
  }
  const path = await record(context, target, target === "devnet" ? "summary" : "L3-summary", body);
  console.log("Summary: " + path + " (" + body.status + ")");
  return body.exitCode;
}

function parse(argv) {
  const options = { step: "all", send: false, dryRun: false };
  const values = { "--target": "target", "--step": "step", "--plan": "plan", "--run-id": "runId",
    "--evidence-dir": "evidence", "--validator": "validator", "--wallet": "wallet" };
  for (let index = 0; index < argv.length; index++) {
    const flag = argv[index];
    if (flag === "--send") options.send = true;
    else if (flag === "--dry-run") options.dryRun = true;
    else if (flag === "--draft-wallet-plan") options.draft = true;
    else if (flag === "--preflight") options.step = "preflight";
    else if (Object.hasOwn(values, flag) && argv[index + 1] !== undefined) options[values[flag]] = argv[++index];
    else throw new Usage("unknown or incomplete option: " + flag);
  }
  const names = ["all", ...STEPS.filter(step => step.target === "devnet").map(step => step.name)]
    .filter(name => !/^(?:r1-smoke|wallet-fence|venue-idl|program-drift)$/.test(name));
  if (!names.includes(options.step)) throw new Usage("--step must be one of " + names.join(", "));
  if (options.target !== undefined && options.target !== "devnet" && options.target !== "localnet")
    throw new Usage("--target must be devnet or localnet; there is no mainnet target");
  if (options.dryRun && options.send) throw new Usage("--dry-run and --send exclude each other");
  if (options.send && !options.target) throw new Usage("--send needs --target");
  if (options.draft ? !options.plan || options.target : options.wallet !== undefined)
    throw new Usage("--draft-wallet-plan needs --plan <file> and no --target; --wallet only names the wallet of such a draft");
  return options;
}

export async function main(argv, environment) {
  let context, target;
  // The process exits with the code the summary records. A close-out that cannot be recorded is
  // never a pass: evidence that cannot be written is S10, exit 3.
  const finish = async (exitCode, outcome) => {
    if (!context) return exitCode;
    try { return await closeOut(context, target, { exitCode, ...outcome }); }
    catch {
      console.error("Close-out could not be recorded" + (exitCode === 0 ? " (S10): the run is not recorded as passed." : "."));
      return exitCode === 0 ? 3 : exitCode;
    }
  };
  try {
    const options = parse(argv);
    checkEnvironment(environment);
    // Without a build there are no wallet rules; a v1 plan still loads and a v2 plan is refused.
    const rules = await import("@bark/frontier-gates/devnet-wallet-binding").catch(() => undefined);
    const plan = options.plan === undefined ? undefined : loadPlan(options.plan, rules);
    if (options.draft) return draftWalletPlan(plan, options.wallet ?? null, rules);
    if (options.dryRun || !options.target) {
      for (const line of describe(options, plan)) console.log(line);
      return 0;
    }
    target = options.target;
    if (!plan) throw new Usage("--target needs --plan <file>");
    const now = new Date().toISOString();
    const runId = options.runId ?? "devnet-e2e-" + now.slice(0, 10).replaceAll("-", "") + "T" + now.slice(11, 16).replace(":", "") + "Z";
    if (!RUN_ID.test(runId)) throw new Usage("--run-id must look like devnet-e2e-20261212T0930Z");
    const evidence = options.evidence ?? join(homedir(), "bark-evidence", "devnet-e2e", runId);
    checkEvidenceDirectory(evidence);
    if (target === "localnet" && (options.step !== "all" || !options.validator || !isAbsolute(options.validator)))
      throw new Usage("--target localnet runs all of Phase L and needs --validator <absolute path to solana-test-validator>");
    const git = spawnSync("git", ["rev-parse", "HEAD"], { cwd: repo, encoding: "utf8", timeout: 5000, env: { PATH: environment.path ?? "" } });
    const draft = { runId, evidence, plan, mode: options.send ? "send" : "dry-run", env: environment, keypair: environment.keypair,
      path: environment.path, validator: options.validator, statuses: new Map(), done: new Set(), runSpent: 0n,
      sourceCommit: /^[0-9a-f]{40}$/.test(git.stdout?.trim() ?? "") ? git.stdout.trim() : "unknown",
      scriptSha256: sha256(readFileSync(fileURLToPath(import.meta.url))) };
    const summary = STEPS.find(step => step.id === "D12");
    if (existsSync(join(evidence, (target === "devnet" ? "summary" : "L3-summary") + "." + target + ".json")))
      throw new Stop("S10", "process", "This run id is closed (its summary exists); start a new run id");
    context = draft;
    console.log("Run " + runId + " [" + target + ", " + context.mode + "]. " + LABELS[target]);
    for (const warning of plan.warnings) console.log("Warning: " + warning);
    if (target === "localnet" && context.keypair !== undefined)
      throw new Stop("W2", "boundary", "BARK_DEVNET_KEYPAIR must be unset for Phase L; localnet uses in-memory signers only");
    if (context.keypair !== undefined) checkKeypairLocation(context.keypair);
    if (options.send && target === "devnet") {
      const blockers = sendBlockers({ plan, send: true, keypairSet: Boolean(context.keypair), phaseLPassed: phaseLPassed(context) });
      if (blockers.length) throw new Blocked("decision", blockers);
    }
    const selected = STEPS.filter(step => step.target === target && step !== summary && (options.step === "all"
      || step.name === options.step || options.step === "preflight" && /^D[0-4]$/.test(step.id)));
    for (const step of selected) {
      // Raised before the step becomes current, so the summary keeps the status its record holds.
      context.current = undefined;
      if (earlier(context, step)) throw new Stop("S10", "process", step.id + " is already recorded in this run id; a record is never overwritten");
      context.current = step;
      if (target === "devnet") requireEarlier(context, step);
      if (target === "localnet") await localnet(context, step);
      else if (step.id === "D0") await preflight(context, step);
      else if (step.kind === "existing") await existing(context, step);
      else if (step.kind === "send") await effectful(context, step);
      else throw new Blocked("decision", step.id + " reconciles landed transactions; none can exist before the send path does");
      context.done.add(step.id);
      const status = earlier(context, step)?.status ?? "passed";
      context.statuses.set(step.id, status);
      console.log(step.id + " " + step.name + ": " + status);
    }
    // The summary status comes from the step map (summaryOutcome), never from reaching this line.
    if (options.step === "all" || options.step === "closeout") return await finish(0, {});
    return 0;
  } catch (error) {
    const step = context?.current;
    if (error instanceof Usage) {
      console.error("Usage: " + error.message);
      return 1;
    }
    if (error instanceof Blocked) {
      console.error("BLOCKED [" + error.stopClass + "] before any send:");
      for (const reason of error.reasons) console.error("  - " + reason);
      if (context && step) {
        context.statuses.set(step.id, "blocked");
        try { await record(context, target, step.file, { ...error.facts, step: step.id, status: "blocked", stopClass: error.stopClass, reasons: error.reasons }); }
        catch { console.error("The blocked step could not be recorded."); }
      }
      return finish(2, { status: "blocked", stop: { stopClass: error.stopClass, reasons: error.reasons } });
    }
    if (error instanceof Stop) {
      console.error("STOP " + error.id + " [" + error.stopClass + "]: " + error.message + " Nothing further is sent. No retry.");
      if (context) {
        if (step) context.statuses.set(step.id, "stopped");
        try { await record(context, target, "STOP-" + (step?.id ?? "start"), { ...error.facts, step: step?.id ?? "start", status: "stopped",
          stop: error.id, stopClass: error.stopClass, reason: error.message }); }
        catch { console.error("The stop could not be recorded."); }
      }
      return finish(3, { status: "stopped", stop: { id: error.id, stopClass: error.stopClass, reason: error.message } });
    }
    // Unexpected: the message may hold a path, so only the error's name is printed.
    console.error("Unexpected error (" + (error?.name ?? "unknown") + "). Nothing was sent.");
    return finish(1, { status: "error" });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  // Literal reads, so the review-surface gate lists every environment name this script touches.
  process.exitCode = await main(process.argv.slice(2), Object.freeze({
    mainnetRead: process.env.BARK_MAINNET_READ, rpcUrl: process.env.BARK_RPC_URL, devnetRpc: process.env.BARK_DEVNET_RPC,
    keypair: process.env.BARK_DEVNET_KEYPAIR, path: process.env.PATH,
  }));
}

/**
 * The D12 balance check (8 Dec R1; spec 4.2, S6 and S7) for a devnet summary the step map would pass.
 * It stays a pass only when the floor held and the spend stayed within the plan total, both observed
 * (`true`). A closing balance below the floor stops (S7), a cumulative spend above the plan total
 * stops (S6); both exit 3, like any hard stop. A check that is `unknown`, or anything but true or false,
 * is missing evidence and never a pass: `incomplete`, exit 2. Returns undefined for a pass, else the
 * fields that replace the summary's status and exit code, with the reason. Defined after the entry
 * point so the environment reads above keep the line numbers the review surface records.
 */
function closeOutCheck({ floorHeld, withinPlan }) {
  if (floorHeld === true && withinPlan === true) return undefined;
  const broken = [floorHeld === false && "the closing balance is below the plan floor",
    withinPlan === false && "the cumulative spend is above the plan total"].filter(Boolean);
  if (broken.length > 0) {
    const stop = { id: floorHeld === false ? "S7" : "S6", stopClass: "process", reason: "D12: " + broken.join(", and ") };
    console.error("STOP " + stop.id + " [process]: " + stop.reason + ". The run is not a pass.");
    return { status: "stopped", exitCode: 3, stop };
  }
  const reason = "D12: the floor check or the plan total is unknown (a balance was not observed); missing evidence is never a pass";
  console.error("INCOMPLETE: " + reason + ".");
  return { status: "incomplete", exitCode: 2, reason };
}

// The two helpers below sit after the entry point too, so the environment reads above keep the line
// numbers the review surface records.

/**
 * Owner decision Money 15 A (Charlie, 11 Dec 2026) for one planned transaction, counted in lamports.
 * A priority fee plus tip above PRIORITY_PLUS_TIP.max (0.01 SOL) is a hard stop (S6), while exactly the
 * ceiling is allowed. Above the warn line (0.001 SOL) it returns one warning. The offline plan and runs
 * print each warning, and every record of a run carries them as `planWarnings` (D0 and the summary
 * included; an empty list when there are none), so the evidence reviewer sees them. The plan schema has no
 * tip field (validatePlan refuses `tipLamports` as unknown), so the sum is the planned
 * `priorityFeeLamports`. Both limits cap network and tip costs that the payer bears, and neither is a Bark
 * fee. The values copy MAX_PRIORITY_PLUS_TIP_LAMPORTS and WARN_PRIORITY_PLUS_TIP_LAMPORTS of
 * packages/execution/src/policy.ts rather than importing or reading them, so the offline plan runs before a
 * build and the file reads stay those docs/privacy-data-map.md records. The synthetic tests read policy.ts
 * and fail on any drift between the two.
 * Raising them needs Charlie's sign-off.
 */
function checkPriorityPlusTip(total, at) {
  if (total > PRIORITY_PLUS_TIP.max)
    throw new Stop("S6", "process", "Plan: " + at + " has a priority fee plus tip of " + sol(total)
      + ". The ceiling of owner decision Money 15 A is " + sol(PRIORITY_PLUS_TIP.max) + " per transaction");
  return total > PRIORITY_PLUS_TIP.warnAbove ? [at + ": priority fee plus tip of " + sol(total) + " is above the "
    + sol(PRIORITY_PLUS_TIP.warnAbove) + " warn line (owner decision Money 15 A)"] : [];
}

/** Plan lines of the offline plan: the digest, the venue, a line per step and any Money 15 A warnings. */
function planLines(plan) {
  if (!plan) return ["Plan: none given. --target needs --plan <file>."];
  return ["Plan: sha256 " + plan.sha256 + (plan.approved ? " (approved)" : " (not approved)"),
    "  venue " + plan.venue.name + "; floor " + sol(plan.floor) + "; run total " + sol(plan.runTotal)
      + "; graduation " + (plan.graduation ? sol(plan.graduation.scaledQuoteTarget) + " (" + plan.graduation.label + ")" : "none: D8 records unsupported"),
    ...Object.entries(plan.steps).map(([name, step]) => "  " + name + ": budget " + sol(step.budget) + ", " + step.transactions.length
      + " transaction(s), worst case " + sol(step.worstCase)),
    ...plan.warnings.map(warning => "  Warning: " + warning)];
}

/** What replaces the pinned wallet and the owner limits above for a v2 plan. */
function walletLines({ address, limits }) {
  return ["Disposable wallet (from the plan): " + (address ?? "none: this unbound draft cannot sign"),
    "Wallet limits: one funding of exactly " + sol(limits.funding) + ", no top-up; all spending together <= " + sol(limits.cumulative)
      + ", proceeds never subtracted; one transaction <= " + sol(limits.transaction) + "; floor >= " + sol(limits.floor)
      + "; priority fee plus tip <= " + sol(limits.priorityPlusTip) + "; at most " + limits.transactions + " transactions; Bark fees 0%"];
}

/**
 * Makes a v2 plan from a v1 or v2 plan. Prints it on stdout and its digest on stderr. Offline. It creates no key
 * and approves nothing: only APPROVED_PLAN_SHA256 does. A v1 plan has no tip, so its tips are 0. Its run total
 * becomes the cumulative cap, lowered to the owner limit if it is higher. Its floor belongs to the old pinned
 * wallet, so the draft states the owner's funding and floor of WALLET_TERMS. A v2 plan keeps its tighter limits.
 * loadPlan refuses one with another funding or a lower floor.
 */
function draftWalletPlan(plan, address, rules) {
  if (!rules) throw new Blocked("toolchain", "the workspace is not built: run npm ci && npm run build");
  const { schema, floorLamports, runTotalLamports, wallet, steps, ...shared } = plan.json;
  for (const step of Object.values(steps)) step.transactions = step.transactions.map(row => ({ ...row, tipLamports: row.tipLamports ?? 0 }));
  const cap = runTotalLamports === undefined ? {}
    : { cumulativeCapLamports: Math.min(runTotalLamports, rules.WALLET_TERMS.cumulativeCapLamports) };
  const draft = { schema: rules.WALLET_PLAN_SCHEMA, wallet: { ...rules.WALLET_TERMS, ...cap, ...wallet, address }, ...shared, steps };
  const text = JSON.stringify(draft, null, 2);
  const { sha256: digest, approved } = loadPlan(undefined, rules, Buffer.from(text + "\n"));
  console.log(text);
  console.error("sha256 " + digest + (approved ? " (approved)" : " (not approved)") + (address === null ? "; unbound draft: it names no wallet and cannot sign" : ""));
  return 0;
}
