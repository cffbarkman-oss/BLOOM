/**
 * Partner-distribution auditor for the embed policy (Wave 5, M3).
 *
 * `verifyEmbed` answers one question per request. An operator who edits the partner allowlist needs a
 * different answer, for the whole policy at once: which partners are serving, which are switched off,
 * whether two entries are really the same partner, and whether signed URLs may live longer than the
 * operator's cap. This module answers that without signing anything, and it never returns or
 * logs the signing secret.
 *
 * `verifyEmbed` matches partner IDs exactly, so "acme" and "ACME " are two partners. An
 * operator who switches off "acme" while a look-alike "ACME " stays enabled has not really contained
 * that partner. The auditor therefore folds each ID (Unicode NFKC, outer whitespace trimmed, lower case)
 * and reports every ID whose folded form is shared.
 *
 * Fail-closed rules:
 *   - a policy the verifier itself refuses is never `ok`; this is read from `verifyEmbed`, not
 *     re-implemented here, so the two cannot drift apart
 *   - a lifetime cap that cannot be read counts as exceeding the operator's cap
 *   - a partner entry that is neither enabled nor disabled is listed separately, never as either
 *   - accessor properties are not run; a getter is treated as an unreadable value
 */

import { verifyEmbed, type EmbedPolicy } from "./embed.js";

/**
 * Lifetime cap `verifyEmbed` applies when a policy omits `maxLifetimeSeconds`. It mirrors the
 * private default in embed.ts; the policy-audit tests pin both sides, so a change to one fails them.
 */
export const EMBED_DEFAULT_MAX_LIFETIME_SECONDS = 3600;

export interface EmbedPolicyAudit {
  /** Every own partner entry in the allowlist, readable or not. */
  totalPartners: number;
  /** Partners with `enabled: true`, sorted. */
  enabledPartnerIds: string[];
  /** Partners with `enabled: false` (contained by the kill switch), sorted. */
  disabledPartnerIds: string[];
  /** Entries that are neither enabled nor disabled (not a plain record, or `enabled` not a boolean), sorted. */
  malformedPartnerIds: string[];
  /** Every ID whose folded form (NFKC, trimmed, lower case) matches another entry, sorted. */
  duplicatePartnerIds: string[];
  /** The lifetime cap the verifier applies, or null when the policy's value cannot be read as one. */
  effectiveTtlSeconds: number | null;
  /** The operator cap this audit compared against. */
  maxAllowedTtlSeconds: number;
  /** True when the effective cap is above the operator cap, or cannot be read. */
  ttlExceedsCap: boolean;
  /** False when `verifyEmbed` refuses the policy as a whole (`invalid-policy`). */
  verifierAcceptsPolicy: boolean;
  /** True only when the verifier accepts the policy, no IDs collide and the TTL is within cap. */
  ok: boolean;
}

/** A well-formed request with no signature: the verifier reaches its policy check and stops before signing. */
const PROBE_REQUEST = Object.freeze({
  partnerId: "policy-audit-probe",
  mint: "11111111111111111111111111111111",
  theme: "dark",
  expiresAt: 0,
});

function isPositiveSafeInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

