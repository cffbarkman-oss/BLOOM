/** Explicit contracts for local synthetic paper records. No quote/fill submission surface. */
import { array, choices, literal, nullable, obj, positiveDecimal, query, ref, str, union, type WireRoute } from "./wire-schema.js";
import { paperPerformanceSchema, type PaperViewDisclosure, type selectPerformance } from "./views/r2/paper.js";

export interface PaperRecordContextDto {
  readonly mode: "paper";
  readonly simulator: "reference-naive";
  readonly disclosure: PaperViewDisclosure;
}

export type PaperRecordReasonDto = "unknown-quote" | "unavailable-quote" | "quote-mismatch" | "invalid-quote" |
  "insufficient-paper-balance" | "user-cancelled" | "account-reset";
export type PaperRecordStatusDto = "open" | "filled" | "rejected" | "cancelled";
export interface PaperRecordIntentDto {
  readonly mode: "paper";
  readonly kind: "market" | "limit";
  readonly side: "buy" | "sell";
  readonly baseAssetId: string;
  readonly baseUnits: string;
  readonly quoteRequestId: string;
  readonly limitQuoteUnits: string | null;
}
interface PaperOrderFieldsDto extends PaperRecordContextDto {
  readonly id: string;
  readonly accountId: string;
  readonly side: "buy" | "sell";
  readonly baseAssetId: string;
  readonly baseUnits: string;
  readonly quoteRequestId: string;
}
export interface PaperRecordFillDto extends PaperOrderFieldsDto {
  readonly orderId: string;
  readonly quoteUnits: string;
  readonly filledAtMs: number;
}
export interface PaperRecordTransitionDto extends PaperRecordContextDto {
  readonly status: PaperRecordStatusDto;
  readonly atMs: number;
  readonly reason: PaperRecordReasonDto | null;
}
export interface PaperOrderRecordDto extends PaperOrderFieldsDto, Omit<PaperRecordIntentDto, keyof PaperOrderFieldsDto> {
  readonly status: PaperRecordStatusDto;
  readonly updatedAtMs: number;
  readonly createdAtMs: number;
  readonly fill: PaperRecordFillDto | null;
  readonly reason: PaperRecordReasonDto | null;
  readonly transitions: readonly PaperRecordTransitionDto[];
}
export interface PaperRecordHistoryDto extends PaperRecordContextDto {
  readonly records: readonly PaperOrderRecordDto[];
  readonly nextCursor: string | null;
}
export interface PaperRecordAccountDto extends PaperRecordContextDto {
  readonly accountId: string;
  readonly openedAtMs: number;
  readonly resetFrom: string | null;
  readonly status: "active" | "retired";
  readonly quoteAsset: "paper-usd-cent";
  readonly recordedThroughMs: number;
  readonly quoteUnits: string;
  readonly baseBalances: readonly { readonly baseAssetId: string; readonly baseUnits: string }[];
}
export interface PaperRecordMutationDto extends PaperRecordContextDto {
  readonly action: "created-account" | "created-order" | "cancelled-order" | "reset-account";
  readonly accountId: string;
  readonly orderId: string | null;
  readonly archiveAccountId: string | null;
}
export interface PaperRecordExportDto extends PaperRecordContextDto {
  readonly accountId: string;
  readonly format: "json" | "csv";
  /** Exact serialized file content, not an executable price or a numeric JSON amount. */
  readonly content: string;
}
export interface PaperRecordPerformanceDto extends PaperRecordContextDto {
  readonly accountId: string;
  readonly purpose: "reporting-only";
  readonly performance: { readonly status: "observed"; readonly value: ReturnType<typeof selectPerformance> } |
    { readonly status: "unavailable"; readonly reason: "source-unavailable" };
}
export interface PaperRecordRulesDto extends PaperRecordContextDto {
  readonly accountId: string;
  readonly status: "unavailable";
  readonly reason: "owner-decision";
}

const id = { ...str, minLength: 1, maxLength: 128, pattern: "^[A-Za-z0-9][A-Za-z0-9:._-]{0,127}$" };
const observedId = { ...str, minLength: 1, maxLength: 128, pattern: "^[^\\s/\\\\\\u0000-\\u001f\\u007f]+$" };
const accountId = { ...id, pattern: "^paper:account:[A-Za-z0-9:._-]+$" };
const orderId = { ...id, pattern: "^paper:order:[A-Za-z0-9:._-]+$" };
const fillId = { ...id, pattern: "^paper:fill:[A-Za-z0-9:._-]+$" };
const reason = choices("unknown-quote", "unavailable-quote", "quote-mismatch", "invalid-quote",
  "insufficient-paper-balance", "user-cancelled", "account-reset");
