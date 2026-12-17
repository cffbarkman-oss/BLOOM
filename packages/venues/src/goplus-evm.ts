import { ReadTransportError, safeEndpointHost, type FetchLike } from "@bark/solana";
import { ReadJsonHttpClient } from "./http.js";

/**
 * GoPlus token security for EVM tokens on BNB Smart Chain and Base, read only.
 *
 * Spec: docs/bark/engineering/risk-states/evm-provider-tax.md (cited as PT),
 * on top of the risk-state spec docs/bark/engineering/risk-states/SPEC.md
 * (RS). This is not the Solana reader in goplus.ts; the two share nothing but
 * the read client.
 *
 * Research found GoPlus wrong as a value for the venues Bark tracks: a tax of
 * "0" where the Clanker v5 hook charges 1% to 10% (36 of 36 tokens), where
 * Virtuals tokens charge 100 bps (9 of 10) and on Four.meme curve tokens; an
 * owner of 0x0000…0000 where `owner()` names a live key; and a `dex` list
 * without the venue pool (PT §1). So this reader returns GoPlus's tax, owner
 * and pool fields only as labelled provider lines with Bark's fetch time,
 * and the summary of every fact is Bark's own read alone (PT-1):
 *
 * - A GoPlus "0" tax stays unknown `ambiguous` unless Bark's own read at a
 *   recorded block shows 0 too (PT-2). No line ever says "no tax".
 * - A GoPlus zero owner never reads "renounced" or "no owner": without an own
 *   read it is unknown, and with one it is listed as agreeing or disagreeing
 *   (PT-4).
 * - `dex` is a third-party listing only, never the venue pool, its liquidity
 *   or a fee; an empty or absent list is unknown, never "no pools" (PT-5).
 * - Empty fields, an `is_in_dex` other than "1", malformed values, a `code`
 *   other than 1 and missing records stay unknown or unavailable (PT-6).
 *
 * Bark's own reads (getters at a pinned block) come from the EVM read
 * adapters, not from here: they are an input to `goPlusEvmRows`. Owner
 * decision M9 (with B9) holds GoPlus back from users until legal confirms
 * it, so every result carries the mark `internal-research-only` (PT-0, Q-PT1
 * option A). Nothing here touches a fee: it only reports third-party taxes,
 * exactly.
 */

/** The chains this reader serves, as CAIP-2 keys (RA §3.1, PT-9). GoPlus has no testnet data. */
export type GoPlusEvmChain = "eip155:56" | "eip155:8453";

/** The GoPlus fields this reader maps. No other field of a record leaves this module. */
export type GoPlusEvmField = "buy_tax" | "sell_tax" | "transfer_tax" | "owner_address" | "dex";

/**
 * The mapped fields exactly as GoPlus sent them, kept as evidence (PT-9);
 * `is_in_dex` qualifies the tax fields. A key that is absent here was
 * not in the record. Evidence only; a renderer shows line labels, never these.
 */
export type GoPlusEvmRawFields = Partial<Record<GoPlusEvmField | "is_in_dex", unknown>>;

/**
 * Why a read is unavailable. Each is the spec's `source-error` (PT-6).
 * - `rate-limited`: HTTP 429, or `code` 4029 sent with HTTP 200.
 * - `provider-refused`: any other `code` than 1.
 * - `provider-error`: any other HTTP failure status.
 * - `transport-failure`: no response, a timeout, or a body that is not JSON
 *   (the shared read client does not tell these apart).
 * - `malformed-response`: JSON that is not GoPlus's envelope, `code` 1 without
 *   a `result` object, or a record that is not an object.
 * - `batch-response`: `result` holds more than one address. A batch-shaped
 *   answer is discarded whole (ES-11).
 */
export type GoPlusEvmUnavailableReason =
  | "rate-limited"
  | "provider-refused"
  | "provider-error"
  | "transport-failure"
  | "malformed-response"
  | "batch-response";

