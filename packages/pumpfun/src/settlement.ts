import { assertSafeLamports, type RpcTransaction } from "@bark/solana";
import { parsePumpTransaction, type ParsedPumpTransaction, type PumpTrade } from "./parse.js";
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

/** True for a non-null object; arrays count, as typeof reports them as objects. */
function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

/**
 * The loaded writable or readonly address list. Absent or null means the RPC
 * reported none. Any non-array value throws, because dropping one list would
 * shift every later key onto another account's balance.
 */
function loadedAddressList(loaded: Record<string, unknown>, field: "writable" | "readonly"): string[] {
  const list = loaded[field];
  if (list === undefined || list === null) {
    return [];
  }
  if (!Array.isArray(list)) {
    throw new TypeError("meta.loadedAddresses." + field + " must be an array");
  }
  const addresses: string[] = [];
  for (let i = 0; i < list.length; i += 1) {
    const address: unknown = list[i];
    if (typeof address !== "string") {
      throw new TypeError("meta.loadedAddresses." + field + "[" + i + "] must be a string");
    }
    addresses.push(address);
  }
  return addresses;
}

/**
 * Every account in the transaction, in balance-array order.
 *
 * Versioned transactions resolve most accounts through address lookup tables,
 * so message.accountKeys holds only the static prefix. The balance arrays cover
 * static keys, then loaded writable, then loaded readonly - in that order.
 * Indexing balances against message.accountKeys alone silently attributes one
 * account's lamports to another.
 *
 * Throws TypeError on a malformed shape: a missing or non-array accountKeys,
 * a key without a string pubkey (including a hole in a sparse array), a meta
 * or loadedAddresses that is not an object, or a malformed loaded list.
 */
export function accountKeyList(transaction: RpcTransaction): string[] {
  const envelope: unknown = transaction;
  const inner = isObject(envelope) ? envelope.transaction : undefined;
  const message = isObject(inner) ? inner.message : undefined;
  const accountKeys = isObject(message) ? message.accountKeys : undefined;
  if (!Array.isArray(accountKeys)) {
    throw new TypeError("transaction.message.accountKeys must be an array");
  }
  const keys: string[] = [];
  for (let i = 0; i < accountKeys.length; i += 1) {
    const key: unknown = accountKeys[i];
    const pubkey = isObject(key) ? key.pubkey : undefined;
    if (typeof pubkey !== "string") {
      throw new TypeError("transaction.message.accountKeys[" + i + "].pubkey must be a string");
    }
    keys.push(pubkey);
  }
  const meta = isObject(envelope) ? envelope.meta : undefined;
  if (meta === undefined || meta === null) {
    return keys;
  }
  if (!isObject(meta)) {
    throw new TypeError("transaction.meta must be an object or null");
  }
  const loaded = meta.loadedAddresses;
  if (loaded === undefined || loaded === null) {
    return keys;
  }
  if (!isObject(loaded) || Array.isArray(loaded)) {
    throw new TypeError("meta.loadedAddresses must be an object");
  }
  return [...keys, ...loadedAddressList(loaded, "writable"), ...loadedAddressList(loaded, "readonly")];
}

/**
 * Native lamport deltas for every account touched by the transaction.
 *
 * Ordered by delta, largest first. Equal deltas are ordered by address in
 * ascending code-unit order, never by locale. The result therefore does not
 * depend on account key order. A null meta yields no flows; a missing meta,
 * or balances that are not arrays, throw TypeError.
 */
export function nativeFlows(transaction: RpcTransaction): NativeFlow[] {
  if (!isObject(transaction)) {
    throw new TypeError("transaction must be an object");
  }
  const meta: unknown = transaction.meta;
  if (meta === null) {
    return [];
  }
  if (!isObject(meta)) {
    throw new TypeError("transaction.meta must be an object or null");
  }
  const preBalances = meta.preBalances;
  const postBalances = meta.postBalances;
  if (!Array.isArray(preBalances)) {
    throw new TypeError("meta.preBalances must be an array");
  }
  if (!Array.isArray(postBalances)) {
    throw new TypeError("meta.postBalances must be an array");
  }
  const keys = accountKeyList(transaction);
  const flows: NativeFlow[] = [];
  for (let i = 0; i < keys.length; i += 1) {
    const before: unknown = preBalances[i];
    const after: unknown = postBalances[i];
    if (before === undefined || after === undefined) {
      continue;
    }
    assertSafeLamports(before as number, "meta.preBalances");
    assertSafeLamports(after as number, "meta.postBalances");
    const delta = BigInt(after as number) - BigInt(before as number);
    if (delta !== 0n) {
      flows.push({ address: keys[i] as string, delta });
    }
  }
  return flows.sort((a, b) => {
    if (a.delta !== b.delta) {
      return a.delta > b.delta ? -1 : 1;
    }
    return a.address < b.address ? -1 : a.address > b.address ? 1 : 0;
  });
}

export interface TradeSettlement {
  signature: string;
  /** Quote the trade moved (in quote base units), as stated by the event. */
  grossQuote: bigint;
  /** Native balance change across the transaction, or zero if unavailable. */
  userDelta: bigint;
  /**
   * Native cost residual for a single trade, or null when not individually reconciled.
   * Null unless the parse reports zero unread event frames.
   */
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
 *
 * Throws TypeError, before any parsing, when trade or transaction is not an
 * object. It also throws for an unknown trade kind or a non-bigint gross quote.
 */
export function reconcileTrade(
  trade: PumpTrade,
  transaction: RpcTransaction,
  parsed?: ParsedPumpTransaction,
): TradeSettlement {
  // Guard before anything reads the inputs, including the parse fallback.
  if (!isObject(trade)) {
    throw new TypeError("trade must be an object");
  }
  if (!isObject(transaction)) {
    throw new TypeError("transaction must be an object");
  }
  // The cost sign depends on direction: an unknown kind must not read as a sell.
  if (trade.kind !== "buy" && trade.kind !== "sell") {
    throw new TypeError("trade.kind must be buy or sell");
  }
  const grossQuote: unknown = trade.quoteMint === null ? trade.solAmount : trade.quoteAmount;
  if (typeof grossQuote !== "bigint") {
    throw new TypeError("trade gross quote amount must be a bigint");
  }
  const keys = accountKeyList(transaction);
  const flows = nativeFlows(transaction);
  if (!Array.isArray(transaction.transaction.message.instructions)) {
    throw new TypeError("transaction.message.instructions must be an array");
  }
  const evidence = parsed ?? parsePumpTransaction(transaction);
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
  const userIndex = keys.indexOf(user);
  // Other top-level instructions may move native value independently of the
  // trade. Compute budget instructions are not an additional value flow.
  const instructions = transaction.transaction.message.instructions.filter(
    (ix) => ix.programId !== "ComputeBudget111111111111111111111111111111",
  );
  // An unread frame may be another trade. An absent count is not zero.
  const canReconcile = evidence.unreadable === 0 &&
    trade.quoteMint === null && meta !== null && !evidence.failed &&
    userIndex >= 0 && meta.preBalances[userIndex] !== undefined &&
    meta.postBalances[userIndex] !== undefined &&
    evidence.trades.length <= 1 && evidence.creates.length === 0 && evidence.completions.length === 0 &&
    instructions.length <= 1 && instructions.every((ix) =>
      ix.programId === PUMP_PROGRAM_ID.toBase58() || ix.programId === PUMP_ROUTER_PROGRAM_ID.toBase58(),
    );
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
