import {
  ReadTransportError,
  SPL_TOKEN_PROGRAM,
  SYSTEM_PROGRAM,
  decodeBase58,
  type FetchLike,
} from "@bark/solana";
import { ReadJsonHttpClient } from "./http.js";
import { VenueUnavailableError } from "./types.js";

/**
 * RugCheck token report: a second, independent safety source next to GoPlus.
 *
 * Read-only and keyless: one `GET /v1/tokens/{mint}/report`, no key, no `refresh` (paid keys only).
 * Owner decisions M2 and M4 (9 Dec 2026): Bark's own mint-account read is primary; RugCheck is a
 * labelled second source; Bark takes facts only from the report's raw on-chain fields; nothing
 * user-facing uses it before the legal answers (B9). This module reads nothing on its own. A caller
 * keeps mainnet reads behind the BARK_MAINNET_READ opt-in (7 Dec Q8).
 *
 * The live shape check (res-safety-live-shape-verification, 9 Dec 2026, findings L5, L7, L11) found
 * these traps, and this decoder answers each one:
 * - The top-level `transferFee` is a wrong zero: it read 0 for a token that charges 2.69%. It is
 *   never read. The fee comes from `token_extensions.transferFeeConfig` only.
 * - The system program id ("1111...") stands in for "none", and `totalHolders: 0` was sent for a
 *   token with holders. Both are unknown, never "revoked" or "no holders".
 * - An expired locker is still listed, and an empty locker map came with a non-zero locked share.
 *   Each locker carries its unlock time and whether it had passed at fetch time; an empty map is
 *   unknown, never "no locks".
 * - Reports reach 2.55 MB, so the body is bounded before it is parsed.
 * - An unknown mint answers HTTP 400 {"error":"not found"}: no provider record (unknown), not a
 *   failure.
 *
 * Two kinds of output, never mixed. `facts` are on-chain facts as RugCheck read them. `providerView`
 * is RugCheck's own interpretation (risks, scores, rugged flag, locks, holder count, creator).
 * Neither is a Bark verdict, and no score is invented when the report lacks one. Holder lists,
 * markets, known accounts and insider networks are not read (size, and 6 Dec #4: minimise unrelated
 * wallet history). The raw payload is not kept. RugCheck does not publish its cache age, so
 * `fetchedAt` is Bark's receive time, not RugCheck's observation time.
 *
 * Field provenance. The public API description (api.rugcheck.xyz/swagger/doc.json, read 13 Dec
 * 2026) has no schema for the full report. It confirms only the risk item (name, value, description,
 * score, level info/warn/danger), the token metadata object (name, symbol, uri, mutable,
 * updateAuthority) and the {error} body of HTTP 400 and 429. Every other key here was seen in the
 * live shape check. Comments marked "unverified" name what neither source confirms.
 *
 * Transfer fees here are a third-party token's Token-2022 fee, not Bark fee code. A 0 bps fee is a
 * valid fee (F3), and a fee the report does not state is unknown, never 0 (F5).
 */

export const RUGCHECK_SOURCE = "rugcheck";
export const RUGCHECK_BASE_URL = "https://api.rugcheck.xyz";
/** Largest report body read, in bytes (4 MiB). Live reports reached 2.55 MB (L11). */
export const RUGCHECK_MAX_REPORT_BYTES = 4 * 1024 * 1024;

/**
 * One fact with its state. `field` names the report key it was read from. Unknown reasons use the
 * risk-state spec's codes (docs/bark/engineering/risk-states/SPEC.md section 1.2): `field-missing`
 * when the report does not carry the key, `ambiguous` when the value is a placeholder, a zero
 * default, not exact, or malformed. An unknown fact never stands for "absent" or "safe".
 */
export type RugCheckFact<T> =
  | { status: "observed"; field: string; value: T }
  | { status: "unknown"; field: string; reason: "field-missing" | "ambiguous" };

export type RugCheckAuthority = { kind: "revoked" } | { kind: "present"; address: string };

