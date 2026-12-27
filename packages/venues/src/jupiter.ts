import { decodeBase58, type FetchLike } from "@bark/solana";
import { ReadJsonHttpClient } from "./http.js";
import type {
  MarketSnapshot,
  TokenIdentity,
  VenueAdapter,
  VenueCapabilities,
} from "./types.js";

/**
 * Subset of the Jupiter token payload, as returned by `searchRaw`. Unchecked: `searchRaw` casts the
 * body to this type and validates nothing. Use `parseJupiterToken` or `JupiterVenue.tokenFields`
 * for typed fields that carry their state.
 */
export interface JupiterToken {
  id: string;
  name: string;
  symbol: string;
  icon?: string;
  decimals: number;
  holderCount?: number;
  organicScore?: number;
  organicScoreLabel?: string;
  isVerified?: boolean;
  usdPrice?: number;
  mcap?: number;
  fdv?: number;
  liquidity?: number;
  createdAt?: string;
  audit?: {
    mintAuthorityDisabled?: boolean | null;
    freezeAuthorityDisabled?: boolean | null;
    topHoldersPercentage?: number;
  };
}

/**
 * One Jupiter token field with its state. `field` names the payload key it was read from. An
 * absent key or a JSON null is unknown with the risk-state reason `field-missing`
 * (docs/bark/engineering/risk-states/SPEC.md section 1.2): it never stands for false, 0, "none" or
 * an empty list. A present value of the wrong type is not unknown: the whole record is refused with
 * `JupiterTokenFieldError`.
 */
export type JupiterField<T> =
  | { status: "observed"; field: string; value: T }
  | { status: "unknown"; field: string; reason: "field-missing" };

/**
 * Typed fields of one Jupiter Tokens V2 record. Every value is Jupiter's, labelled as Jupiter's; none
 * is a Bark verdict. Bark's own on-chain read wins over Jupiter for on-chain facts (risk-state spec
 * S-7). Keys not listed here (`stats5m`..`stats24h`, `firstPool`, `circSupply`, `totalSupply`) are
 * not read and not kept. Jupiter has no transfer-fee field, so its silence about a Token-2022 fee
 * is unknown, never "no fee".
 */
export interface JupiterTokenFields {
  /** Jupiter `id`. Required: a record without a base58 32-byte mint is refused. */
  mint: string;
  /** Required, like `decimals`: a record without them is not a token record. */
  name: string;
  symbol: string;
  decimals: number;
  icon: JupiterField<string>;
  tokenProgram: JupiterField<string>;
  /** Jupiter's verification flag. true is not safety and false is not a risk finding. */
  isVerified: JupiterField<boolean>;
  /** Jupiter's tags as sent, e.g. "verified", "strict", "token-2022". Read them with `hasJupiterTag`. */
  tags: JupiterField<readonly string[]>;
  /** Jupiter's organic-activity score, 0..100. Its method is not published (spec Q1): expanded view only, never a risk flag. */
  organicScore: JupiterField<number>;
  organicScoreLabel: JupiterField<string>;
  /** Jupiter's holder count; providers disagree on holder counts by up to 3x. */
  holderCount: JupiterField<number>;
  /**
   * `audit.mintAuthorityDisabled`: true means Jupiter reports the mint authority revoked, false
   * present. An absent or null `audit` makes every audit field unknown, never "disabled".
   */
  mintAuthorityDisabled: JupiterField<boolean>;
  freezeAuthorityDisabled: JupiterField<boolean>;
  /** `audit.topHoldersPercentage`, 0..100. Basis (N, exclusions) not published (spec Q1). */
  topHoldersPercentage: JupiterField<number>;
  /** `audit.devBalancePercentage`, 0..100. Jupiter's dev attribution method is not published. */
  devBalancePercentage: JupiterField<number>;
  devMints: JupiterField<number>;
  /** Sent for pump tokens only; unknown elsewhere. */
  devMigrations: JupiterField<number>;
  /** Jupiter's creator attribution; method not published (spec Q1). */
  dev: JupiterField<string>;
  launchpad: JupiterField<string>;
  graduatedPool: JupiterField<string>;
  /** Unix milliseconds. */
  graduatedAt: JupiterField<number>;
  /** Unix milliseconds of Jupiter's index time, not the mint's age. */
  createdAt: JupiterField<number>;
  /** Unix milliseconds of Jupiter's last update of this record. */
  updatedAt: JupiterField<number>;
  /** Slot of Jupiter's price. */
  priceBlockId: JupiterField<number>;
  usdPrice: JupiterField<number>;
  mcap: JupiterField<number>;
  fdv: JupiterField<number>;
  liquidity: JupiterField<number>;
}

