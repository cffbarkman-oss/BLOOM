import { CompliancePendingError, requireReconCompliance } from "@bark/compliance";
import { freshness, type Evidence, type HolderDistribution } from "@bark/evidence";
import { requireRead, type CommunityIdentity, type SubscriptionStatus } from "@bark/community";

export type RoomGate =
  | { readonly kind: "project"; readonly projectId: string }
  | { readonly kind: "group" }
  | { readonly kind: "holder-gated"; readonly projectId: string; readonly assetId: string }
  | { readonly kind: "tier-gated"; readonly projectId: string };

export type Eligibility = { readonly eligible: true; readonly reason: "eligible" } |
  { readonly eligible: false; readonly reason: "project-grant-required" | "eligibility-unknown" | "unavailable" | "not-holder" | "not-subscribed" };

/** Trusted host scope binding. ownerIds must come from a qualified identity/
 * evidence port, NOT a self-declared social profile wallet. The distribution
 * is a @bark/evidence holder snapshot, not a client-provided balance.
 * No wallet proof, lookup, transaction or payment logic is implemented here. */
export interface HolderSnapshotBinding {
  readonly projectId: string;
  readonly assetId: string;
  readonly principalId: string;
  readonly ownerIds: readonly string[];
  readonly snapshot: Evidence<HolderDistribution>;
}
export interface GatePorts {
  readonly holders?: (projectId: string, assetId: string, principalId: string) => HolderSnapshotBinding | null;
  readonly subscription?: (principalId: string) => SubscriptionStatus | null;
}
export interface GateConfig {
  readonly holderFreshnessSeconds: number;
  readonly subscriptionFreshnessSeconds: number;
}

const yes: Eligibility = Object.freeze({ eligible: true, reason: "eligible" });
function no(reason: Extract<Eligibility, { eligible: false }>["reason"]): Eligibility {
  return Object.freeze({ eligible: false, reason });
}
type FieldOf<T> = T extends object ? Extract<keyof T, string> : never;
type ValueOf<T, K> = T extends object ? K extends keyof T ? T[K] : undefined : undefined;
/** An own data field, or undefined. Every field that decides access is read
 * this way: a value from a prototype (or a polluted `Object.prototype`) is not
 * a grant or an observation, and an accessor could answer each read differently. */
function own<T, K extends FieldOf<T>>(value: T, key: K): ValueOf<T, K> | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const field = Object.getOwnPropertyDescriptor(value, key);
  return field !== undefined && Object.hasOwn(field, "value") ? field.value : undefined;
}
const validReference = (s: unknown): s is string => typeof s === "string" && !!s.trim();
// Scope identifiers are matched exactly, so padding would be a silent mismatch.
const validScopeId = (s: unknown): s is string => typeof s === "string" && s !== "" && s === s.trim();
/** A missing, non-finite, future or older observation time is never fresh. */
function fresh(observedAt: number | null | undefined, now: number, limitSeconds: number): boolean {
  return freshness(observedAt ?? null, now, limitSeconds).state === "fresh";
}
function requireObject(value: unknown, name: "config" | "room" | "ports" | "identity"): void {
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw new TypeError(`Invalid gate ${name}: expected an object`);
}

/** Validate explicit local config. No hidden default or public launch policy. */
export function validateGateConfig(config: GateConfig): void {
  requireObject(config, "config");
  for (const limit of [own(config, "holderFreshnessSeconds"), own(config, "subscriptionFreshnessSeconds")]) {
    if (limit === undefined || !Number.isSafeInteger(limit) || limit < 0) throw new Error("Invalid gate freshness limit");
  }
}

/** The caller's read grant, bound once before any source is asked. */
function requireReader(identity: CommunityIdentity): Pick<CommunityIdentity, "principalId" | "chatProjects"> {
  requireObject(identity, "identity");
  const credential = own(identity, "credential");
  const reader = {
    principalId: own(identity, "principalId"), chatProjects: own(identity, "chatProjects"), roles: [],
    credential: { id: own(credential, "id"), scopes: own(credential, "scopes") },
  } as unknown as CommunityIdentity;
  requireRead(reader);
  if (!validScopeId(reader.principalId)) throw new TypeError("Invalid gate identity principalId: expected a non-empty trimmed string");
  return reader;
}

/** Classify using the room kind already bound to the trusted local service.
 * Ordinary group/project grants are not an approved holder or tier rule. */
export function requireRoomCompliance(gate: RoomGate): void {
  requireObject(gate, "room");
  const kind: unknown = own(gate, "kind");
  if (kind === "holder-gated" || kind === "tier-gated")
    requireReconCompliance("eligibility-restricted");
  else if (kind !== "group" && kind !== "project") throw new TypeError("Unknown gate room kind");
}

/** Eligibility is a read-time, content-only decision. No subscription, holder
 * status or room membership can grant moderation or trading authority. The
 * caller, the room scope and the freshness limits are bound before a source is
 * asked, so nothing that runs during the lookup can move the decision to
 * another room, principal or limit. */
