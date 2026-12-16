import { ReadTransportError, decodeBase58, type FetchLike } from "@bark/solana";
import { ReadJsonHttpClient } from "./http.js";
import { VenueUnavailableError } from "./types.js";

/**
 * GoPlus token security.
 *
 * Verified open (no key) on 2026-11-08. This is the "explainable token risk"
 * signal the platform needs: each authority is reported separately, with the
 * authority address when one is set, instead of collapsing everything into a
 * single opaque score.
 *
 * The report flagged that GoPlus documents disagree on some fee units. Nothing
 * here asserts a unit: transfer fees are surfaced as the raw structure and the
 * caller decides, because a wrong unit here becomes a wrong number on a
 * trading screen.
 *
 * Two outputs. `tokenSecurity` is the older summary that `securityFactors` and
 * the CLI read. `tokenSecurityFlags` (decoder: `decodeGoPlusTokenSecurity`)
 * states every safety field as observed, unknown or unavailable, following the
 * risk-state spec (docs/bark/engineering/risk-states/SPEC.md sections 1.1 and
 * 1.2): a missing, null or unreadable field is unknown, a refused or failed
 * read is unavailable, and only a well-formed value is observed. The live
 * shape check (res-safety-live-shape-verification, 9 Dec 2026, L1 to L4)
 * supplied the shapes: authorities as `[{address, malicious_address}]`, the
 * metadata list under `metadata_upgrade_authority`, and refusals sent with
 * HTTP 200 (`code` 4029 rate limit, 7012 not a fungible SPL token).
 *
 * Everything here is GoPlus's view, fetched at Bark's receive time. GoPlus
 * sends no timestamp and does not publish its cache age. It is never a Bark
 * verdict, and it is not Bark's own on-chain read (owner decision M2).
 */

export interface AuthorityStatus {
  /** 0 = revoked, 1 = active, unknown = no valid provider status. */
  status: "0" | "1" | "unknown";
  authority: string[];
}

export interface TokenSecurity {
  mint: string;
  name: string | null;
  symbol: string | null;
  /** Exact provider-reported supply: bigint for whole amounts, decimal string for
   * fractional amounts, null if unknown or invalid. No base-unit scale is assumed. */
  totalSupply: bigint | string | null;
  holderCount: number | null;
  /** Mint authority present means supply can still be inflated. */
  mintable: AuthorityStatus;
  /** Freeze authority present means balances can be frozen. */
  freezable: AuthorityStatus;
  /** Account can be closed by an authority. */
  closable: AuthorityStatus;
  balanceMutable: AuthorityStatus;
  metadataMutable: AuthorityStatus;
  /** Raw fee structure. {} = observed, no fee. null = unknown: the provider sent no usable value. */
  transferFee: Record<string, unknown> | null;
  /** [] = observed, no hook. null = unknown: the provider sent no usable value. */
  transferHook: unknown[] | null;
  /** GoPlus's own trust flag; 1 = trusted, 0 = not. */
  trusted: boolean;
  /** Raw payload for anything not yet modelled. */
  raw: Record<string, unknown>;
}

export interface SecurityFactor {
  id: string;
  label: string;
  /** 0 = benign, 1 = maximal concern, null = unknown. */
  severity: number | null;
  detail: string;
}

/** Unknown reasons, as the risk-state spec's reason table names them (section 1.2). */
export type GoPlusUnknownReason = "field-missing" | "ambiguous" | "no-provider-record";

/**
 * One GoPlus field with an explicit state. `field` is the GoPlus key. Only an
 * observed reading has a value, and it keeps the field exactly as GoPlus sent
 * it in `raw`. Unknown means GoPlus answered but not usably for this field:
 * the key is absent or null (`field-missing`), or the value is malformed or
 * contradicts itself (`ambiguous`), or GoPlus has no record for the mint
 * (`no-provider-record`). Unavailable means the read itself failed (spec
 * reason `source-error`; the read says why). Neither has a value, so neither
 * can be read as false, "revoked", "none", an empty list or 0.
 */
export type GoPlusReading<T> =
  | { status: "observed"; field: string; value: T; raw: unknown }
  | { status: "unknown"; field: string; reason: GoPlusUnknownReason }
  | { status: "unavailable"; field: string; reason: "source-error" };

