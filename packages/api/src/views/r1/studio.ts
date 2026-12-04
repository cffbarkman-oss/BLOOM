import type { LaunchpadMode, LaunchpadAmount } from "../../launchpad.js";
import { choices, int, literal, obj, str } from "../../wire-schema.js";
import { disclosureRegions, disclosureRegionsSchema, mapSource, pending, pendingSchema, r1Envelope,
  r1EnvelopeSchema, r1SourceSchema, unavailable, unavailableSchema, type R1Source } from "./common.js";

export interface DraftSourceValue {
  readonly id: string;
  readonly identity: { readonly name: string; readonly symbol: string; readonly description: string };
  readonly chain: string;
  readonly templateVersion: string;
  readonly path: { readonly kind: string };
  readonly supply: {
    readonly fixedSupply: LaunchpadAmount;
    readonly team: { readonly kind: string; readonly allocationBps: number; readonly cliffMonths?: number; readonly linearMonths?: number };
    readonly ecosystemBps: number;
  };
}
export type DraftSource = R1Source<DraftSourceValue>;
/** Drafts are requested configuration only. No issued supply, mint or economic terms may be inferred. */
export function draftSelection(value: DraftSourceValue) {
  const team = value.supply.team;
  if (value.path.kind !== "curve" && value.path.kind !== "directPool") throw new Error("unsupported launch path");
  if (team.kind !== "none" && team.kind !== "linear") throw new Error("unsupported team schedule");
  return {
    id: value.id, identity: { name: value.identity.name, symbol: value.identity.symbol, description: value.identity.description },
    chain: value.chain, templateVersion: value.templateVersion, path: { kind: value.path.kind },
    // TODO(frontier: F1): exact supply/inventory policy and qualification.
    supply: {
      fixedSupply: pending("F1"),
      // TODO(frontier: F5): allocation/split terms are not an entitlement or approved economic policy.
      team: { kind: team.kind, allocationBps: pending("F5"),
        ...(team.cliffMonths === undefined ? {} : { cliffMonths: team.cliffMonths }),
        ...(team.linearMonths === undefined ? {} : { linearMonths: team.linearMonths }) },
      ecosystemBps: pending("F5"),
    },
  };
}

export const draftSelectionSchema = obj({
  id: str, identity: obj({ name: str, symbol: str, description: str }),
  chain: str, templateVersion: str, path: obj({ kind: choices("curve", "directPool") }),
  supply: obj({ fixedSupply: pendingSchema("F1"), team: obj({ kind: choices("none", "linear"),
    allocationBps: pendingSchema("F5"), cliffMonths: int, linearMonths: int }, ["cliffMonths", "linearMonths"]),
    ecosystemBps: pendingSchema("F5") }),
});
// TODO(frontier: F3): no approved fee disclosure or creator purchase terms in this reader.
export const projectDisclosures = () => ({
  regions: disclosureRegions,
  warnings: unavailable("reviewed warning disclosure not supplied by the draft reader"),
  authority: unavailable("requested and observed authority disclosure not supplied"),
  fees: pending("F3"),
});
export const projectDisclosuresSchema = obj({
  regions: disclosureRegionsSchema, warnings: unavailableSchema, authority: unavailableSchema,
  fees: pendingSchema("F3"),
});
export function buildStudio(mode: LaunchpadMode, source: DraftSource | null | undefined) {
  const draft = mapSource(source, draftSelection);
  const data = {
    draft, presentation: "requested-configuration" as const, disclosures: projectDisclosures(),
    configurationPolicy: unavailable("advanced configuration and field constraints are not exposed"),
    contentAndLayout: unavailable("draft reader does not supply reviewed content, links or template layout"),
    // TODO(frontier: F7): reviewed liquidity protection and control terms.
    creatorBuy: pending("F3"), protection: pending("F7"),
  };
  return { ...r1Envelope("R1-02", mode, "partial", data, draft.synthetic), data };
}
export const studioSchema = r1EnvelopeSchema("R1-02", obj({
  draft: r1SourceSchema(draftSelectionSchema), presentation: literal("requested-configuration"),
  disclosures: projectDisclosuresSchema, configurationPolicy: unavailableSchema, contentAndLayout: unavailableSchema,
  creatorBuy: pendingSchema("F3"), protection: pendingSchema("F7"),
}), true);
export type R1Studio = ReturnType<typeof buildStudio>;