export function evaluateGate(gate: RoomGate, identity: CommunityIdentity, now: number,
  config: GateConfig, ports: GatePorts): Eligibility {
  validateGateConfig(config);
  const { holderFreshnessSeconds, subscriptionFreshnessSeconds } = config;
  requireObject(ports, "ports");
  const { principalId, chatProjects } = requireReader(identity);
  requireRoomCompliance(gate);
  if (!Number.isSafeInteger(now) || now < 0) throw new Error("Invalid gate clock");
  if (gate.kind === "group") return yes;
  // Checked outside the try below, so a malformed room is an error, not "unavailable".
  const projectId = own(gate, "projectId"), assetId = gate.kind === "holder-gated" ? own(gate, "assetId") : undefined;
  if (!validScopeId(projectId)) throw new TypeError("Invalid gate projectId: expected a non-empty trimmed string");
  if (gate.kind === "holder-gated" && !validScopeId(assetId)) throw new TypeError("Invalid gate assetId: expected a non-empty trimmed string");
  if (gate.kind === "project") {
    // A string has `includes` too, and would admit every project id inside it.
    if (!Array.isArray(chatProjects)) throw new TypeError("Invalid gate identity chatProjects: expected an array");
    return chatProjects.includes(projectId) ? yes : no("project-grant-required");
  }
  try {
    if (gate.kind === "tier-gated") {
      const status = ports.subscription?.(principalId);
      requireRoomCompliance(gate);
      if (own(status, "kind") !== "subscription-status" || own(status, "principalId") !== principalId) return no("eligibility-unknown");
      const observation = own(status, "observation"), state = own(observation, "state");
      if (state !== "observed") return no(state === "unavailable" ? "unavailable" : "eligibility-unknown");
      if (!validReference(own(observation, "evidenceReference")) ||
          !fresh(own(observation, "observedAt"), now, subscriptionFreshnessSeconds)) return no("eligibility-unknown");
      const observed = own(observation, "status");
      return observed === "subscribed" ? yes : no(observed === "not-subscribed" ? "not-subscribed" : "eligibility-unknown");
    }
    if (gate.kind !== "holder-gated" || assetId === undefined) return no("eligibility-unknown");
    const binding = ports.holders?.(projectId, assetId, principalId);
    requireRoomCompliance(gate);
    const ownerIds = own(binding, "ownerIds");
    // Array.from makes a hole in a sparse list an explicit, refused undefined.
    const owners: readonly unknown[] = Array.isArray(ownerIds) ? Array.from(ownerIds) : [];
    if (own(binding, "projectId") !== projectId || own(binding, "assetId") !== assetId || own(binding, "principalId") !== principalId ||
        owners.length === 0 || !owners.every(validScopeId)) return no("eligibility-unknown");
    const e = own(binding, "snapshot"), state = own(e, "state");
    if (own(e, "kind") !== "fact" || own(e, "method") !== "projection.holderDistribution") return no("eligibility-unknown");
    if (state !== "observed") return no(state === "unavailable" ? "unavailable" : "eligibility-unknown");
    const value = own(e, "value"), coverage = own(e, "coverage");
    if (!validReference(own(e, "source")) || !validReference(own(value, "snapshotReference")) ||
        !fresh(own(e, "observedAt"), now, holderFreshnessSeconds)) return no("eligibility-unknown");
    const rows = own(value, "accounts"), truncated = own(value, "truncated"), total = own(coverage, "total");
    if (own(value, "population") !== "token-accounts" || !Array.isArray(rows) ||
        own(coverage, "examined") !== rows.length || typeof truncated !== "boolean" || total === undefined ||
        (total !== null && (!Number.isSafeInteger(total) || total < rows.length))) return no("eligibility-unknown");
    const addresses = new Set<string>();
    let observedAmount = 0n, holds = false, unattributed = false;
    for (const row of rows as readonly HolderDistribution["accounts"][number][]) {
      // A snapshot can hold many thousands of rows. One read of each own field
      // gives the same guarantee as own() without a descriptor per field.
      if (typeof row !== "object" || row === null || !Object.hasOwn(row, "address") || !Object.hasOwn(row, "owner") ||
          !Object.hasOwn(row, "amount")) return no("eligibility-unknown");
      const { address, owner, amount } = row;
      if (!validScopeId(address) || addresses.has(address) || (owner !== null && !validScopeId(owner)) ||
          typeof amount !== "bigint" || amount < 0n) return no("eligibility-unknown");
      addresses.add(address);
      observedAmount += amount;
      if (owner === null) unattributed = true;
      else if (!holds && amount > 0n && owners.includes(owner)) holds = true;
    }
    // A structural consistency check only: do not use a contradictory snapshot
    // as a content-access observation. No holder distribution or claim is calculated.
    const observedSupply = own(value, "observedSupply");
    if (typeof observedSupply !== "bigint" || observedSupply !== observedAmount) return no("eligibility-unknown");
    const supply = own(value, "totalSupply"), supplyState = own(supply, "state"), supplied = own(supply, "value");
    if ((supplyState !== "observed" && supplyState !== "unknown" && supplyState !== "unavailable") ||
        (supplyState === "observed" && (typeof supplied !== "bigint" || supplied < observedAmount))) return no("eligibility-unknown");
    // An observed positive account for a bound owner is sufficient even if
    // other accounts were truncated. Absence is only established by complete
    // attributed coverage, not lower bounds or missing owner metadata.
    if (holds) return yes;
    return no(truncated || total !== rows.length || unattributed ? "eligibility-unknown" : "not-holder");
  } catch (cause) {
    if (cause instanceof CompliancePendingError) throw cause;
    // Source failures cannot be converted into a known zero balance.
    return no("unavailable");
  }
}
