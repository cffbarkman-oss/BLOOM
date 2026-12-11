import { assertSafeLamports, type RpcTransaction } from "@bark/solana";
import { parsePumpTransaction, type PumpTrade } from "./parse.js";
import { PUMP_PROGRAM_ID, PUMP_ROUTER_PROGRAM_ID } from "./programs.js";

/**
 * Settlement reconciliation from native balance deltas.
 *
 * Events describe intent; balances describe what actually moved. The two do
 * not have to agree - fee sharing, cashback and buybacks route value to
 * accounts the event never names. Balance deltas describe the whole
 * transaction, not necessarily an individual trade.
 */

export interface NativeFlow {
  address: string;
  /** Signed change in lamports across the transaction. */
  delta: bigint;
}

/**
 * Every account in the transaction, in balance-array order.
 *
 * Versioned transactions resolve most accounts through address lookup tables,
 * so message.accountKeys holds only the static prefix. The balance arrays cover
 * static keys, then loaded writable, then loaded readonly - in that order.
 * Indexing balances against message.accountKeys alone silently attributes one
 * account's lamports to another.
 */
export function accountKeyList(transaction: RpcTransaction): string[] {
  const keys = transaction.transaction.message.accountKeys.map((key) => key.pubkey);
  const loaded = transaction.meta?.loadedAddresses;
  if (loaded === undefined) {
    return keys;
  }
  return [...keys, ...(loaded.writable ?? []), ...(loaded.readonly ?? [])];
}

/** Native lamport deltas for every account touched by the transaction. */
export function nativeFlows(transaction: RpcTransaction): NativeFlow[] {
  const meta = transaction.meta;
  if (meta === null) {
    return [];
  }
  const keys = accountKeyList(transaction);
  const flows: NativeFlow[] = [];
  for (let i = 0; i < keys.length; i += 1) {
    const before = meta.preBalances[i];
    const after = meta.postBalances[i];
    if (before === undefined || after === undefined) {
      continue;
    }
    assertSafeLamports(before, "meta.preBalances");
    assertSafeLamports(after, "meta.postBalances");
    const delta = BigInt(after) - BigInt(before);
    if (delta !== 0n) {
      flows.push({ address: keys[i] as string, delta });
    }
  }
  return flows.sort((a, b) => (a.delta === b.delta ? 0 : a.delta > b.delta ? -1 : 1));
}

export interface TradeSettlement {
  signature: string;
  /** Quote the trade moved (in quote base units), as stated by the event. */
  grossQuote: bigint;
  /** Native balance change across the transaction, or zero if unavailable. */
  userDelta: bigint;
  /** Native cost residual for a single trade, or null when not individually reconciled. */
  totalCosts: bigint | null;
  /** Accounts that gained lamports across the transaction, excluding the user. */
  credits: NativeFlow[];
  /** Network fee paid by the fee payer. */
  networkFee: bigint | null;
}

/**
 * Estimates one native-quote trade's costs against transaction balance deltas.
 *
 * A buy spends grossQuote plus costs; a sell receives grossQuote minus costs.
 * The residual includes rent, fees and other net balance changes. Do not
 * assign the transaction's whole balance delta to a trade when the available
 * context indicates other activity.
 */
export function reconcileTrade(
  trade: PumpTrade,
  transaction: RpcTransaction,
  parsed = parsePumpTransaction(transaction),
): TradeSettlement {
  const flows = nativeFlows(transaction);
  const user = trade.user.toBase58();
  const userFlow = flows.find((flow) => flow.address === user);
  const userDelta = userFlow === undefined ? 0n : userFlow.delta;
  const credits = flows.filter(
    (flow) => flow.delta > 0n && flow.address !== user,
  );
  const meta = transaction.meta;
  if (meta !== null) {
    assertSafeLamports(meta.fee, "meta.fee");
  }
  const userIndex = accountKeyList(transaction).indexOf(user);
  // Other top-level instructions may move native value independently of the
  // trade. Compute budget instructions are not an additional value flow.
  const instructions = transaction.transaction.message.instructions.filter(
    (ix) => ix.programId !== "ComputeBudget111111111111111111111111111111",
  );
  const canReconcile = trade.quoteMint === null && meta !== null && !parsed.failed &&
    userIndex >= 0 && meta.preBalances[userIndex] !== undefined &&
    meta.postBalances[userIndex] !== undefined &&
    parsed.trades.length <= 1 && parsed.creates.length === 0 && parsed.completions.length === 0 &&
    instructions.length <= 1 && instructions.every((ix) =>
      ix.programId === PUMP_PROGRAM_ID.toBase58() || ix.programId === PUMP_ROUTER_PROGRAM_ID.toBase58(),
    );
  const grossQuote = trade.quoteMint === null ? trade.solAmount : trade.quoteAmount;
  return {
    signature: trade.signature,
    grossQuote,
    userDelta,
    totalCosts: canReconcile
      ? (trade.kind === "buy" ? -grossQuote : grossQuote) - userDelta
      : null,
    credits,
    networkFee: meta === null ? null : BigInt(meta.fee),
  };
}
