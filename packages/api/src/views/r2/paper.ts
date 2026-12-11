/** Selection only: pre-existing fictional ledger and reporting observations.
 * No simulator, quote issuance, fill, fee, balance or performance arithmetic. */
import { array, choices, decimal, literal, nullable, num, obj, positiveDecimal, query, ref, str, union,
  type WireSchema, type WireRoute } from "../../wire-schema.js";
import { pending, pendingSchema, r2Envelope, r2EnvelopeSchema, r2ModeQuery, unavailable, unavailableSchema } from "./common.js";

export const PAPER_VIEW_ASSET = "paper-usd-cent" as const;
const statement = "Simulated results only; not live or verified performance." as const;
const scope = "account-lifetime-through-end" as const;
const purpose = "reporting-only" as const;

/** Structural read-source shapes match @bark/paper without an API runtime dependency.
 * Stored base-unit amounts are bigint; browser DTO amounts are decimal strings. */
export interface PaperViewDisclosure {
  readonly simulated: true;
  readonly verification: "not-verified";
  readonly model: "reference-naive";
  readonly latencyModel: { readonly kind: "seeded-fixed"; readonly delayMs: number };
  readonly impactModel: "quote-only-no-additional-impact";
  readonly seed: number;
  readonly statement: typeof statement;
}
interface SourceResult { readonly mode: "paper"; readonly disclosure: PaperViewDisclosure }
export interface PaperViewAccountSource extends SourceResult {
  readonly id: string;
  readonly creatorId: string;
  readonly openedAtMs: number;
  readonly resetFrom: string | null;
  readonly quoteAsset: typeof PAPER_VIEW_ASSET;
}
export interface PaperViewBalanceSource extends SourceResult {
  readonly accountId: string;
  readonly quoteAsset: typeof PAPER_VIEW_ASSET;
  readonly quoteUnits: bigint;
  readonly baseBalances: readonly { readonly baseAssetId: string; readonly baseUnits: bigint }[];
}
export interface PaperViewOrderSource extends SourceResult {
  readonly id: string;
  readonly accountId: string;
  readonly baseAssetId: string;
  readonly side: "buy" | "sell";
  readonly baseUnits: bigint;
  readonly quoteRequestId: string;
  readonly createdAtMs: number;
}
export interface PaperViewFillSource extends Omit<PaperViewOrderSource, "createdAtMs"> {
  readonly orderId: string;
  readonly quoteUnits: bigint;
  readonly filledAtMs: number;
}
interface ReceiptBase extends SourceResult {
  readonly id: string;
  readonly accountId: string;
  readonly atMs: number;
}
export type PaperViewReceiptSource = ReceiptBase & (
  | { readonly kind: "founding-allocation"; readonly account: PaperViewAccountSource; readonly quoteUnits: bigint }
  | { readonly kind: "order-recorded"; readonly order: PaperViewOrderSource }
  | { readonly kind: "fill-recorded"; readonly fill: PaperViewFillSource }
  | { readonly kind: "reset"; readonly nextAccountId: string }
);
export interface PaperViewSnapshotSource extends SourceResult {
  readonly account: PaperViewAccountSource;
  readonly status: "active" | "retired";
  readonly balance: PaperViewBalanceSource;
  readonly orders: readonly PaperViewOrderSource[];
  readonly fills: readonly PaperViewFillSource[];
  readonly receipts: readonly PaperViewReceiptSource[];
}
export type PaperViewObservation<T> =
  | { readonly status: "observed"; readonly value: T }
  | { readonly status: "unknown" }
  | { readonly status: "unavailable"; readonly reason: string };