/**
 * A Jupiter token record, or one of its keys, with the wrong type or out of range. `field` is the
 * key path (`(body)` for the response, `[i]` for a list entry); the value itself is never quoted.
 */
export class JupiterTokenFieldError extends Error {
  constructor(public readonly field: string, public readonly expected: string) {
    super("Jupiter token field " + field + ": expected " + expected);
    this.name = "JupiterTokenFieldError";
  }
}

/**
 * Jupiter's market figures for one mint, timed by Jupiter, not by the reader. A malformed
 * `updatedAt` is not unknown: the whole record is refused with `JupiterTokenFieldError`.
 */
export interface JupiterMarketSnapshot extends MarketSnapshot {
  /**
   * Jupiter's `updatedAt` (its last update of the record), Unix milliseconds. A price that Jupiter
   * last updated a day ago reads a day old. A time ahead of the reader's clock is passed on
   * unchanged, for the consumer's clock to judge.
   *
   * Negative infinity when Jupiter sent no `updatedAt`: the shared type has no unknown state. Any
   * age computed from it is infinite, so the snapshot is never fresh. It fails `Number.isFinite`,
   * so a checked consumer refuses it. JSON writes it as null.
   */
  observedAt: number;
  /** Jupiter's `updatedAt` with its state: unknown (`field-missing`) when absent or null. */
  updatedAt: JupiterField<number>;
}

export interface JupiterVenueOptions {
  baseUrl?: string;
  fetch?: FetchLike;
}

const SEARCH_PATH = "/tokens/v2/search";

/** `observedAt` when Jupiter sent no `updatedAt` (see `JupiterMarketSnapshot`). */
const UNKNOWN_OBSERVED_AT = Number.NEGATIVE_INFINITY;

/** How a present key is read: `read` returns undefined for any value it refuses. */
interface FieldKind<T> {
  expected: string;
  read: (value: unknown) => T | undefined;
}

const TEXT: FieldKind<string> = {
  expected: "a string",
  read: (value) => (typeof value === "string" ? value : undefined),
};

const FLAG: FieldKind<boolean> = {
  expected: "a boolean",
  read: (value) => (typeof value === "boolean" ? value : undefined),
};

const ADDRESS: FieldKind<string> = {
  expected: "a base58 32-byte public key",
  read: (value) => (typeof value === "string" && /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(value)
    && decodeBase58(value).length === 32 ? value : undefined),
};

const COUNT: FieldKind<number> = {
  expected: "a non-negative safe integer",
  read: (value) => (typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : undefined),
};

const DECIMALS: FieldKind<number> = {
  expected: "an integer from 0 to 255",
  read: (value) => (typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= 255
    ? value : undefined),
};

const PERCENT: FieldKind<number> = {
  expected: "a number from 0 to 100",
  read: (value) => (typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 100
    ? value : undefined),
};

const AMOUNT: FieldKind<number> = {
  expected: "a finite non-negative number",
  read: (value) => (typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : undefined),
};

const TAGS: FieldKind<readonly string[]> = {
  expected: "an array of strings",
  read: (value) => (Array.isArray(value) && value.every((tag) => typeof tag === "string")
    ? Object.freeze(value.slice() as string[]) : undefined),
};

const TIME: FieldKind<number> = {
  expected: "an ISO 8601 UTC or offset timestamp",
  read: isoMillis,
};

/**
 * Reads one Jupiter Tokens V2 record strictly. Absent or null keys become unknown; a present key of
 * the wrong type or out of range throws `JupiterTokenFieldError`, so a malformed value never reads
 * as observed and never as absence.
 */