function isPlainObject(value: unknown): value is object {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

/** The value of an own data property; an accessor or a missing key reads as undefined and is never run. */
function ownDataValue(record: object, key: string): unknown {
  const descriptor = Object.getOwnPropertyDescriptor(record, key);
  return descriptor !== undefined && Object.hasOwn(descriptor, "value") ? descriptor.value : undefined;
}

/** Code-unit order, so the output depends on neither the host locale nor insertion order. */
function compareCodeUnits(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** The folded form two look-alike partner IDs share. */
function foldPartnerId(partnerId: string): string {
  return partnerId.normalize("NFKC").trim().toLowerCase();
}

/** IDs whose folded form occurs more than once: sort by folded form, compare neighbours. */
function collidingPartnerIds(partnerIds: readonly string[]): string[] {
  const folded = partnerIds
    .map((id) => ({ id, fold: foldPartnerId(id) }))
    .sort((a, b) => compareCodeUnits(a.fold, b.fold) || compareCodeUnits(a.id, b.id));
  const colliding: string[] = [];
  for (let i = 0; i < folded.length; i++) {
    const sharesWithPrevious = i > 0 && folded[i - 1].fold === folded[i].fold;
    const sharesWithNext = i + 1 < folded.length && folded[i + 1].fold === folded[i].fold;
    if (sharesWithPrevious || sharesWithNext) colliding.push(folded[i].id);
  }
  return colliding.sort(compareCodeUnits);
}

/**
 * The remaining-lifetime cap the verifier applies: the default when the key is absent, the declared
 * value when it is a positive safe integer, otherwise null (unreadable, including an accessor).
 */
function effectiveLifetimeCap(policy: unknown): number | null {
  if (!isPlainObject(policy)) return null;
  const descriptor = Object.getOwnPropertyDescriptor(policy, "maxLifetimeSeconds");
  if (descriptor === undefined) return EMBED_DEFAULT_MAX_LIFETIME_SECONDS;
  if (!Object.hasOwn(descriptor, "value")) return null;
  // An explicit undefined means "omitted" to verifyEmbed (`??`), so the default applies there.
  if (descriptor.value === undefined) return EMBED_DEFAULT_MAX_LIFETIME_SECONDS;
  return isPositiveSafeInteger(descriptor.value) ? descriptor.value : null;
}

/**
 * Audits the partner allowlist and lifetime cap of an embed policy against an operator TTL cap.
 *
 * `maxAllowedTtlSeconds` must be a positive safe integer of seconds; anything else throws a
 * RangeError whose message never repeats the value. The policy may be untrusted configuration: any
 * unreadable part makes the audit fail, and never pass. The result holds partner IDs and numbers only.
 */
export function auditEmbedPolicy(policy: EmbedPolicy, maxAllowedTtlSeconds: number): EmbedPolicyAudit {
  if (!isPositiveSafeInteger(maxAllowedTtlSeconds)) {
    throw new RangeError("maxAllowedTtlSeconds must be a positive safe integer of seconds");
  }

  const probe = verifyEmbed(PROBE_REQUEST, policy, 0);
  const verifierAcceptsPolicy = probe.ok === false && probe.reason !== "invalid-policy";

  const partners = isPlainObject(policy) ? ownDataValue(policy, "partners") : undefined;
  const partnerIds = isPlainObject(partners) ? Object.getOwnPropertyNames(partners) : [];
  const enabled: string[] = [];
  const disabled: string[] = [];
  const malformed: string[] = [];
  for (const partnerId of partnerIds) {
    const partner = ownDataValue(partners as object, partnerId);
    const flag = isPlainObject(partner) ? ownDataValue(partner, "enabled") : undefined;
    if (flag === true) enabled.push(partnerId);
    else if (flag === false) disabled.push(partnerId);
    else malformed.push(partnerId);
  }

  const effectiveTtlSeconds = effectiveLifetimeCap(policy);
  const ttlExceedsCap = effectiveTtlSeconds === null || effectiveTtlSeconds > maxAllowedTtlSeconds;
  const duplicatePartnerIds = collidingPartnerIds(partnerIds);

  return {
    totalPartners: partnerIds.length,
    enabledPartnerIds: enabled.sort(compareCodeUnits),
    disabledPartnerIds: disabled.sort(compareCodeUnits),
    malformedPartnerIds: malformed.sort(compareCodeUnits),
    duplicatePartnerIds,
    effectiveTtlSeconds,
    maxAllowedTtlSeconds,
    ttlExceedsCap,
    verifierAcceptsPolicy,
    ok: verifierAcceptsPolicy && duplicatePartnerIds.length === 0 && !ttlExceedsCap,
  };
}