interface Rational { readonly numerator: bigint; readonly denominator: bigint }
interface FifoPosition {
  readonly baseAssetId: string; readonly baseHeld: bigint; readonly costBasis: bigint; readonly realizedPnl: bigint;
  readonly averageCost: bigint; readonly oversold: boolean; readonly orderUnknown: boolean;
}
interface WeightedPosition {
  readonly purpose: typeof purpose;
  readonly baseAssetId: string; readonly quoteAsset: typeof PAPER_VIEW_ASSET;
  readonly baseHeld: bigint; readonly costBasis: Rational; readonly averageCost: Rational | null;
  readonly releasedCost: Rational; readonly realizedPnl: Rational;
}
type Reporting<T> = PaperViewObservation<T> & { readonly purpose: typeof purpose };
type Lifetime<T> = Reporting<T> & { readonly scope: typeof scope };
export interface PaperViewPerformanceSource extends SourceResult {
  readonly purpose: typeof purpose;
  readonly accountId: string;
  readonly quoteAsset: typeof PAPER_VIEW_ASSET;
  readonly period: { readonly startsAtMs: number; readonly endsAtMs: number };
  readonly primaryReturn: "time-weighted";
  readonly timeWeightedReturn: PaperViewObservation<Rational>;
  readonly moneyWeightedReturn: Reporting<number>;
  readonly flowNeutralPnl: PaperViewObservation<bigint>;
  readonly fifo: {
    readonly scope: typeof scope;
    readonly positions: PaperViewObservation<readonly FifoPosition[]>;
    readonly realizedPnl: PaperViewObservation<bigint>;
    readonly unrealizedPnl: PaperViewObservation<bigint>;
    readonly unvalued: PaperViewObservation<readonly string[]>;
  };
  readonly weightedAverageCost: Lifetime<readonly WeightedPosition[]>;
  readonly roundTrips: Lifetime<number>;
}
export interface PaperViewBinding {
  readonly accountId: string;
  readonly creatorId: string;
}