/** What every read and every mapping carries about where its lines came from (PT-9, RS S-10). */
export interface GoPlusEvmEvidence {
  source: "goplus";
  chain: GoPlusEvmChain;
  /** The requested token, lowercased (CHN AD-1). */
  address: string;
  /** The endpoint host only, never a path, query or key. */
  host: string;
  /** Bark's receive time, Unix milliseconds (UTC). GoPlus sends no time of its own. */
  fetchedAt: number;
  /** GoPlus does not publish how old its answer is. */
  cacheAge: "not-published";
  /** PT-0: no GoPlus EVM line may reach a user surface until legal confirms GoPlus (M9, B9). */
  display: "internal-research-only";
}

/** One GoPlus answer. Unknown and unavailable reads hold no field at all. */
export type GoPlusEvmRead =
  | (GoPlusEvmEvidence & { status: "answered"; raw: GoPlusEvmRawFields })
  | (GoPlusEvmEvidence & { status: "no-provider-record" })
  | (GoPlusEvmEvidence & {
    status: "unavailable";
    reason: GoPlusEvmUnavailableReason;
    /** GoPlus's `code` when the body carried a code other than 1, else null. */
    providerCode: number | null;
    /** HTTP status of a failed response; null for transport failures and for 2xx bodies. */
    httpStatus: number | null;
  });

/** RA §5.1 finality labels: the tag a block satisfied when it was read. */
export type GoPlusEvmFinality = "base:unsafe" | "base:safe" | "base:finalized" | "bsc:latest" | "bsc:safe" | "bsc:finalized";

/** The block an own read was taken at: the RA §5.1 `BlockRef`, which PT-9 asks of every own read. */
export interface GoPlusEvmBlock {
  chain: GoPlusEvmChain;
  number: bigint;
  /** 0x and 64 hex digits. */
  hash: string;
  /** Block header timestamp. */
  timestampSeconds: bigint;
  /** BSC header milliTimestamp, when present; it must fall in `timestampSeconds`. */
  timestampMs?: bigint;
  finalityAtRead: GoPlusEvmFinality;
}

/**
 * An exact rate as a fraction of 1 (1 = 100%), never as a float (PT-8). Own reads
 * keep the venue's scale: Clanker v5 effective rates over 10^24 and frozen
 * terms over 10^8, Four.meme types 8 and 9 in percent (over 100) and type 5 in
 * bps, Virtuals in bps (over 10,000). Not reduced.
 */
export interface GoPlusEvmRate {
  numerator: bigint;
  denominator: bigint;
}

/** Where Bark's own read of one fact stands; the summary is exactly this (PT-1). */
export type GoPlusEvmOwnRead<T> =
  | { status: "observed"; value: T; block: GoPlusEvmBlock }
  /** `field-missing`: the getter reverted (PT-4a). `no-baseline`: the venue has no reviewed baseline (AW). */
  | { status: "unknown"; reason: "field-missing" | "no-baseline" }
  | { status: "unavailable"; reason: "not-integrated" | "mainnet-read-off" | "source-error" | "venue-program-changed" };

/**
 * Where Bark's venue reads place the token's tax (PT §3). GoPlus reads the
 * token contract, so where a pool hook charges the tax every GoPlus tax is
 * unknown `ambiguous`, whatever it says:
 * - `clanker-v5`: the pinned factory and hook identify a Clanker v5 launch
 *   (§3.1); the line names Clanker v5.
 * - `other-v4-hook`: any other Uniswap v4 pool with a hook, Clanker v4 and
 *   Flaunch included (§3.7, §3.8).
 * - `none`: no hook charges a tax, or the venue is not established; PT §2.4
 *   applies unchanged.
 */
export type GoPlusEvmTaxHook = "clanker-v5" | "other-v4-hook" | "none";

/** Bark's own reads of one token, from the EVM read adapters. GoPlus never fills any of them. */
export interface GoPlusEvmOwnReads {
  /** Must name the same token as the GoPlus read; anything else is refused. */
  chain: GoPlusEvmChain;
  address: string;
  taxHook: GoPlusEvmTaxHook;
  buyTax: GoPlusEvmOwnRead<GoPlusEvmRate>;
  sellTax: GoPlusEvmOwnRead<GoPlusEvmRate>;
  transferTax: GoPlusEvmOwnRead<GoPlusEvmRate>;
  /** `owner()`, 0x and 40 hex digits; the zero address when it returns zero (PT-4a). */
  owner: GoPlusEvmOwnRead<string>;
}

