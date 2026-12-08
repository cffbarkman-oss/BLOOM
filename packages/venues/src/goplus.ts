import type { FetchLike } from "@bark/solana";
import { ReadJsonHttpClient } from "./http.js";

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

  constructor(options: { baseUrl?: string; fetch?: FetchLike } = {}) {
    this.client = new ReadJsonHttpClient({
      baseUrl: options.baseUrl ?? "https://api.gopluslabs.io",
      fetch: options.fetch,
    });
  }

  async tokenSecurity(mint: string): Promise<TokenSecurity | null> {
    const response = await this.client.get<{
      code?: number;
      result?: Record<string, RawSecurity>;
    }>("/api/v1/solana/token_security", { contract_addresses: mint });

    const record = response.result?.[mint];
    if (record === undefined) {
      return null;
    }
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
      metadataMutable: normalizeAuthority(record.metadata_mutable),
      transferFee: observedTransferFee(record.transfer_fee),
      transferHook: observedTransferHook(record.transfer_hook),
      trusted: record.trusted_token === 1,
      raw: record as Record<string, unknown>,
    };
  }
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

function normalizeAuthority(value: unknown): AuthorityStatus {
  if (typeof value !== "object" || value === null) {
    return { status: "unknown", authority: [] };
  }
  const { status, authority } = value as { status?: unknown; authority?: unknown };
  return {
    status: status === "0" || status === 0 ? "0" : status === "1" || status === 1 ? "1" : "unknown",
    authority: Array.isArray(authority)
      ? authority.filter((address): address is string => typeof address === "string" && address.trim().length > 0)
      : [],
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