const unknown = () => ({ status: "unknown" as const });
const absent = (): PaperViewObservation<never> => ({ status: "unavailable", reason: "source-unavailable" });
const observed = <T>(value: T) => ({ status: "observed" as const, value });
function selectObservation<T, U>(input: PaperViewObservation<T>, map: (value: T) => U): PaperViewObservation<U> {
  if (input.status === "unknown") return unknown();
  if (input.status === "unavailable") return absent();
  if (input.status === "observed") {
    try { return observed(map(input.value)); } catch { return absent(); }
  }
  return absent();
}
function invalid(): never { throw new TypeError("invalid paper observation"); }
const MAX_SAFE = Number.MAX_SAFE_INTEGER;
function integer(value: number, max = MAX_SAFE): number {
  return Number.isSafeInteger(value) && value >= 0 && value <= max ? value : invalid();
}
function id(value: string, prefix = ""): string {
  return typeof value === "string" && value.startsWith(prefix) && value.length > prefix.length &&
    value.length <= 128 && !/[\s/\\\u0000-\u001f\u007f]/.test(value) ? value : invalid();
}
function units(value: bigint, sign: "positive" | "nonnegative" | "any" = "nonnegative"): string {
  if (typeof value !== "bigint" || (sign !== "any" && value < 0n) || (sign === "positive" && value === 0n)) return invalid();
  return value.toString();
}
function ratio(value: Rational) {
  return { numerator: units(value.numerator, "any"), denominator: units(value.denominator, "positive") };
}
function disclosure(value: PaperViewDisclosure): PaperViewDisclosure {
  if (value.simulated !== true || value.verification !== "not-verified" || value.model !== "reference-naive" ||
      value.latencyModel.kind !== "seeded-fixed" || value.impactModel !== "quote-only-no-additional-impact" ||
      value.statement !== statement) return invalid();
  return { simulated: true, verification: "not-verified", model: "reference-naive",
    latencyModel: { kind: "seeded-fixed", delayMs: integer(value.latencyModel.delayMs) },
    impactModel: "quote-only-no-additional-impact", seed: integer(value.seed, 0xffff_ffff), statement };
}
function sameResult(value: SourceResult, expected: PaperViewDisclosure): void {
  const selected = disclosure(value.disclosure);
  if (value.mode !== "paper" || selected.seed !== expected.seed ||
      selected.latencyModel.delayMs !== expected.latencyModel.delayMs) invalid();
}
function account(value: PaperViewAccountSource, binding: PaperViewBinding, expected: PaperViewDisclosure) {
  sameResult(value, expected);
  if (value.id !== binding.accountId || value.creatorId !== binding.creatorId || value.quoteAsset !== PAPER_VIEW_ASSET) return invalid();
  return { id: id(value.id, "paper:account:"), openedAtMs: integer(value.openedAtMs),
    resetFrom: value.resetFrom === null ? null : id(value.resetFrom, "paper:account:"), quoteAsset: PAPER_VIEW_ASSET };
}
function asset(value: string): string {
  return value !== PAPER_VIEW_ASSET ? id(value) : invalid();
}
function commonOrder(value: PaperViewOrderSource | PaperViewFillSource, binding: PaperViewBinding, expected: PaperViewDisclosure) {
  sameResult(value, expected);
  if (value.accountId !== binding.accountId || (value.side !== "buy" && value.side !== "sell")) return invalid();
  return { accountId: value.accountId, baseAssetId: asset(value.baseAssetId), baseDecimals: unknown(),
    side: value.side, baseUnits: units(value.baseUnits, "positive"), quoteRequestId: id(value.quoteRequestId) };
}
function order(value: PaperViewOrderSource, binding: PaperViewBinding, expected: PaperViewDisclosure) {
  return { id: id(value.id, "paper:order:"), ...commonOrder(value, binding, expected), createdAtMs: integer(value.createdAtMs) };
}
function fill(value: PaperViewFillSource, binding: PaperViewBinding, expected: PaperViewDisclosure) {
  return { id: id(value.id, "paper:fill:"), ...commonOrder(value, binding, expected), orderId: id(value.orderId, "paper:order:"),
    quoteUnits: units(value.quoteUnits, "positive"), filledAtMs: integer(value.filledAtMs) };
}
function receipt(value: PaperViewReceiptSource, binding: PaperViewBinding, expected: PaperViewDisclosure) {
  sameResult(value, expected);
  if (value.accountId !== binding.accountId) return invalid();
  const base = { id: id(value.id, "paper:receipt:"), accountId: value.accountId, atMs: integer(value.atMs) };
  switch (value.kind) {
    case "founding-allocation": return { ...base, kind: value.kind, account: account(value.account, binding, expected), quoteUnits: units(value.quoteUnits, "positive") };
    case "order-recorded": return { ...base, kind: value.kind, order: order(value.order, binding, expected) };
    case "fill-recorded": return { ...base, kind: value.kind, fill: fill(value.fill, binding, expected) };
    case "reset": return { ...base, kind: value.kind, nextAccountId: id(value.nextAccountId, "paper:account:") };
    default: return invalid();
  }
}
const HISTORY_LIMIT = 50;
function history<T extends { readonly id: string }, U>(rows: readonly T[], map: (row: T) => U) {
  // Validate scope before disclosing counts, including rows omitted from the display.
  // Bounded output of the complete local snapshot, not a paging promise.
  if (!Array.isArray(rows)) return invalid();
  const seen = new Set<string>();
  const selected: U[] = [];
  for (let i = 0; i < rows.length; i++) {
    const row: T = rows[i]!;
    if (seen.has(row.id)) return invalid();
    seen.add(row.id);
    const mapped = map(row);
    if (i >= rows.length - HISTORY_LIMIT) selected.push(mapped);
  }
  return { totalInSnapshot: rows.length, displayed: selected.length,
    coverage: rows.length > HISTORY_LIMIT ? "truncated" as const : "complete" as const, rows: selected };
}
export function selectPaperSnapshot(value: PaperViewSnapshotSource, binding: PaperViewBinding) {
  const expected = disclosure(value.disclosure);
  sameResult(value, expected);
  const selectedAccount = account(value.account, binding, expected);
  sameResult(value.balance, expected);
  if (value.balance.accountId !== binding.accountId || value.balance.quoteAsset !== PAPER_VIEW_ASSET ||
      (value.status !== "active" && value.status !== "retired")) return invalid();
  const balance = { accountId: binding.accountId, quoteAsset: PAPER_VIEW_ASSET, quoteUnits: units(value.balance.quoteUnits),
    baseBalances: value.balance.baseBalances.map(row => ({ baseAssetId: asset(row.baseAssetId), baseUnits: units(row.baseUnits), baseDecimals: unknown() })) };
  if (new Set(balance.baseBalances.map(row => row.baseAssetId)).size !== balance.baseBalances.length ||
      !Array.isArray(value.receipts) || value.receipts[0]?.kind !== "founding-allocation" ||
      value.receipts[0].atMs !== selectedAccount.openedAtMs) return invalid();
  // These are append metadata checks only; neither balances nor recorded amounts are recomputed.
  let recordedThroughMs = selectedAccount.openedAtMs;
  for (let i = 0; i < value.receipts.length; i++) {
    const row = value.receipts[i]!;
    if (integer(row.atMs) < recordedThroughMs ||
        (row.kind === "founding-allocation" && i !== 0) ||
        (row.kind === "reset" && (i !== value.receipts.length - 1 || value.status !== "retired"))) return invalid();
    recordedThroughMs = row.atMs;
  }
  if (value.status === "retired" && value.receipts.at(-1)?.kind !== "reset") return invalid();
  return { account: selectedAccount, status: value.status, disclosure: expected, balance, recordedThroughMs,
    orders: history(value.orders, row => order(row, binding, expected)),
    fills: history(value.fills, row => fill(row, binding, expected)),
    receipts: history(value.receipts, row => receipt(row, binding, expected)) };
}
export function selectPerformance(value: PaperViewPerformanceSource, snapshot: ReturnType<typeof selectPaperSnapshot>) {
  sameResult(value, snapshot.disclosure);
  if (value.accountId !== snapshot.account.id || value.quoteAsset !== PAPER_VIEW_ASSET || value.purpose !== purpose ||
      value.primaryReturn !== "time-weighted" || value.fifo.scope !== scope ||
      value.moneyWeightedReturn.purpose !== purpose || value.weightedAverageCost.purpose !== purpose ||
      value.weightedAverageCost.scope !== scope || value.roundTrips.purpose !== purpose || value.roundTrips.scope !== scope ||
      integer(value.period.startsAtMs) < snapshot.account.openedAtMs ||
      integer(value.period.endsAtMs) <= value.period.startsAtMs) return invalid();
  const positions = selectObservation(value.fifo.positions, rows => rows.map(row => {
    if (row.oversold !== false || row.orderUnknown !== false) return invalid();
    return { baseAssetId: asset(row.baseAssetId), baseDecimals: unknown(), baseHeld: units(row.baseHeld),
      costBasis: units(row.costBasis), averageCost: units(row.averageCost), realizedPnl: units(row.realizedPnl, "any") };
  }));
  const unvalued = selectObservation(value.fifo.unvalued, rows => rows.map(asset));
  return { purpose, accountId: value.accountId, quoteAsset: PAPER_VIEW_ASSET,
    period: { startsAtMs: value.period.startsAtMs, endsAtMs: value.period.endsAtMs }, primaryReturn: "time-weighted" as const,
    timeWeightedReturn: selectObservation(value.timeWeightedReturn, ratio),
    moneyWeightedReturn: { purpose, ...selectObservation(value.moneyWeightedReturn, n => Number.isFinite(n) ? n : invalid()) },
    flowNeutralPnl: selectObservation(value.flowNeutralPnl, n => units(n, "any")),
    fifo: { scope, positions, unvalued,
      realizedPnl: positions.status === "observed" ? selectObservation(value.fifo.realizedPnl, n => units(n, "any")) : absent(),
      unrealizedPnl: positions.status === "observed" && unvalued.status === "observed" && unvalued.value.length === 0
        ? selectObservation(value.fifo.unrealizedPnl, n => units(n, "any")) : absent() },
    weightedAverageCost: { purpose, scope, ...selectObservation(value.weightedAverageCost, rows => rows.map(row => {
      if (row.purpose !== purpose || row.quoteAsset !== PAPER_VIEW_ASSET) return invalid();
      return { baseAssetId: asset(row.baseAssetId), baseDecimals: unknown(), quoteAsset: PAPER_VIEW_ASSET, baseHeld: units(row.baseHeld),
        costBasis: ratio(row.costBasis), averageCost: row.averageCost === null ? null : ratio(row.averageCost),
        releasedCost: ratio(row.releasedCost), realizedPnl: ratio(row.realizedPnl) };
    })) }, roundTrips: { purpose, scope, ...selectObservation(value.roundTrips, integer) } };
}
type Snapshot = ReturnType<typeof selectPaperSnapshot>;
type Performance = ReturnType<typeof selectPerformance>;
function label(snapshot: Snapshot | undefined) {
  return { simulator: "ReferenceSimulator" as const, model: "reference-naive" as const, simulated: true as const,
    verification: "not-verified" as const, statement, quoteAsset: PAPER_VIEW_ASSET, disclosure: snapshot ? observed(snapshot.disclosure) : unknown(),
    // TODO(frontier: F15): calibrated simulator, eligible review contract and qualified observation inputs.
    calibration: pending("F15") };
}
export function buildPaperAccount(snapshot?: Snapshot, report?: PaperViewPerformanceSource | null, knownNotCreated = false) {
  let performance: PaperViewObservation<Performance> = unknown();
  if (snapshot && report !== undefined) {
    try { performance = report === null ? absent() : observed(selectPerformance(report, snapshot)); } catch { performance = absent(); }
  }
  const data = { ...label(snapshot), accountStatus: snapshot?.status ?? (knownNotCreated ? "not-created" as const : "unknown" as const),
    account: snapshot ? observed(snapshot.account) : unknown(),
    balance: snapshot ? observed(snapshot.balance) : unknown(),
    recordedThroughMs: snapshot ? observed(snapshot.recordedThroughMs) : unknown(),
    orders: snapshot ? observed(snapshot.orders) : unknown(),
    fills: snapshot ? observed(snapshot.fills) : unknown(),
    receipts: snapshot ? observed(snapshot.receipts) : unknown(),
    equity: unknown(), performance, rank: { qualificationMethod: unknown(), thresholds: unknown(), rank: unknown() },
    leaderboard: "unassigned" as const, liveRewards: "ineligible" as const,
    // Policy must be loaded by an approved reset service, never inferred from old balances.
    resetAllocation: unknown(), reset: unavailable("no-approved-paper-reset-transport") };
  const state = knownNotCreated && snapshot === undefined ? "empty" : "partial";
  return { ...r2Envelope("R2-08", "paper", state, data), mode: "paper" as const, data };
}
export function buildPaperTrade(snapshot?: Snapshot, selected?: ReturnType<typeof receipt>, missingReceipt = false, knownNotCreated = false) {
  const data = { ...label(snapshot), accountStatus: snapshot?.status ?? (knownNotCreated ? "not-created" as const : "unknown" as const),
    account: snapshot ? observed(snapshot.account) : unknown(), balance: snapshot ? observed(snapshot.balance) : unknown(),
    recordedThroughMs: snapshot ? observed(snapshot.recordedThroughMs) : unknown(),
    // TODO(frontier: F15): no paper-bound immutable quote, expiry or single-use review binding.
    quote: pending("F15"), review: pending("F15"), simulate: pending("F15"),
    recordState: selected ? "recorded" as const : missingReceipt ? "unknown" as const : "idle" as const,
    receipt: selected ? observed(selected) : missingReceipt ? absent() : unknown(),
    settlement: unavailable("simulation-only-no-chain-settlement") };
  return { ...r2Envelope("R2-09", "paper", "frontier-pending", data), mode: "paper" as const, data };
}
/** Select one exact scoped ledger receipt, independently of the bounded list shown on the dashboard. */
export function selectPaperReceipt(value: PaperViewSnapshotSource, binding: PaperViewBinding, receiptId: string) {
  const expected = disclosure(value.disclosure);
  sameResult(value, expected);
  account(value.account, binding, expected);
  const rows = value.receipts.filter(row => row.id === receiptId);
  if (rows.length > 1) return invalid();
  if (rows.length === 0) return undefined;
  return receipt(rows[0]!, binding, expected);
}