export interface GoPlusAuthorityHolder {
  /** A base58 32-byte public key. */
  address: string;
  /**
   * GoPlus's `malicious_address` for this address. That is a provider listing
   * whose method is not published (owner decision M3, spec Q1). It is shown
   * labelled as GoPlus's, never as a Bark verdict, and "not-listed" never means
   * "not malicious". "unknown" when GoPlus sent no 0/1 value, or an older
   * plain-string entry.
   */
  providerListing: "listed" | "not-listed" | "unknown";
}

export type GoPlusAuthority =
  /** Status "0": GoPlus reports no such authority. The spec's word is "revoked". */
  | { kind: "revoked" }
  /**
   * Status "1": GoPlus reports the authority set. `holders` is null when GoPlus
   * named no usable address (list absent, empty or malformed); never an empty list.
   */
  | { kind: "present"; holders: GoPlusAuthorityHolder[] | null };

export type GoPlusTransferFee =
  /** `{}`: GoPlus reports no transfer-fee extension. */
  | { kind: "none" }
  /**
   * `current_fee_rate.fee_rate` as GoPlus sent it (decimal text). The live check
   * read it as a ratio, but the spec shows a GoPlus rate as "fee present, rate
   * unverified", so no unit is asserted here. "0" is a configured fee of zero
   * (F3), never "no fee". `maximumFee` is `current_fee_rate.maximum_fee`, exact,
   * or null when it is missing or not an exact u64. `scheduled_fee_rate` is not
   * decoded (live, it held an entry already in the past); it stays in `raw`.
   */
  | { kind: "configured"; feeRate: string; maximumFee: bigint | null };

/**
 * Every safety field GoPlus reports for a Solana mint, each with its own state.
 * Ids in brackets are the risk-state spec's flag ids (section 2).
 */
export interface GoPlusFlags {
  /** `mintable` [mint-authority]. */
  mintAuthority: GoPlusReading<GoPlusAuthority>;
  /** `freezable` [freeze-authority]. */
  freezeAuthority: GoPlusReading<GoPlusAuthority>;
  /** `closable` [close-authority]. */
  closeAuthority: GoPlusReading<GoPlusAuthority>;
  /** `balance_mutable_authority` [balance-authority]. */
  balanceAuthority: GoPlusReading<GoPlusAuthority>;
  /** `metadata_mutable`, addresses under `metadata_upgrade_authority` [metadata-authority]. */
  metadataAuthority: GoPlusReading<GoPlusAuthority>;
  /** `transfer_fee` [transfer-fee]. */
  transferFee: GoPlusReading<GoPlusTransferFee>;
  /** `transfer_fee_upgradable` [transfer-fee-authority]: who can change the fee. */
  transferFeeAuthority: GoPlusReading<GoPlusAuthority>;
  /** `transfer_hook` [transfer-hook]. Entries are not decoded (shape unverified); they stay in `raw`. */
  transferHook: GoPlusReading<"none" | "present">;
  /** `transfer_hook_upgradable` [transfer-hook-authority]. */
  transferHookAuthority: GoPlusReading<GoPlusAuthority>;
  /**
   * `non_transferable` [transfer-blocked]; true means GoPlus reports the token
   * non-transferable. The other documented name, `none_transferable`, was not
   * seen live and is not read.
   */
  nonTransferable: GoPlusReading<boolean>;
  /**
   * `default_account_state`: GoPlus's code "0", "1" or "2" as text. Its meaning is
   * unverified ("1" was seen on every mint in the live check, SPL Token mints
   * included), so it is never read as "new accounts start unfrozen".
   */
  defaultAccountState: GoPlusReading<string>;
  /** `default_account_state_upgradable`: who can change the default account state. */
  defaultAccountStateAuthority: GoPlusReading<GoPlusAuthority>;
  /**
   * `trusted_token`: GoPlus's own list. Not a risk flag (spec Q2); false means
   * "not on GoPlus's list", never "untrustworthy", and true is never "safe".
   */
  trustedToken: GoPlusReading<boolean>;
}

