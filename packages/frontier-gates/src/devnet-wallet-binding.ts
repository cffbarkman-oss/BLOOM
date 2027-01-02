import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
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
  /** `fees`: all that a failed transaction can take. `lastBlockHeight`: once a finalized block is above it, the message can no longer land. */
  readonly total: bigint; readonly fees: bigint; readonly lastBlockHeight: number;
}
/** A finalized block height and the slot of its block. */
export interface WalletHeight { readonly blockHeight: number; readonly slot: number }
export interface WalletBudget {
  readonly records: number; readonly seal: string; readonly funding: string | null; readonly reserved: readonly WalletReservation[];
  /** The last snapshot and the last block height in the records. Every later read must continue both. */
  readonly chain: WalletChain; readonly height: WalletHeight;
  /** The slots at which the records were read. Each one holds a finalized block. */
  readonly blocks: readonly number[];
}
/**
 * One finalized transaction that names the wallet, and its lamports right before and after. `paid`: the wallet is the fee payer.
 * `err`: null for success, otherwise the error as the RPC states it.
 */
export interface WalletTransaction {
  readonly signature: string; readonly slot: number; readonly err: unknown; readonly paid: boolean; readonly before: bigint; readonly after: bigint;
}
/** One finalized snapshot: the balance at `slot`, and every transaction up to it, the oldest first. */
export interface WalletChain { readonly slot: number; readonly balance: bigint; readonly history: readonly WalletTransaction[] }
export type WalletQuery = Pick<WalletReservation, "message" | "signature"> & { readonly reservation: string; readonly wallet: string };
/** What the trusted reader found for one reservation: first a finalized block height and its slot, the balances last. */
export interface WalletEvidence extends WalletQuery, WalletHeight {
  /** The RPC's entry for the signature, searched in all history. Null: it has none. Undefined: this was not read. `confirmations` is null once it is final. */
  readonly status?: { readonly slot: number; readonly confirmations: number | null; readonly confirmationStatus: string; readonly err: unknown } | null | undefined;
  readonly statusSlot?: number | undefined;
  readonly chain: WalletChain;
}

export const walletRefusal = (reason: string) => Object.assign(new Error(reason), { name: "DevnetWalletRefused" });
const sha256 = (data: string | Uint8Array) => createHash("sha256").update(data).digest("hex");
const isText = (value: unknown, bytes: number): value is string => typeof value === "string" && value.length <= 88
  && isBase58(value) && decodeBase58(value).length === bytes;
/** A detached copy of the known members, so that each is read once. */
const copyRows = (history: readonly WalletTransaction[]): WalletTransaction[] =>
  Array.from(history, ({ signature, slot, err, paid, before, after }) => ({ signature, slot, err, paid, before, after }));
export const isCount = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) >= 0;
// The names of Solana's transaction and instruction errors without details, as the RPC gives them. Any other is refused until it is added here.
const TRANSACTION_ERRORS = ("AccountInUse AccountLoadedTwice AccountNotFound ProgramAccountNotFound InsufficientFundsForFee InvalidAccountForFee AlreadyProcessed "
  + "BlockhashNotFound CallChainTooDeep MissingSignatureForFee InvalidAccountIndex SignatureFailure InvalidProgramForExecution SanitizeFailure ClusterMaintenance "
  + "AccountBorrowOutstanding WouldExceedMaxBlockCostLimit UnsupportedVersion InvalidWritableAccount WouldExceedMaxAccountCostLimit WouldExceedAccountDataBlockLimit "
  + "TooManyAccountLocks AddressLookupTableNotFound InvalidAddressLookupTableOwner InvalidAddressLookupTableData InvalidAddressLookupTableIndex "
  + "InvalidRentPayingAccount WouldExceedMaxVoteCostLimit WouldExceedAccountDataTotalLimit MaxLoadedAccountsDataSizeExceeded "
  + "InvalidLoadedAccountsDataSizeLimit ResanitizationNeeded UnbalancedTransaction ProgramCacheHitMaxLimit CommitCancelled").split(" ");
