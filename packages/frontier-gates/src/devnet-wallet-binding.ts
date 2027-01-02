import { createHash } from "node:crypto";
import { decodeBase58, isBase58, isOnCurve } from "@bark/solana";

/**
 * The disposable wallet of the M2 devnet rehearsal: its plan format, hard limits and budget rules.
 * Pure: it opens no file, key or network. keys.ts checks the key file and stores the budget records.
 * Amounts are integer lamports. Devnet only; nothing here is cleared for real funds.
 * The owner's procedure and both file formats are in docs/frontier/devnet-signer.md.
 */
export const WALLET_PLAN_SCHEMA = "bark.devnet-e2e-plan.v2";
/**
 * The plan's `wallet` member at the loosest limits allowed. With `address: null` it is a draft that cannot sign.
 * Charlie chose these amounts on 1 Jan 2027: 4 SOL once, a 2 SOL floor, 0.5 SOL per transaction, 1.2 SOL in total.
 */
export const WALLET_TERMS = Object.freeze({
  address: null as string | null, genesisHash: "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG", singleUse: true,
  fundingLamports: 4_000_000_000, transactionCapLamports: 500_000_000, cumulativeCapLamports: 1_200_000_000,
  floorLamports: 2_000_000_000, priorityPlusTipCapLamports: 1_000_000, maxTransactions: 12,
});

export interface WalletLimits {
  readonly funding: bigint; readonly transaction: bigint; readonly cumulative: bigint;
  readonly floor: bigint; readonly priorityPlusTip: bigint; readonly transactions: bigint;
}
export interface WalletPlan { readonly sha256: string; readonly address: string | null; readonly limits: WalletLimits }
/** One transaction's worst case. Proceeds are never an input, so they can never lower it. */
export interface WalletDebit {
  readonly amount: bigint; readonly networkFee: bigint; readonly priorityFee: bigint; readonly tip: bigint; readonly rent: bigint;
}
export interface WalletPosition { readonly balance: bigint; readonly spent: bigint; readonly transactions: bigint }
export type WalletOutcome = "executed" | "landed-failed" | "not-executed";
export interface WalletReservation {
  /** The seal of its stored record: two reservations of one message have different ids. */
  readonly id: string; readonly message: string; readonly signature: string | null; readonly outcome: WalletOutcome | null;
  /** `fees`: all that a failed transaction can take. `lastBlockHeight`: no block above it can hold the message. */
  readonly total: bigint; readonly fees: bigint; readonly lastBlockHeight: number;
}
export interface WalletBudget {
  readonly records: number; readonly seal: string; readonly funding: string | null; readonly reserved: readonly WalletReservation[];
  /** The finalized slot of the last proof. An older read is refused. */
  readonly slot: number;
}
/** One finalized transaction that names the wallet, and its lamports right before and after. `paid`: the wallet is the fee payer. */
export interface WalletTransaction {
  readonly signature: string; readonly slot: number; readonly failed: boolean; readonly paid: boolean; readonly before: bigint; readonly after: bigint;
}
/** One finalized snapshot: the balance at `slot`, and every transaction up to it, the oldest first. */
export interface WalletChain { readonly slot: number; readonly balance: bigint; readonly history: readonly WalletTransaction[] }
export type WalletQuery = Pick<WalletReservation, "message" | "signature"> & { readonly reservation: string; readonly wallet: string };
/** What the trusted reader found for one reservation: first a finalized block height and its slot, the balances last. */
export interface WalletEvidence extends WalletQuery {
  readonly blockHeight: number; readonly slot: number;
  /** The RPC's entry for the signature, searched in all history. Null: it has none. Undefined: this was not read. */
  readonly status?: { readonly slot: number; readonly confirmationStatus: string; readonly err: unknown } | null | undefined;
  readonly statusSlot?: number | undefined;
  readonly chain: WalletChain;
}

export const walletRefusal = (reason: string) => Object.assign(new Error(reason), { name: "DevnetWalletRefused" });
const sha256 = (data: string | Uint8Array) => createHash("sha256").update(data).digest("hex");
const isText = (value: unknown, bytes: number): value is string => typeof value === "string" && value.length <= 88
  && isBase58(value) && decodeBase58(value).length === bytes;
/** A detached copy of the known members, so that each is read once. */
const copyRows = (history: readonly WalletTransaction[]): WalletTransaction[] =>
  Array.from(history, ({ signature, slot, failed, paid, before, after }) => ({ signature, slot, failed, paid, before, after }));
