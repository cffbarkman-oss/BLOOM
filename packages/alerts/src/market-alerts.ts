import { translate, type Locale } from "@bark/i18n";
import { createHash, randomUUID } from "node:crypto";
import { requireReconCompliance, type PrivacyExportRow, type PrivacyJsonScalar,
  type PrivacyRetentionFacts, type PrivacyStorePort } from "@bark/compliance";

/** Synthetic, informational observations only; never a source of an executable price. */
export interface MarketAlertAsset {
  readonly chain: string;
  readonly address: string;
}
export type MarketAlertMetric = "price" | "volume" | "holders" | "liquidity";
export type MarketAlertCondition =
  | { readonly kind: "above" | "below"; readonly threshold: string }
  | { readonly kind: "percent-change"; readonly direction: "increase" | "decrease";
      readonly threshold: string; readonly windowSeconds: number }
  | { readonly kind: "stale"; readonly staleSeconds: number };
export interface MarketAlertRuleInput {
  readonly asset: MarketAlertAsset;
  readonly metric: MarketAlertMetric;
  readonly sourceId: string;
  readonly unit: string;
  readonly intervalSeconds: number;
  readonly cooldownSeconds: number;
  readonly condition: MarketAlertCondition;
}
export interface MarketAlertRule extends MarketAlertRuleInput { readonly id: string }
export interface MarketWatchlistInput {
  readonly assets: readonly MarketAlertAsset[];
  readonly rules: readonly MarketAlertRuleInput[];
}
export interface MarketWatchlist {
  readonly synthetic: true;
  readonly id: string;
  readonly assets: readonly MarketAlertAsset[];
  readonly rules: readonly MarketAlertRule[];
}
export interface MarketAlertRatio {
  readonly numerator: string;
  readonly denominator: string;
}
export interface MarketAlertObservation {
  readonly synthetic: true;
  readonly asset: MarketAlertAsset;
  readonly metric: MarketAlertMetric;
  readonly sourceId: string;
  readonly unit: string;
  readonly intervalSeconds: number;
  /** UTC bucket end (exclusive), not receipt time or a still-open candle. */
  readonly closedAt: number;
  /** Unknown is null. Never use a missing candle or snapshot as zero. */
  readonly value: MarketAlertRatio | null;
  readonly sourceHref: string;
}
export interface MarketAlertFire {
  readonly synthetic: true;
  readonly ownerId: string;
  readonly watchlistId: string;
  readonly ruleId: string;
  readonly eventId: string;
  readonly observedAt: number;
  readonly sourceHref: string;
  readonly message: string;
}
// Store the original English occurrence string independently of rendering locale.
// Locale selection never changes fire identity, qualification or stored facts.
function marketMessage(kind: MarketAlertCondition["kind"], locale: Locale): string {
  return kind === "stale" ? translate("alert.market.stale", {}, locale) :
    kind === "above" ? translate("alert.market.above", {}, locale) :
    kind === "below" ? translate("alert.market.below", {}, locale) :
    translate("alert.market.percent-change", {}, locale);
}
export interface MarketAlertOptions {
  readonly synthetic: true;
  readonly maxWatchlistsPerUser?: number;
  readonly maxOwners?: number;
}
export class MarketAlertInputError extends Error {
  override readonly name = "MarketAlertInputError";
}

