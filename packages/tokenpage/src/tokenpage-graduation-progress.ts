/**
 * The graduation section of a token page: how far the launch's bonding curve is from graduating, whether
 * the token has graduated, and where it trades now.
 *
 * The builder is pure. It takes readings that the host already holds, fetches nothing and renders nothing.
 * `graduationFacts` turns the result into rows for `PageHtmlView.facts`, which the renderer escapes.
 * A bad reading never makes it throw.
 *
 * - Progress is raised / target in bigint base units. A missing, partial or stale reading is unknown, never 0%.
 * - "graduated" needs a finalized, successful migration of this mint's curve into a pool. A curve at its
 *   target, a closed curve and a transaction that is not final are all something else.
 * - A finalized migration cannot be undone, so its evidence does not expire. A curve reading does.
 * - A reading for another mint or network refuses the whole section: a mix-up at the host makes the other
 *   reading doubtful too. Only devnet and localnet are supported.
 * - Bark's fee is the constant 0 of the zero-fee policy. No input can change it.
 *
 * The checks that this module shares with the trade panel also live here. The package root does not export them.
 */
import { isPlainLine } from "./risk-slots.js";
import type { TradePanelFact, TradePanelNetwork, TradePanelPage } from "./tokenpage-trade-panel.js";
import { BARK_POOL_FEE_BPS, type PoolFact } from "./venues-section.js";

/** One read of a bonding curve account. */
export interface GraduationCurveAmounts {
  /** What buyers have paid into the curve so far, in base units of the quote asset. */
  raisedUnits: bigint;
  /** The raise that completes the curve, in the same units. */
  targetUnits: bigint;
  /**
   * The curve account's own flag: true while the curve takes trades. A closed curve may be drained already.
   * Its amounts then count only if they still reach the target.
   */
  open: boolean;
  /** "partial" when the source could not read the curve in full. */
  coverage: "complete" | "partial";
}

export interface GraduationCurveReading {
  network: TradePanelNetwork;
  mint: string;
  /** The curve's own account address. */
  curve: string;
  /** The asset that the curve raises. */
  quote: { mint: string; symbol: string; decimals: number };
  amounts: PoolFact<GraduationCurveAmounts>;
}

/** The transaction that moved the token from its curve into a pool, as the host read it from the chain. */
export interface GraduationEvidence {
  network: TradePanelNetwork;
  mint: string;
  /** The curve that the migration closed. */
  curve: string;
  /** The pool that the migration opened. */
  pool: string;
  signature: string;
  slot: number;
  /** Only "finalized" is verified. */
  commitment: "processed" | "confirmed" | "finalized";
  /** True only when the transaction's own error was null. */
  succeeded: boolean;
  source: string;
  /** Unix seconds of the read. */
  observedAt: number;
}

export interface GraduationReadings {
  /** The host's last curve reading, or null while it has none. */
  curve: GraduationCurveReading | null;
  /** Null means that the host holds no evidence. It does not show that the token never graduated. */
  evidence: GraduationEvidence | null;
}

export interface GraduationProgressInput extends GraduationReadings {
  /** The network that the page is about. */
  network: TradePanelNetwork;
}

/** How far the raise is, by one current reading of the curve account. */
export interface GraduationRaise {
  raisedUnits: bigint;
  targetUnits: bigint;
  /** What is still missing. 0 once the target is reached, also when the raise went past it. */
  remainingUnits: bigint;
  /**
   * raised / target, at most "100%". Exact, or cut to two decimals and marked: "over 33.33%", "less than 0.01%".
   * It never says 100% below the target, and never 0% once anything was raised.
   */
  percent: string;
  /** The exact amounts, such as "42.5 of 85 SOL". */
  amounts: string;
  source: string;
  ageSeconds: number;
}

/** Where the token trades now: on its curve, or after graduation in the pool it moved to. */
export interface GraduationMarket {
  kind: "curve" | "pool";
  address: string;
}

export interface GraduationMigration {
  curve: string;
  pool: string;
  signature: string;
  slot: number;
  source: string;
}

export interface GraduationSection {
  /** Null when the caller named a network that this section does not support. */
  network: TradePanelNetwork | null;
  /** "target-reached" is a full curve without a verified graduation. */
  state: "on-curve" | "target-reached" | "graduated" | "unknown" | "refused";
  /** Null when progress is not known, and after graduation, when the curve no longer describes the token. */
  progress: GraduationRaise | null;
  /** The verified graduation. Null in every state but "graduated". */
  migration: GraduationMigration | null;
  /** Null when it is not known where the token trades now. */
  market: GraduationMarket | null;
  /** Why `market` is null, or null when it is known. */
  reason: string | null;
  barkFeeBps: typeof BARK_POOL_FEE_BPS;
}