/**
 * How a GoPlus value compares with Bark's observed own read of the same fact.
 * "disagrees" is the spec's "Sources disagree": both values are listed and the
 * summary stays Bark's (PT-3, PT-4).
 */
export type GoPlusEvmAgreement = "agrees" | "disagrees" | "no-own-read";

interface GoPlusEvmLineBase {
  source: "goplus";
  field: GoPlusEvmField;
  fetchedAt: number;
  /** The expanded-view wording (PT §2.4, §3): the only text a renderer may show. */
  label: string;
}

/** Spec reasons (RS §1.2). `raw` is the value as received when the field was sent; evidence only (PT-9). */
export type GoPlusEvmUnknownLine = GoPlusEvmLineBase & {
  status: "unknown";
  reason: "field-missing" | "ambiguous" | "no-provider-record";
  raw?: unknown;
};

export type GoPlusEvmUnavailableLine = GoPlusEvmLineBase & { status: "unavailable"; reason: "source-error" };

/** A GoPlus tax: the exact fraction GoPlus wrote, and the same value as a percentage, e.g. "3". */
export interface GoPlusEvmTaxValue extends GoPlusEvmRate {
  percent: string;
}

/** An observed tax line exists only for a non-zero tax, or a zero that Bark's own read confirms (PT-2, PT-3). */
export type GoPlusEvmTaxLine =
  | (GoPlusEvmLineBase & { status: "observed"; value: GoPlusEvmTaxValue; raw: string; agreement: GoPlusEvmAgreement })
  | GoPlusEvmUnknownLine
  | GoPlusEvmUnavailableLine;

/** `value` is the lowercased owner GoPlus reports; a zero owner is observed only next to an own read (PT-4). */
export type GoPlusEvmOwnerLine =
  | (GoPlusEvmLineBase & { status: "observed"; value: string; raw: string; agreement: GoPlusEvmAgreement })
  | GoPlusEvmUnknownLine
  | GoPlusEvmUnavailableLine;

/** One `dex` entry: the pool name GoPlus gives and its pair address or v4 pool id, lowercased. Nothing else is read. */
export interface GoPlusEvmListedPool {
  name: string;
  pair: string;
}

/** Never empty when observed. Liquidity and `pool_fee` stay in `raw` and are never shown (PT-5). */
export type GoPlusEvmPoolsLine =
  | (GoPlusEvmLineBase & { status: "observed"; value: GoPlusEvmListedPool[]; raw: unknown[] })
  | GoPlusEvmUnknownLine
  | GoPlusEvmUnavailableLine;

export interface GoPlusEvmTaxRow {
  provider: GoPlusEvmTaxLine;
  summary: GoPlusEvmOwnRead<GoPlusEvmRate>;
}

export interface GoPlusEvmOwnerRow {
  provider: GoPlusEvmOwnerLine;
  summary: GoPlusEvmOwnRead<string>;
}

/**
 * Every fact for one token. Each `provider` line belongs in the expanded view,
 * and each `summary` is Bark's own read, unchanged. `pools` has no summary: the
 * venue pool is a separate fact from Bark's venue reads (PT-5).
 */
export interface GoPlusEvmRows extends GoPlusEvmEvidence {
  buyTax: GoPlusEvmTaxRow;
  sellTax: GoPlusEvmTaxRow;
  transferTax: GoPlusEvmTaxRow;
  owner: GoPlusEvmOwnerRow;
  pools: GoPlusEvmPoolsLine;
}