export interface RugCheckTransferFeeEntry {
  /** First epoch at which this entry applies. */
  epoch: bigint;
  /** Fee rate in basis points, 0..10,000. 0 is a valid fee (F3), not "no fee". */
  basisPoints: number;
  /** Per-transfer cap in raw base units. null when missing or not exact in JSON (above 2^53). */
  maximumFee: bigint | null;
}

export type RugCheckTransferFee =
  /** The mint has no transfer-fee extension. */
  | { kind: "none" }
  /**
   * Both on-chain entries, raw. Which one applies depends on the current epoch, which this adapter
   * does not read; the caller decides. Neither entry is called scheduled or future (L4).
   */
  | {
    kind: "configured";
    older: RugCheckTransferFeeEntry;
    newer: RugCheckTransferFeeEntry;
    /** Who can change the fee (risk-state spec `transfer-fee-authority`). */
    configAuthority: RugCheckFact<RugCheckAuthority>;
  };

/** On-chain facts as RugCheck read them (mint account, Token-2022 extensions, metadata account). */
export interface RugCheckFacts {
  tokenProgram: RugCheckFact<string>;
  mintAuthority: RugCheckFact<RugCheckAuthority>;
  freezeAuthority: RugCheckFact<RugCheckAuthority>;
  /** Raw base units, no decimals applied. A JSON number above 2^53 is not exact and stays unknown. */
  supply: RugCheckFact<bigint>;
  decimals: RugCheckFact<number>;
  transferFee: RugCheckFact<RugCheckTransferFee>;
  metadataMutable: RugCheckFact<boolean>;
  /** The placeholder "1111..." is unknown: the chain may hold no authority there (L5). */
  metadataUpdateAuthority: RugCheckFact<string>;
}

export interface RugCheckRisk {
  name: string;
  /** RugCheck's level; null for a level outside info, warn and danger (never downgraded). */
  level: "info" | "warn" | "danger" | null;
  value: string | null;
  description: string | null;
  /** RugCheck's own weight for this risk; null when missing. */
  score: number | null;
}

export interface RugCheckLocker {
  /** RugCheck's key for the locker entry. */
  id: string;
  programId: string;
  tokenAccount: string | null;
  /** Unix seconds; null when missing or 0 (unverified whether 0 means "no unlock date"). */
  unlockAt: number | null;
  /** Whether unlockAt had passed at fetchedAt; null when unlockAt is null. An expired lock is not a lock. */
  expiredAtFetch: boolean | null;
  /** RugCheck's USD value of the lock; null when missing. */
  usdcLocked: number | null;
  type: string | null;
}

/** RugCheck's interpretation, labelled as RugCheck's. Never a Bark verdict (M3, M4). */
export interface RugCheckProviderView {
  /** An empty list means RugCheck listed none. It never means the token has no risk. */
  risks: RugCheckFact<RugCheckRisk[]>;
  /** RugCheck's score, as sent. 0 is unknown: it cannot be told apart from an unset value. */
  score: RugCheckFact<number>;
  scoreNormalised: RugCheckFact<number>;
  /** false means RugCheck has not flagged the token, not that it is safe. */
  rugged: RugCheckFact<boolean>;
  /** 0..100. Whether expired locks count toward it is unverified (L7). */
  lpLockedPct: RugCheckFact<number>;
  lockers: RugCheckFact<RugCheckLocker[]>;
  /** RugCheck's count; providers differ up to 3x and 0 was sent for a held token (L5, L6). */
  holderCount: RugCheckFact<number>;
  /** RugCheck's creator attribution; its method is not published. */
  creator: RugCheckFact<string>;
}

/** Each maps to the risk-state spec's `source-error` display. */
export type RugCheckUnavailableReason =
  | "rate-limited"
  | "provider-error"
  | "transport-failure"
  | "oversized"
  | "malformed-response"
  | "mismatch";