/** Older curve readings are stale. The HTML page uses the same limit for a marketplace reading. */
export const GRADUATION_STALE_AFTER_SECONDS = 60;

export const MAX_TEXT = 200;
const MAX_SYMBOL = 32;
const U64_MAX = 18_446_744_073_709_551_615n;
/** The bound that @bark/stream sets for a trade. No real token exceeds it. */
const MAX_DECIMALS = 18;
const LAST_SECOND = 253_402_300_799; // 9999-12-31T23:59:59Z

const PRINTABLE_ID = /^[\x21-\x7e]{1,128}$/;
const SIGNATURE = /^[1-9A-HJ-NP-Za-km-z]{64,88}$/;

const REFUSED = {
  network: "This section supports devnet and localnet only.",
  page: "This page does not name a readable token address.",
  curveNetwork: "The curve reading is for another network.",
  curveToken: "The curve reading is for another token.",
  evidenceNetwork: "The graduation evidence is for another network.",
  evidenceToken: "The graduation evidence is for another token.",
} as const;
const UNKNOWN = {
  none: "There is no curve reading for this token.",
  malformed: "The curve reading is malformed and is not used.",
  partial: "The curve reading is partial and is not used.",
  time: "The time of the curve reading does not match the page's own time.",
  closed: "The curve closed below its target, and no graduation is verified.",
  target: "The target is reached, but no graduation is verified yet.",
} as const;

/** An own field of an untrusted record. An inherited field is not part of the reading. */
export function own(record: unknown, key: string): unknown {
  return typeof record === "object" && record !== null && Object.hasOwn(record, key)
    ? (record as Record<string, unknown>)[key]
    : undefined;
}

export function isTestNetwork(value: unknown): value is TradePanelNetwork {
  return value === "devnet" || value === "localnet";
}

export function isId(value: unknown): value is string {
  return typeof value === "string" && PRINTABLE_ID.test(value);
}

export function isSignature(value: unknown): value is string {
  return typeof value === "string" && SIGNATURE.test(value);
}

export function isDecimals(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= MAX_DECIMALS;
}

export function isSecond(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 && value <= LAST_SECOND;
}

export function isUnits(value: unknown, least: bigint): value is bigint {
  return typeof value === "bigint" && value >= least && value <= U64_MAX;
}

/** One line that a page can print. Half a surrogate pair is refused here, because the renderer would refuse the page for it. */
export function isLine(value: unknown, max: number): value is string {
  return typeof value === "string" && value.length <= max && isPlainLine(value) && !/\p{Cs}/u.test(value);
}

/** `units` × 10^-decimals in full, with thousands separators. Only the point moves, so no digit is lost. */
export function decimalText(units: bigint, decimals: number): string {
  const digits = (String(units) + "0".repeat(Math.max(0, -decimals))).padStart(decimals + 1, "0");
  const point = digits.length - Math.max(0, decimals);
  const fraction = digits.slice(point).replace(/0+$/, "");
  return digits.slice(0, point).replace(/\B(?=(?:\d{3})+$)/g, ",") + (fraction === "" ? "" : "." + fraction);
}

/** Enough of a signature to recognise the transaction. */
export function shortSignature(signature: string): string {
  return signature.slice(0, 8) + "\u2026" + signature.slice(-8);
}

export interface QuoteAsset {
  readonly mint: string;
  readonly symbol: string;
  readonly decimals: number;
}

/** The payment asset, or null when it is malformed. A symbol that breaks the line gives way to the mint. */
export function readQuote(quote: unknown, tokenMint: string): QuoteAsset | null {
  const mint = own(quote, "mint");
  const symbol = own(quote, "symbol");
  const decimals = own(quote, "decimals");
  if (!isDecimals(decimals) || !isId(mint) || mint === tokenMint) return null;
  return { mint, symbol: isLine(symbol, MAX_SYMBOL) ? symbol : mint, decimals };
}

/**
 * Whole seconds from a read to the page's time, rounded up. NaN when the page's time is unknown, and
 * negative when the read is a second or more ahead of it. A read less than a second ahead gives -0; adding 0 drops the sign.
 */
function ageAt(page: TradePanelPage, observedAt: number): number {
  return page.atMs === null ? Number.NaN : Math.ceil((page.atMs - observedAt * 1000) / 1000) + 0;
}

