import type { LaunchpadMode } from "../../launchpad.js";
import { literal, obj } from "../../wire-schema.js";
import { mapSource, pending, pendingSchema, r1Envelope, r1EnvelopeSchema, r1SourceSchema, unavailable, unavailableSchema } from "./common.js";
import { draftSelection, draftSelectionSchema, projectDisclosures, projectDisclosuresSchema, type DraftSource } from "./studio.js";
import { lifecycleSelection, lifecycleSelectionSchema, type LifecycleSource } from "./lifecycle.js";

/** Join only the independent scoped draft and stored lifecycle reads; no derived curve or migration status. */
export function buildProject(mode: LaunchpadMode, draftSource: DraftSource | null | undefined, lifecycleSource?: LifecycleSource | null) {
  const draft = mapSource(draftSource, draftSelection);
  const lifecycle = mapSource(lifecycleSource, lifecycleSelection);
  const data = {
    draft, presentation: "requested-configuration" as const, disclosures: projectDisclosures(), lifecycle,
    tokenAndPool: unavailable("no keyed project projection attachment read"),
    chart: unavailable("qualified price and chart observations not supplied"),
    trades: unavailable("qualified project trade history not supplied"),
    riskAndHolders: unavailable("qualified project evidence not supplied"),
    // TODO(frontier: F1): native curve inventory and pricing/reserve quantities.
    inventory: { fixed: pending("F1"), sold: pending("F1"), team: pending("F5"), remaining: pending("F1") },
    reserves: { actualQuoteBacking: pending("F2"), netPoolToken: pending("F8"), netPoolQuote: pending("F8"), virtualPricing: pending("F1") },
    finalFill: pending("F2"), graduationThreshold: pending("F2"),
    migration: pending("F8"), protection: pending("F7"), pause: pending("F7"),
    // TODO(frontier: F9): no account spendability/authority observer.
    balance: pending("F9"), tradeIntent: pending("F3"),
  };
  return { ...r1Envelope("R1-03", mode, "partial", data, draft.synthetic === true && lifecycle.synthetic === true ? true : undefined), data };
}
export const projectSchema = r1EnvelopeSchema("R1-03", obj({
  draft: r1SourceSchema(draftSelectionSchema), presentation: literal("requested-configuration"),
  disclosures: projectDisclosuresSchema, lifecycle: r1SourceSchema(lifecycleSelectionSchema),
  tokenAndPool: unavailableSchema, chart: unavailableSchema, trades: unavailableSchema, riskAndHolders: unavailableSchema,
  inventory: obj({ fixed: pendingSchema("F1"), sold: pendingSchema("F1"), team: pendingSchema("F5"), remaining: pendingSchema("F1") }),
  reserves: obj({ actualQuoteBacking: pendingSchema("F2"), netPoolToken: pendingSchema("F8"), netPoolQuote: pendingSchema("F8"), virtualPricing: pendingSchema("F1") }),
  finalFill: pendingSchema("F2"), graduationThreshold: pendingSchema("F2"),
  migration: pendingSchema("F8"), protection: pendingSchema("F7"), pause: pendingSchema("F7"),
  balance: pendingSchema("F9"), tradeIntent: pendingSchema("F3"),
}), true);
export type R1Project = ReturnType<typeof buildProject>;
