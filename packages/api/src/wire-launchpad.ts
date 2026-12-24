import { array, choices, decimal, int, literal, nil, nonnegative, nullable, obj, page, positiveDecimal,
  query, ref, str, union, type WireRoute, type WireSchema } from "./wire-schema.js";

export const mode = frozen(choices("paper", "demo", "live", "event"));
const coverage = choices("unknown", "observed", "partial", "truncated");
const missingEvidence = [
  obj({ state: literal("unknown"), value: nil, source: nil, observedAt: nil, coverage: literal("unknown") }),
  obj({ state: literal("unavailable"), value: nil, source: nullable(str), observedAt: nullable(str), coverage: literal("unknown") }),
];
const observedEvidence = (value: WireSchema) => obj({ state: literal("observed"), value, source: str, observedAt: str, coverage });
/** Missing evidence is distinct from an observed empty collection or amount. */
export function launchpadEvidence(value: WireSchema): WireSchema {
  return union(...missingEvidence, observedEvidence(value));
}
const e = launchpadEvidence;
const asset = ref("LaunchpadAsset");
const amount = ref("LaunchpadAmount");
const amounts = array(amount);
const identity = obj({ name: str, symbol: str, description: str });
const fee = e(obj({ amount, exactUnits: e(obj({ numerator: decimal, denominator: decimal })) }));
const address = obj({ chain: str, address: str });
const fact = obj({ id: str, kind: str, recordedAt: str, amount: e(amount), synthetic: literal(true) }, ["synthetic"]);
const envelope = (value: WireSchema) => obj({ mode, synthetic: literal(true), evidence: e(value) }, ["synthetic"]);
/** Observed discovery is currently synthetic-only. The canonical server labels
 * every page and row, including the empty page. Inner labels stay optional on
 * the read contract for legacy fixtures with the explicit synthetic envelope. */
const discoveryLabel = { ...literal(true), description: "Canonical discovery producer labels the page and every detached row; legacy synthetic envelopes may omit this duplicate." };
const discoveryRow = obj({ synthetic: discoveryLabel, id: str, commitment: str, facts: obj({
  stage: e(str), tokenId: e(address), curveId: e(str), curveProgramId: e(str), poolId: e(address),
  poolProgramId: e(str), migrationTime: e(str), lastObservedActivity: e(str),
}), interpretation: obj({ group: str }) }, ["synthetic"]);
const discoveryPage = obj({ synthetic: discoveryLabel, items: array(discoveryRow), nextCursor: str }, ["synthetic", "nextCursor"]);
export const launchpadSchemas = frozen({
  LaunchpadAsset: union(
    obj({ kind: literal("projectToken"), chain: str, decimals: nonnegative, projectId: str }),
    obj({ kind: literal("chainAsset"), chain: str, decimals: nonnegative, assetId: str }),
  ),
  LaunchpadAmount: obj({ units: decimal, asset }),
  LaunchpadDraftRequest: obj({ identity, chain: str, templateVersion: str,
    path: choices("curve", "directPool"), fixedSupply: obj({ units: positiveDecimal, decimals: nonnegative }) }),
  LaunchpadDraft: envelope(obj({ id: str, identity, chain: str, templateVersion: str, path: obj({ kind: str }),
    supply: obj({ fixedSupply: amount, team: obj({ kind: str, allocationBps: int, cliffMonths: int, linearMonths: int },
      ["cliffMonths", "linearMonths"]), ecosystemBps: int }) })),
  LaunchpadQuote: envelope(obj({ id: str, action: str, route: obj({ kind: str }), asset,
    expiry: obj({ expiresAt: int, freshness: e(obj({ quotedAt: int, lastValidBlockHeight: decimal })) }),
    minimumReceipt: amount, totalPotentialDebit: amounts,
    waterfall: obj({ service: fee, creator: fee, restrictedSupport: fee, venueOrLp: fee, provider: fee,
      gas: fee, bridge: fee, spreadOrImpact: fee, financing: fee }),
    costs: obj({ actualCost: e(amounts), potentialCost: e(amounts), recoverableReserve: e(amounts) }) })),
  LaunchpadLifecycle: envelope(obj({ state: str, step: obj({ stepId: str, actualStage: e(str), confirmation: e(str),
    finality: e(str), amountsSpent: e(amounts), unusedReserves: e(amounts), permittedNextActions: e(array(str)) }) })),
  LaunchpadDiscovery: union(
    obj({ mode, synthetic: literal(true), evidence: observedEvidence(discoveryPage) }),
    obj({ mode, synthetic: literal(true), evidence: union(...missingEvidence) }, ["synthetic"]),
  ),
  LaunchpadClaimStatus: envelope(obj({ facts: array(fact) })),
  LaunchpadReceipts: envelope(page(fact)),
});
const modeQuery = { mode: query(mode, true) };
const listing = { limit: query(nonnegative), cursor: query(str) };
export const launchpadWire: Readonly<Record<string, WireRoute>> = frozen({
  "/launchpad/projects": { query: modeQuery, body: ref("LaunchpadDraftRequest"), response: ref("LaunchpadDraft") },
  "/launchpad/projects/:projectId": { query: modeQuery, response: ref("LaunchpadDraft") },
  "/launchpad/projects/:projectId/quote": { query: modeQuery, response: ref("LaunchpadQuote") },
  "/launchpad/projects/:projectId/lifecycle": { query: modeQuery, response: ref("LaunchpadLifecycle") },
  "/launchpad/projects/:projectId/claim-status": { query: modeQuery, response: ref("LaunchpadClaimStatus") },
  "/launchpad/projects/:projectId/receipts": { query: { ...modeQuery, ...listing }, response: ref("LaunchpadReceipts") },
  "/launchpad/discovery": { query: { ...modeQuery, ...listing,
    commitment: query(choices("confirmed", "finalized"), true),
    sort: query(choices("lastObservedActivity", "migrationTime", "stageObservedAt", "projectId")),
    group: query(array(choices("new", "near-graduation", "graduated", "unknown"))),
    programId: query(array(str)), chain: query(str) }, response: ref("LaunchpadDiscovery") },
  "/launchpad/projects/:projectId/consent": { query: modeQuery, body: obj({ quoteId: str }, ["quoteId"]), bodyOptional: true },
  "/launchpad/projects/:projectId/claims": { query: modeQuery,
    body: obj({ beneficiaryInstructionId: str }, ["beneficiaryInstructionId"]), bodyOptional: true },
});
/** The generator, the R1 views and the published tables share these nodes by reference.
 * Freezing them in depth keeps one consumer from rewriting the contract for the others. */
function frozen<T extends object>(value: T): T {
  for (const child of Object.values(value)) if (typeof child === "object" && child !== null) frozen(child);
  return Object.freeze(value);
}