const intervals: Readonly<Record<number, string>> = Object.freeze({
  1: "1s", 60: "1m", 300: "5m", 900: "15m", 3600: "1h", 14400: "4h", 86400: "1d",
});
const MAX_DURATION = 30 * 86400;
const MAX_CANDLES = 1000;
const MAX_ITEMS = 50;
const MAX_TOTAL_RULES = 5000;
const MAX_FIRES = 128;
const identifierPattern = /^[A-Za-z0-9][A-Za-z0-9:._-]{0,127}$/u;
const ownerPattern = /^[A-Za-z0-9][A-Za-z0-9:._-]{0,199}$/u;
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;
// An S70 candle volume may sum many 128-digit observations; retain a
// bounded extra sixteen digits for aggregate readings.
const integerPattern = /^(0|[1-9][0-9]{0,143})$/u;
const decimalPattern = /^(0|[1-9][0-9]{0,127})(\.[0-9]{1,30})?$/u;
type Fraction = { readonly n: bigint; readonly d: bigint };
function invalid(): never { throw new MarketAlertInputError("invalid synthetic market alert input"); }
function limit(): never { throw new MarketAlertInputError("synthetic market alert capacity limit reached"); }
function identifier(value: unknown): value is string {
  return typeof value === "string" && identifierPattern.test(value) && !/[\s\u0000-\u001f]/u.test(value);
}
function validOwner(value: unknown): value is string {
  return typeof value === "string" && ownerPattern.test(value) && !/[\s\u0000-\u001f]/u.test(value);
}
function owner(value: unknown): asserts value is string { if (!validOwner(value)) invalid(); }
function validUuid(value: unknown): value is string {
  return typeof value === "string" && value.length === 36 && uuidPattern.test(value);
}
function uuid(value: unknown): asserts value is string { if (!validUuid(value)) invalid(); }
function time(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 &&
    Number.isFinite(new Date(value * 1000).getTime());
}
function integral(value: unknown, min: number, max: number): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= min && value <= max;
}
function fields(value: unknown, names: readonly string[]): Record<string, unknown> {
  if (!value || typeof value !== "object" || Object.getPrototypeOf(value) !== Object.prototype ||
      Reflect.ownKeys(value).length !== names.length) return invalid();
  const checked: [string, unknown][] = [];
  for (const name of names) {
    const desc = Object.getOwnPropertyDescriptor(value, name);
    if (!desc?.enumerable || !("value" in desc)) return invalid();
    checked.push([name, desc.value]);
  }
  return Object.fromEntries(checked);
}
function boundedArray(value: unknown): readonly unknown[] {
  if (!Array.isArray(value) || Object.getPrototypeOf(value) !== Array.prototype || value.length > MAX_ITEMS ||
      Reflect.ownKeys(value).length !== value.length + 1) return invalid();
  const result: unknown[] = [];
  for (let i = 0; i < value.length; i++) {
    const desc = Object.getOwnPropertyDescriptor(value, String(i));
    if (!desc?.enumerable || !("value" in desc)) return invalid();
    result.push(desc.value);
  }
  return result;
}
function assetOf(value: unknown): MarketAlertAsset {
  const { chain, address } = fields(value, ["chain", "address"]);
  if (!identifier(chain) || !identifier(address)) return invalid();
  return Object.freeze({ chain, address });
}
function assetKey(asset: MarketAlertAsset): string { return JSON.stringify([asset.chain, asset.address]); }
function fraction(value: string): Fraction {
  const [whole, decimal = ""] = value.split(".");
  return { n: BigInt(whole! + decimal), d: 10n ** BigInt(decimal.length) };
}
function threshold(value: unknown, positive = false): string {
  if (typeof value !== "string" || !decimalPattern.test(value) || /\s/u.test(value) ||
      (positive && fraction(value).n === 0n)) return invalid();
  return value;
}
function marketMetric(value: unknown): value is MarketAlertMetric {
  return value === "price" || value === "volume" || value === "holders" || value === "liquidity";
}
function validSeries(metric: unknown, sourceId: unknown, unit: unknown, interval: unknown):
  metric is MarketAlertMetric {
  if (!marketMetric(metric) || !identifier(sourceId) || !identifier(unit) ||
      typeof interval !== "number" || !Object.hasOwn(intervals, interval)) return false;
  if (metric === "price" || metric === "volume") {
    if (sourceId !== "market-candles-finalized" && sourceId !== "market-candles-confirmed") return false;
    if (metric === "volume") return unit === "base-units";
    const prefix = "quote:", suffix = "-per-base-unit";
    const mint = unit.slice(prefix.length, -suffix.length);
    return unit.startsWith(prefix) && unit.endsWith(suffix) && identifier(mint) && mint !== "unknown";
  }
  if (metric === "holders") return unit === "holders" &&
    sourceId.startsWith("market-holders:") && identifier(sourceId.slice("market-holders:".length));
  return unit === "usd-observed" && sourceId.startsWith("market-liquidity:") &&
    identifier(sourceId.slice("market-liquidity:".length));
}
function conditionOf(value: unknown, interval: number): MarketAlertCondition {
  const kind = value && typeof value === "object" ? Object.getOwnPropertyDescriptor(value, "kind")?.value : undefined;
  if (kind === "above" || kind === "below") {
    const row = fields(value, ["kind", "threshold"]);
    return Object.freeze({ kind, threshold: threshold(row.threshold) });
  }
  if (kind === "percent-change") {
    const row = fields(value, ["kind", "direction", "threshold", "windowSeconds"]);
    if ((row.direction !== "increase" && row.direction !== "decrease") ||
      !integral(row.windowSeconds, interval, interval * MAX_CANDLES) || row.windowSeconds % interval !== 0) return invalid();
    return Object.freeze({ kind, direction: row.direction, threshold: threshold(row.threshold, true),
      windowSeconds: row.windowSeconds });
  }
  if (kind === "stale") {
    const { staleSeconds } = fields(value, ["kind", "staleSeconds"]);
    if (!integral(staleSeconds, 1, MAX_DURATION)) return invalid();
    return Object.freeze({ kind, staleSeconds });
  }
  return invalid();
}
function ruleOf(value: unknown, membership: ReadonlySet<string>): MarketAlertRuleInput {
  const row = fields(value, ["asset", "metric", "sourceId", "unit", "intervalSeconds", "cooldownSeconds", "condition"]);
  const asset = assetOf(row.asset);
  if (!membership.has(assetKey(asset)) || !validSeries(row.metric, row.sourceId, row.unit, row.intervalSeconds) ||
      !integral(row.cooldownSeconds, 0, MAX_DURATION)) return invalid();
  const intervalSeconds = row.intervalSeconds as number;
  return Object.freeze({ asset, metric: row.metric, sourceId: row.sourceId as string, unit: row.unit as string,
    intervalSeconds, cooldownSeconds: row.cooldownSeconds, condition: conditionOf(row.condition, intervalSeconds) });
}
function inputOf(value: unknown): MarketWatchlistInput {
  const row = fields(value, ["assets", "rules"]);
  const assets = boundedArray(row.assets).map(assetOf);
  const membership = new Set(assets.map(assetKey));
  if (membership.size !== assets.length) return invalid();
  return { assets: Object.freeze(assets), rules: Object.freeze(boundedArray(row.rules).map(entry => ruleOf(entry, membership))) };
}
function ratioOf(value: unknown, metric: MarketAlertMetric): Fraction | null {
  if (value === null) return null;
  const { numerator, denominator } = fields(value, ["numerator", "denominator"]);
  if (typeof numerator !== "string" || typeof denominator !== "string" || /\s/u.test(numerator + denominator) ||
      !integerPattern.test(numerator) || !integerPattern.test(denominator) || denominator === "0" ||
      (metric === "price" && numerator === "0") ||
      ((metric === "volume" || metric === "holders") && denominator !== "1")) return invalid();
  return { n: BigInt(numerator), d: BigInt(denominator) };
}
function sourceLink(row: Omit<MarketAlertObservation, "value">): boolean {
  if (typeof row.sourceHref !== "string" || row.sourceHref.length > 1024) return false;
  if (row.metric === "price" || row.metric === "volume") {
    const { asset, intervalSeconds, closedAt } = row;
    const track = row.sourceId === "market-candles-finalized" ? "finalized" : "confirmed";
    return row.sourceHref === `/v1/market/${encodeURIComponent(asset.address)}/candles?chain=${encodeURIComponent(asset.chain)}&interval=${intervals[intervalSeconds]}&commitment=${track}&from=${closedAt - intervalSeconds}&to=${closedAt}`;
  }
  const prefix = "/market/projects/", suffix = row.metric === "holders" ? "/holders" : "";
  if (!row.sourceHref.startsWith(prefix) || !row.sourceHref.endsWith(suffix)) return false;
  const encoded = row.sourceHref.slice(prefix.length, suffix === "" ? undefined : -suffix.length);
  try {
    const project = decodeURIComponent(encoded);
    return identifier(project) && encodeURIComponent(project) === encoded;
  } catch { return false; }
}
type CheckedObservation = Omit<MarketAlertObservation, "value"> & { readonly value: Fraction | null };
function observationOf(value: unknown, now: number): CheckedObservation {
  const row = fields(value, ["synthetic", "asset", "metric", "sourceId", "unit", "intervalSeconds", "closedAt", "value", "sourceHref"]);
  if (row.synthetic !== true || !validSeries(row.metric, row.sourceId, row.unit, row.intervalSeconds) ||
      !time(row.closedAt) || row.closedAt > now) return invalid();
  const intervalSeconds = row.intervalSeconds as number;
  if (row.closedAt < intervalSeconds || row.closedAt % intervalSeconds !== 0) return invalid();
  const result: CheckedObservation = { synthetic: true, asset: assetOf(row.asset), metric: row.metric,
    sourceId: row.sourceId as string, unit: row.unit as string, intervalSeconds, closedAt: row.closedAt,
    value: ratioOf(row.value, row.metric), sourceHref: row.sourceHref as string };
  if (!sourceLink(result)) return invalid();
  return result;
}
function compare(a: Fraction, b: Fraction): number {
  const left = a.n * b.d, right = b.n * a.d;
  return left < right ? -1 : left > right ? 1 : 0;
}
function percent(current: Fraction, baseline: Fraction, direction: "increase" | "decrease", target: Fraction): boolean {
  // Reporting-only exact comparison of observed ratios. A missing/zero
  // reference cannot establish a percent change.
  if (baseline.n === 0n) return false;
  const before = baseline.n * current.d, after = current.n * baseline.d;
  const difference = direction === "increase" ? after - before : before - after;
  return difference * 100n * target.d >= before * target.n;
}
function seriesKey(value: Pick<MarketAlertRuleInput, "asset" | "metric" | "sourceId" | "unit" | "intervalSeconds">): string {
  return JSON.stringify([assetKey(value.asset), value.metric, value.sourceId, value.unit, value.intervalSeconds]);
}
interface RuleState {
  readonly ownerId: string;
  readonly watchlistId: string;
  readonly rule: MarketAlertRule;
  readonly series: string;
  readonly initialClock: number;
  readonly history: Array<{ readonly at: number; readonly value: Fraction }>;
  readonly fires: Map<string, MarketAlertFire>;
  lastClosed?: number;
  lastKnown?: { readonly at: number; readonly sourceHref: string };
  lastFired?: number;
  staleConsumed?: boolean;
}