const unknownSchema = obj({ status: literal("unknown") });
const absentSchema = obj({ status: literal("unavailable"), reason: literal("source-unavailable") });
const observationSchema = (value: WireSchema, metadata: Record<string, WireSchema> = {}) => union(
  obj({ ...metadata, status: literal("observed"), value }), obj({ ...metadata, status: literal("unknown") }),
  obj({ ...metadata, status: literal("unavailable"), reason: literal("source-unavailable") }));
const safeInteger = { type: "integer", minimum: 0, maximum: MAX_SAFE } as const;
const nonnegativeDecimal = { type: "string", pattern: "^(0|[1-9][0-9]*)$" } as const;
const quoteAssetSchema = literal(PAPER_VIEW_ASSET);
const accountSchema = obj({ id: str, openedAtMs: safeInteger, resetFrom: nullable(str), quoteAsset: quoteAssetSchema });
const balanceSchema = obj({ accountId: str, quoteAsset: quoteAssetSchema, quoteUnits: nonnegativeDecimal,
  baseBalances: array(obj({ baseAssetId: str, baseUnits: nonnegativeDecimal, baseDecimals: unknownSchema })) });
const sharedOrder = { id: str, accountId: str, baseAssetId: str, baseDecimals: unknownSchema,
  side: choices("buy", "sell"), quoteRequestId: str, baseUnits: positiveDecimal };