const GOPLUS_BASE_URL = "https://api.gopluslabs.io";
const GOPLUS_HOST = "api.gopluslabs.io";
const TOKEN_SECURITY_PATH = "/api/v1/token_security/";
const ZERO_ADDRESS = "0x0000000000000000000000000000000000000000";
const EVM_ADDRESS = /^0x[0-9a-fA-F]{40}$/u;
const BLOCK_HASH = /^0x[0-9a-fA-F]{64}$/u;
/** A host name or bracketed IP, with an optional port: never a path, query or key (PT-9). */
const ENDPOINT_HOST = /^(?:[A-Za-z0-9.-]+|\[[0-9A-Fa-f:.]+\])(?::[0-9]{1,5})?$/u;
/** The latest time a JavaScript Date can hold, in milliseconds. */
const LAST_DATE_MS = 8_640_000_000_000_000;
/** A pair address, or a Uniswap v4 pool id (32 bytes) as GoPlus lists v4 pools. */
const POOL_ID = /^0x(?:[0-9a-fA-F]{40}|[0-9a-fA-F]{64})$/u;
/** Printable ASCII, not starting with a space: a pool name is never a control or look-alike character. */
const POOL_NAME = /^[\x21-\x7e][\x20-\x7e]{0,63}$/u;
/** A plain decimal in [0, 1] (GoPlus writes 3% as "0.03", TC §1.2) with at most 36 decimal places. */
const TAX_TEXT = /^(?:0(?:\.([0-9]{1,36}))?|1(?:\.(0{1,36}))?)$/u;

const NOT_KNOWN_MISSING = "GoPlus: Not known: the source did not report this.";
const NOT_KNOWN_RECORD = "GoPlus: Not known: the source has no analysis for this token.";
const NOT_KNOWN_AMBIGUOUS = "GoPlus: Not known: the source's answer does not say either way.";
const NOT_KNOWN_CLANKER = NOT_KNOWN_AMBIGUOUS + " GoPlus reads the token contract; Clanker v5 charges its tax in the pool hook.";
const SOURCE_ERROR = "GoPlus: Unavailable: the source could not be reached. Try again later.";
const POOLS_LISTED = "Pools GoPlus lists for this token (third-party listing; not the venue pool Bark reads)";

/**
 * Reads one token with one address per call (ES §2.5: a multi-address call
 * silently loses results). Never rejects for a provider or transport
 * failure: that is an unavailable read. Throws before any request for a
 * chain other than the two served, or an address that is not 0x and 40 hex
 * digits. The address is sent lowercased. Its EIP-55 checksum is not
 * verified here (CHN AD-4, PK-6): that needs keccak-256, which lives in the
 * EVM package.
 */
export async function readGoPlusEvmTokenSecurity(
  chain: GoPlusEvmChain,
  address: string,
  options: { baseUrl?: string; fetch?: FetchLike; sleep?: (ms: number) => Promise<void>; now?: () => number } = {},
): Promise<GoPlusEvmRead> {
  const chainId = goPlusChainId(chain);
  const token = tokenAddress(address);
  const baseUrl = options.baseUrl ?? GOPLUS_BASE_URL;
  const host = safeEndpointHost(baseUrl);
  if (host === null) throw new RangeError("GoPlus base URL must be an http or https URL");
  const now = options.now ?? Date.now;
  const client = new ReadJsonHttpClient({ baseUrl, fetch: options.fetch, sleep: options.sleep });
  let payload: unknown;
  try {
    payload = await client.get<unknown>(TOKEN_SECURITY_PATH + chainId, { contract_addresses: token });
  } catch (error) {
    if (!(error instanceof ReadTransportError)) throw error;
    const reason = error.status === 429 ? "rate-limited" : error.status === null ? "transport-failure" : "provider-error";
    return unavailableRead(evidence(chain, token, host, now()), reason, null, error.status);
  }
  return decodeGoPlusEvmTokenSecurity(chain, token, payload, now(), host);
}

/**
 * Decodes a parsed GoPlus `token_security/{56|8453}` body for one token. The
 * envelope must say `code` 1 with a `result` object. Anything else is an
 * unavailable read, never a missing record (ES-12). A `result` with more than
 * one address is discarded (ES-11). With no entry for the address, matched in
 * any letter case (CHN AD-1), or a null entry, the read is unknown
 * `no-provider-record` (PT-6). Only the mapped fields are kept.
 */