/**
 * One fact with its age. An observed one needs three things: a readable value, a source and a time. Without
 * any of them it is unknown, and no part of it is shown. A time after the page's own gives an unknown age, never a fresh one.
 */
export function readFact<T>(fact: unknown, read: (value: unknown) => T | null, page: TradePanelPage): TradePanelFact<T> {
  const missing = (status: "unknown" | "unavailable", reason: string): TradePanelFact<T> =>
    ({ status, value: null, reason, source: null, ageSeconds: null });
  const status = own(fact, "status");
  if (status === "unavailable") {
    const reason = own(fact, "reason");
    return missing("unavailable", isLine(reason, MAX_TEXT) ? reason : "The source gave no reason.");
  }
  if (status !== "observed") return missing("unknown", "The source did not say.");
  const source = own(fact, "source");
  const observedAt = own(fact, "observedAt");
  const value = read(own(fact, "value"));
  if (value === null || !isLine(source, MAX_TEXT) || !isSecond(observedAt)) return missing("unknown", "The reading is malformed and is not used.");
  const age = ageAt(page, observedAt);
  if (!(age >= 0)) return { status: "age-unknown", value, reason: null, source, ageSeconds: null };
  return { status: age > page.staleAfterSeconds ? "stale" : "current", value, reason: null, source, ageSeconds: age };
}

type CurveAmounts = Pick<GraduationCurveAmounts, "raisedUnits" | "targetUnits" | "open">;

/** Null for a malformed value. A value that lacks a field, or does not claim to be complete, is only partial. */
function readAmounts(value: unknown): CurveAmounts | "partial" | null {
  if (typeof value !== "object" || value === null) return null;
  const raisedUnits = own(value, "raisedUnits");
  const targetUnits = own(value, "targetUnits");
  const open = own(value, "open");
  if (own(value, "coverage") !== "complete" || [raisedUnits, targetUnits, open].some((field) => field === undefined || field === null)) return "partial";
  return isUnits(raisedUnits, 0n) && isUnits(targetUnits, 1n) && typeof open === "boolean" ? { raisedUnits, targetUnits, open } : null;
}

/** See `GraduationRaise.percent`. Cut, not rounded, so that the text never runs ahead of the raise. */
function percentText(raisedUnits: bigint, targetUnits: bigint): string {
  if (raisedUnits >= targetUnits) return "100%";
  const hundredths = (raisedUnits * 10_000n) / targetUnits;
  if (hundredths * targetUnits === raisedUnits * 10_000n) return decimalText(hundredths, 2) + "%";
  return hundredths === 0n ? "less than 0.01%" : "over " + decimalText(hundredths, 2) + "%";
}

/** What the curve alone can say. It never says "graduated". */
interface CurveView {
  readonly address: string | null;
  readonly progress: GraduationRaise | null;
  /** Why the token does not trade on this curve, or why that is unknown. Null while it does. */
  readonly closed: string | null;
}

function readCurve(reading: unknown, page: TradePanelPage): CurveView {
  const named = own(reading, "curve");
  const address = isId(named) && named !== page.mint ? named : null;
  const unknown = (closed: string): CurveView => ({ address, progress: null, closed });
  if (reading === null || reading === undefined) return unknown(UNKNOWN.none);
  const quote = readQuote(own(reading, "quote"), page.mint);
  const { status, value, reason, source, ageSeconds } = readFact(own(reading, "amounts"), readAmounts, page);
  if (value === null) return unknown((status === "unavailable" ? "The curve could not be read: " : "The curve reading is unknown. ") + reason);
  if (status === "stale") return unknown("The curve reading is more than " + page.staleAfterSeconds + " s old.");
  if (status !== "current" || source === null || ageSeconds === null) return unknown(UNKNOWN.time);
  if (value === "partial") return unknown(UNKNOWN.partial);
  if (quote === null || address === null) return unknown(UNKNOWN.malformed);
  const { raisedUnits, targetUnits, open } = value;
  const reached = raisedUnits >= targetUnits;
  if (!open && !reached) return unknown(UNKNOWN.closed);
  return {
    address,
    progress: {
      raisedUnits, targetUnits,
      remainingUnits: reached ? 0n : targetUnits - raisedUnits,
      percent: percentText(raisedUnits, targetUnits),
      amounts: decimalText(raisedUnits, quote.decimals) + " of " + decimalText(targetUnits, quote.decimals) + " " + quote.symbol,
      source, ageSeconds,
    },
    closed: reached ? UNKNOWN.target : null,
  };
}