const orderSchema = obj({ ...sharedOrder, createdAtMs: safeInteger });
const fillSchema = obj({ ...sharedOrder, orderId: str, quoteUnits: positiveDecimal, filledAtMs: safeInteger });
const receiptBase = { id: str, accountId: str, atMs: safeInteger };
const receiptSchema = union(
  obj({ ...receiptBase, kind: literal("founding-allocation"), account: accountSchema, quoteUnits: positiveDecimal }),
  obj({ ...receiptBase, kind: literal("order-recorded"), order: orderSchema }),
  obj({ ...receiptBase, kind: literal("fill-recorded"), fill: fillSchema }),
  obj({ ...receiptBase, kind: literal("reset"), nextAccountId: str }));
const historySchema = (item: WireSchema) => obj({ totalInSnapshot: safeInteger, displayed: { ...safeInteger, maximum: HISTORY_LIMIT },
  coverage: choices("truncated", "complete"), rows: array(item) });
const ratioSchema = obj({ numerator: decimal, denominator: positiveDecimal });
const reportingMeta = { purpose: literal(purpose) };
const lifetimeMeta = { ...reportingMeta, scope: literal(scope) };
export const paperPerformanceSchema = obj({ ...reportingMeta, accountId: str, quoteAsset: quoteAssetSchema,
  period: obj({ startsAtMs: safeInteger, endsAtMs: safeInteger }), primaryReturn: literal("time-weighted"),
  timeWeightedReturn: observationSchema(ratioSchema), moneyWeightedReturn: observationSchema(num, reportingMeta),
  flowNeutralPnl: observationSchema(decimal), fifo: obj({ scope: literal(scope),
    positions: observationSchema(array(obj({ baseAssetId: str, baseDecimals: unknownSchema, baseHeld: nonnegativeDecimal,
      costBasis: nonnegativeDecimal, averageCost: nonnegativeDecimal, realizedPnl: decimal }))),
    realizedPnl: observationSchema(decimal), unrealizedPnl: observationSchema(decimal), unvalued: observationSchema(array(str)) }),
  weightedAverageCost: observationSchema(array(obj({ baseAssetId: str, baseDecimals: unknownSchema,
    quoteAsset: quoteAssetSchema, baseHeld: nonnegativeDecimal, costBasis: ratioSchema, averageCost: nullable(ratioSchema),
    releasedCost: ratioSchema, realizedPnl: ratioSchema })), lifetimeMeta),
  roundTrips: observationSchema(safeInteger, lifetimeMeta) });