export const isCount = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) >= 0;

/** Reads a v2 plan's exact bytes. It approves nothing: keys.ts compares `sha256` with the owner's approval. */
export function readWalletPlan(bytes: Uint8Array): WalletPlan {
  const file = Buffer.from(bytes); // One private copy, so the digest and the terms describe the same bytes.
  let plan;
  try { plan = JSON.parse(file.toString("utf8")) as { schema?: unknown; wallet?: Record<string, unknown> } | null; }
  catch { throw walletRefusal("The wallet plan is not JSON"); }
  // One text per plan: a repeated key or another number form would show the owner something else than is enforced.
  if (plan?.schema !== WALLET_PLAN_SCHEMA || !file.equals(Buffer.from(JSON.stringify(plan, null, 2) + "\n")))
    throw walletRefusal("The wallet plan is not a canonical " + WALLET_PLAN_SCHEMA + " file");
  const terms = plan.wallet;
  if (terms === null || typeof terms !== "object" || Object.keys(terms).join() !== Object.keys(WALLET_TERMS).join()
      || terms.genesisHash !== WALLET_TERMS.genesisHash || terms.singleUse !== true)
    throw walletRefusal("The wallet plan lacks a term, adds one, or is for another cluster");
  const { address } = terms;
  if (address !== null && !(isText(address, 32) && isOnCurve(decodeBase58(address))))
    throw walletRefusal("The wallet plan holds a malformed wallet address");
  const term = (name: Exclude<keyof typeof WALLET_TERMS, "address" | "genesisHash" | "singleUse">, low: number, high: number) => {
    const value = terms[name];
    if (typeof value !== "number" || !Number.isSafeInteger(value) || value < low || value > high)
      throw walletRefusal("The wallet plan breaks an owner limit: " + name);
    return BigInt(value);
  };
  const { fundingLamports: funding, floorLamports: floor, ...most } = WALLET_TERMS;
  return Object.freeze({ sha256: sha256(file), address, limits: Object.freeze({
    funding: term("fundingLamports", funding, funding), floor: term("floorLamports", floor, funding),
    transaction: term("transactionCapLamports", 1, most.transactionCapLamports),
    cumulative: term("cumulativeCapLamports", 1, most.cumulativeCapLamports),
    priorityPlusTip: term("priorityPlusTipCapLamports", 0, most.priorityPlusTipCapLamports),
    transactions: term("maxTransactions", 1, most.maxTransactions),
  }) });
}

/** The position after one more debit, or a refusal. Every limit is inclusive: one lamport more is refused. */
export function admitDebit(limits: WalletLimits, at: WalletPosition, debit: WalletDebit): WalletPosition {
  const { balance, spent, transactions } = at;
  const { amount, networkFee, priorityFee, tip, rent } = debit;
  if ([balance, spent, transactions, amount, networkFee, priorityFee, tip, rent].some(value => typeof value !== "bigint" || value < 0n)
      || networkFee === 0n) throw walletRefusal("A debit is not in whole lamports, or its network fee is unknown");
  const total = amount + networkFee + priorityFee + tip + rent;
  if (priorityFee + tip > limits.priorityPlusTip) throw walletRefusal("The priority fee plus tip is above the plan's limit");
  if (total > limits.transaction) throw walletRefusal("One transaction would exceed the plan's limit");
  if (transactions >= limits.transactions) throw walletRefusal("The wallet has no transaction left");
  if (spent + total > limits.cumulative) throw walletRefusal("The wallet would exceed its cumulative spending limit");
  if (balance > limits.funding) throw walletRefusal("The balance is above the one funding of 4 SOL");
  if (balance - total < limits.floor) throw walletRefusal("The balance would fall below the plan's floor");
  return { balance: balance - total, spent: spent + total, transactions: transactions + 1n };
}

export const NO_BUDGET: WalletBudget = Object.freeze({ records: 0, seal: "", funding: null, reserved: Object.freeze([]), slot: 0 });
/** Everything ever reserved. Failed, unknown and never-sent transactions keep counting in full. */
export const spentBy = (budget: WalletBudget) => budget.reserved.reduce((sum, row) => sum + row.total, 0n);
/** True while the last reservation has no outcome: Outcome unknown. Don't retry. */
export const isPending = (budget: WalletBudget) => budget.reserved.at(-1)?.outcome === null;

