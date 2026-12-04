import { evidence, IntelReader, type Evidence, type ExclusionClass, type CapturedHolderOptions, type IntelOptions, type RecordedLifecycle } from "@bark/evidence";
import { projectEvents, FixtureReplaySource, createVenueRegistry, type FixtureEvent, type FixturePayload } from "@bark/projection";
import { eventId } from "@bark/stream";

export const synthetic = true;
export const now = 1_700_000_100;
export const creator = "synthetic-creator-a";
export const mint = "synthetic-mint-current";
export const chain = "solana-localnet";
export const amount = 9_007_199_254_740_993n;
export const total = amount + 100n;
export const context = {source: "synthetic-observer", observedAt: now - 50,
  coverage: {examined: null, total: null}, confidence: null};
export const at = (t: number) => new Date(t * 1000).toISOString();
const programId = "synthetic-curve-program";
const poolProgramId = "synthetic-pool-program";
const registry = createVenueRegistry([
  {programId, name: "Synthetic curve", role: "curve", accounts: {}},
  {programId: poolProgramId, name: "Synthetic pool", role: "pool", accounts: {}},
]);

export function event(projectId: string, slot: number, payload: FixturePayload, overrides: Partial<FixtureEvent> = {}): FixtureEvent {
  const signature = "synthetic-intel-" + slot;
  const kind = payload.type === "trade" ? "trade" : payload.type === "migration" ? "graduation" :
    payload.type === "holders" ? "liquidity" : "launch";
  return {
    synthetic: true, id: eventId(signature, 0, "bark", kind), signature, index: 0, slot,
    blockTime: now - 100 + slot, kind, source: "bark", projectId, chain,
    mint: "synthetic-mint-" + projectId, programId, commitment: "finalized", observedAt: at(now - 50), payload, ...overrides,
  };
}

export const holderRows = [
  {address: "synthetic-account-curve", amount: amount.toString()},
  {address: "synthetic-account-pool", amount: "11"},
  {address: "synthetic-account-burn", amount: "7"},
  {address: "synthetic-account-vesting", amount: "5"},
  {address: "synthetic-account-program", amount: "3"},
  {address: "synthetic-account-other", owner: "synthetic-owner", amount: "19"},
] as const;
const holdersPayload = {type: "holders", snapshotReference: "synthetic-snapshot", accounts: holderRows, totalSupply: total.toString()} as const;
export const events = [
  event("oldest", 1, {type: "launch", creatorAddress: creator}),
  event("old", 2, {type: "launch", creatorAddress: creator}),
  event("recent", 3, {type: "launch", creatorAddress: creator}),
  event("latest", 4, {type: "launch", creatorAddress: creator}),
  event("current", 10, {type: "launch", creatorAddress: creator}),
  event("later", 11, {type: "launch", creatorAddress: creator}),
  event("other", 12, {type: "launch", creatorAddress: "synthetic-creator-b"}),
  event("confirmed", 13, {type: "launch", creatorAddress: creator}, {commitment: "confirmed"}),
  event("different-chain", 14, {type: "launch", creatorAddress: creator}, {chain: "solana-devnet"}),
  event("no-launch", 15, {type: "stage", stage: "published"}),
  event("latest", 16, {type: "migration", fromCurve: "synthetic-curve"}, {programId: poolProgramId, pool: "synthetic-pool"}),
  event("recent", 17, {type: "trade", baseSize: 7n, quoteSize: 2n}),
  event("current", 18, holdersPayload),
  event("current", 19, {type: "migration", fromCurve: "synthetic-curve-current"}, {programId: poolProgramId, pool: "synthetic-pool-current"}),
] as const;
export const fixture = {synthetic: true, events} as const;
export const projection = (rows: readonly FixtureEvent[] = events) => projectEvents(new FixtureReplaySource(rows), registry);

export function options(overrides: Partial<IntelOptions> = {}): IntelOptions {
  const lifecycle = new Map<string, RecordedLifecycle>([
    ["recent", {projectId: "recent", chain, commitment: "finalized",
      state: evidence("fact", "synthetic.lifecycle", {state: "observed", value: "abandoned"}, context)}],
    ["latest", {projectId: "latest", chain, commitment: "confirmed",
      state: evidence("fact", "synthetic.lifecycle", {state: "observed", value: "abandoned"}, context)}],
  ]);
  const holderOptions: CapturedHolderOptions = {
    snapshotReference: "synthetic-snapshot", totalAccounts: 6,
    exclusions: new Map<string, Evidence<ExclusionClass>>([
      ["synthetic-account-curve", evidence("fact", "synthetic.class", {state: "observed", value: "curve"}, context)],
      ["synthetic-account-pool", evidence("fact", "synthetic.class", {state: "observed", value: "pool"}, context)],
      ["synthetic-account-burn", evidence("fact", "synthetic.class", {state: "observed", value: "burn"}, context)],
      ["synthetic-account-vesting", evidence("fact", "synthetic.class", {state: "observed", value: "team-vesting"}, context)],
      ["synthetic-account-program", evidence("fact", "synthetic.class", {state: "observed", value: "known-program-account"}, context)],
    ]),
  };
  return {
    projection: projection(), chain, commitment: "finalized", lifecycle,
    holders: new Map([[mint, holderOptions]]),
    risks: new Map([[mint, {input: {state: "observed", value: {score: 42, level: "medium", factors: [
      {id: "liquidity", label: "Depth", severity: 0.5, weight: 0.15, detail: "Synthetic depth"},
      {id: "creator-history", label: "History", severity: 1, weight: 0.2, detail: "Synthetic history"},
    ]}}, context}]]),
    freshnessPolicy: {status: "PREFERRED planning values, not final", freshnessSeconds: {
      "projection.holderDistribution": 30, "projection.lastActivity": 30, "market-intel.assessRisk": 10,
    }}, ...overrides,
  };
}
export const reader = (overrides: Partial<IntelOptions> = {}) => new IntelReader(options(overrides));