/**
 * Owner-private synthetic watchlists and bounded event-time rule evaluator.
 * TODO(frontier: F14): Q05 approved privacy, scope, retention, deletion,
 * audience and source disclosures are required before actual deployment.
 * TODO(Q08): durable stores, clocks, dedupe and restore fencing.
 * No HTTP source ingress, polling, network sends or executable market inputs.
 */
export class MarketAlertService {
  readonly #maxOwners: number;
  readonly #maxWatchlists: number;
  readonly #owners = new Map<string, Map<string, MarketWatchlist>>();
  readonly #tombstones = new Set<string>();
  readonly #states = new Map<string, RuleState>();
  #lastTime = 0;

  constructor(options: MarketAlertOptions) {
    requireReconCompliance("privacy");
    if (options?.synthetic !== true) invalid();
    this.#maxOwners = options.maxOwners ?? 100;
    this.#maxWatchlists = options.maxWatchlistsPerUser ?? 20;
    if (!integral(this.#maxOwners, 1, 1000) || !integral(this.#maxWatchlists, 1, 20)) invalid();
  }

  #ownerLists(ownerId: string): Map<string, MarketWatchlist> | undefined {
    requireReconCompliance("privacy");
    owner(ownerId);
    return this.#tombstones.has(ownerId) ? undefined : this.#owners.get(ownerId);
  }
  list(ownerId: string): readonly MarketWatchlist[] {
    return Object.freeze([...(this.#ownerLists(ownerId)?.values() ?? [])]);
  }
  get(ownerId: string, id: string): MarketWatchlist | null {
    uuid(id);
    return this.#ownerLists(ownerId)?.get(id) ?? null;
  }
  #ownerPopulation(): number {
    return this.#tombstones.size + [...this.#owners.keys()].filter(subject => !this.#tombstones.has(subject)).length;
  }
  #makeList(id: string, input: MarketWatchlistInput): MarketWatchlist {
    return Object.freeze({ synthetic: true, id, assets: input.assets, rules: Object.freeze(
      input.rules.map(rule => Object.freeze({ ...rule, id: randomUUID() }))) });
  }
  #install(ownerId: string, list: MarketWatchlist, now: number): void {
    for (const rule of list.rules) {
      this.#states.set(rule.id, { ownerId, watchlistId: list.id, rule, series: seriesKey(rule),
        initialClock: now, history: [], fires: new Map() });
    }
  }
  #removeRules(list: MarketWatchlist): void { for (const rule of list.rules) this.#states.delete(rule.id); }
  /** Trusted metadata clock fences new rule incarnations against pre-create
   * closes without evaluating any observation or dispatching a stale notice. */
  create(ownerId: string, value: MarketWatchlistInput, now = this.#lastTime): MarketWatchlist {
    const current = this.#ownerLists(ownerId);
    if (!time(now) || now < this.#lastTime) invalid();
    if (this.#tombstones.has(ownerId)) return invalid();
    const input = inputOf(value);
    if ((current?.size ?? 0) >= this.#maxWatchlists || this.#states.size + input.rules.length > MAX_TOTAL_RULES ||
      (!current && this.#ownerPopulation() >= this.#maxOwners)) return limit();
    requireReconCompliance("privacy");
    const lists = current ?? new Map<string, MarketWatchlist>();
    const list = this.#makeList(randomUUID(), input);
    lists.set(list.id, list);
    this.#owners.set(ownerId, lists);
    this.#install(ownerId, list, now);
    this.#lastTime = now;
    return list;
  }
  update(ownerId: string, id: string, value: MarketWatchlistInput, now = this.#lastTime): MarketWatchlist | null {
    uuid(id);
    const lists = this.#ownerLists(ownerId);
    if (!time(now) || now < this.#lastTime) invalid();
    const previous = lists?.get(id);
    if (!previous) return null;
    const input = inputOf(value);
    if (this.#states.size - previous.rules.length + input.rules.length > MAX_TOTAL_RULES) return limit();
    requireReconCompliance("privacy");
    const next = this.#makeList(id, input);
    this.#removeRules(previous);
    lists!.set(id, next);
    this.#install(ownerId, next, now);
    this.#lastTime = now;
    return next;
  }
  delete(ownerId: string, id: string): boolean {
    uuid(id);
    const lists = this.#ownerLists(ownerId);
    const previous = lists?.get(id);
    if (!previous) return false;
    this.#removeRules(previous);
    lists!.delete(id);
    if (lists!.size === 0) this.#owners.delete(ownerId);
    return true;
  }
  hasRule(ownerId: string, ruleId: string): boolean {
    requireReconCompliance("privacy");
    return validOwner(ownerId) && validUuid(ruleId) && !this.#tombstones.has(ownerId) &&
      this.#states.get(ruleId)?.ownerId === ownerId;
  }
  getOccurrence(ownerId: string, ruleId: string, observedAt: number, eventId: string): MarketAlertFire | null {
    requireReconCompliance("publication");
    if (!this.hasRule(ownerId, ruleId) || !time(observedAt) || typeof eventId !== "string") return null;
    const fire = this.#states.get(ruleId)?.fires.get(eventId);
    return fire?.observedAt === observedAt ? fire : null;
  }
  allowsOccurrence(ownerId: string, ruleId: string, observedAt: number, eventId: string): boolean {
    return this.getOccurrence(ownerId, ruleId, observedAt, eventId) !== null;
  }
  allowsFire(fire: MarketAlertFire): boolean {
    requireReconCompliance("publication");
    if (fire?.synthetic !== true) return false;
    const current = this.getOccurrence(fire.ownerId, fire.ruleId, fire.observedAt, fire.eventId);
    return current !== null && current.watchlistId === fire.watchlistId &&
      current.sourceHref === fire.sourceHref && current.message === fire.message;
  }

  /** Read-only localized presentation of a still-qualified occurrence. Do not
   * infer an alert kind from caller-supplied prose or trust a detached fire. */
  localizeFire(fire: MarketAlertFire, locale: Locale): string | null {
    if (!this.allowsFire(fire)) return null;
    const state = this.#states.get(fire.ruleId);
    return state ? marketMessage(state.rule.condition.kind, locale) : null;
  }

  #clock(now: number): void {
    requireReconCompliance("privacy");
    requireReconCompliance("publication");
    if (!time(now) || now < this.#lastTime) invalid();
  }
  #fire(state: RuleState, at: number, sourceHref: string): MarketAlertFire | null {
    if (state.lastFired !== undefined && (at <= state.lastFired || at - state.lastFired < state.rule.cooldownSeconds))
      return null;
    const kind = state.rule.condition.kind;
    const message = marketMessage(kind, "en");
    const fire: MarketAlertFire = Object.freeze({ synthetic: true, ownerId: state.ownerId, watchlistId: state.watchlistId,
      ruleId: state.rule.id, observedAt: at, sourceHref, message,
      eventId: "market-alert:" + createHash("sha256").update(JSON.stringify([state.rule.id, kind, at])).digest("hex") });
    state.lastFired = at;
    state.fires.set(fire.eventId, fire);
    if (state.fires.size > MAX_FIRES) state.fires.delete(state.fires.keys().next().value!);
    return fire;
  }

  /** Trusted host submits a closed synthetic observation, never a request-body
   * event. First accepted close seals that rule's bucket. Corrections and late
   * older buckets cannot rewrite earlier notifications or trigger retroactively. */
  ingest(observation: MarketAlertObservation, now: number): readonly MarketAlertFire[] {
    this.#clock(now);
    const reading = observationOf(observation, now);
    this.#clock(now);
    this.#lastTime = now;
    const key = seriesKey(reading);
    const fires: MarketAlertFire[] = [];
    for (const state of this.#states.values()) {
      if (this.#tombstones.has(state.ownerId) || key !== state.series || reading.closedAt <= state.initialClock ||
        (state.lastClosed !== undefined && reading.closedAt <= state.lastClosed)) continue;
      const condition = state.rule.condition;
      const previousAt = state.lastClosed;
      state.lastClosed = reading.closedAt;
      if (reading.value === null) {
        state.history.length = 0;
        continue;
      }
      state.lastKnown = { at: reading.closedAt, sourceHref: reading.sourceHref };
      if (condition.kind === "stale") {
        // A late known read which is already stale at ingest cannot restore
        // freshness, or create a delayed second stale event after a tick.
        if (reading.closedAt + condition.staleSeconds > now) state.staleConsumed = false;
        continue;
      }
      if (previousAt === undefined || reading.closedAt - previousAt !== state.rule.intervalSeconds) state.history.length = 0;
      const history = state.history;
      let matches = false;
      if (condition.kind === "above" || condition.kind === "below") {
        const previous = history.at(-1);
        if (previous) {
          const target = fraction(condition.threshold);
          const before = compare(previous.value, target), after = compare(reading.value, target);
          matches = condition.kind === "above" ? before <= 0 && after > 0 : before >= 0 && after < 0;
        }
        history.length = 0;
        history.push({ at: reading.closedAt, value: reading.value });
      } else if (condition.kind === "percent-change") {
        const baselineAt = reading.closedAt - condition.windowSeconds;
        while (history.length > 0 && history[0]!.at < baselineAt) history.shift();
        const baseline = history[0];
        matches = baseline?.at === baselineAt &&
          percent(reading.value, baseline.value, condition.direction, fraction(condition.threshold));
        history.push({ at: reading.closedAt, value: reading.value });
      }
      if (matches) {
        const fire = this.#fire(state, reading.closedAt, reading.sourceHref);
        if (fire) fires.push(fire);
      }
    }
    return Object.freeze(fires);
  }

  /** Trusted monotonic clock, not a guessed missing bucket. Stale notices
   * require a known prior observation, and are one-shot per freshness episode. */
  tick(now: number): readonly MarketAlertFire[] {
    this.#clock(now);
    this.#lastTime = now;
    const fires: MarketAlertFire[] = [];
    for (const state of this.#states.values()) {
      if (this.#tombstones.has(state.ownerId) || state.rule.condition.kind !== "stale" ||
        !state.lastKnown || state.staleConsumed) continue;
      const deadline = state.lastKnown.at + state.rule.condition.staleSeconds;
      if (deadline > now) continue;
      state.staleConsumed = true;
      const fire = this.#fire(state, deadline, state.lastKnown.sourceHref);
      if (fire) fires.push(fire);
    }
    return Object.freeze(fires);
  }

  /** Actual process-local watchlist adapter. The caller supplies retention
   * facts; missing trigger/hold is unknown. It does not represent unrelated
   * legacy alert/watchlist or notification stores, or any downstream copies. */
  privacyPort(retentionFacts: (subject: string) => PrivacyRetentionFacts =
    () => ({ triggerAt: null, hold: "unknown" })): PrivacyStorePort {
    requireReconCompliance("privacy");
    const row = (subject: string, values: Readonly<Record<string, PrivacyJsonScalar>>): PrivacyExportRow =>
      ({ fields: Object.entries(values).map(([name, value]) => ({ name, value, subject, disclosure: "subject-only" })) });
    return Object.freeze({
      synthetic: true as const, id: "market-alert-watchlists",
      exportRows: (subject: string) => {
        const lists = this.#ownerLists(subject);
        const rows: PrivacyExportRow[] = [];
        for (const list of lists?.values() ?? []) {
          rows.push(row(subject, { synthetic: true, record: "watchlist", watchlistId: list.id }));
          for (const asset of list.assets) rows.push(row(subject,
            { synthetic: true, record: "asset", watchlistId: list.id, chain: asset.chain, address: asset.address }));
          for (const rule of list.rules) {
            const state = this.#states.get(rule.id)!;
            rows.push(row(subject, { synthetic: true, record: "rule", watchlistId: list.id, ruleId: rule.id,
              chain: rule.asset.chain, address: rule.asset.address, sourceId: rule.sourceId, unit: rule.unit,
              metric: rule.metric, intervalSeconds: rule.intervalSeconds, cooldownSeconds: rule.cooldownSeconds,
              ...rule.condition, initialClock: state.initialClock, lastClosedAt: state.lastClosed ?? null,
              lastKnownAt: state.lastKnown?.at ?? null, lastKnownHref: state.lastKnown?.sourceHref ?? null,
              lastFiredAt: state.lastFired ?? null, staleConsumed: state.staleConsumed ?? null }));
            for (const reading of state.history) rows.push(row(subject, { synthetic: true, record: "history",
              ruleId: rule.id, at: reading.at, numerator: reading.value.n.toString(), denominator: reading.value.d.toString() }));
            for (const fire of state.fires.values()) rows.push(row(subject, { synthetic: true, record: "fire",
              ruleId: rule.id, eventId: fire.eventId, observedAt: fire.observedAt,
              sourceHref: fire.sourceHref, message: fire.message }));
          }
        }
        return rows;
      },
      retentionFacts: (subject: string) => {
        requireReconCompliance("privacy"); owner(subject);
        return retentionFacts(subject);
      },
      tombstone: (subject: string) => {
        requireReconCompliance("privacy"); owner(subject);
        if (this.#tombstones.has(subject)) return;
        if (!this.#owners.has(subject) && this.#ownerPopulation() >= this.#maxOwners) limit();
        this.#tombstones.add(subject);
      },
      purge: (subject: string) => {
        requireReconCompliance("privacy"); owner(subject);
        if (!this.#tombstones.has(subject)) invalid();
        for (const list of this.#owners.get(subject)?.values() ?? []) this.#removeRules(list);
        this.#owners.delete(subject);
      },
      pseudonymize: () => { throw new MarketAlertInputError("watchlist adapter requires purge"); },
    });
  }
}