/** The stored form of one record: its JSON line, then a digest that also covers every record before it. */
export function sealRecord(seal: string, record: object): string {
  const line = JSON.stringify(record);
  return line + "\n" + sha256(seal + line) + "\n";
}

/** The second, independent record of a budget: its length and last seal. A budget that differs from it lost something. */
export const latestRecord = (address: string, { records, seal }: WalletBudget) => JSON.stringify({ address, records, seal }) + "\n";

/** Evidence as it is stored: a plain copy of the known members, with lamports as text. */
export function storeProof({ reservation, wallet, message, signature, blockHeight, slot, statusSlot, status, chain }: WalletEvidence): object {
  return JSON.parse(JSON.stringify({ reservation, wallet, message, signature, blockHeight, slot, statusSlot,
    status: status && { slot: status.slot, confirmationStatus: status.confirmationStatus, err: status.err },
    chain: { slot: chain.slot, balance: chain.balance, history: copyRows(chain.history) } }, (_key, value: unknown) => {
    // JSON would turn such a number into null, and null means "absent" here.
    if (typeof value === "number" && !Number.isSafeInteger(value)) throw walletRefusal("The evidence holds a number that is not exact");
    return typeof value === "bigint" ? String(value) : value;
  })) as object;
}
/** The stored form read back. An amount in any other form stays as it is, and the checks below refuse it. */
export function readProof(proof: unknown): WalletEvidence {
  const { chain, ...rest } = proof as WalletEvidence;
  const lamports = (value: unknown) => (typeof value === "string" && /^\d{1,20}$/.test(value) ? BigInt(value) : value) as bigint;
  return { ...rest, chain: { slot: chain.slot, balance: lamports(chain.balance),
    history: chain.history.map(row => ({ ...row, before: lamports(row.before), after: lamports(row.after) })) } };
}

/** Replays one stored record. A changed, missing or reordered record, a step out of turn or an unproven outcome is refused. */
export function addRecord(budget: WalletBudget, plan: WalletPlan, text: string): WalletBudget {
  const corrupt = () => walletRefusal("The wallet budget is missing, corrupt or out of order; nothing may be signed");
  let record: Record<string, unknown>;
  try { record = JSON.parse(text.split("\n", 1)[0]!) as Record<string, unknown>; } catch { throw corrupt(); }
  if (record === null || sealRecord(budget.seal, record) !== text) throw corrupt();
  const { kind, signature, outcome, message, lastBlockHeight } = record;
  const last = budget.reserved.at(-1), open = isPending(budget);
  const amend = (change: Partial<WalletReservation>) => [...budget.reserved.slice(0, -1), { ...last!, ...change }];
  let { funding, reserved, slot } = budget;
  if (kind === "opened" && budget.records === 0 && record.address === plan.address) {
    if (record.plan !== plan.sha256) throw walletRefusal("Another plan already used this wallet; a disposable wallet has only one plan");
  } else if (kind === "funded" && budget.records === 1 && isText(signature, 64)) funding = signature;
  else if (kind === "reserved" && funding !== null && !open && typeof message === "string" && /^[0-9a-f]{64}$/.test(message)
      && isCount(lastBlockHeight)) {
    const costs = ["networkFee", "priorityFee", "amount", "tip", "rent"].map(name => record[name]);
    if (!costs.every(cost => typeof cost === "string" && /^\d{1,20}$/.test(cost))) throw corrupt();
    const sum = (list: unknown[]) => list.reduce<bigint>((all, cost) => all + BigInt(cost as string), 0n);
    reserved = [...reserved, { id: text.slice(-65, -1), message, total: sum(costs), fees: sum(costs.slice(0, 2)), lastBlockHeight,
      signature: null, outcome: null }];
  } else if (kind === "signed" && open && last!.signature === null && isText(signature, 64)
      && !reserved.some(row => row.signature === signature)) reserved = amend({ signature });
  else if (kind === "settled" && open) {
    try {
      const evidence = readProof(record.proof), proven = proveOutcome(plan, budget, evidence);
      if (outcome !== proven) throw corrupt();
      reserved = amend({ outcome: proven });
      slot = evidence.chain.slot;
    } catch { throw corrupt(); }
  } else throw corrupt();
  return { records: budget.records + 1, seal: text.slice(-65, -1), funding, reserved, slot };
}

/**
 * Checks one finalized snapshot against the budget. Returns its balance and the funding transaction (null before that lands).
 * Net changes alone prove nothing: each transaction must start from the balance that the one before it left, the first from zero.
 */