/** The verified graduation, or why the evidence does not verify one. Nothing here is assumed or filled in. */
function readEvidence(evidence: unknown, curveAddress: string | null, page: TradePanelPage): GraduationMigration | string {
  const curve = own(evidence, "curve");
  const pool = own(evidence, "pool");
  const signature = own(evidence, "signature");
  const slot = own(evidence, "slot");
  const commitment = own(evidence, "commitment");
  const succeeded = own(evidence, "succeeded");
  const source = own(evidence, "source");
  const observedAt = own(evidence, "observedAt");
  if (succeeded === false) return "its transaction failed";
  if (commitment === "processed" || commitment === "confirmed") return "its transaction is not finalized";
  if (succeeded !== true || commitment !== "finalized" || !isSignature(signature) || !isId(curve) || !isId(pool) ||
      pool === curve || pool === page.mint || curve === page.mint || typeof slot !== "number" || !Number.isSafeInteger(slot) || slot < 1 ||
      !isLine(source, MAX_TEXT) || !isSecond(observedAt)) return "the evidence is incomplete or malformed";
  if (curveAddress !== null && curve !== curveAddress) return "the evidence names another curve";
  return ageAt(page, observedAt) >= 0 ? { curve, pool, signature, slot, source } : "the age of the evidence cannot be measured";
}

/**
 * Builds the section for one page. The page's mint and time come from the page, never from a reading.
 *
 * Evidence that does not verify leaves the state unknown rather than "on-curve": the curve reading may be
 * older than the reported migration. Its progress still stands, because that is what the curve showed.
 */
export function buildGraduationSection(input: GraduationProgressInput, page: TradePanelPage): GraduationSection {
  const named = own(input, "network");
  const network = isTestNetwork(named) ? named : null;
  const reading = own(input, "curve");
  const evidence = own(input, "evidence");
  const held = (record: unknown): boolean => record !== null && record !== undefined;
  const refused = network === null ? REFUSED.network
    : !isId(page.mint) ? REFUSED.page
    : held(reading) && own(reading, "network") !== network ? REFUSED.curveNetwork
    : held(reading) && own(reading, "mint") !== page.mint ? REFUSED.curveToken
    : held(evidence) && own(evidence, "network") !== network ? REFUSED.evidenceNetwork
    : held(evidence) && own(evidence, "mint") !== page.mint ? REFUSED.evidenceToken : null;
  const section = (state: GraduationSection["state"], reason: string | null, rest: Partial<GraduationSection> = {}): GraduationSection =>
    ({ network, state, progress: null, migration: null, market: null, reason, ...rest, barkFeeBps: BARK_POOL_FEE_BPS });
  if (refused !== null) return section("refused", refused);

  const { address, progress, closed } = readCurve(reading, page);
  const migration = held(evidence) ? readEvidence(evidence, address, page) : null;
  if (typeof migration === "string") return section("unknown", "A graduation was reported but is not verified: " + migration + ".", { progress });
  if (migration !== null) return section("graduated", null, { migration, market: { kind: "pool", address: migration.pool } });
  if (progress === null || address === null) return section("unknown", closed);
  if (closed !== null) return section("target-reached", closed, { progress });
  return section("on-curve", null, { progress, market: { kind: "curve", address } });
}

/** The words before the reason, if the state has one. The reason of a full curve says everything by itself. */
const STATE_TEXT = {
  "on-curve": "Not graduated",
  "target-reached": null,
  graduated: "Graduated. The bonding curve is closed.",
  unknown: "Unknown",
  refused: "Not shown",
} as const;

/**
 * The section as label and value rows for `PageHtmlView.facts`, in reading order. Values are plain text and
 * the renderer escapes them. After graduation the rows name the pool and no longer mention any progress.
 */
export function graduationFacts({ state, progress, migration, market, reason }: GraduationSection): { label: string; value: string }[] {
  const graduation = { label: "graduation", value: [STATE_TEXT[state], reason].filter((text) => text !== null).join(". ") };
  if (state === "refused") return [graduation];
  const trades = { label: "where it trades", value: market === null ? "Unknown"
    : market.kind === "curve" ? "On its bonding curve: " + market.address
    : "In the pool it graduated to, no longer on the curve: " + market.address };
  if (migration !== null) {
    return [graduation, trades, { label: "graduation evidence", value: "Finalized transaction " + shortSignature(migration.signature) +
      " in slot " + migration.slot + ". Source: " + migration.source }];
  }
  return [graduation, { label: "curve progress", value: progress === null ? "Unknown"
    : progress.percent + " of the graduation target: " + progress.amounts + " raised. Read " + progress.ageSeconds +
      " s before this page was made. Source: " + progress.source }, trades];
}
