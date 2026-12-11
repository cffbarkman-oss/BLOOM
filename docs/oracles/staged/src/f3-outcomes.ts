// Independent, synthetic-only F3 outcome arithmetic.
// Design: fees-and-consent.md §4.4 and §5a Table C. This is not a gate,
// chain parser, fee policy, or proof of authority/effect attribution.
import type { OracleValue } from "./types.js";

type Amount = bigint | null;
export type BranchKind = "pre-dispatch-no-effect" | "executed-failure" | "full" | "partial";
export type Effect = { readonly id: string; readonly amount: Amount };
export type TradeInput = {
  readonly party: string;
  readonly asset: string;
  readonly principal: Effect;
  readonly withheld: readonly Effect[];
};
export type ReceiptInput = {
  readonly recipient: string;
  readonly asset: string;
  readonly gross: Effect;
  readonly withheld: readonly Effect[];
  readonly minimum: Amount;
};
export type FeeInput = Effect & { readonly party: string; readonly asset: string };
export type ReserveInput = FeeInput & {
  readonly approvedRecoveryRecipient: string;
  readonly recoveryRecipient: string | null;
  readonly recoveryVerified: boolean | null;
};
export type OutcomeBranch = {
  readonly id: string;
  readonly kind: BranchKind;
  readonly partialReviewed: boolean;
  readonly trades: readonly TradeInput[];
  readonly receipts: readonly ReceiptInput[];
  readonly charges: readonly FeeInput[];
  readonly reserves: readonly ReserveInput[];
};
export type OutcomeSheet = {
  readonly synthetic: true;
  readonly mutuallyExclusive: boolean | null;
  readonly branches: readonly OutcomeBranch[];
};

type Cell = { readonly party: string; readonly asset: string; readonly amount: bigint };
type Expense = Cell & { readonly bearer: "payer" | "proceeds" };
type Receipt = {
  readonly recipient: string; readonly asset: string;
  readonly gross: bigint; readonly withheld: bigint; readonly net: bigint;
};
type BranchProjection = {
  readonly id: string; readonly kind: BranchKind; readonly debit: readonly Cell[];
  readonly principal: readonly Cell[]; readonly receipts: readonly Receipt[];
  readonly expense: readonly Expense[]; readonly reserve: readonly Cell[];
};
type Refusal = "unknown-input" | "duplicate-effect" | "invalid-amount" |
  "invalid-branch" | "recipient-minimum" | "unreviewed-partial" |
  "outcome-exclusivity" | "recovery-binding";

class Refused extends Error {
  constructor(readonly reason: Refusal) { super(reason); }
}

function requireCondition(condition: unknown, reason: Refusal): asserts condition {
  if (!condition) throw new Refused(reason);
}

function knownId(value: string): string {
  requireCondition(typeof value === "string" && value.length > 0, "unknown-input");
  return value;
}

function knownRows<T>(value: readonly T[]): readonly T[] {
  requireCondition(Array.isArray(value), "unknown-input");
  return value;
}

function amount(value: Amount): bigint {
  requireCondition(typeof value === "bigint", "unknown-input");
  requireCondition(value >= 0n, "invalid-amount");
  return value;
}

function key(cell: Cell | Expense): string {
  return JSON.stringify(["bearer" in cell ? cell.bearer : null, cell.party, cell.asset]);
}

// Within a branch sum distinct effects on one economic cell; across
// proven-exclusive branches take componentwise maxima. Never combine assets.
function combine<T extends Cell | Expense>(rows: readonly T[], mode: "sum" | "max"): T[] {
  const result = new Map<string, T>();
  for (const row of rows) {
    const prior = result.get(key(row));
    if (!prior) result.set(key(row), row);
    else if (mode === "sum") result.set(key(row), { ...row, amount: prior.amount + row.amount });
    else if (row.amount > prior.amount) result.set(key(row), row);
  }
  return [...result.values()].sort((a, b) => {
    const left = JSON.stringify([a.party, a.asset, "bearer" in a ? a.bearer : null]);
    const right = JSON.stringify([b.party, b.asset, "bearer" in b ? b.bearer : null]);
    return left < right ? -1 : left > right ? 1 : 0;
  });
}