const INSTRUCTION_ERRORS = ("GenericError InvalidArgument InvalidInstructionData InvalidAccountData AccountDataTooSmall InsufficientFunds IncorrectProgramId "
  + "MissingRequiredSignature AccountAlreadyInitialized UninitializedAccount UnbalancedInstruction ModifiedProgramId ExternalAccountLamportSpend "
  + "ExternalAccountDataModified ReadonlyLamportChange ReadonlyDataModified DuplicateAccountIndex ExecutableModified RentEpochModified NotEnoughAccountKeys "
  + "AccountDataSizeChanged AccountNotExecutable AccountBorrowFailed AccountBorrowOutstanding DuplicateAccountOutOfSync InvalidError ExecutableDataModified "
  + "ExecutableLamportChange ExecutableAccountNotRentExempt UnsupportedProgramId CallDepth MissingAccount ReentrancyNotAllowed MaxSeedLengthExceeded InvalidSeeds "
  + "InvalidRealloc ComputationalBudgetExceeded PrivilegeEscalation ProgramEnvironmentSetupFailure ProgramFailedToComplete ProgramFailedToCompile Immutable "
  + "IncorrectAuthority BorshIoError AccountNotRentExempt InvalidAccountOwner ArithmeticOverflow UnsupportedSysvar IllegalOwner "
  + "MaxAccountsDataAllocationsExceeded MaxAccountsExceeded MaxInstructionTraceLengthExceeded BuiltinProgramsMustConsumeComputeUnits").split(" ");
/** The name and the details of an error that has details. */
const detailed = (err: unknown): [string, unknown] | [] => {
  const entries = err !== null && typeof err === "object" && !Array.isArray(err) ? Object.entries(err) : [];
  return entries.length === 1 ? entries[0]! : [];
};
/** A transaction error exactly as Solana encodes it: a known name, or a known name with its own kind of details. */
export function isTransactionError(err: unknown): boolean {
  const upTo = (value: unknown, most: number) => isCount(value) && value <= most;
  if (typeof err === "string") return TRANSACTION_ERRORS.includes(err);
  const [name, details] = detailed(err);
  if (name === "DuplicateInstruction") return upTo(details, 255);
  if (name === "InsufficientFundsForRent" || name === "ProgramExecutionTemporarilyRestricted") {
    const [field, index] = detailed(details);
    return field === "account_index" && upTo(index, 255);
  }
  if (name !== "InstructionError" || !Array.isArray(details) || details.length !== 2 || !upTo(details[0], 255)) return false;
  const cause: unknown = details[1], [kind, value] = detailed(cause);
  return typeof cause === "string" ? INSTRUCTION_ERRORS.includes(cause) : kind === "Custom" ? upTo(value, 0xffff_ffff) : kind === "BorshIoError" && typeof value === "string";
}
/** How many different blocks are known in the slots after `from`, up to `to`. `known` may name a slot more than once. */
const blocksIn = (known: readonly number[], from: number, to: number) =>
  known.filter((slot, at) => slot > from && slot <= to && known.indexOf(slot) === at).length;
/** Every slot that holds a finalized block, as far as the budget and this snapshot show. */
const knownBlocks = (budget: WalletBudget, chain: WalletChain) => [...budget.blocks, chain.slot, ...chain.history.map(row => row.slot)];
/**
 * Each block has a slot of its own. So from one read to a later one the height grows by at most the slots in between, and by at least the blocks
 * that are known in them. The slot of the later read holds one too.
 */
export function continues(budget: WalletBudget, late: WalletHeight, chain: WalletChain): boolean {
  const early = budget.height, grown = late.blockHeight - early.blockHeight;
  return isCount(late.blockHeight) && isCount(late.slot) && grown <= late.slot - early.slot
    && grown >= blocksIn([...knownBlocks(budget, chain), late.slot], early.slot, late.slot);
}
// Solana accepts a blockhash for 150 blocks. Its block is no later than the finalized height read at the reservation.
// So this height plus 150 is never below the real limit. The value of a durable nonce is not a valid blockhash and is refused.
const BLOCKHASH_BLOCKS = 150;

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

export const NO_BUDGET: WalletBudget = Object.freeze({ records: 0, seal: "", funding: null, reserved: Object.freeze([]),
  chain: Object.freeze({ slot: 0, balance: 0n, history: Object.freeze([]) }), height: Object.freeze({ blockHeight: 0, slot: 0 }), blocks: Object.freeze([]) });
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