const safeInteger = { type: "integer", minimum: 0, maximum: Number.MAX_SAFE_INTEGER } as const;
const boundedAmount = { ...positiveDecimal, maxLength: 128 };
const nonnegativeDecimal = { ...str, pattern: "^(0|[1-9][0-9]*)$" };
const disclosure = obj({
  simulated: literal(true), verification: literal("not-verified"), model: literal("reference-naive"),
  latencyModel: obj({ kind: literal("seeded-fixed"), delayMs: safeInteger }),
  impactModel: literal("quote-only-no-additional-impact"), seed: { ...safeInteger, maximum: 0xffff_ffff },
  statement: literal("Simulated results only; not live or verified performance."),
});
const mode = literal("paper");
const context = { mode, simulator: literal("reference-naive"), disclosure };
const status = choices("open", "filled", "rejected", "cancelled");
const kind = choices("market", "limit");
const side = choices("buy", "sell");
const intent = { side, baseAssetId: id, baseUnits: boundedAmount, quoteRequestId: id };
const order = { ...context, ...intent, baseUnits: positiveDecimal, baseAssetId: observedId, quoteRequestId: observedId, id: orderId, accountId };
const format = choices("json", "csv");
export const paperRecordSchemas = {
  PaperRecordIntentDto: union(
    obj({ mode, ...intent, kind: literal("market"), limitQuoteUnits: literal(null) }),
    obj({ mode, ...intent, kind: literal("limit"), limitQuoteUnits: boundedAmount })),
  PaperRecordFillDto: obj({ ...order, id: fillId, orderId, quoteUnits: positiveDecimal, filledAtMs: safeInteger }),
  PaperRecordTransitionDto: obj({ ...context, status, atMs: safeInteger, reason: nullable(reason) }),
  PaperOrderRecordDto: obj({ ...order, kind, limitQuoteUnits: nullable(positiveDecimal), status, updatedAtMs: safeInteger,
    createdAtMs: safeInteger, fill: nullable(ref("PaperRecordFillDto")), reason: nullable(reason),
    transitions: array(ref("PaperRecordTransitionDto")) }),
  PaperRecordHistoryDto: obj({ ...context, records: array(ref("PaperOrderRecordDto")), nextCursor: nullable(str) }),
  PaperRecordAccountDto: obj({ ...context, accountId, openedAtMs: safeInteger, resetFrom: nullable(accountId),
    status: choices("active", "retired"), quoteAsset: literal("paper-usd-cent"), recordedThroughMs: safeInteger,
    quoteUnits: nonnegativeDecimal, baseBalances: array(obj({ baseAssetId: observedId, baseUnits: nonnegativeDecimal })) }),
  PaperRecordMutationDto: obj({ ...context, action: choices("created-account", "created-order", "cancelled-order", "reset-account"),
    accountId, orderId: nullable(orderId), archiveAccountId: nullable(accountId) }),
  PaperRecordExportDto: obj({ ...context, accountId, format, content: str }),
  PaperRecordPerformanceDto: obj({ ...context, accountId, purpose: literal("reporting-only"),
    performance: union(obj({ status: literal("observed"), value: paperPerformanceSchema }),
      obj({ status: literal("unavailable"), reason: literal("source-unavailable") })) }),
  PaperRecordRulesDto: obj({ ...context, accountId, status: literal("unavailable"), reason: literal("owner-decision") }),
};
const readQuery = { mode: query(mode, true) };
const modeBody = obj({ mode });
const mutation = ref("PaperRecordMutationDto");
export const paperRecordWire: Record<string, WireRoute> = {
  "/v1/paper/accounts": { body: modeBody, response: mutation },
  "/v1/paper/accounts/:accountId": { query: readQuery, response: ref("PaperRecordAccountDto") },
  "/v1/paper/accounts/:accountId/orders": { query: { ...readQuery, limit: query({ ...safeInteger, minimum: 1, maximum: 200 }), cursor: query(str) },
    response: ref("PaperRecordHistoryDto") },
  "/v1/paper/accounts/:accountId/orders/create": { body: ref("PaperRecordIntentDto"), response: mutation },
  "/v1/paper/accounts/:accountId/orders/:orderId/cancel": { body: modeBody, response: mutation },
  "/v1/paper/accounts/:accountId/reset": { body: obj({ mode, confirm: literal(true) }), response: mutation },
  "/v1/paper/accounts/:accountId/archive": { query: readQuery, response: ref("PaperRecordAccountDto") },
  "/v1/paper/accounts/:accountId/export": { query: { ...readQuery, format: query(format, true) }, response: ref("PaperRecordExportDto") },
  "/v1/paper/accounts/:accountId/performance": { query: readQuery, response: ref("PaperRecordPerformanceDto") },
  "/v1/paper/accounts/:accountId/rules": { query: readQuery, response: ref("PaperRecordRulesDto") },
};
