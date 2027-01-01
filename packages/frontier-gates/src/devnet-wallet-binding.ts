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
  readonly message: string; readonly total: bigint; readonly signature: string | null; readonly outcome: WalletOutcome | null;
}
export interface WalletBudget {
  readonly records: number; readonly seal: string; readonly funding: string | null; readonly reserved: readonly WalletReservation[];
}
/** Finalized facts: the balance, and the wallet's lamport change in each transaction naming it. */
export interface WalletChain {
  readonly balance: bigint; readonly history: readonly { readonly signature: string; readonly change: bigint }[];
}

export const walletRefusal = (reason: string) => Object.assign(new Error(reason), { name: "DevnetWalletRefused" });
const sha256 = (data: string | Uint8Array) => createHash("sha256").update(data).digest("hex");
const isText = (value: unknown, bytes: number): value is string => typeof value === "string" && value.length <= 88
  && isBase58(value) && decodeBase58(value).length === bytes;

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

export const NO_BUDGET: WalletBudget = Object.freeze({ records: 0, seal: "", funding: null, reserved: Object.freeze([]) });
/** Everything ever reserved. Failed, unknown and never-sent transactions keep counting in full. */
export const spentBy = (budget: WalletBudget) => budget.reserved.reduce((sum, row) => sum + row.total, 0n);
/** True while the last reservation has no outcome: Outcome unknown. Don't retry. */
export const isPending = (budget: WalletBudget) => budget.reserved.at(-1)?.outcome === null;

/** The stored form of one record: its JSON line, then a digest that also covers every record before it. */
export function sealRecord(seal: string, record: object): string {
  const line = JSON.stringify(record);
  return line + "\n" + sha256(seal + line) + "\n";
}

/** Replays one stored record. A changed, missing or reordered record, or a step out of turn, is refused. */
export function addRecord(budget: WalletBudget, address: string, plan: string, text: string): WalletBudget {
  const corrupt = () => walletRefusal("The wallet budget is missing, corrupt or out of order; nothing may be signed");
  let record: Record<string, unknown>;
  try { record = JSON.parse(text.split("\n", 1)[0]!) as Record<string, unknown>; } catch { throw corrupt(); }
  if (record === null || sealRecord(budget.seal, record) !== text) throw corrupt();
  const { kind, signature, outcome, message } = record;
  const last = budget.reserved.at(-1), open = isPending(budget);
  const amend = (change: Partial<WalletReservation>) => [...budget.reserved.slice(0, -1), { ...last!, ...change }];
  let { funding, reserved } = budget;
  if (kind === "opened" && budget.records === 0 && record.address === address) {
    if (record.plan !== plan) throw walletRefusal("Another plan already used this wallet; a disposable wallet has only one plan");
  } else if (kind === "funded" && budget.records === 1 && isText(signature, 64)) funding = signature;
  else if (kind === "reserved" && funding !== null && !open && typeof message === "string" && /^[0-9a-f]{64}$/.test(message)) {
    const costs = ["amount", "networkFee", "priorityFee", "tip", "rent"].map(name => record[name]);
    if (!costs.every(cost => typeof cost === "string" && /^\d{1,20}$/.test(cost))) throw corrupt();
    reserved = [...reserved, { message, total: costs.reduce<bigint>((sum, cost) => sum + BigInt(cost as string), 0n), signature: null, outcome: null }];
  } else if (kind === "signed" && open && last!.signature === null && isText(signature, 64)) reserved = amend({ signature });
  else if (kind === "settled" && open && (outcome === "not-executed"
      || last!.signature !== null && (outcome === "executed" || outcome === "landed-failed"))) reserved = amend({ outcome });
  else throw corrupt();
  return { records: budget.records + 1, seal: text.slice(-65, -1), funding, reserved };
}

/** Checks finalized facts against the budget. Returns the one funding transaction, or null before it lands. */
export function checkChain(limits: WalletLimits, budget: WalletBudget, chain: WalletChain): { balance: bigint; funding: string | null } {
  const { balance } = chain;
  const history = Array.from(chain.history, ({ signature, change }) => ({ signature, change }));
  // The wallet started at zero, so a complete history adds up to the balance. A gap or an older read does not.
  if (typeof balance !== "bigint" || !history.every(row => isText(row.signature, 64) && typeof row.change === "bigint")
      || history.reduce((sum, row) => sum + row.change, 0n) !== balance)
    throw walletRefusal("The finalized history is incomplete or disagrees with the balance");
  if (balance > limits.funding) throw walletRefusal("The balance is above the one funding of 4 SOL");
  if (budget.records === 0 && history.length > 0)
    throw walletRefusal("The wallet has finalized history but no budget: it is not fresh, or its budget is missing");
  const outside = history.filter(row => row.change !== 0n && !budget.reserved.some(known => known.signature === row.signature));
  if (outside.length === 0 && budget.funding === null) return { balance, funding: null };
  const funding = outside[0]?.signature;
  if (outside.length !== 1 || outside[0]!.change !== limits.funding || funding !== (budget.funding ?? funding))
    throw walletRefusal("The wallet needs exactly one funding of 4 SOL: a top-up, another amount and unrecorded spending are all refused");
  for (const { signature, outcome, total } of budget.reserved) {
    const landed = history.find(row => row.signature === signature);
    if (outcome !== null && (outcome === "not-executed") === (landed !== undefined))
      throw walletRefusal("A recorded outcome and the finalized history disagree");
    if (landed && landed.change < -total) throw walletRefusal("A transaction took more than its reservation");
  }
  return { balance, funding: funding! };
}