/**
 * Why a read is unavailable. Each maps to the spec's `source-error`.
 * - `rate-limited`: HTTP 429, or `code` 4029 sent with HTTP 200.
 * - `provider-refused`: any other `code` than 1 (7012: "not a fungible SPL token").
 * - `provider-error`: any other HTTP failure status.
 * - `transport-failure`: no response, or a body that is not JSON (the shared
 *   read client does not tell these apart).
 * - `malformed-response`: JSON that is not GoPlus's envelope.
 * - `mismatch`: a result keyed only by other mints.
 */
export type GoPlusUnavailableReason =
  | "rate-limited"
  | "provider-refused"
  | "provider-error"
  | "transport-failure"
  | "malformed-response"
  | "mismatch";

/**
 * One read, always with every flag (spec R-2). An unknown read (no record) has
 * every flag unknown `no-provider-record`; an unavailable read has every flag
 * unavailable. `fetchedAt` is Bark's receive time in Unix milliseconds.
 */
export type GoPlusRiskRead =
  | { status: "observed"; source: "goplus"; mint: string; fetchedAt: number; flags: GoPlusFlags }
  | { status: "unknown"; reason: "no-provider-record"; source: "goplus"; mint: string; fetchedAt: number; flags: GoPlusFlags }
  | {
    status: "unavailable";
    reason: GoPlusUnavailableReason;
    /** GoPlus's `code` when the body carried one other than 1; else null. */
    providerCode: number | null;
    /** HTTP status of a failed response; null for transport failures and for 2xx bodies. */
    httpStatus: number | null;
    source: "goplus";
    mint: string;
    fetchedAt: number;
    flags: GoPlusFlags;
  };

const TOKEN_SECURITY_PATH = "/api/v1/solana/token_security";

interface RawSecurity {
  mintable?: unknown;
  freezable?: unknown;
  closable?: unknown;
  balance_mutable_authority?: unknown;
  metadata_mutable?: unknown;
  transfer_fee?: unknown;
  transfer_hook?: unknown;
  trusted_token?: number;
  total_supply?: unknown;
  holder_count?: unknown;
  metadata?: { name?: string; symbol?: string };
}

export class GoPlusVenue {
  public readonly id = "goplus";

  private readonly client: ReadJsonHttpClient;

  constructor(options: { baseUrl?: string; fetch?: FetchLike; sleep?: (ms: number) => Promise<void> } = {}) {
    this.client = new ReadJsonHttpClient({
      baseUrl: options.baseUrl ?? "https://api.gopluslabs.io",
      fetch: options.fetch,
      sleep: options.sleep,
    });
  }

  /**
   * Resolves null only when GoPlus has no record for the mint. A refusal sent
   * with HTTP 200 (for example `code` 4029, rate limited) or a body that is not
   * GoPlus's envelope rejects with VenueUnavailableError: it is never "no
   * record". A body without `code` is still read, as before.
   */
  async tokenSecurity(mint: string): Promise<TokenSecurity | null> {
    const payload = await this.client.get<unknown>(TOKEN_SECURITY_PATH, { contract_addresses: mint });
    const envelope = openEnvelope(mint, payload, false);
    if (envelope.kind === "unavailable") {
      throw new VenueUnavailableError(this.id, "goplus read unavailable: " + envelope.reason
        + (envelope.providerCode === null ? "" : " (code " + envelope.providerCode + ")"));
    }
    if (envelope.kind === "no-record") {
      return null;
    }
    const record = envelope.record as RawSecurity;
    return {
      mint,
      name: record.metadata?.name ?? null,
      symbol: record.metadata?.symbol ?? null,
      totalSupply: parseTotalSupply(record.total_supply),
      holderCount: parseHolderCount(record.holder_count),
      mintable: normalizeAuthority(record.mintable),
      freezable: normalizeAuthority(record.freezable),
      closable: normalizeAuthority(record.closable),
      balanceMutable: normalizeAuthority(record.balance_mutable_authority),
      metadataMutable: normalizeAuthority(record.metadata_mutable, "metadata_upgrade_authority"),
      transferFee: observedTransferFee(record.transfer_fee),
      transferHook: observedTransferHook(record.transfer_hook),
      trusted: record.trusted_token === 1,
      raw: record as Record<string, unknown>,
    };
  }

