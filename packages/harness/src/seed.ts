/** Shared synthetic seed construction and inspection. No storage writes. */
import type { HarnessConfig } from "./config.js";
import { LIFECYCLE_STATES } from "@bark/lifecycle";
import { quickPreset, validateProjectConfig, type ProjectConfiguration } from "@bark/project";
import { InMemoryCommunityRepository, PostingService, type CommunityRecord } from "@bark/community";
import { replayCase } from "@bark/support";
import { createEvidenceBundle, evidence } from "@bark/evidence";
import type { ClaimReceipt } from "@bark/ledger";
const chain = "simulation";

// All independently stored records, including case history and evidence entries,
// carry their own label. Nested value objects retain the original domain shapes.
function marked<T extends object>(name: string, fields: T) {
  return { ...fields, synthetic: true as const, name: "SYNTHETIC " + name };
}

export function buildDataset(config: HarnessConfig, schemaVersion: 1 | 2 = 2) {
  // Each generated snapshot owns its missing-observation marker.
  const unknown = { status: "unknown" } as const;
  const now = 1_700_000_000 + config.seed;
  const asOf = new Date(now * 1000).toISOString();
  const id = (kind: string, suffix: string) => "SYNTHETIC-seed-" + config.seed + "-" + kind + "-" + suffix;
  const ref = (suffix: string) => ({ id: id("evidence", suffix), source: "SYNTHETIC fixture", observedAt: asOf });
  const observed = <T>(value: T, suffix: string) => ({ status: "observed" as const, value, evidence: ref(suffix) });

  // These are canned statuses for display, not transitions or a launch simulation.
  // Two named fixture projects have explicit token observations, independently of
  // the supplied status. Every other chain fact stays unknown.
  const tokenFixtures = new Set(["curve-trading", "graduated"]);
  const projects = LIFECYCLE_STATES.map(stage => {
    const projectId = id("project", stage);
    const identity = {
      name: "SYNTHETIC project " + stage,
      symbol: "SYN",
      description: "SYNTHETIC lifecycle fixture; not a launch record.",
    };
    // Zero decimals refer only to the fictional project token, not a quote
    // denomination. The planning values are kept separately and never used to
    // infer a provider deduction, entitlement, quote or actual reserve balance.
    const preset = quickPreset({
      identity,
      fixedSupply: {
        asset: { kind: "projectToken", projectId, chain, decimals: 0 },
        units: BigInt(config.planning.maxSupply),
      },
    });
    const projectConfig: ProjectConfiguration = stage !== "direct-pool-created" ? preset : {
      ...preset, path: { kind: "directPool", quoteReference: unknown, poolId: unknown, lpControl: unknown },
    };
    if (validateProjectConfig(projectConfig).length) throw new Error("Invalid synthetic project fixture");

    return marked("Project " + stage, {
      ...projectConfig,
      id: projectId,
      creatorId: id("creator", stage),
      chain,
      templateVersion: "synthetic-v1",
      stage,
      // Requested data from quickPreset is not a statement about the
      // Configuration A (or alternate) planning inventory allocation.
      tokenId: tokenFixtures.has(stage)
        ? observed({ chain, address: id("token", stage) }, "token-" + stage) : unknown,
      fundingBalances: unknown, beneficiaryInstruction: unknown, claimReceiptReference: unknown,
      evidence: tokenFixtures.has(stage) ? [ref("token-" + stage)] : [],
      actualStage: unknown, finality: unknown,
    });
  });

  const activeProject = projects.find(project => project.stage === "curve-trading")!;
  const graduatedProject = projects.find(project => project.stage === "graduated")!;
  // Scripted observations only. No balance calculation, price, conversion,
  // reconciliation or implication of completeness.
  const holders = [activeProject, graduatedProject].flatMap(project => [1, 2].map(index =>
    marked("Holder " + project.stage + " " + index, {
      id: id("holder", project.stage + "-" + index),
      projectId: project.id,
      ownerId: id("owner", project.stage + "-" + index),
      tokenAccount: id("account", project.stage + "-" + index),
      amount: observed({
        asset: project.supply.fixedSupply.asset, units: BigInt(index),
      }, "holder-" + project.stage + "-" + index),
      coverage: "truncated",
      totalSupply: unknown,
    })));
  const trades = [activeProject, graduatedProject].map((project, i) =>
    marked("Trade " + project.stage, {
      id: id("trade", project.stage),
      projectId: project.id,
      side: i === 0 ? "buy" : "sell",
      baseAmount: observed({ asset: project.supply.fixedSupply.asset, units: BigInt(i + 1) }, "trade-" + project.stage),
      quoteAmount: unknown, price: unknown, finality: unknown,
      observedAt: asOf,
    }));

  // Reuse the local posting service, but never create a credential, wallet or
  // network identity. The opaque fixture identity is not an authentication key.
  const repository = new InMemoryCommunityRepository<CommunityRecord>(() => asOf);
  const posting = new PostingService(repository, () => now);
  const announcements = [activeProject, graduatedProject].map(project => {
    const principal: Parameters<PostingService["post"]>[0] = {
      principalId: project.creatorId,
      credential: { id: id("identity", project.stage), scopes: ["read"] },
      roles: [{ role: "creator", projectId: project.id }],
      chatProjects: [],
    };
    const post = posting.post(principal, {
      projectId: project.id,
      kind: "announcement",
      text: "SYNTHETIC project announcement",
      source: { origin: "bark" },
      idempotencyKey: id("announcement", project.stage),
    });
    return marked("Announcement " + project.stage, post);
  });

  const supportProject = projects.find(project => project.stage === "awaiting-reconciliation")!;
  const caseId = id("case", "launch");
  const caseEntries = [{
    synthetic: true,
    id: id("case-entry", "opening"),
    caseId, actorId: supportProject.creatorId, role: "requester", at: asOf,
    type: "opened", category: "launch", subjectId: supportProject.id,
    summary: "SYNTHETIC missing launch evidence", financialImpact: "unknown",
    references: [{ kind: "project", id: supportProject.id }],
  }, {
    synthetic: true,
    id: id("case-entry", "note"),
    caseId, actorId: id("agent", "support"), role: "support-agent", at: asOf,
    type: "note", text: "SYNTHETIC review pending",
  }] as const;
  const supportCases = [marked("Support case", {
    ...replayCase(caseEntries),
    entries: caseEntries.map(entry => marked("Support entry " + entry.type, entry)),
  })];

  const activeToken = activeProject.tokenId;
  if (activeToken.status !== "observed") throw new Error("Missing synthetic token");
  const evidenceBundles = (["observed", "unknown", "unavailable"] as const).map(state => {
    const project = activeProject;
    const entry = state === "observed"
      ? evidence("fact", "synthetic-fixture", { state, value: "SYNTHETIC observation" }, {
          source: "SYNTHETIC fixture", observedAt: now,
          coverage: { examined: 1, total: null }, confidence: null,
        })
      : evidence("fact", "synthetic-fixture", { state });
    const bundle = createEvidenceBundle({ kind: "token", mint: activeToken.value.address }, [entry], now);
    return marked("Evidence bundle " + state, {
      id: id("bundle", state),
      projectId: project.id,
      ...bundle,
      entries: bundle.entries.map(item => marked("Evidence entry " + item.state, item)),
    });
  });

  // V2 contains supplied read-only records, not settlement or creator association.
  // A developer subject here is a fictional fixture address, not the project creator ID.
  const creatorEvidenceBundles = [marked("Developer evidence", {
    id: id("bundle", "developer"),
    ...createEvidenceBundle({ kind: "developer", wallet: id("address", "developer") },
      [marked("Developer evidence entry", evidence("fact", "synthetic-fixture",
        { state: "observed", value: "SYNTHETIC developer observation" },
        { source: "SYNTHETIC fixture", observedAt: now, coverage: { examined: 1, total: null }, confidence: null }))], now),
  })];
  const receipt: ClaimReceipt = {
    synthetic: true, kind: "claimReceipt", id: id("receipt", "launch"), projectId: activeProject.id,
    recordedAt: asOf, evidence: unknown, claimRequestId: id("claim", "launch"),
    beneficiaryId: id("beneficiary", "launch"), asset: activeProject.supply.fixedSupply.asset,
    amount: 53n, idempotencyKey: id("ledger-key", "launch"),
  };
  const ledgerRecords = [marked("Supplied receipt record", receipt)];
  const common = { schemaVersion, asOf, config, projects, holders, trades, announcements, supportCases, evidenceBundles };
  return marked("Launchpad seed dataset", schemaVersion === 1 ? { ...common, creatorEvidenceBundles: undefined, ledgerRecords: undefined } :
    { ...common, creatorEvidenceBundles, ledgerRecords });
}

export function serializeDataset(dataset: ReturnType<typeof buildDataset>) {
  // Lossless decimal base-unit strings; no bigint-to-number conversion.
  return JSON.stringify(dataset, (_key, value) => typeof value === "bigint" ? value.toString() : value, 2) + "\n";
}


export type SeedDataset = ReturnType<typeof buildDataset>;
export const SEED_FILENAME = "dataset.synthetic.json";