export function decodeGoPlusEvmTokenSecurity(
  chain: GoPlusEvmChain,
  address: string,
  payload: unknown,
  fetchedAt: number,
  host: string = GOPLUS_HOST,
): GoPlusEvmRead {
  const head = evidence(chain, tokenAddress(address), host, fetchedAt);
  if (!isRecord(payload)) return unavailableRead(head, "malformed-response", null, null);
  const code = payload.code;
  if (typeof code !== "number" || !Number.isSafeInteger(code)) return unavailableRead(head, "malformed-response", null, null);
  if (code === 4029) return unavailableRead(head, "rate-limited", code, null);
  if (code !== 1) return unavailableRead(head, "provider-refused", code, null);
  const result = payload.result;
  if (!isRecord(result)) return unavailableRead(head, "malformed-response", null, null);
  const keys = Object.keys(result);
  if (keys.length > 1) return unavailableRead(head, "batch-response", null, null);
  if (keys.length === 0 || keys[0]!.toLowerCase() !== head.address) return { ...head, status: "no-provider-record" };
  const record = result[keys[0]!];
  if (record === null) return { ...head, status: "no-provider-record" };
  if (!isRecord(record)) return unavailableRead(head, "malformed-response", null, null);
  const kept: GoPlusEvmRawFields = {};
  for (const field of ["buy_tax", "sell_tax", "transfer_tax", "is_in_dex", "owner_address", "dex"] as const) {
    if (Object.hasOwn(record, field)) kept[field] = record[field];
  }
  return { ...head, status: "answered", raw: kept };
}

/**
 * Maps one GoPlus read next to Bark's own reads of the same token, row by row
 * as PT §2.4 and §3 say. Pure: the same inputs give the same lines. Refuses
 * own reads of another token, an observed own read without a well-formed
 * block of the same chain, and rates or owners that are not well formed:
 * those are caller errors. Which block finality a summary may use (PT §3:
 * `base:safe` or `bsc:finalized` for display) is the own-read adapter's rule.
 */
export function goPlusEvmRows(read: GoPlusEvmRead, own: GoPlusEvmOwnReads): GoPlusEvmRows {
  const head = checkRead(read);
  checkOwnReads(read, own);
  return {
    ...head,
    buyTax: { provider: taxLine(read, "buy_tax", "buy tax", own.buyTax, own.taxHook), summary: own.buyTax },
    sellTax: { provider: taxLine(read, "sell_tax", "sell tax", own.sellTax, own.taxHook), summary: own.sellTax },
    transferTax: {
      provider: taxLine(read, "transfer_tax", "transfer tax", own.transferTax, own.taxHook),
      summary: own.transferTax,
    },
    owner: { provider: ownerLine(read, own.owner), summary: own.owner },
    pools: poolsLine(read),
  };
}

function goPlusChainId(chain: unknown): "56" | "8453" {
  if (chain === "eip155:56") return "56";
  if (chain === "eip155:8453") return "8453";
  throw new RangeError("GoPlus EVM reads serve eip155:56 and eip155:8453 only");
}

/** Format check and lowercase only (CHN AD-1, AD-4). */
function tokenAddress(address: unknown): string {
  if (typeof address !== "string" || !EVM_ADDRESS.test(address)) {
    throw new RangeError("token address must be 0x followed by 40 hex digits");
  }
  return address.toLowerCase();
}

function evidence(chain: GoPlusEvmChain, address: string, host: string, fetchedAt: number): GoPlusEvmEvidence {
  goPlusChainId(chain);
  if (!Number.isSafeInteger(fetchedAt) || fetchedAt < 0 || fetchedAt > LAST_DATE_MS) {
    throw new RangeError("fetch time must be a Unix time in milliseconds");
  }
  if (typeof host !== "string" || !ENDPOINT_HOST.test(host)) throw new RangeError("endpoint host must be a bare host name");
  return { source: "goplus", chain, address, host, fetchedAt, cacheAge: "not-published", display: "internal-research-only" };
}