const labelSchema = {
  simulator: literal("ReferenceSimulator"), model: literal("reference-naive"), simulated: literal(true),
  verification: literal("not-verified"), statement: literal(statement), quoteAsset: quoteAssetSchema,
  disclosure: observationSchema(obj({ simulated: literal(true), verification: literal("not-verified"),
    model: literal("reference-naive"), latencyModel: obj({ kind: literal("seeded-fixed"), delayMs: safeInteger }),
    impactModel: literal("quote-only-no-additional-impact"), seed: { ...safeInteger, maximum: 0xffff_ffff }, statement: literal(statement) })),
  calibration: pendingSchema("F15"),
};
const dashboard = obj({ ...labelSchema, accountStatus: choices("active", "retired", "not-created", "unknown"),
  account: observationSchema(accountSchema), balance: observationSchema(balanceSchema), recordedThroughMs: observationSchema(safeInteger),
  orders: observationSchema(historySchema(orderSchema)), fills: observationSchema(historySchema(fillSchema)),
  receipts: observationSchema(historySchema(receiptSchema)), equity: unknownSchema,
  performance: observationSchema(paperPerformanceSchema), rank: obj({ qualificationMethod: unknownSchema, thresholds: unknownSchema, rank: unknownSchema }),
  leaderboard: literal("unassigned"), liveRewards: literal("ineligible"), resetAllocation: unknownSchema, reset: unavailableSchema });