function projectBranch(branch: OutcomeBranch): BranchProjection {
  const ids = new Set<string>();
  const effect = (line: Effect): bigint => {
    requireCondition(line && typeof line === "object", "unknown-input");
    const id = knownId(line.id);
    requireCondition(!ids.has(id), "duplicate-effect");
    ids.add(id);
    return amount(line.amount);
  };
  const debit: Cell[] = [];
  const principal: Cell[] = [];
  const receipts: Receipt[] = [];
  const expense: Expense[] = [];
  const reserve: Cell[] = [];
  knownId(branch.id);
  requireCondition(branch.kind === "pre-dispatch-no-effect" || branch.kind === "executed-failure" ||
    branch.kind === "full" || branch.kind === "partial", "invalid-branch");
  requireCondition(typeof branch.partialReviewed === "boolean", "unknown-input");
  if (branch.kind === "partial") requireCondition(branch.partialReviewed, "unreviewed-partial");

  for (const trade of knownRows(branch.trades)) {
    const party = knownId(trade.party);
    const asset = knownId(trade.asset);
    const netPrincipal = effect(trade.principal);
    let gross = netPrincipal;
    for (const line of knownRows(trade.withheld)) {
      const fee = effect(line);
      gross += fee;
      expense.push({ party, asset, amount: fee, bearer: "payer" });
    }
    principal.push({ party, asset, amount: netPrincipal });
    debit.push({ party, asset, amount: gross });
  }

  const destinations = new Set<string>();
  for (const row of knownRows(branch.receipts)) {
    const recipient = knownId(row.recipient);
    const asset = knownId(row.asset);
    const destination = JSON.stringify([recipient, asset]);
    // The independently reviewed minimum is destination-specific, not
    // comparable to another recipient's excess proceeds.
    requireCondition(!destinations.has(destination), "duplicate-effect");
    destinations.add(destination);
    const gross = effect(row.gross);
    let withheld = 0n;
    for (const line of knownRows(row.withheld)) {
      const fee = effect(line);
      withheld += fee;
      expense.push({ party: recipient, asset, amount: fee, bearer: "proceeds" });
    }
    requireCondition(withheld <= gross, "invalid-amount");
    const net = gross - withheld;
    requireCondition(net >= amount(row.minimum), "recipient-minimum");
    receipts.push({ recipient, asset, gross, withheld, net });
  }

  for (const line of knownRows(branch.charges)) {
    const row = { party: knownId(line.party), asset: knownId(line.asset), amount: effect(line) };
    debit.push(row);
    expense.push({ ...row, bearer: "payer" });
  }

  for (const line of knownRows(branch.reserves)) {
    // Table C binds review to the verified recovery recipient; no replacement
    // is accepted on the basis of an unchanged debit total.
    requireCondition(line.recoveryVerified === true &&
      typeof line.approvedRecoveryRecipient === "string" && line.approvedRecoveryRecipient.length > 0 &&
      line.recoveryRecipient === line.approvedRecoveryRecipient, "recovery-binding");
    const row = { party: knownId(line.party), asset: knownId(line.asset), amount: effect(line) };
    debit.push(row);
    reserve.push(row);
  }

  if (branch.kind === "pre-dispatch-no-effect") requireCondition(ids.size === 0, "invalid-branch");
  if (branch.kind === "executed-failure") {
    requireCondition(!principal.length && !receipts.length && !reserve.length, "invalid-branch");
  }
  if (branch.kind === "full" || branch.kind === "partial") {
    requireCondition(principal.length > 0 && receipts.length > 0, "invalid-branch");
  }
  return {
    id: branch.id, kind: branch.kind, debit: combine(debit, "sum"),
    principal: combine(principal, "sum"), receipts,
    expense: combine(expense, "sum"), reserve: combine(reserve, "sum"),
  };
}

export function projectOutcomes(sheet: OutcomeSheet): OracleValue {
  try {
    requireCondition(sheet.synthetic === true, "unknown-input");
    requireCondition(sheet.mutuallyExclusive === true, "outcome-exclusivity");
    requireCondition(knownRows(sheet.branches).length > 0, "unknown-input");
    const branchIds = new Set<string>();
    const branches = sheet.branches.map(branch => {
      requireCondition(branch && !branchIds.has(branch.id), "invalid-branch");
      branchIds.add(branch.id);
      return projectBranch(branch);
    });
    return {
      status: "projected", branches,
      debit: combine(branches.flatMap(b => b.debit), "max"),
      expense: combine(branches.flatMap(b => b.expense), "max"),
      reserve: combine(branches.flatMap(b => b.reserve), "max"),
      // Synthetic planning terms do not establish historical expenses.
      incurredExpense: null,
    };
  } catch (error) {
    if (error instanceof Refused) return { status: "refused", reason: error.reason };
    throw error;
  }
}