export type RugCheckRead =
  | {
    status: "observed";
    source: typeof RUGCHECK_SOURCE;
    mint: string;
    fetchedAt: number;
    facts: RugCheckFacts;
    providerView: RugCheckProviderView;
  }
  | {
    status: "unknown";
    reason: "no-provider-record";
    source: typeof RUGCHECK_SOURCE;
    mint: string;
    fetchedAt: number;
  }
  | {
    status: "unavailable";
    reason: RugCheckUnavailableReason;
    /** HTTP status of the failed response; null for transport failures and for 2xx bodies. */
    httpStatus: number | null;
    source: typeof RUGCHECK_SOURCE;
    mint: string;
    fetchedAt: number;
  };

export interface RugCheckVenue {
  readonly id: typeof RUGCHECK_SOURCE;
  /** Rejects only a refused request (an id that is not a public key) with VenueUnavailableError. */
  report(mint: string): Promise<RugCheckRead>;
}

export interface RugCheckOptions {
  baseUrl?: string;
  fetch?: FetchLike;
  /** Body bound in bytes; default RUGCHECK_MAX_REPORT_BYTES. */
  maxBodyBytes?: number;
  /** Retry back-off of the shared read client (tests inject it). */
  sleep?: (ms: number) => Promise<void>;
  /** Clock for fetchedAt and locker expiry, in Unix milliseconds. */
  now?: () => number;
}

/**
 * Stateless: every read builds its own bounded transport on the shared read client, so a refusal
 * or status note from one read never leaks into another.
 */
export function createRugCheckVenue(options: RugCheckOptions = {}): RugCheckVenue {
  const baseUrl = options.baseUrl ?? RUGCHECK_BASE_URL;
  const maxBodyBytes = options.maxBodyBytes ?? RUGCHECK_MAX_REPORT_BYTES;
  if (!Number.isSafeInteger(maxBodyBytes) || maxBodyBytes <= 0) {
    throw new RangeError("invalid report body bound");
  }
  const inner: FetchLike = options.fetch ?? ((input, init) => fetch(input, init));
  const pause = options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const now = options.now ?? Date.now;

  return {
    id: RUGCHECK_SOURCE,
    async report(mint: string): Promise<RugCheckRead> {
      // The id is spliced into the request path, so only a 32-byte base58 key reaches the transport.
      if (publicKey(mint) === undefined) {
        throw new VenueUnavailableError(RUGCHECK_SOURCE, "request refused: id is not a base58 32-byte public key");
      }
      const seen = { oversized: false, status: null as number | null, notFound: false };
      const client = new ReadJsonHttpClient({
        baseUrl,
        // An oversized body is not downloaded again, so its retries need no back-off either.
        sleep: (ms) => (seen.oversized ? Promise.resolve() : pause(ms)),
        fetch: async (url, init) => {
          seen.status = null;
          if (seen.oversized) throw new Error("rugcheck: report body over the bound");
          const response = await inner(url, init);
          const text = await readBounded(response, maxBodyBytes);
          if (text === null) {
            seen.oversized = true;
            throw new Error("rugcheck: report body over the bound");
          }
          seen.status = response.status;
          seen.notFound = response.status === 400 && isNotFoundBody(text);
          return new Response(text === "" ? null : text, {
            status: response.status,
            statusText: response.statusText,
            headers: response.headers,
          });
        },
      });

      let payload: unknown;
      try {
        payload = await client.get<unknown>("/v1/tokens/" + mint + "/report");
      } catch (error) {
        const fetchedAt = now();
        if (seen.oversized) return unavailable(mint, fetchedAt, "oversized", null);
        if (!(error instanceof ReadTransportError)) throw error;
        if (error.status === 400 && seen.notFound) {
          return { status: "unknown", reason: "no-provider-record", source: RUGCHECK_SOURCE, mint, fetchedAt };
        }
        if (error.status === 429) return unavailable(mint, fetchedAt, "rate-limited", 429);
        if (error.status !== null) return unavailable(mint, fetchedAt, "provider-error", error.status);
        // The shared client parses 2xx bodies itself; a parse failure surfaces as a status-less error.
        const parsedBadly = seen.status !== null && seen.status >= 200 && seen.status < 300;
        return unavailable(mint, fetchedAt, parsedBadly ? "malformed-response" : "transport-failure", null);
      }
      return decodeRugCheckReport(mint, payload, now());
    },
  };
}

