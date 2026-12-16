import type { LaunchRecord } from "./dev.js";

/**
 * Developer and creator wallet flow since launch.
 *
 * dev.ts reads a creator's launch history; this module follows what the
 * creator wallet, and the wallets a caller attributes to it, did after one
 * launch. The input is observed transfers: any balance movement between two
 * addresses, swap legs with the curve or pool included. The output is exact
 * bigint sums per wallet and for the whole set, a sparse time series aligned
 * to the launch, and every outflow with the recipient-age evidence behind its
 * class.
 *
 * Nothing here is a verdict. A wallet whose transfers were not fully observed
 * gets no net flow, only the sums of what was seen. A recipient whose age was
 * not looked up is "unknown", never "older". An attribution is the caller's
 * claim, not proof that one person controls the wallets. Network fees and rent
 * are not transfers and are not modelled; wrapped SOL is a token of another mint.
 */

export type FlowAsset = "token" | "sol";

export interface DevFlowTransfer {
  /**
   * Stable occurrence identity from the evidence producer (for example the
   * signature plus the instruction position). A replay must reuse it; two
   * distinct movements must not share it.
   */
  occurrenceId: string;
  asset: FlowAsset;
  /** Token mint for token transfers; absent for native SOL. */
  mint?: string;
  from: string;
  to: string;
  /** Base units of the mint, or lamports. Null when the movement is observed but its amount is not. */
  amount: bigint | null;
  /** Unix milliseconds, the unit of LaunchRecord.createdAt. */
  blockTimeMs: number;
  slot?: number;
}

/** How completely the input covers one tracked wallet's transfers inside the window. */
export type DevWalletCoverage =
  | { state: "complete" }
  | { state: "partial"; reason: string }
  | { state: "unknown" }
  | { state: "unavailable"; reason: string };

export interface DevWallet {
  wallet: string;
  role: "creator" | "linked";
  /** Why the wallet is followed, for example "launch creator" or "funded by creator". */
  attribution: string;
  coverage: DevWalletCoverage;
}

/**
 * First-activity evidence for an outflow recipient, for example from a
 * signature walk (origin.ts). reachedEnd says the walk proved nothing older
 * exists; without it the earliest seen activity only bounds the first one.
 */
export type RecipientAge =
  | { state: "observed"; earliestActivityMs: number; reachedEnd: boolean }
  | { state: "unknown" }
  | { state: "unavailable"; reason: string };

export interface RecipientAgeObservation {
  wallet: string;
  age: RecipientAge;
}

export interface DevFlowInput {
  launch: Pick<LaunchRecord, "mint" | "createdAt">;
  /** Inclusive end of the window, unix ms. The window starts at launch.createdAt. */
  throughMs: number;
  /** Exactly one creator plus any linked wallets. */
  wallets: DevWallet[];
  transfers: DevFlowTransfer[];
  /** A recipient without an observation is unknown. */
  recipients?: RecipientAgeObservation[];
}

export interface DevFlowOptions {
  /** Series bucket width, aligned to the launch time. Default one hour. */
  intervalMs?: number;
  /** A recipient first active at most this long before the transfer is fresh. Default 24 hours. */
  freshWindowMs?: number;
  /** Amounts at or below these are dust. Default 0n each: only zero-amount transfers. */
  dust?: { token?: bigint; sol?: bigint };
  /** Curve, pool, burn and venue accounts: outflows to them are trades or burns, not wallet transfers. */
  infrastructure?: string[];
}

export type RecipientClass = "infrastructure" | "dust" | "fresh" | "older" | "unknown" | "unavailable" | "conflicting";

export type NetStatus = "observed" | "partial" | "unknown" | "unavailable";

export interface FlowAmounts {
  token: bigint;
  sol: bigint;
}

export interface FlowSums extends FlowAmounts {
  transfers: number;
  /** Transfers whose amount is not established; they are left out of token and sol. */
  amountMissing: number;
}

export interface DevWalletFlow {
  wallet: string;
  role: "creator" | "linked";
  attribution: string;
  coverage: DevWalletCoverage;
  /** Observed movements into the wallet, including from other tracked wallets. */
  inflow: FlowSums;
  outflow: FlowSums;
  /** inflow minus outflow since launch; null unless netStatus is observed. */
  net: FlowAmounts | null;
  netStatus: NetStatus;
  reasons: string[];
  /** Occurrence ids behind the sums, in chronological order. */
  transfers: string[];
}

export interface DevOutflow {
  occurrenceId: string;
  from: string;
  to: string;
  asset: FlowAsset;
  amount: bigint | null;
  blockTimeMs: number;
  slot: number | null;
  recipient: RecipientClass;
  /** The supplied age evidence for the recipient, or unknown when none was supplied. */
  recipientAge: RecipientAge;
}

