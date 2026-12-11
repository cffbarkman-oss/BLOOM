import { array, choices, int, literal, obj, ref, str, union, type WireRoute, type WireSchema } from "./wire-schema.js";

/** Observation rules only: no exchange orders, destinations or client-specified data points. */
export const WATCHLIST_ID_PATTERN = "^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$";
export interface MarketAlertAssetDto { readonly chain: string; readonly address: string }
export type MarketAlertConditionDto =
  | { readonly kind: "above" | "below"; readonly threshold: string }
  | { readonly kind: "percent-change"; readonly direction: "increase" | "decrease"; readonly threshold: string; readonly windowSeconds: number }
  | { readonly kind: "stale"; readonly staleSeconds: number };
export interface MarketAlertRuleInputDto {
  readonly asset: MarketAlertAssetDto;
  readonly metric: "price" | "volume" | "holders" | "liquidity";
  readonly sourceId: string;
  readonly unit: string;
  readonly intervalSeconds: number;
  readonly cooldownSeconds: number;
  readonly condition: MarketAlertConditionDto;
}
export interface MarketAlertRuleDto extends MarketAlertRuleInputDto { readonly id: string }
export interface MarketWatchlistInputDto {
  readonly assets: readonly MarketAlertAssetDto[];
  readonly rules: readonly MarketAlertRuleInputDto[];
}
export interface MarketWatchlistDto {
  readonly synthetic: true;
  readonly id: string;
  readonly assets: readonly MarketAlertAssetDto[];
  readonly rules: readonly MarketAlertRuleDto[];
}
export interface MarketWatchlistListDto { readonly synthetic: true; readonly items: readonly MarketWatchlistDto[] }
export interface MarketWatchlistDeletedDto { readonly synthetic: true; readonly deleted: true; readonly id: string }

const id = { ...str, minLength: 36, maxLength: 36, pattern: WATCHLIST_ID_PATTERN };
const identifier = { ...str, minLength: 1, maxLength: 128, pattern: "^[A-Za-z0-9][A-Za-z0-9:._-]{0,127}$(?![\\s\\S])" };
const unsignedDecimal = { ...str, maxLength: 159, pattern: "^(0|[1-9][0-9]{0,127})(\\.[0-9]{1,30})?$(?![\\s\\S])",
  description: "Exact observed reading (or percent magnitude), never an execution price." };
const condition = union(obj({ kind: choices("above", "below"), threshold: unsignedDecimal }),
  obj({ kind: literal("percent-change"), direction: choices("increase", "decrease"), threshold: { ...unsignedDecimal, pattern: "^(?=.*[1-9])(0|[1-9][0-9]{0,127})(\\.[0-9]{1,30})?$(?![\\s\\S])" },
    windowSeconds: { ...int, minimum: 1, maximum: 86_400_000, description: "Must be a positive multiple of intervalSeconds, at most 1000 buckets." } }),
  obj({ kind: literal("stale"), staleSeconds: { ...int, minimum: 1, maximum: 2_592_000 } }));
const rule = { asset: ref("MarketAlertAsset"),
  intervalSeconds: { ...int, enum: [1, 60, 300, 900, 3600, 14_400, 86_400] },
  cooldownSeconds: { ...int, minimum: 0, maximum: 2_592_000 }, condition: ref("MarketAlertCondition") };
const candles = choices("market-candles-confirmed", "market-candles-finalized");
const metricShapes = [
  { metric: literal("price"), sourceId: candles, unit: { ...identifier, pattern: "^quote:(?!unknown-per-base-unit$)[A-Za-z0-9][A-Za-z0-9:._-]*-per-base-unit$(?![\\s\\S])" } },
  { metric: literal("volume"), sourceId: candles, unit: literal("base-units") },
  { metric: literal("holders"), sourceId: { ...identifier, pattern: "^market-holders:[A-Za-z0-9][A-Za-z0-9:._-]*$(?![\\s\\S])" }, unit: literal("holders") },
  { metric: literal("liquidity"), sourceId: { ...identifier, pattern: "^market-liquidity:[A-Za-z0-9][A-Za-z0-9:._-]*$(?![\\s\\S])" }, unit: literal("usd-observed") },
];
const ruleSchema = (assignedId: boolean): WireSchema =>
  union(...metricShapes.map(metric => obj({ ...rule, ...metric, ...(assignedId ? { id } : {}) })));
const assets: WireSchema = { ...array(ref("MarketAlertAsset")), maxItems: 50, description: "Distinct chain/address pairs." };
const rules = (name: string): WireSchema => ({ ...array(ref(name)), maxItems: 50, description: "Rules must name an asset in this watchlist." });
export const watchlistSchemas = {
  MarketAlertAsset: obj({ chain: identifier, address: identifier }),
  MarketAlertCondition: condition,
  MarketAlertRuleInput: ruleSchema(false),
  MarketAlertRule: ruleSchema(true),
  MarketWatchlistInput: obj({ assets, rules: rules("MarketAlertRuleInput") }),
  MarketWatchlist: obj({ synthetic: literal(true), id, assets, rules: rules("MarketAlertRule") }),
  MarketWatchlistList: obj({ synthetic: literal(true), items: array(ref("MarketWatchlist")) }),
  MarketWatchlistDeleted: obj({ synthetic: literal(true), deleted: literal(true), id }),
};
export const watchlistWire: Record<string, WireRoute> = {
  "/v1/alerts/watchlists": { response: ref("MarketWatchlistList") },
  "/v1/alerts/watchlists/create": { body: ref("MarketWatchlistInput"), response: ref("MarketWatchlist") },
  "/v1/alerts/watchlists/:watchlistId": { response: ref("MarketWatchlist") },
  "/v1/alerts/watchlists/:watchlistId/update": { body: ref("MarketWatchlistInput"), response: ref("MarketWatchlist") },
  "/v1/alerts/watchlists/:watchlistId/delete": { response: ref("MarketWatchlistDeleted") },
};