/** A plain copy as it is stored, with lamports as text. */
const storable = (value: object) => JSON.parse(JSON.stringify(value, (_key, one: unknown) => {
  // JSON would turn such a number into null, and null means "absent" here.
  if (typeof one === "number" && !Number.isSafeInteger(one)) throw walletRefusal("The evidence holds a number that is not exact");
  return typeof one === "bigint" ? String(one) : one;
})) as object;
/** A snapshot as it is stored: its known members only. */
export const storeChain = ({ slot, balance, history }: WalletChain) => storable({ slot, balance, history: copyRows(history) });
/** The stored form read back. An amount in any other form stays as it is, and the checks below refuse it. */
export function readChain(stored: unknown): WalletChain {
  const { slot, balance, history } = stored as WalletChain;
  const lamports = (value: unknown) => (typeof value === "string" && /^\d{1,20}$/.test(value) ? BigInt(value) : value) as bigint;
  return { slot, balance: lamports(balance), history: copyRows(history).map(row => ({ ...row, before: lamports(row.before), after: lamports(row.after) })) };
}
/** Evidence as it is stored. */
export const storeProof = ({ reservation, wallet, message, signature, blockHeight, slot, statusSlot, status, chain }: WalletEvidence) =>
  storable({ reservation, wallet, message, signature, blockHeight, slot, statusSlot,
    status: status && { slot: status.slot, confirmations: status.confirmations, confirmationStatus: status.confirmationStatus, err: status.err }, chain: storeChain(chain) });
export const readProof = (proof: unknown): WalletEvidence => ({ ...proof as WalletEvidence, chain: readChain((proof as WalletEvidence).chain) });

/**
 * Replays one stored record. A changed, missing or reordered record, a step out of turn or an unproven outcome is refused.
 * Each record except `signed` holds the finalized snapshot it was made from, which must continue the one before it.
 */
export function addRecord(budget: WalletBudget, plan: WalletPlan, text: string): WalletBudget {
  const corrupt = () => walletRefusal("The wallet budget is missing, corrupt or out of order; nothing may be signed");
  const must = <T>(read: () => T): T => { try { return read(); } catch { throw corrupt(); } };
  const record = must(() => JSON.parse(text.split("\n", 1)[0]!) as Record<string, unknown>);
  if (record === null || sealRecord(budget.seal, record) !== text) throw corrupt();
  const { kind, signature, outcome, message } = record;
  const last = budget.reserved.at(-1), open = isPending(budget);
  const amend = (change: Partial<WalletReservation>) => [...budget.reserved.slice(0, -1), { ...last!, ...change }];
  let { funding, reserved, chain, height } = budget;
  const snapshot = () => must(() => { chain = readChain(record.chain); return checkChain(plan.limits, budget, chain); });
  if (kind === "opened" && budget.records === 0 && record.address === plan.address) {
    if (record.plan !== plan.sha256) throw walletRefusal("Another plan already used this wallet; a disposable wallet has only one plan");
    snapshot();
  } else if (kind === "funded" && budget.records === 1) {
    ({ funding } = snapshot());
    if (funding === null) throw corrupt();
  } else if (kind === "observed" && funding !== null) {
    // Transactions that were seen before the next step. They are kept, so that no later answer takes them back.
    snapshot();
    if (!hasNews(budget, chain)) throw corrupt();
  } else if (kind === "reserved" && funding !== null && !open && typeof message === "string" && /^[0-9a-f]{64}$/.test(message)) {
    height = { blockHeight: record.blockHeight, slot: record.slot } as WalletHeight;
    if (snapshot().slot < height.slot || !continues(budget, height, chain)) throw corrupt();
    const costs = ["networkFee", "priorityFee", "amount", "tip", "rent"].map(name => record[name]);
    if (!costs.every(cost => typeof cost === "string" && /^\d{1,20}$/.test(cost))) throw corrupt();
    const sum = (list: unknown[]) => list.reduce<bigint>((all, cost) => all + BigInt(cost as string), 0n);
    reserved = [...reserved, { id: text.slice(-65, -1), message, total: sum(costs), fees: sum(costs.slice(0, 2)),
      lastBlockHeight: height.blockHeight + BLOCKHASH_BLOCKS, signature: null, outcome: null }];
  } else if (kind === "signed" && open && last!.signature === null && isText(signature, 64)
      && !reserved.some(row => row.signature === signature)) reserved = amend({ signature });
  else if (kind === "settled" && open) {
    const evidence = must(() => readProof(record.proof)), proven = must(() => proveOutcome(plan, budget, evidence));
    if (outcome !== proven) throw corrupt();
    reserved = amend({ outcome: proven });
    chain = evidence.chain;
    height = { blockHeight: evidence.blockHeight, slot: evidence.slot };
  } else throw corrupt();
  return { records: budget.records + 1, seal: text.slice(-65, -1), funding, reserved, chain, height, blocks: [...budget.blocks, chain.slot, height.slot] };
}
/** True when a snapshot accepted by checkChain lists a transaction that no record holds so far. */
export const hasNews = (budget: WalletBudget, chain: WalletChain) => chain.history.length > budget.chain.history.length;