export function parseJupiterToken(value: unknown): JupiterTokenFields {
  if (!isRecord(value)) throw new JupiterTokenFieldError("(record)", "an object");
  const rawAudit = own(value, "audit");
  if (rawAudit !== undefined && rawAudit !== null && !isRecord(rawAudit)) {
    throw new JupiterTokenFieldError("audit", "an object or null");
  }
  const audit = isRecord(rawAudit) ? rawAudit : undefined;
  return {
    mint: required(value, "id", ADDRESS),
    name: required(value, "name", TEXT),
    symbol: required(value, "symbol", TEXT),
    decimals: required(value, "decimals", DECIMALS),
    icon: optional(value, "icon", "icon", TEXT),
    tokenProgram: optional(value, "tokenProgram", "tokenProgram", ADDRESS),
    isVerified: optional(value, "isVerified", "isVerified", FLAG),
    tags: optional(value, "tags", "tags", TAGS),
    organicScore: optional(value, "organicScore", "organicScore", PERCENT),
    organicScoreLabel: optional(value, "organicScoreLabel", "organicScoreLabel", TEXT),
    holderCount: optional(value, "holderCount", "holderCount", COUNT),
    mintAuthorityDisabled: optional(audit, "mintAuthorityDisabled", "audit.mintAuthorityDisabled", FLAG),
    freezeAuthorityDisabled: optional(audit, "freezeAuthorityDisabled", "audit.freezeAuthorityDisabled", FLAG),
    topHoldersPercentage: optional(audit, "topHoldersPercentage", "audit.topHoldersPercentage", PERCENT),
    devBalancePercentage: optional(audit, "devBalancePercentage", "audit.devBalancePercentage", PERCENT),
    devMints: optional(audit, "devMints", "audit.devMints", COUNT),
    devMigrations: optional(audit, "devMigrations", "audit.devMigrations", COUNT),
    dev: optional(value, "dev", "dev", ADDRESS),
    launchpad: optional(value, "launchpad", "launchpad", TEXT),
    graduatedPool: optional(value, "graduatedPool", "graduatedPool", ADDRESS),
    graduatedAt: optional(value, "graduatedAt", "graduatedAt", TIME),
    createdAt: optional(value, "createdAt", "createdAt", TIME),
    updatedAt: optional(value, "updatedAt", "updatedAt", TIME),
    priceBlockId: optional(value, "priceBlockId", "priceBlockId", COUNT),
    usdPrice: optional(value, "usdPrice", "usdPrice", AMOUNT),
    mcap: optional(value, "mcap", "mcap", AMOUNT),
    fdv: optional(value, "fdv", "fdv", AMOUNT),
    liquidity: optional(value, "liquidity", "liquidity", AMOUNT),
  };
}

/**
 * Whether Jupiter's tag list carries `tag` (for example "strict" or "verified"). Unknown when the
 * list is unknown, never "not tagged". Jupiter's tags are its own curation, not a safety verdict.
 */
export function hasJupiterTag(token: JupiterTokenFields, tag: string): JupiterField<boolean> {
  return token.tags.status === "observed"
    ? { status: "observed", field: "tags", value: token.tags.value.includes(tag) }
    : { status: "unknown", field: "tags", reason: "field-missing" };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** undefined when the key is absent; JSON never produces undefined, so it is unambiguous. */
function own(record: Record<string, unknown>, key: string): unknown {
  return Object.hasOwn(record, key) ? record[key] : undefined;
}

function required<T>(record: Record<string, unknown>, key: string, kind: FieldKind<T>): T {
  const raw = own(record, key);
  const value = raw === undefined || raw === null ? undefined : kind.read(raw);
  if (value === undefined) throw new JupiterTokenFieldError(key, kind.expected);
  return value;
}

/** `record` is undefined when its parent object (for example `audit`) is absent or null. */
function optional<T>(
  record: Record<string, unknown> | undefined,
  key: string,
  field: string,
  kind: FieldKind<T>,
): JupiterField<T> {
  const raw = record === undefined ? undefined : own(record, key);
  if (raw === undefined || raw === null) return { status: "unknown", field, reason: "field-missing" };
  const value = kind.read(raw);
  if (value === undefined) throw new JupiterTokenFieldError(field, kind.expected);
  return { status: "observed", field, value };
}

const ISO_TIMESTAMP = /^([0-9]{4})-([0-9]{2})-([0-9]{2})T([0-9]{2}):([0-9]{2}):([0-9]{2})(?:\.([0-9]{1,9}))?(?:Z|([+-])([0-9]{2}):([0-9]{2}))$/;

/**
 * An ISO 8601 timestamp with seconds and a zone (`Z` or `+hh:mm`), as Unix milliseconds. A date
 * that does not exist (2026-02-30, which `Date.parse` rolls over), a leap second or a year before
 * 1970 is refused. Digits past the millisecond are truncated.
 */
function isoMillis(value: unknown): number | undefined {
  if (typeof value !== "string") return undefined;
  const match = ISO_TIMESTAMP.exec(value);
  if (match === null) return undefined;
  const [year, month, day, hour, minute, second] = match.slice(1, 7).map(Number) as [
    number, number, number, number, number, number,
  ];
  const offsetHours = match[9] === undefined ? 0 : Number(match[9]);
  const offsetMinutes = match[10] === undefined ? 0 : Number(match[10]);
  if (year < 1970 || month < 1 || month > 12 || day < 1 || day > daysIn(year, month)
    || hour > 23 || minute > 59 || second > 59 || offsetHours > 23 || offsetMinutes > 59) {
    return undefined;
  }
  const millis = Number((match[7] ?? "").padEnd(3, "0").slice(0, 3));
  const offset = (match[8] === "-" ? -1 : 1) * (offsetHours * 60 + offsetMinutes) * 60_000;
  return Date.UTC(year, month - 1, day, hour, minute, second, millis) - offset;
}

function daysIn(year: number, month: number): number {
  if (month === 2) return year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0) ? 29 : 28;
  return month === 4 || month === 6 || month === 9 || month === 11 ? 30 : 31;
}

