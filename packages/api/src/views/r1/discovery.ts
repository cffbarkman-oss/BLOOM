import type { LaunchpadEvidence, LaunchpadMode } from "../../launchpad.js";
import { launchpadEvidence } from "../../wire-launchpad.js";
import { array, choices, literal, obj, str } from "../../wire-schema.js";
import { knownLabel, mapEvidence, mapSource, pending, pendingSchema, r1Envelope, r1EnvelopeSchema, r1SourceSchema, sourceState,
  unavailable, unavailableSchema, type R1Source } from "./common.js";

export const launchStages = ["draft", "validated", "funding", "published", "curve-trading", "graduation-pending",
  "migrating", "graduated", "direct-pool-created"] as const;
export const commitmentValues = ["confirmed", "finalized"] as const;
export type R1Commitment = typeof commitmentValues[number];
const groups = ["new", "near-graduation", "graduated", "unknown"] as const;
interface Address { readonly chain: string; readonly address: string }
export interface DiscoveryFactRow {
  readonly synthetic?: true;
  readonly id: string;
  readonly commitment: string;
  readonly facts: {
    readonly stage: LaunchpadEvidence<string>;
    readonly tokenId: LaunchpadEvidence<Address>;
    readonly curveId: LaunchpadEvidence<string>;
    readonly curveProgramId: LaunchpadEvidence<string>;
    readonly poolId: LaunchpadEvidence<Address>;
    readonly poolProgramId: LaunchpadEvidence<string>;
    readonly migrationTime: LaunchpadEvidence<string>;
    readonly lastObservedActivity: LaunchpadEvidence<string>;
  };
  readonly interpretation: { readonly group: string };
}
export type DiscoverySource = R1Source<{ readonly synthetic?: true; readonly items: readonly DiscoveryFactRow[]; readonly nextCursor?: string }>;
function row(value: DiscoveryFactRow, commitment: R1Commitment) {
  if (value.commitment !== commitment) throw new Error("discovery commitment mismatch");
  const f = value.facts;
  const copy = (s: string) => s;
  const address = (a: Address): Address => ({ chain: a.chain, address: a.address });
  const group = groups.find(g => g === value.interpretation.group) ?? "unknown";
  return { ...(value.synthetic === true ? { synthetic: true as const } : {}), id: value.id, commitment, facts: {
    stage: knownLabel(f.stage, launchStages), tokenId: mapEvidence(f.tokenId, address),
    curveId: mapEvidence(f.curveId, copy), curveProgramId: mapEvidence(f.curveProgramId, copy),
    poolId: mapEvidence(f.poolId, address), poolProgramId: mapEvidence(f.poolProgramId, copy),
    migrationTime: mapEvidence(f.migrationTime, copy), lastObservedActivity: mapEvidence(f.lastObservedActivity, copy),
  }, interpretation: { group } };
}

/** Keep the commitment explicit even on an unknown or empty page. No grouping, sorting or ranking here. */
export function buildDiscovery(mode: LaunchpadMode, source: DiscoverySource | null | undefined, commitment: R1Commitment) {
  const projects = mapSource(source, p => ({ ...(p.synthetic === true ? { synthetic: true as const } : {}), items: p.items.map(value => row(value, commitment)),
    ...(p.nextCursor === undefined ? {} : { nextCursor: p.nextCursor }) }));
  return r1Envelope("R1-01", mode, sourceState(projects, p => p.items.length === 0,
    p => p.items.some(item => Object.values(item.facts).some(f => f.state !== "observed"))), {
    commitment, projects,
    identityMetadata: unavailable("discovery projection does not expose name or symbol"),
    // TODO(frontier: F1): qualified curve/price denominations and observations not available.
    pricesAndVolume: pending("F1"),
    protection: unavailable("discovery stage is not protection evidence"),
  }, projects.synthetic);
}

const e = launchpadEvidence;
const address = obj({ chain: str, address: str });
export const discoverySchema = r1EnvelopeSchema("R1-01", obj({
  commitment: choices(...commitmentValues),
  projects: r1SourceSchema(obj({ synthetic: literal(true), items: array(obj({
    synthetic: literal(true), id: str, commitment: choices(...commitmentValues), facts: obj({
      stage: e(choices(...launchStages)), tokenId: e(address), curveId: e(str), curveProgramId: e(str),
      poolId: e(address), poolProgramId: e(str), migrationTime: e(str), lastObservedActivity: e(str),
    }), interpretation: obj({ group: choices(...groups) }) }, ["synthetic"])),
    nextCursor: str }, ["synthetic", "nextCursor"])),
  identityMetadata: unavailableSchema, pricesAndVolume: pendingSchema("F1"), protection: unavailableSchema,
}));
export type R1Discovery = ReturnType<typeof buildDiscovery>;