function unavailableRead(
  head: GoPlusEvmEvidence,
  reason: GoPlusEvmUnavailableReason,
  providerCode: number | null,
  httpStatus: number | null,
): GoPlusEvmRead {
  return { ...head, status: "unavailable", reason, providerCode, httpStatus };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** "GoPlus reports …, fetched <time> (provider cache age not published)" (PT-3, PT-9, RS S-10). */
function reports(subject: string, fetchedAt: number): string {
  return "GoPlus reports " + subject + ", fetched " + new Date(fetchedAt).toISOString() + " (provider cache age not published)";
}

function unknownLine(
  field: GoPlusEvmField,
  fetchedAt: number,
  reason: GoPlusEvmUnknownLine["reason"],
  label: string,
  raw?: { value: unknown },
): GoPlusEvmUnknownLine {
  const line: GoPlusEvmUnknownLine = { source: "goplus", field, fetchedAt, status: "unknown", reason, label };
  if (raw !== undefined) line.raw = raw.value;
  return line;
}

/**
 * The response-level rows of PT §2.4 come first, then an absent or empty
 * field: a failed read or a missing record never reaches a field rule, and a
 * rate limit is never "field missing" (ES-12).
 */
function fieldValue(
  read: GoPlusEvmRead,
  field: GoPlusEvmField,
): { line: GoPlusEvmUnknownLine | GoPlusEvmUnavailableLine } | { value: unknown; fields: GoPlusEvmRawFields } {
  if (read.status === "unavailable") {
    return { line: { source: "goplus", field, fetchedAt: read.fetchedAt, status: "unavailable", reason: "source-error", label: SOURCE_ERROR } };
  }
  if (read.status === "no-provider-record") return { line: unknownLine(field, read.fetchedAt, "no-provider-record", NOT_KNOWN_RECORD) };
  if (!Object.hasOwn(read.raw, field)) return { line: unknownLine(field, read.fetchedAt, "field-missing", NOT_KNOWN_MISSING) };
  const value = read.raw[field];
  if (value === null || value === "") return { line: unknownLine(field, read.fetchedAt, "field-missing", NOT_KNOWN_MISSING, { value }) };
  return { value, fields: read.raw };
}

function taxLine(
  read: GoPlusEvmRead,
  field: GoPlusEvmField,
  side: string,
  own: GoPlusEvmOwnRead<GoPlusEvmRate>,
  hook: GoPlusEvmTaxHook,
): GoPlusEvmTaxLine {
  const found = fieldValue(read, field);
  if ("line" in found) return found.line;
  const raw = { value: found.value };
  if (hook === "clanker-v5") return unknownLine(field, read.fetchedAt, "ambiguous", NOT_KNOWN_CLANKER, raw);
  if (hook === "other-v4-hook") return unknownLine(field, read.fetchedAt, "ambiguous", NOT_KNOWN_AMBIGUOUS, raw);
  // GoPlus's docs say it returns tax fields only for tokens it sees on a DEX,
  // so "0" with is_in_dex "0" measures nothing (PT-6). An absent or
  // malformed is_in_dex leaves the same doubt: fail closed.
  if (found.fields.is_in_dex !== "1") return unknownLine(field, read.fetchedAt, "ambiguous", NOT_KNOWN_AMBIGUOUS, raw);
  const tax = taxValue(found.value);
  if (tax === undefined) return unknownLine(field, read.fetchedAt, "ambiguous", NOT_KNOWN_AMBIGUOUS, raw);
  const confirmed = own.status === "observed" ? own.value : null;
  if (tax.numerator === 0n) {
    // PT-2: a zero is shown only when Bark's own read at a recorded block is 0 for the same side.
    if (confirmed === null || confirmed.numerator !== 0n) return unknownLine(field, read.fetchedAt, "ambiguous", NOT_KNOWN_AMBIGUOUS, raw);
    return taxObserved(read.fetchedAt, field, tax, found.value as string, "agrees", reports(side + " 0%", read.fetchedAt));
  }
  const agreement = confirmed === null ? "no-own-read" : sameRate(tax, confirmed) ? "agrees" : "disagrees";
  return taxObserved(read.fetchedAt, field, tax, found.value as string, agreement, reports(side + " " + tax.percent + "%", read.fetchedAt));
}

function taxObserved(
  fetchedAt: number,
  field: GoPlusEvmField,
  value: GoPlusEvmTaxValue,
  raw: string,
  agreement: GoPlusEvmAgreement,
  label: string,
): GoPlusEvmTaxLine {
  return { source: "goplus", field, fetchedAt, status: "observed", value, raw, agreement, label };
}

/**
 * Exact decimal to fraction and percentage (PT-8): the decimal point moves
 * two places, with no rounding and no float. Returns undefined for anything
 * that is not a plain decimal in [0, 1], JSON numbers included.
 */
function taxValue(raw: unknown): GoPlusEvmTaxValue | undefined {
  if (typeof raw !== "string") return undefined;
  const match = TAX_TEXT.exec(raw);
  if (match === null) return undefined;
  const fraction = match[1] ?? match[2] ?? "";
  let denominator = 1n;
  for (let place = 0; place < fraction.length; place++) denominator *= 10n;
  const shifted = fraction.padEnd(2, "0");
  const whole = (raw[0]! + shifted.slice(0, 2)).replace(/^0+(?=[0-9])/u, "");
  const rest = shifted.slice(2).replace(/0+$/u, "");
  return {
    numerator: BigInt(raw[0]! + fraction),
    denominator,
    percent: rest.length === 0 ? whole : whole + "." + rest,
  };
}

function sameRate(left: GoPlusEvmRate, right: GoPlusEvmRate): boolean {
  return left.numerator * right.denominator === right.numerator * left.denominator;
}

function ownerLine(read: GoPlusEvmRead, own: GoPlusEvmOwnRead<string>): GoPlusEvmOwnerLine {
  const found = fieldValue(read, "owner_address");
  if ("line" in found) return found.line;
  const raw = found.value;
  if (typeof raw !== "string" || !EVM_ADDRESS.test(raw)) {
    return unknownLine("owner_address", read.fetchedAt, "ambiguous", NOT_KNOWN_AMBIGUOUS, { value: raw });
  }
  const address = raw.toLowerCase();
  const confirmed = own.status === "observed" ? own.value.toLowerCase() : null;
  const base = { source: "goplus", field: "owner_address", fetchedAt: read.fetchedAt, status: "observed", value: address, raw } as const;
  if (address === ZERO_ADDRESS) {
    // PT-4: never "renounced". Without an own read a zero owner is unknown (wrong on 23 of 26 in TC).
    if (confirmed === null) return unknownLine("owner_address", read.fetchedAt, "ambiguous", NOT_KNOWN_AMBIGUOUS, { value: raw });
    return {
      ...base,
      agreement: confirmed === ZERO_ADDRESS ? "agrees" : "disagrees",
      label: reports("owner address 0x0000…0000", read.fetchedAt),
    };
  }
  return {
    ...base,
    agreement: confirmed === null ? "no-own-read" : confirmed === address ? "agrees" : "disagrees",
    label: reports("owner " + address, read.fetchedAt),
  };
}

function poolsLine(read: GoPlusEvmRead): GoPlusEvmPoolsLine {
  const found = fieldValue(read, "dex");
  if ("line" in found) return found.line;
  const raw = found.value;
  if (!Array.isArray(raw)) return unknownLine("dex", read.fetchedAt, "ambiguous", NOT_KNOWN_AMBIGUOUS, { value: raw });
  // PT-5: an empty list is unknown, never "no pools".
  if (raw.length === 0) return unknownLine("dex", read.fetchedAt, "field-missing", NOT_KNOWN_MISSING, { value: raw });
  const listed: GoPlusEvmListedPool[] = [];
  for (const entry of raw) {
    const name: unknown = isRecord(entry) ? entry.name : undefined;
    const pair: unknown = isRecord(entry) ? entry.pair : undefined;
    // One unreadable entry makes the whole listing unknown: a pool is never dropped silently.
    if (typeof name !== "string" || !POOL_NAME.test(name) || typeof pair !== "string" || !POOL_ID.test(pair)) {
      return unknownLine("dex", read.fetchedAt, "ambiguous", NOT_KNOWN_AMBIGUOUS, { value: raw });
    }
    listed.push({ name, pair: pair.toLowerCase() });
  }
  return {
    source: "goplus",
    field: "dex",
    fetchedAt: read.fetchedAt,
    status: "observed",
    value: listed,
    raw,
    label: POOLS_LISTED + ", fetched " + new Date(read.fetchedAt).toISOString() + " (provider cache age not published)",
  };
}

/**
 * A hand-built read must hold to what the decoder would give. The header is
 * rebuilt here, so no read can carry any other display mark past PT-0.
 */
function checkRead(read: GoPlusEvmRead): GoPlusEvmEvidence {
  if (!isRecord(read)) throw new TypeError("a GoPlus read is required");
  const head = evidence(read.chain, tokenAddress(read.address), read.host, read.fetchedAt);
  if (head.address !== read.address) throw new RangeError("a GoPlus read holds its address lowercased");
  if (read.status === "answered" && isRecord(read.raw)) return head;
  if (read.status === "no-provider-record" || read.status === "unavailable") return head;
  throw new RangeError("a GoPlus read needs a known status");
}

function checkOwnReads(read: GoPlusEvmRead, own: GoPlusEvmOwnReads): void {
  if (!isRecord(own)) throw new TypeError("own reads are required, even when every one is unavailable");
  if (own.chain !== read.chain || tokenAddress(own.address) !== read.address) {
    throw new RangeError("own reads must describe the token GoPlus was asked about");
  }
  if (own.taxHook !== "clanker-v5" && own.taxHook !== "other-v4-hook" && own.taxHook !== "none") {
    throw new RangeError("taxHook must be clanker-v5, other-v4-hook or none");
  }
  for (const tax of [own.buyTax, own.sellTax, own.transferTax]) checkOwnRead(tax, own.chain, isRate);
  checkOwnRead(own.owner, own.chain, (value) => typeof value === "string" && EVM_ADDRESS.test(value));
}

function isRate(value: unknown): boolean {
  return isRecord(value) && typeof value.numerator === "bigint" && typeof value.denominator === "bigint"
    && value.denominator > 0n && value.numerator >= 0n && value.numerator <= value.denominator;
}

function checkOwnRead<T>(read: GoPlusEvmOwnRead<T>, chain: GoPlusEvmChain, valid: (value: unknown) => boolean): void {
  if (!isRecord(read)) throw new TypeError("each own read needs a state");
  if (read.status === "observed") {
    if (!blockFits(read.block, chain)) throw new RangeError("an observed own read needs the block it was read at (RA BlockRef)");
    if (!valid(read.value)) throw new RangeError("own read value is not well formed");
    return;
  }
  if (read.status === "unknown" && (read.reason === "field-missing" || read.reason === "no-baseline")) return;
  if (read.status === "unavailable" && (read.reason === "not-integrated" || read.reason === "mainnet-read-off"
    || read.reason === "source-error" || read.reason === "venue-program-changed")) return;
  throw new RangeError("own read needs a known state and reason");
}

function blockFits(block: unknown, chain: GoPlusEvmChain): boolean {
  if (!isRecord(block) || block.chain !== chain) return false;
  const finality = block.finalityAtRead;
  const finalityFits = chain === "eip155:8453"
    ? finality === "base:unsafe" || finality === "base:safe" || finality === "base:finalized"
    : finality === "bsc:latest" || finality === "bsc:safe" || finality === "bsc:finalized";
  const seconds = block.timestampSeconds;
  const millis = block.timestampMs;
  return finalityFits
    && typeof block.number === "bigint" && block.number >= 0n
    && typeof block.hash === "string" && BLOCK_HASH.test(block.hash)
    && typeof seconds === "bigint" && seconds >= 0n
    && (millis === undefined || (typeof millis === "bigint" && millis >= 0n && millis / 1000n === seconds));
}