export interface DevFlowPoint {
  startMs: number;
  /** Exclusive; the last bucket ends one millisecond after throughMs. */
  endMs: number;
  inflow: FlowAmounts;
  outflow: FlowAmounts;
  /** Part of outflow sent to fresh recipients. */
  freshOutflow: FlowAmounts;
  /** Moves between tracked wallets; they cancel in the set-level net. */
  internal: FlowAmounts;
  /** External transfers in this bucket without an established amount. */
  amountMissing: number;
  /** Set-level net from launch through endMs; null when not established. */
  cumulativeNet: FlowAmounts | null;
  transfers: string[];
}

export interface DevFlowSet {
  /** From outside the set into a tracked wallet. */
  inflow: FlowSums;
  /** From a tracked wallet to outside the set. */
  outflow: FlowSums;
  internal: FlowSums;
  net: FlowAmounts | null;
  netStatus: NetStatus;
  reasons: string[];
}

export interface DevFlowReport {
  mint: string;
  window: { fromMs: number; throughMs: number };
  method: { intervalMs: number; freshWindowMs: number; dust: FlowAmounts };
  /** The creator first, then linked wallets by address. */
  wallets: DevWalletFlow[];
  combined: DevFlowSet;
  /** Every external outflow, chronological, with the class of its recipient. */
  outflows: DevOutflow[];
  /** External outflows partitioned by recipient class. */
  byRecipient: Record<RecipientClass, FlowSums>;
  /** Distinct recipients of non-dust outflows classed fresh. */
  freshRecipients: string[];
  /** Only buckets that hold at least one counted transfer. */
  series: DevFlowPoint[];
  excluded: { self: number; outsideWindow: number; otherMint: number; unrelated: number; duplicates: number };
}

export class DevFlowError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DevFlowError";
  }
}

const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;

interface CheckedTransfer {
  occurrenceId: string;
  asset: FlowAsset;
  mint: string | null;
  from: string;
  to: string;
  amount: bigint | null;
  blockTimeMs: number;
  slot: number | null;
}

interface WalletTally {
  wallet: string;
  role: "creator" | "linked";
  attribution: string;
  coverage: DevWalletCoverage;
  inflow: FlowSums;
  outflow: FlowSums;
  transfers: string[];
}

function requireText(value: unknown, what: string): string {
  if (typeof value !== "string" || value.trim() === "") throw new DevFlowError(what + " must be a nonempty string");
  return value;
}

function requireTime(value: unknown, what: string): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) {
    throw new DevFlowError(what + " must be a nonnegative safe integer");
  }
  return value;
}

function requireUnits(value: unknown, what: string): bigint {
  if (typeof value !== "bigint" || value < 0n) throw new DevFlowError(what + " must be nonnegative bigint units");
  return value;
}

function checkCoverage(value: unknown): DevWalletCoverage {
  const coverage = value as { state?: unknown; reason?: unknown } | null | undefined;
  if (typeof coverage !== "object" || coverage === null) throw new DevFlowError("wallet coverage is required");
  if (coverage.state === "complete") return { state: "complete" };
  if (coverage.state === "unknown") return { state: "unknown" };
  if (coverage.state === "partial") return { state: "partial", reason: requireText(coverage.reason, "coverage reason") };
  if (coverage.state === "unavailable") {
    return { state: "unavailable", reason: requireText(coverage.reason, "coverage reason") };
  }
  throw new DevFlowError("invalid wallet coverage state");
}

function checkAge(value: unknown): RecipientAge {
  const age = value as { state?: unknown; earliestActivityMs?: unknown; reachedEnd?: unknown; reason?: unknown } | null;
  if (typeof age !== "object" || age === null) throw new DevFlowError("recipient age is required");
  if (age.state === "unknown") return { state: "unknown" };
  if (age.state === "unavailable") return { state: "unavailable", reason: requireText(age.reason, "age reason") };
  if (age.state === "observed") {
    if (typeof age.reachedEnd !== "boolean") throw new DevFlowError("recipient age reachedEnd must be boolean");
    return {
      state: "observed",
      earliestActivityMs: requireTime(age.earliestActivityMs, "earliestActivityMs"),
      reachedEnd: age.reachedEnd,
    };
  }
  throw new DevFlowError("invalid recipient age state");
}

function copyAge(age: RecipientAge): RecipientAge {
  return age.state === "observed" ? { ...age } : age.state === "unavailable" ? { ...age } : { state: "unknown" };
}