/**
 * Checks one finalized snapshot against the budget. Returns its balance and the funding transaction (null before that lands).
 * Net changes alone prove nothing: each transaction must start from the balance that the one before it left, the first from zero.
 * A snapshot that a record holds stays proven: a later one repeats it exactly and adds only transactions of later slots.
 */
export function checkChain(limits: WalletLimits, budget: WalletBudget, chain: WalletChain) {
  const { slot, balance } = chain;
  const history = copyRows(chain.history);
  const isLamports = (value: unknown) => typeof value === "bigint" && value >= 0n;
  const coherent = isCount(slot) && isLamports(balance) && history.every((row, at) => {
    const last = history[at - 1];
    return isText(row.signature, 64) && !history.slice(0, at).some(one => one.signature === row.signature)
      && isCount(row.slot) && row.slot >= (last?.slot ?? 0) && row.slot <= slot
      && (row.err === null || isTransactionError(row.err)) && typeof row.paid === "boolean"
      && isLamports(row.before) && isLamports(row.after) && row.before === (last?.after ?? 0n);
  }) && balance === (history.at(-1)?.after ?? 0n);
  if (!coherent) throw walletRefusal("The finalized history is incomplete or disagrees with the balance");
  const known = budget.chain, { length } = known.history;
  if (slot < known.slot) throw walletRefusal("The finalized history is older than the last stored one");
  if (!isDeepStrictEqual(history.slice(0, length), copyRows(known.history)) || history.slice(length).some(row => row.slot <= known.slot))
    throw walletRefusal("The finalized history contradicts the last stored one: a proven transaction changed, is gone or was added later");
  if (history.some(row => row.after > limits.funding)) throw walletRefusal("The balance is, or once was, above the one funding of 4 SOL");
  if (budget.records === 0 && history.length > 0)
    throw walletRefusal("The wallet has finalized history but no budget: it is not fresh, or its budget is missing");
  const [first, ...later] = history;
  if (first === undefined && budget.funding === null) return { slot, balance, funding: null };
  // Anyone can name the wallet in a transaction. Only one that it pays for or that moves its lamports must be recorded.
  if (first === undefined || first.after !== limits.funding || first.paid || first.err !== null || first.signature !== (budget.funding ?? first.signature)
      || later.some(row => (row.paid || row.before !== row.after) && !budget.reserved.some(known => known.signature === row.signature)))
    throw walletRefusal("The wallet needs exactly one funding of 4 SOL: a top-up, another amount and unrecorded spending are all refused");
  for (const { signature, outcome, total, fees } of budget.reserved) {
    const row = later.find(one => one.signature === signature);
    if (outcome !== null && outcome !== (row === undefined ? "not-executed" : row.err === null ? "executed" : "landed-failed"))
      throw walletRefusal("A recorded outcome and the finalized history disagree");
    if (row === undefined) continue;
    const taken = row.before - row.after;
    if (!row.paid || taken > (row.err === null ? total : fees) || row.err !== null && taken <= 0n)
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
  if (slot < budget.chain.slot || !continues(budget, { blockHeight, slot }, chain))
    throw unknown("The block height is older than the reservation, or impossible for its slot");
  const row = chain.history.find(one => one.signature === signature);
  if (signature !== null) {
    if (status === undefined || !isCount(statusSlot) || statusSlot < slot) throw unknown("The status of its signature was not read");
    // The RPC counts confirmations only until a transaction is final. A count beside "finalized" contradicts it.
    if (status !== null && (status.confirmationStatus !== "finalized" || status.confirmations !== null || status.err !== null && !isTransactionError(status.err)))
      throw unknown("Its status is not finalized, or it does not say whether it failed");
    if (status === null ? row !== undefined : row === undefined || row.slot !== status.slot || !isDeepStrictEqual(row.err, status.err))
      throw unknown("Its status and the finalized balances disagree");
    if (status !== null && row !== undefined) {
      if (row.slot > statusSlot) throw unknown("Its status was read before the slot in which it landed");
      // The least height that its block can have, given the heights that were read and the blocks in between. The last block that can hold the message is one above the limit.
      const blocks = knownBlocks(budget, chain), { height } = budget;
      const least = Math.max(height.blockHeight + blocksIn(blocks, height.slot, row.slot), blockHeight + blocksIn(blocks, slot, row.slot) - Math.max(slot - row.slot, 0));
      if (least > open.lastBlockHeight + 1) throw unknown("It landed after its last block, which is impossible");
      return row.err === null ? "executed" : "landed-failed";
    }
  }
  if (blockHeight <= open.lastBlockHeight) throw unknown("The transaction can still land");
  return "not-executed";
}