  /**
   * The same request as tokenSecurity, with every safety field stated as
   * observed, unknown or unavailable. Never rejects for a provider or transport
   * failure: that is an unavailable read. `now` stamps `fetchedAt`.
   */
  async tokenSecurityFlags(mint: string, now: () => number = Date.now): Promise<GoPlusRiskRead> {
    let payload: unknown;
    try {
      payload = await this.client.get<unknown>(TOKEN_SECURITY_PATH, { contract_addresses: mint });
    } catch (error) {
      if (!(error instanceof ReadTransportError)) throw error;
      const reason = error.status === 429 ? "rate-limited" : error.status === null ? "transport-failure" : "provider-error";
      return unavailableRead(mint, now(), reason, null, error.status);
    }
    return decodeGoPlusTokenSecurity(mint, payload, now());
  }
}

/**
 * Decodes a parsed GoPlus token-security body for `mint`. The envelope must say
 * `code` 1; anything else is an unavailable read, never an empty record.
 */
export function decodeGoPlusTokenSecurity(mint: string, payload: unknown, fetchedAt: number): GoPlusRiskRead {
  const envelope = openEnvelope(mint, payload, true);
  if (envelope.kind === "unavailable") {
    return unavailableRead(mint, fetchedAt, envelope.reason, envelope.providerCode, null);
  }
  if (envelope.kind === "no-record") {
    return {
      status: "unknown",
      reason: "no-provider-record",
      source: "goplus",
      mint,
      fetchedAt,
      flags: goPlusFlags((field) => ({ status: "unknown", field, reason: "no-provider-record" })),
    };
  }
  const record = envelope.record;
  return {
    status: "observed",
    source: "goplus",
    mint,
    fetchedAt,
    flags: goPlusFlags((field, decode) => {
      const raw = Object.hasOwn(record, field) ? record[field] : null;
      if (raw === null || raw === undefined) return { status: "unknown", field, reason: "field-missing" };
      const value = decode(raw);
      return value === undefined ? { status: "unknown", field, reason: "ambiguous" } : { status: "observed", field, value, raw };
    }),
  };
}

function unavailableRead(
  mint: string,
  fetchedAt: number,
  reason: GoPlusUnavailableReason,
  providerCode: number | null,
  httpStatus: number | null,
): GoPlusRiskRead {
  return {
    status: "unavailable",
    reason,
    providerCode,
    httpStatus,
    source: "goplus",
    mint,
    fetchedAt,
    flags: goPlusFlags((field) => ({ status: "unavailable", field, reason: "source-error" })),
  };
}

type GoPlusEnvelope =
  | { kind: "record"; record: Record<string, unknown> }
  | { kind: "no-record" }
  | { kind: "unavailable"; reason: GoPlusUnavailableReason; providerCode: number | null };

/**
 * GoPlus answers `{code, message, result}`, and sends refusals with HTTP 200.
 * `codeRequired` is false only for tokenSecurity, which has always read bodies
 * without `code`; a `code` that is present must still be 1.
 */
function openEnvelope(mint: string, payload: unknown, codeRequired: boolean): GoPlusEnvelope {
  const malformed = { kind: "unavailable", reason: "malformed-response", providerCode: null } as const;
  if (!isRecord(payload)) return malformed;
  const code = payload.code;
  if (code !== undefined || codeRequired) {
    if (typeof code !== "number" || !Number.isSafeInteger(code)) return malformed;
    if (code === 4029) return { kind: "unavailable", reason: "rate-limited", providerCode: code };
    if (code !== 1) return { kind: "unavailable", reason: "provider-refused", providerCode: code };
  }
  const result = payload.result;
  if (!isRecord(result)) return malformed;
  if (!Object.hasOwn(result, mint)) {
    return Object.keys(result).length === 0 ? { kind: "no-record" } : { kind: "unavailable", reason: "mismatch", providerCode: null };
  }
  const record = result[mint];
  if (record === null) return { kind: "no-record" };
  return isRecord(record) ? { kind: "record", record } : malformed;
}

/** `decode` returns undefined for a value it cannot read exactly; that value is ambiguous. */
type FieldReader = <T>(field: string, decode: (raw: unknown) => T | undefined) => GoPlusReading<T>;