function checkTransfer(value: unknown): CheckedTransfer {
  const transfer = value as Partial<Record<keyof DevFlowTransfer, unknown>> | null;
  if (typeof transfer !== "object" || transfer === null) throw new DevFlowError("transfer must be an object");
  const occurrenceId = requireText(transfer.occurrenceId, "transfer occurrenceId");
  if (transfer.asset !== "token" && transfer.asset !== "sol") throw new DevFlowError("transfer asset must be token or sol");
  let mint: string | null = null;
  if (transfer.asset === "token") mint = requireText(transfer.mint, "token transfer mint");
  else if (transfer.mint !== undefined) throw new DevFlowError("a SOL transfer carries no mint");
  const amount = transfer.amount === null ? null : requireUnits(transfer.amount, "transfer amount");
  return {
    occurrenceId,
    asset: transfer.asset,
    mint,
    from: requireText(transfer.from, "transfer from"),
    to: requireText(transfer.to, "transfer to"),
    amount,
    blockTimeMs: requireTime(transfer.blockTimeMs, "transfer blockTimeMs"),
    slot: transfer.slot === undefined ? null : requireTime(transfer.slot, "transfer slot"),
  };
}

function sameTransfer(a: CheckedTransfer, b: CheckedTransfer): boolean {
  return a.asset === b.asset && a.mint === b.mint && a.from === b.from && a.to === b.to && a.amount === b.amount
    && a.blockTimeMs === b.blockTimeMs && a.slot === b.slot;
}

function chronological(a: CheckedTransfer, b: CheckedTransfer): number {
  if (a.blockTimeMs !== b.blockTimeMs) return a.blockTimeMs - b.blockTimeMs;
  if (a.slot !== b.slot) return a.slot === null ? 1 : b.slot === null ? -1 : a.slot - b.slot;
  return a.occurrenceId < b.occurrenceId ? -1 : a.occurrenceId > b.occurrenceId ? 1 : 0;
}

function sums(): FlowSums {
  return { token: 0n, sol: 0n, transfers: 0, amountMissing: 0 };
}

function amounts(): FlowAmounts {
  return { token: 0n, sol: 0n };
}

function count(target: FlowSums, transfer: CheckedTransfer): void {
  target.transfers += 1;
  if (transfer.amount === null) target.amountMissing += 1;
  else target[transfer.asset] += transfer.amount;
}

function addAmount(target: FlowAmounts, transfer: CheckedTransfer): void {
  if (transfer.amount !== null) target[transfer.asset] += transfer.amount;
}

/**
 * Classes a recipient by its first activity relative to one transfer.
 *
 * A history that reached its start is exact. An incomplete walk only bounds
 * the first activity from above, so it can show a wallet is older than the
 * window but never that it is fresh. A complete history that starts after a
 * transfer the wallet received contradicts that transfer.
 */
export function classifyRecipient(
  age: RecipientAge,
  transferMs: number,
  freshWindowMs: number,
): "fresh" | "older" | "unknown" | "unavailable" | "conflicting" {
  if (age.state === "unknown") return "unknown";
  if (age.state === "unavailable") return "unavailable";
  const lead = transferMs - age.earliestActivityMs;
  if (age.reachedEnd) {
    if (lead < 0) return "conflicting";
    return lead <= freshWindowMs ? "fresh" : "older";
  }
  return lead > freshWindowMs ? "older" : "unknown";
}

function walletFlow(tally: WalletTally): DevWalletFlow {
  const reasons: string[] = [];
  let netStatus: NetStatus;
  const coverage = tally.coverage;
  if (coverage.state === "complete") {
    netStatus = "observed";
  } else if (coverage.state === "unknown") {
    netStatus = "unknown";
    reasons.push("transfer coverage unknown");
  } else {
    netStatus = coverage.state;
    reasons.push("transfer coverage " + coverage.state + ": " + coverage.reason);
  }
  const missing = tally.inflow.amountMissing + tally.outflow.amountMissing;
  if (missing > 0) {
    reasons.push(missing + " transfers without an established amount");
    if (netStatus === "observed") netStatus = "partial";
  }
  return {
    wallet: tally.wallet,
    role: tally.role,
    attribution: tally.attribution,
    coverage: tally.coverage,
    inflow: tally.inflow,
    outflow: tally.outflow,
    net: netStatus === "observed"
      ? { token: tally.inflow.token - tally.outflow.token, sol: tally.inflow.sol - tally.outflow.sol }
      : null,
    netStatus,
    reasons,
    transfers: tally.transfers,
  };
}