/**
 * Decodes a parsed report body for `mint`. A body that is not a report for that mint is
 * unavailable, never an empty report.
 */
export function decodeRugCheckReport(mint: string, payload: unknown, fetchedAt: number): RugCheckRead {
  if (!isRecord(payload)) return unavailable(mint, fetchedAt, "malformed-response", null);
  // dto.ErrorResponse is {error}; an error body sent with HTTP 200 is a provider failure.
  if (typeof payload.error === "string" && payload.error.length > 0) {
    return unavailable(mint, fetchedAt, "provider-error", null);
  }
  if (typeof payload.mint !== "string") return unavailable(mint, fetchedAt, "malformed-response", null);
  if (payload.mint !== mint) return unavailable(mint, fetchedAt, "mismatch", null);

  const token = pick(payload, "token");
  const metadata = pick(payload, "tokenMeta");
  const tokenProgram = fact("tokenProgram", pick(payload, "tokenProgram"), publicKey);
  return {
    status: "observed",
    source: RUGCHECK_SOURCE,
    mint,
    fetchedAt,
    facts: {
      tokenProgram,
      // `token` is the decoded mint account. A JSON null authority is the on-chain "none"; the live
      // check raised no mismatch for these fields. The top-level duplicates are not read. Only a
      // record with `isInitialized: true` is a read mint (see pickMint).
      mintAuthority: fact("token.mintAuthority", pickMint(token, "mintAuthority"), authority),
      freezeAuthority: fact("token.freezeAuthority", pickMint(token, "freezeAuthority"), authority),
      supply: fact("token.supply", pickMint(token, "supply"), exactU64),
      decimals: fact("token.decimals", pickMint(token, "decimals"), tokenDecimals),
      transferFee: transferFeeFact(payload, tokenProgram),
      metadataMutable: fact("tokenMeta.mutable", pick(metadata, "mutable"), flag),
      metadataUpdateAuthority: fact("tokenMeta.updateAuthority", pick(metadata, "updateAuthority"), address),
    },
    providerView: {
      risks: fact("risks", pick(payload, "risks"), risks),
      score: fact("score", pick(payload, "score"), positiveInteger),
      scoreNormalised: fact("score_normalised", pick(payload, "score_normalised"), positiveInteger),
      rugged: fact("rugged", pick(payload, "rugged"), flag),
      lpLockedPct: fact("lpLockedPct", pick(payload, "lpLockedPct"), percent),
      lockers: fact("lockers", pick(payload, "lockers"), (value) => lockers(value, fetchedAt)),
      holderCount: fact("totalHolders", pick(payload, "totalHolders"), positiveInteger),
      // null is "no attribution": the report does not name a creator.
      creator: fact("creator", nullAsMissing(pick(payload, "creator")), address),
    },
  };
}

function unavailable(mint: string, fetchedAt: number, reason: RugCheckUnavailableReason, httpStatus: number | null): RugCheckRead {
  return { status: "unavailable", reason, httpStatus, source: RUGCHECK_SOURCE, mint, fetchedAt };
}

/** Reads at most maxBytes of the body; null when it is (or declares itself) longer. */
async function readBounded(response: Response, maxBytes: number): Promise<string | null> {
  const declared = response.headers.get("content-length");
  if (declared !== null && /^[0-9]+$/.test(declared) && Number(declared) > maxBytes) {
    await response.body?.cancel().catch(() => undefined);
    return null;
  }
  if (response.body === null) return "";
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let text = "";
  let total = 0;
  for (;;) {
    const chunk = await reader.read();
    if (chunk.done) break;
    total += chunk.value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => undefined);
      return null;
    }
    text += decoder.decode(chunk.value, { stream: true });
  }
  return text + decoder.decode();
}