/** The search body must be a list of token objects; anything else is refused, never read as "no tokens". */
function tokenList(body: unknown): readonly Record<string, unknown>[] {
  if (!Array.isArray(body)) throw new JupiterTokenFieldError("(body)", "an array of token records");
  body.forEach((entry: unknown, position) => {
    if (!isRecord(entry)) throw new JupiterTokenFieldError("[" + position + "]", "an object");
  });
  return body as Record<string, unknown>[];
}

function toIdentity(token: JupiterTokenFields): TokenIdentity {
  return {
    mint: token.mint,
    symbol: token.symbol,
    name: token.name,
    decimals: token.decimals,
    ...(token.icon.status === "observed" ? { logoUri: token.icon.value } : {}),
    ...(token.isVerified.status === "observed" ? { verified: token.isVerified.value } : {}),
  };
}

/**
 * Jupiter token API (lite tier).
 *
 * Verified working against lite-api.jup.ag on 2026-11-08. No key required for
 * the search endpoint, which returns holder counts, organic score and mint
 * audit flags - three signals the terminal needs on day one.
 *
 * `search`, `tokenFields`, `getToken` and `getMarket` read every record they use with
 * `parseJupiterToken`, so a wrong type refuses the read with `JupiterTokenFieldError`. The keyless
 * limit is about 5 calls per 10 s shared with api.jup.ag (res-safety-live-shape-verification L10);
 * `getToken` and `getMarket` each issue one search, so callers pace or reuse `tokenFields`.
 */
export class JupiterVenue implements VenueAdapter {
  public readonly id = "jupiter";
  public readonly capabilities: VenueCapabilities = {
    markets: true,
    holders: false,
    trading: false,
    requiresCredentials: false,
  };

  private readonly client: ReadJsonHttpClient;

  constructor(options: JupiterVenueOptions = {}) {
    this.client = new ReadJsonHttpClient({
      baseUrl: options.baseUrl ?? "https://lite-api.jup.ag",
      fetch: options.fetch,
    });
  }

  async search(query: string, limit = 20): Promise<TokenIdentity[]> {
    const tokens = tokenList(await this.client.get<unknown>(SEARCH_PATH, { query }));
    return tokens.slice(0, limit).map((token) => toIdentity(parseJupiterToken(token)));
  }

  /** Unchecked: the body is cast, not validated. Prefer `tokenFields` or `search`. */
  async searchRaw(query: string, limit = 20): Promise<JupiterToken[]> {
    const results = await this.client.get<JupiterToken[]>(SEARCH_PATH, { query });
    return results.slice(0, limit);
  }

  /**
   * Typed, state-carrying fields of `mint`, read from the first five search results. null when
   * Jupiter has no record for the mint (unknown, never "no risk").
   */
  async tokenFields(mint: string): Promise<JupiterTokenFields | null> {
    const tokens = tokenList(await this.client.get<unknown>(SEARCH_PATH, { query: mint }));
    const match = tokens.slice(0, 5).find((token) => own(token, "id") === mint);
    return match === undefined ? null : parseJupiterToken(match);
  }

  async getToken(mint: string): Promise<TokenIdentity | null> {
    const token = await this.tokenFields(mint);
    return token === null ? null : toIdentity(token);
  }

  /** Market figures of `mint`, timed by Jupiter's `updatedAt` (see `JupiterMarketSnapshot`). */
  async getMarket(mint: string): Promise<JupiterMarketSnapshot | null> {
    const token = await this.tokenFields(mint);
    if (token === null) {
      return null;
    }
    return {
      mint,
      priceUsd: observedOrNull(token.usdPrice),
      marketCapUsd: observedOrNull(token.mcap),
      fdvUsd: observedOrNull(token.fdv),
      liquidityUsd: observedOrNull(token.liquidity),
      volume24hUsd: null,
      priceChange24h: null,
      observedAt: token.updatedAt.status === "observed" ? token.updatedAt.value : UNKNOWN_OBSERVED_AT,
      source: "jupiter",
      updatedAt: token.updatedAt,
    };
  }
}

/** MarketSnapshot keeps its existing null-for-unknown contract. */
function observedOrNull(value: JupiterField<number>): number | null {
  return value.status === "observed" ? value.value : null;
}