/** The set-level status: a source failure outranks an unasked source, which outranks partial coverage. */
function setStatus(tallies: readonly WalletTally[], externalMissing: number): { netStatus: NetStatus; reasons: string[] } {
  const reasons: string[] = [];
  let unavailable = false;
  let unknown = false;
  let partial = false;
  for (const tally of tallies) {
    const state = tally.coverage.state;
    if (state === "complete") continue;
    reasons.push(tally.wallet + ": transfer coverage " + state);
    unavailable ||= state === "unavailable";
    unknown ||= state === "unknown";
    partial ||= state === "partial";
  }
  if (externalMissing > 0) reasons.push(externalMissing + " external transfers without an established amount");
  const netStatus = unavailable ? "unavailable" : unknown ? "unknown" : partial || externalMissing > 0 ? "partial" : "observed";
  return { netStatus, reasons };
}

/**
 * Net token and SOL flow of a creator's wallets since one launch.
 *
 * Token transfers of other mints, transfers outside [launch, throughMs] and
 * transfers that touch no tracked wallet are counted as excluded, never
 * folded in. Self-transfers move nothing. A replayed occurrence is counted
 * once; an occurrence id reused for a different movement is refused.
 * Invalid supplied evidence throws rather than being scored as unknown.
 */
export function analyseDevFlow(input: DevFlowInput, options: DevFlowOptions = {}): DevFlowReport {
  const mint = requireText(input?.launch?.mint, "launch mint");
  const fromMs = requireTime(input.launch.createdAt, "launch createdAt");
  const throughMs = requireTime(input.throughMs, "throughMs");
  if (throughMs < fromMs) throw new DevFlowError("throughMs is before the launch");
  const intervalMs = requireTime(options.intervalMs ?? HOUR_MS, "intervalMs");
  if (intervalMs === 0) throw new DevFlowError("intervalMs must be positive");
  const freshWindowMs = requireTime(options.freshWindowMs ?? DAY_MS, "freshWindowMs");
  const dust: FlowAmounts = {
    token: requireUnits(options.dust?.token ?? 0n, "token dust threshold"),
    sol: requireUnits(options.dust?.sol ?? 0n, "SOL dust threshold"),
  };

  if (!Array.isArray(input.wallets) || input.wallets.length === 0) {
    throw new DevFlowError("at least one tracked wallet is required");
  }
  const tracked: Record<string, WalletTally | undefined> = Object.create(null);
  const tallies: WalletTally[] = [];
  for (const entry of input.wallets) {
    const wallet = requireText(entry?.wallet, "tracked wallet");
    if (tracked[wallet] !== undefined) throw new DevFlowError("duplicate tracked wallet");
    if (entry.role !== "creator" && entry.role !== "linked") throw new DevFlowError("wallet role must be creator or linked");
    const tally: WalletTally = {
      wallet,
      role: entry.role,
      attribution: requireText(entry.attribution, "wallet attribution"),
      coverage: checkCoverage(entry.coverage),
      inflow: sums(),
      outflow: sums(),
      transfers: [],
    };
    tracked[wallet] = tally;
    tallies.push(tally);
  }
  if (tallies.filter(tally => tally.role === "creator").length !== 1) {
    throw new DevFlowError("exactly one creator wallet is required");
  }

  const infrastructure: Record<string, true | undefined> = Object.create(null);
  for (const address of options.infrastructure ?? []) {
    const text = requireText(address, "infrastructure address");
    if (tracked[text] !== undefined) throw new DevFlowError("a tracked wallet cannot be infrastructure");
    infrastructure[text] = true;
  }

  const ages: Record<string, RecipientAge | undefined> = Object.create(null);
  for (const observation of input.recipients ?? []) {
    const wallet = requireText(observation?.wallet, "recipient wallet");
    if (ages[wallet] !== undefined) throw new DevFlowError("duplicate recipient age observation");
    ages[wallet] = checkAge(observation.age);
  }

  if (!Array.isArray(input.transfers)) throw new DevFlowError("transfers must be an array");
  const firstSeen: Record<string, CheckedTransfer | undefined> = Object.create(null);
  const accepted: CheckedTransfer[] = [];
  let duplicates = 0;
  for (const raw of input.transfers) {
    const transfer = checkTransfer(raw);
    const known = firstSeen[transfer.occurrenceId];
    if (known !== undefined) {
      if (!sameTransfer(known, transfer)) throw new DevFlowError("conflicting transfer occurrence");
      duplicates += 1;
      continue;
    }
    firstSeen[transfer.occurrenceId] = transfer;
    accepted.push(transfer);
  }
  accepted.sort(chronological);

  const excluded = { self: 0, outsideWindow: 0, otherMint: 0, unrelated: 0, duplicates };
  const inflow = sums();
  const outflow = sums();
  const internal = sums();
  const byRecipient: Record<RecipientClass, FlowSums> = {
    infrastructure: sums(), dust: sums(), fresh: sums(), older: sums(),
    unknown: sums(), unavailable: sums(), conflicting: sums(),
  };
  const outflows: DevOutflow[] = [];
  const series: DevFlowPoint[] = [];
  const freshWallets: string[] = [];

  const pointAt = (blockTimeMs: number): DevFlowPoint => {
    const startMs = blockTimeMs - ((blockTimeMs - fromMs) % intervalMs);
    const last = series[series.length - 1];
    if (last !== undefined && last.startMs === startMs) return last;
    const point: DevFlowPoint = {
      startMs,
      endMs: throughMs + 1 - startMs <= intervalMs ? throughMs + 1 : startMs + intervalMs,
      inflow: amounts(), outflow: amounts(), freshOutflow: amounts(), internal: amounts(),
      amountMissing: 0, cumulativeNet: null, transfers: [],
    };
    series.push(point);
    return point;
  };

  for (const transfer of accepted) {
    if (transfer.asset === "token" && transfer.mint !== mint) {
      excluded.otherMint += 1;
      continue;
    }
    if (transfer.blockTimeMs < fromMs || transfer.blockTimeMs > throughMs) {
      excluded.outsideWindow += 1;
      continue;
    }
    const sender = tracked[transfer.from];
    const receiver = tracked[transfer.to];
    if (sender === undefined && receiver === undefined) {
      excluded.unrelated += 1;
      continue;
    }
    if (transfer.from === transfer.to) {
      excluded.self += 1;
      continue;
    }
    const point = pointAt(transfer.blockTimeMs);
    point.transfers.push(transfer.occurrenceId);
    for (const [tally, side] of [[sender, "outflow"], [receiver, "inflow"]] as const) {
      if (tally === undefined) continue;
      count(tally[side], transfer);
      tally.transfers.push(transfer.occurrenceId);
    }
    if (sender !== undefined && receiver !== undefined) {
      count(internal, transfer);
      addAmount(point.internal, transfer);
      continue;
    }
    if (transfer.amount === null) point.amountMissing += 1;
    if (receiver !== undefined) {
      count(inflow, transfer);
      addAmount(point.inflow, transfer);
      continue;
    }
    count(outflow, transfer);
    addAmount(point.outflow, transfer);
    const age = ages[transfer.to] ?? { state: "unknown" };
    const recipient: RecipientClass = infrastructure[transfer.to] === true ? "infrastructure"
      : transfer.amount !== null && transfer.amount <= dust[transfer.asset] ? "dust"
        : classifyRecipient(age, transfer.blockTimeMs, freshWindowMs);
    count(byRecipient[recipient], transfer);
    if (recipient === "fresh") {
      addAmount(point.freshOutflow, transfer);
      freshWallets.push(transfer.to);
    }
    outflows.push({
      occurrenceId: transfer.occurrenceId,
      from: transfer.from,
      to: transfer.to,
      asset: transfer.asset,
      amount: transfer.amount,
      blockTimeMs: transfer.blockTimeMs,
      slot: transfer.slot,
      recipient,
      recipientAge: copyAge(age),
    });
  }

  const status = setStatus(tallies, inflow.amountMissing + outflow.amountMissing);
  let running: FlowAmounts | null = tallies.every(tally => tally.coverage.state === "complete") ? amounts() : null;
  for (const point of series) {
    running = running === null || point.amountMissing > 0 ? null : {
      token: running.token + point.inflow.token - point.outflow.token,
      sol: running.sol + point.inflow.sol - point.outflow.sol,
    };
    point.cumulativeNet = running === null ? null : { ...running };
  }

  freshWallets.sort();
  const wallets = tallies
    .slice()
    .sort((a, b) => a.role !== b.role ? (a.role === "creator" ? -1 : 1) : a.wallet < b.wallet ? -1 : a.wallet > b.wallet ? 1 : 0)
    .map(walletFlow);

  return {
    mint,
    window: { fromMs, throughMs },
    method: { intervalMs, freshWindowMs, dust },
    wallets,
    combined: {
      inflow,
      outflow,
      internal,
      net: status.netStatus === "observed" ? { token: inflow.token - outflow.token, sol: inflow.sol - outflow.sol } : null,
      netStatus: status.netStatus,
      reasons: status.reasons,
    },
    outflows,
    byRecipient,
    freshRecipients: freshWallets.filter((wallet, position) => position === 0 || wallet !== freshWallets[position - 1]),
    series,
    excluded,
  };
}