export function checkChain(limits: WalletLimits, budget: WalletBudget, chain: WalletChain) {
  const { slot, balance } = chain;
  const history = copyRows(chain.history);
  const isLamports = (value: unknown) => typeof value === "bigint" && value >= 0n;
  const coherent = isCount(slot) && isLamports(balance) && history.every((row, at) => {
    const last = history[at - 1];
    return isText(row.signature, 64) && !history.slice(0, at).some(one => one.signature === row.signature)
      && isCount(row.slot) && row.slot >= (last?.slot ?? 0) && row.slot <= slot
      && typeof row.failed === "boolean" && typeof row.paid === "boolean"
      && isLamports(row.before) && isLamports(row.after) && row.before === (last?.after ?? 0n);
  }) && balance === (history.at(-1)?.after ?? 0n);
  if (!coherent) throw walletRefusal("The finalized history is incomplete or disagrees with the balance");
  if (slot < budget.slot) throw walletRefusal("The finalized history is older than the last proven outcome");
  if (history.some(row => row.after > limits.funding)) throw walletRefusal("The balance is, or once was, above the one funding of 4 SOL");
  if (budget.records === 0 && history.length > 0)
    throw walletRefusal("The wallet has finalized history but no budget: it is not fresh, or its budget is missing");
  const [first, ...later] = history;
  if (first === undefined && budget.funding === null) return { slot, balance, funding: null };
  // Anyone can name the wallet in a transaction. Only one that it pays for or that moves its lamports must be recorded.
  if (first === undefined || first.after !== limits.funding || first.paid || first.failed || first.signature !== (budget.funding ?? first.signature)
      || later.some(row => (row.paid || row.before !== row.after) && !budget.reserved.some(known => known.signature === row.signature)))
    throw walletRefusal("The wallet needs exactly one funding of 4 SOL: a top-up, another amount and unrecorded spending are all refused");
  for (const { signature, outcome, total, fees } of budget.reserved) {
    const row = later.find(one => one.signature === signature);
    if (outcome !== null && outcome !== (row === undefined ? "not-executed" : row.failed ? "landed-failed" : "executed"))
      throw walletRefusal("A recorded outcome and the finalized history disagree");
    if (row === undefined) continue;
    const taken = row.before - row.after;
    if (!row.paid || taken > (row.failed ? fees : total) || row.failed && taken <= 0n)
      throw walletRefusal("A transaction took more than its reservation, or its balances contradict its status");
  }
  return { slot, balance, funding: first.signature };
}

/**
 * The one way an outcome is decided: from finalized evidence about exactly the open reservation. Anything less keeps it open.
 * "not-executed" needs a finalized block height above the message's limit, no status for its signature, and balances that agree.
 * A reservation without a stored signature has no status to read. checkChain then refuses any payment that is not recorded.
 */
export function proveOutcome(plan: WalletPlan, budget: WalletBudget, evidence: WalletEvidence): WalletOutcome {
  const unknown = (reason: string) => walletRefusal("Outcome unknown. Don't retry. " + reason);
  const { reservation, wallet, message, signature, blockHeight, slot, status, statusSlot, chain } = evidence;
  const open = budget.reserved.at(-1);
  if (open === undefined || !isPending(budget) || reservation !== open.id || wallet !== plan.address || message !== open.message
      || signature !== open.signature) throw unknown("The evidence is not about the open reservation");
  try { checkChain(plan.limits, budget, chain); } catch (error) { throw unknown((error as Error).message); }
  // Each read must be at least as new as the height. Otherwise the transaction could have landed between the two.
  if (!isCount(blockHeight) || !isCount(slot) || chain.slot < slot) throw unknown("The block height is missing, or newer than the balances");
  const row = chain.history.find(one => one.signature === signature);
  if (signature !== null) {
    if (status === undefined || !isCount(statusSlot) || statusSlot < slot) throw unknown("The status of its signature was not read");
    if (status !== null && (status.confirmationStatus !== "finalized" || status.err === undefined))
      throw unknown("Its status is not finalized, or it does not say whether it failed");
    if (status === null ? row !== undefined : row === undefined || row.slot !== status.slot || row.failed !== (status.err !== null))
      throw unknown("Its status and the finalized balances disagree");
    if (status !== null) return status.err === null ? "executed" : "landed-failed";
  }
  if (blockHeight <= open.lastBlockHeight) throw unknown("The transaction can still land");
  return "not-executed";
}
