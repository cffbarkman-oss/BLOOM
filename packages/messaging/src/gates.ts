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
  return { eligible: false, reason };
}
const validReference = (s: unknown): s is string => typeof s === "string" && !!s.trim();
// Scope identifiers are matched exactly, so padding would be a silent mismatch.
const validScopeId = (s: unknown): boolean => validReference(s) && s === s.trim();
function requireObject(value: unknown, name: "config" | "room" | "ports"): void {
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw new TypeError(`Invalid gate ${name}: expected an object`);
}

/** Validate explicit local config. No hidden default or public launch policy. */
export function validateGateConfig(config: GateConfig): void {
  requireObject(config, "config");
  for (const limit of [config.holderFreshnessSeconds, config.subscriptionFreshnessSeconds]) {
    if (!Number.isSafeInteger(limit) || limit < 0) throw new Error("Invalid gate freshness limit");
  }
}

/** Classify using the room kind already bound to the trusted local service.
 * Ordinary group/project grants are not an approved holder or tier rule. */
export function requireRoomCompliance(gate: RoomGate): void {
  requireObject(gate, "room");
  const kind: unknown = gate.kind;
  if (kind === "holder-gated" || kind === "tier-gated")
    requireReconCompliance("eligibility-restricted");
  else if (kind !== "group" && kind !== "project") throw new TypeError("Unknown gate room kind");
}

/** Eligibility is a read-time, content-only decision. No subscription, holder
 * status or room membership can grant moderation or trading authority. */
export function evaluateGate(gate: RoomGate, identity: CommunityIdentity, now: number,
  config: GateConfig, ports: GatePorts): Eligibility {
  validateGateConfig(config);
  requireObject(ports, "ports");
  requireRead(identity);
  requireRoomCompliance(gate);
  if (!Number.isSafeInteger(now) || now < 0) throw new Error("Invalid gate clock");
  if (gate.kind === "group") return yes;
  // Checked outside the try below, so a malformed room is an error, not "unavailable".
  if (!validScopeId(gate.projectId)) throw new TypeError("Invalid gate projectId: expected a non-empty trimmed string");
  if (gate.kind === "holder-gated" && !validScopeId(gate.assetId)) throw new TypeError("Invalid gate assetId: expected a non-empty trimmed string");
  if (gate.kind === "project") {
    return identity.chatProjects.includes(gate.projectId) ? yes : no("project-grant-required");
  }
  try {
    if (gate.kind === "tier-gated") {
      const status = ports.subscription?.(identity.principalId);
      requireRoomCompliance(gate);
      if (!status || status.kind !== "subscription-status" || status.principalId !== identity.principalId) return no("eligibility-unknown");
      const observation = status.observation;
      if (observation.state !== "observed") return no(observation.state === "unavailable" ? "unavailable" : "eligibility-unknown");
      if (!validReference(observation.evidenceReference)) return no("eligibility-unknown");
      const age = freshness(observation.observedAt, now, config.subscriptionFreshnessSeconds).state;
      if (age !== "fresh") return no("eligibility-unknown");
      return observation.status === "subscribed" ? yes :
        no(observation.status === "not-subscribed" ? "not-subscribed" : "eligibility-unknown");
    }
    if (gate.kind !== "holder-gated") return no("eligibility-unknown");
    const binding = ports.holders?.(gate.projectId, gate.assetId, identity.principalId);
    requireRoomCompliance(gate);
    if (!binding || binding.projectId !== gate.projectId || binding.assetId !== gate.assetId ||
        binding.principalId !== identity.principalId || !Array.isArray(binding.ownerIds) ||
        binding.ownerIds.length === 0 || !Array.from(binding.ownerIds).every(validReference)) return no("eligibility-unknown");
    const e = binding.snapshot;
    if (e.kind !== "fact" || e.method !== "projection.holderDistribution") return no("eligibility-unknown");
    if (e.state !== "observed") return no(e.state === "unavailable" ? "unavailable" : "eligibility-unknown");
    if (!validReference(e.source) || !validReference(e.value.snapshotReference)) return no("eligibility-unknown");
    const age = freshness(e.observedAt, now, config.holderFreshnessSeconds).state;
    if (age !== "fresh") return no("eligibility-unknown");
    const rows = e.value.accounts;
    if (e.value.population !== "token-accounts" || !Array.isArray(rows) ||
        e.coverage.examined !== rows.length || typeof e.value.truncated !== "boolean" ||
        (e.coverage.total !== null && (!Number.isSafeInteger(e.coverage.total) || e.coverage.total < rows.length))) return no("eligibility-unknown");
    const addresses = new Set<string>();
    let observedAmount = 0n;
    for (const row of rows) {
      if (!validReference(row.address) || addresses.has(row.address) ||
          (row.owner !== null && !validReference(row.owner)) || typeof row.amount !== "bigint" || row.amount < 0n) return no("eligibility-unknown");
      addresses.add(row.address);
      observedAmount += row.amount;
    }
    // A structural consistency check only: do not use a contradictory snapshot
    // as a content-access observation. No holder distribution or claim is calculated.
    if (typeof e.value.observedSupply !== "bigint" || e.value.observedSupply !== observedAmount) return no("eligibility-unknown");
    const supply = e.value.totalSupply;
    if (!supply || !["observed", "unknown", "unavailable"].includes(supply.state) ||
        (supply.state === "observed" && (typeof supply.value !== "bigint" || supply.value < observedAmount))) return no("eligibility-unknown");
    // An observed positive account for a bound owner is sufficient even if
    // other accounts were truncated. Absence is only established by complete
    // attributed coverage, not lower bounds or missing owner metadata.
    if (rows.some(row => row.owner !== null && binding.ownerIds.includes(row.owner) && row.amount > 0n)) return yes;
    if (e.value.truncated || e.coverage.total !== rows.length || rows.some(row => row.owner === null)) return no("eligibility-unknown");
    return no("not-holder");
  } catch (cause) {
    if (cause instanceof CompliancePendingError) throw cause;
    // Source failures cannot be converted into a known zero balance.
    return no("unavailable");
  }
}