const trade = obj({ ...labelSchema, accountStatus: choices("active", "retired", "not-created", "unknown"),
  account: observationSchema(accountSchema), balance: observationSchema(balanceSchema), recordedThroughMs: observationSchema(safeInteger),
  quote: pendingSchema("F15"), review: pendingSchema("F15"), simulate: pendingSchema("F15"),
  recordState: choices("idle", "unknown", "recorded"), receipt: union(obj({ status: literal("observed"), value: receiptSchema }), unknownSchema, absentSchema),
  settlement: unavailableSchema });
/** Paper mode and disclosure are mandatory even for an error/loading mock. */
function paperEnvelope(screen: "R2-08" | "R2-09", data: WireSchema): WireSchema {
  const envelope = r2EnvelopeSchema(screen, data, literal("paper"));
  return { ...envelope, properties: { ...envelope.properties, mode: literal("paper"), data } };
}
export const paperSchemas = { R2PaperAccount: paperEnvelope("R2-08", dashboard), R2PaperTrade: paperEnvelope("R2-09", trade) };
export const paperWire: Record<string, WireRoute> = {
  "/v1/views/r2/paper/account": { query: { ...r2ModeQuery, mode: query(literal("paper"), true) }, response: ref("R2PaperAccount") },
  "/v1/views/r2/paper/trade": { query: { ...r2ModeQuery, mode: query(literal("paper"), true), receiptId: query({ ...str, minLength: 15, maxLength: 128 }) }, response: ref("R2PaperTrade") },
};