function isNotFoundBody(text: string): boolean {
  try {
    const body: unknown = JSON.parse(text);
    return isRecord(body) && typeof body.error === "string" && body.error.trim().toLowerCase() === "not found";
  } catch {
    return false;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Marks the fields of a parent that is present but not an object: they are ambiguous, not missing. */
const NOT_AN_OBJECT: unique symbol = Symbol("not an object");

/** undefined: the key (or its parent) is absent. JSON never produces undefined, so it is unambiguous. */
function pick(parent: unknown, key: string): unknown {
  if (parent === undefined) return undefined;
  if (!isRecord(parent)) return NOT_AN_OBJECT;
  return Object.hasOwn(parent, key) ? parent[key] : undefined;
}

/** Marks a field of a mint record that does not say `isInitialized: true`: ambiguous, not missing. */
const NOT_INITIALIZED: unique symbol = Symbol("mint not initialized");

/**
 * A field of the decoded mint record, read only when the record says `isInitialized: true`. Every
 * real mint account is initialised. An empty default record (null authorities, supply 0, decimals 0,
 * `isInitialized: false` or no flag) is what an unread mint looks like, so its null authorities are
 * never "revoked" and its zeros never a supply: each present field is ambiguous, an absent one missing.
 */
function pickMint(token: unknown, key: string): unknown {
  const value = pick(token, key);
  if (value === undefined || value === NOT_AN_OBJECT) return value;
  return isRecord(token) && token.isInitialized === true ? value : NOT_INITIALIZED;
}

function nullAsMissing(value: unknown): unknown {
  return value === null ? undefined : value;
}

/** decode returns undefined for any value it cannot read exactly; that value is ambiguous. */
function fact<T>(field: string, value: unknown, decode: (value: unknown) => T | undefined): RugCheckFact<T> {
  if (value === undefined) return { status: "unknown", field, reason: "field-missing" };
  const decoded = decode(value);
  return decoded === undefined
    ? { status: "unknown", field, reason: "ambiguous" }
    : { status: "observed", field, value: decoded };
}

function publicKey(value: unknown): string | undefined {
  if (typeof value !== "string" || !/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(value)) return undefined;
  return decodeBase58(value).length === 32 ? value : undefined;
}

const PLACEHOLDER = SYSTEM_PROGRAM.toBase58();
const SPL_TOKEN = SPL_TOKEN_PROGRAM.toBase58();

/** A real address; the "1111..." placeholder is not one (L5). */
function address(value: unknown): string | undefined {
  return value === PLACEHOLDER ? undefined : publicKey(value);
}

function authority(value: unknown): RugCheckAuthority | undefined {
  if (value === null) return { kind: "revoked" };
  const holder = address(value);
  return holder === undefined ? undefined : { kind: "present", address: holder };
}

const U64_MAX = (1n << 64n) - 1n;

/** An exact u64: a safe JSON integer or a decimal string. A larger JSON number lost precision. */
function exactU64(value: unknown): bigint | undefined {
  if (typeof value === "number") {
    return Number.isSafeInteger(value) && value >= 0 ? BigInt(value) : undefined;
  }
  if (typeof value !== "string" || !/^(?:0|[1-9][0-9]{0,19})$/.test(value)) return undefined;
  const parsed = BigInt(value);
  return parsed <= U64_MAX ? parsed : undefined;
}

function tokenDecimals(value: unknown): number | undefined {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= 255 ? value : undefined;
}

function flag(value: unknown): boolean | undefined {
  return typeof value === "boolean" ? value : undefined;
}

/** A positive safe integer. 0 is a zero default that cannot be told apart from "not computed". */
function positiveInteger(value: unknown): number | undefined {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0 ? value : undefined;
}

function percent(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 100 ? value : undefined;
}

function stringOrNull(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

/** Fees only from `token_extensions.transferFeeConfig`; the top-level `transferFee` is never read (L5). */
function transferFeeFact(payload: Record<string, unknown>, program: RugCheckFact<string>): RugCheckFact<RugCheckTransferFee> {
  const extensions = pick(payload, "token_extensions");
  if (extensions === null) {
    // The live check saw null for SPL Token mints. That program has no extensions, so null there is
    // the observed absence of a fee. For any other program null says nothing either way.
    return program.status === "observed" && program.value === SPL_TOKEN
      ? { status: "observed", field: "token_extensions", value: { kind: "none" } }
      : { status: "unknown", field: "token_extensions", reason: "ambiguous" };
  }
  return fact("token_extensions.transferFeeConfig", pick(extensions, "transferFeeConfig"), transferFeeConfig);
}

/**
 * Unverified: the inner key names (transferFeeConfigAuthority, olderTransferFee, newerTransferFee,
 * epoch, maximumFee, transferFeeBasisPoints) follow the RPC jsonParsed extension layout. The live
 * check confirmed only that this object holds the exact on-chain rates (269 and 420 bps). That a
 * null value means "no extension" matches the one fee-less Token-2022 report it read.
 */
function transferFeeConfig(value: unknown): RugCheckTransferFee | undefined {
  if (value === null) return { kind: "none" };
  if (!isRecord(value)) return undefined;
  const older = transferFeeEntry(pick(value, "olderTransferFee"));
  const newer = transferFeeEntry(pick(value, "newerTransferFee"));
  if (older === undefined || newer === undefined) return undefined;
  return {
    kind: "configured",
    older,
    newer,
    configAuthority: fact(
      "token_extensions.transferFeeConfig.transferFeeConfigAuthority",
      pick(value, "transferFeeConfigAuthority"),
      authority,
    ),
  };
}

function transferFeeEntry(value: unknown): RugCheckTransferFeeEntry | undefined {
  if (!isRecord(value)) return undefined;
  const epoch = exactU64(value.epoch);
  const basisPoints = value.transferFeeBasisPoints;
  if (epoch === undefined || typeof basisPoints !== "number" || !Number.isInteger(basisPoints)
    || basisPoints < 0 || basisPoints > 10_000) {
    return undefined;
  }
  return { epoch, basisPoints, maximumFee: exactU64(value.maximumFee) ?? null };
}

const RISK_LEVELS = ["info", "warn", "danger"] as const;

/** A malformed entry makes the whole list ambiguous: a risk is never dropped silently. */
function risks(value: unknown): RugCheckRisk[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const listed: RugCheckRisk[] = [];
  for (const entry of value) {
    if (!isRecord(entry) || typeof entry.name !== "string" || entry.name.trim().length === 0) return undefined;
    const level = RISK_LEVELS.find((known) => known === entry.level) ?? null;
    const score = typeof entry.score === "number" && Number.isSafeInteger(entry.score) ? entry.score : null;
    listed.push({ name: entry.name, level, value: stringOrNull(entry.value), description: stringOrNull(entry.description), score });
  }
  return listed;
}

/**
 * Unverified: the locker key format, the unit of usdcLocked and whether unlockDate 0 means "no
 * unlock date". The live check read unlockDate as Unix seconds. An empty map is ambiguous: one live
 * report sent {} next to a 30.65% locked share (L7).
 */
function lockers(value: unknown, fetchedAt: number): RugCheckLocker[] | undefined {
  if (!isRecord(value)) return undefined;
  const listed: RugCheckLocker[] = [];
  for (const [id, entry] of Object.entries(value)) {
    if (!isRecord(entry)) return undefined;
    const programId = publicKey(entry.programID);
    if (programId === undefined) return undefined;
    const unlockAt = positiveInteger(entry.unlockDate) ?? null;
    const usdcLocked = typeof entry.usdcLocked === "number" && Number.isFinite(entry.usdcLocked)
      && entry.usdcLocked >= 0 ? entry.usdcLocked : null;
    listed.push({
      id,
      programId,
      tokenAccount: publicKey(entry.tokenAccount) ?? null,
      unlockAt,
      expiredAtFetch: unlockAt === null ? null : unlockAt * 1000 <= fetchedAt,
      usdcLocked,
      type: stringOrNull(entry.type),
    });
  }
  return listed.length > 0 ? listed : undefined;
}