function goPlusFlags(read: FieldReader): GoPlusFlags {
  return {
    mintAuthority: read("mintable", authorityIn("authority")),
    freezeAuthority: read("freezable", authorityIn("authority")),
    closeAuthority: read("closable", authorityIn("authority")),
    balanceAuthority: read("balance_mutable_authority", authorityIn("authority")),
    metadataAuthority: read("metadata_mutable", authorityIn("metadata_upgrade_authority")),
    transferFee: read("transfer_fee", transferFeeOf),
    transferFeeAuthority: read("transfer_fee_upgradable", authorityIn("authority")),
    transferHook: read("transfer_hook", (raw) => (Array.isArray(raw) ? (raw.length === 0 ? "none" : "present") : undefined)),
    transferHookAuthority: read("transfer_hook_upgradable", authorityIn("authority")),
    nonTransferable: read("non_transferable", yesNo),
    defaultAccountState: read("default_account_state", accountStateCode),
    defaultAccountStateAuthority: read("default_account_state_upgradable", authorityIn("authority")),
    trustedToken: read("trusted_token", yesNo),
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * GoPlus booleans, strictly: exactly "0" or "1" (status fields are sent as
 * text) or the integers 0 or 1 (`trusted_token` and `malicious_address` are
 * sent as integers). " 1", "01", "true", true, 2 and the rest are not read.
 */
function bit(value: unknown): 0 | 1 | undefined {
  return value === "0" || value === 0 ? 0 : value === "1" || value === 1 ? 1 : undefined;
}

function yesNo(value: unknown): boolean | undefined {
  const read = bit(value);
  return read === undefined ? undefined : read === 1;
}

function accountStateCode(value: unknown): string | undefined {
  if (value === "0" || value === "1" || value === "2") return value;
  return value === 0 || value === 1 || value === 2 ? String(value) : undefined;
}

function isPublicKey(value: unknown): value is string {
  return typeof value === "string" && /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(value) && decodeBase58(value).length === 32;
}

/**
 * An authority object `{status, <listKey>: [...]}`. A status "0" that still
 * names an address contradicts itself and is ambiguous. With status "1" a list
 * that is absent, empty or malformed leaves the holders unknown (null): the
 * authority is still present.
 */
function authorityIn(listKey: string): (raw: unknown) => GoPlusAuthority | undefined {
  return (raw) => {
    if (!isRecord(raw)) return undefined;
    const status = bit(raw.status);
    if (status === undefined) return undefined;
    const holders = Object.hasOwn(raw, listKey) ? authorityHolders(raw[listKey]) : null;
    if (status === 0) {
      return holders === undefined || (holders !== null && holders.length > 0) ? undefined : { kind: "revoked" };
    }
    return { kind: "present", holders: holders === undefined || holders === null || holders.length === 0 ? null : holders };
  };
}

/** null for a JSON null; undefined when any entry is unreadable (a holder is never dropped silently). */
function authorityHolders(value: unknown): GoPlusAuthorityHolder[] | null | undefined {
  if (value === null) return null;
  if (!Array.isArray(value)) return undefined;
  const holders: GoPlusAuthorityHolder[] = [];
  for (const entry of value) {
    // Live entries are {address, malicious_address}; older tests used plain strings.
    const address: unknown = isRecord(entry) ? entry.address : entry;
    if (!isPublicKey(address)) return undefined;
    const listed = isRecord(entry) ? bit(entry.malicious_address) : undefined;
    holders.push({ address, providerListing: listed === 1 ? "listed" : listed === 0 ? "not-listed" : "unknown" });
  }
  return holders;
}

function transferFeeOf(value: unknown): GoPlusTransferFee | undefined {
  if (!isRecord(value)) return undefined;
  if (Object.keys(value).length === 0) return { kind: "none" };
  const current = value.current_fee_rate;
  if (!isRecord(current)) return undefined;
  const feeRate = current.fee_rate;
  if (typeof feeRate !== "string" || !/^[0-9]+(?:\.[0-9]+)?$/.test(feeRate)) return undefined;
  return { kind: "configured", feeRate, maximumFee: exactU64(current.maximum_fee) ?? null };
}

const U64_MAX = (1n << 64n) - 1n;

/** An exact u64: a safe JSON integer or decimal digits. A larger JSON number has lost precision. */
function exactU64(value: unknown): bigint | undefined {
  if (typeof value === "number") {
    return Number.isSafeInteger(value) && value >= 0 ? BigInt(value) : undefined;
  }
  if (typeof value !== "string" || !/^(?:0|[1-9][0-9]{0,19})$/.test(value)) return undefined;
  const parsed = BigInt(value);
  return parsed <= U64_MAX ? parsed : undefined;
}

function parseHolderCount(value: unknown): number | null {
  if (typeof value === "string" && value.length > 0 && !/[^0-9]/.test(value)) {
    value = Number(value);
  }
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : null;
}

function parseTotalSupply(value: unknown): TokenSecurity["totalSupply"] {
  if (typeof value === "number") {
    return Number.isSafeInteger(value) && value >= 0 ? BigInt(value) : null;
  }
  if (typeof value !== "string") return null;
  // GoPlus can report fractional token supplies, without a documented base-unit
  // scale. Validate decimal text and keep its precision without using Number.
  const match = /^([0-9]+)(?:\.([0-9]+))?$/.exec(value);
  if (match === null || match[0] !== value) return null;
  return match[2] !== undefined && /[1-9]/.test(match[2]) ? value : BigInt(match[1]!);
}

/** An absent or malformed value is unknown (null). It is never read as "no fee". */
function observedTransferFee(value: unknown): Record<string, unknown> | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

/** An absent or malformed value is unknown (null). It is never read as "no hook". */
function observedTransferHook(value: unknown): unknown[] | null {
  return Array.isArray(value) ? value : null;
}

function normalizeAuthority(value: unknown, listKey = "authority"): AuthorityStatus {
  if (typeof value !== "object" || value === null) {
    return { status: "unknown", authority: [] };
  }
  const { status } = value as { status?: unknown };
  const listed = (value as Record<string, unknown>)[listKey];
  // Live entries are {address, malicious_address} objects (L1); plain strings are still read.
  const authority = Array.isArray(listed)
    ? listed.map((entry: unknown) => (isRecord(entry) ? entry.address : entry))
      .filter((address): address is string => typeof address === "string" && address.trim().length > 0)
    : [];
  const read = bit(status);
  return {
    // A revoked status that still names an address contradicts itself: unknown, never "revoked".
    status: read === 0 ? (authority.length > 0 ? "unknown" : "0") : read === 1 ? "1" : "unknown",
    authority,
  };
}

/**
 * Converts a security record into named risk factors.
 *
 * One factor per authority, deliberately: "mint authority still live" and
 * "freeze authority still live" are different risks with different remedies,
 * and a combined score hides which one is present.
 */
export function securityFactors(security: TokenSecurity): SecurityFactor[] {
  const factors: SecurityFactor[] = [];

  const authorityFactor = (
    id: string,
    label: string,
    status: AuthorityStatus,
    severity: number,
  ): void => {
    if (status.status === "1") {
      factors.push({
        id,
        label,
        severity,
        detail: status.authority.length > 0
          ? label + " held by " + status.authority.join(", ")
          : label + " is active (address unknown)",
      });
    } else if (status.status === "0") {
      factors.push({ id, label, severity: 0, detail: label + " is revoked" });
    } else {
      factors.push({ id, label, severity: null, detail: label + " status is unknown" });
    }
  };

  authorityFactor("mint-authority", "Mint authority", security.mintable, 1);
  authorityFactor("freeze-authority", "Freeze authority", security.freezable, 0.9);
  authorityFactor("close-authority", "Account close authority", security.closable, 0.8);
  authorityFactor("balance-authority", "Balance mutation authority", security.balanceMutable, 0.95);

  // Unknown (null) fee or hook evidence emits no factor here yet: packages/venues/test/providers.test.ts
  // requires exactly the four authority factors for records without these keys.
  if (security.transferFee !== null && Object.keys(security.transferFee).length > 0) {
    factors.push({
      id: "transfer-fee",
      label: "Transfer fee",
      severity: 0.5,
      detail: "Token applies a fee on transfers; units are provider-reported and unverified",
    });
  }
  if (security.transferHook !== null && security.transferHook.length > 0) {
    factors.push({
      id: "transfer-hook",
      label: "Transfer hook",
      severity: 0.7,
      detail: "Transfers execute external code",
    });
  }
  if (!security.trusted) {
    factors.push({
      id: "provider-trust",
      label: "Provider trust flag",
      severity: 0.3,
      detail: "GoPlus does not mark this token as trusted",
    });
  }

  return factors;
}
