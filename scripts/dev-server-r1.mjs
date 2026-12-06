/** Synthetic R1 read ports for the loopback contract developer host.
 * Convert fixture evidence into domain records; the real server selects the wire DTO.
 * No write-capable launchpad port, provider, wallet or transaction service is exposed.
 */
import { CommunityQueries, InMemoryCommunityRepository, PreferenceStore, sanitize } from "@bark/community";
import { CompliancePendingError } from "@bark/compliance";
import { discover, unknown as unknownObservation } from "@bark/projection";
import { KeyIdentityProvider } from "@bark/server";
import { inMemoryCaseRepository } from "@bark/support";

const account = Object.freeze({ id: "synthetic-account", mode: "paper" });
const beneficiaryId = "synthetic-beneficiary";
const unknown = () => ({ status: "unknown" });

function admit(record) {
  if (record?.synthetic !== true) throw new Error("R1 fixture must be explicitly synthetic");
  return record;
}

/** Construct a projection from pre-recorded synthetic facts, never infer stage,
 * token or holder evidence from their absence or from a separate commitment.
 * The ordinary discovery service retains its own filtering, sorting and pagination.
 */
function discoveryProjection(rows, observedAt) {
  const track = (row, commitment) => {
    const missing = () => unknownObservation(commitment);
    const observe = value => value === undefined || !row.commitments?.includes(commitment) ? missing() : ({
      status: "observed", value, source: "synthetic-fixture", programId: row.programId,
      observedAt, coverage: "observed", commitment, slot: row.slot,
      evidence: { id: row.id + "-synthetic-observation", source: "synthetic-fixture", observedAt },
    });
    return {
      launch: missing(), tokenId: observe(row.tokenId), stage: observe(row.stage),
      curveId: observe(row.curveId), curveState: missing(), curveProgramId: observe(row.curveProgramId),
      poolId: missing(), poolState: missing(), poolProgramId: missing(),
      poolLinks: [], migrationObservations: [], migrationTime: missing(), swapState: missing(),
      createdAtSlot: missing(), taxExemptCreator: missing(), globalBlock0TaxBps: missing(),
      globalMinConfigurableCreatorFeeBps: missing(), holderSnapshotReference: missing(),
      holderSnapshot: missing(), tradeHistory: missing(), lastObservedActivity: missing(),
      evidenceReferences: [], unavailableEvents: [], risk: missing(),
    };
  };
  const projects = new Map();
  for (const row of rows.map(admit)) {
    if (projects.has(row.id)) throw new Error("Duplicate synthetic R1 discovery id");
    projects.set(row.id, { id: row.id, confirmed: track(row, "confirmed"), finalized: track(row, "finalized") });
  }
  return { synthetic: true, projects, streamCoverage: [] };
}

function communityQueries(rows, projectId, observedAt) {
  const clock = () => observedAt;
  const repository = new InMemoryCommunityRepository(clock);
  const createdAt = Date.parse(observedAt) / 1000;
  for (const row of rows.map(admit)) {
    if (row.kind !== "announcement" && row.kind !== "chat") throw new Error("Invalid synthetic community kind");
    // Import a local journal record, not a publication request. The real query
    // layer replays, scopes, checks publication policy, and selects visible posts.
    const post = {
      id: row.id, kind: row.kind, projectId, authorId: row.authorId, createdAt,
      content: sanitize(row.text, []),
      attribution: {
        origin: "bark", verification: { state: "unknown" },
        statement: row.kind === "announcement" ? "creator-statement" : "user-statement",
        endorsement: "not-implied",
      },
      ...(row.kind === "announcement" ? { authorRole: "creator" } : {}),
    };
    repository.append({ synthetic: true, id: row.id, kind: "post", post, original: row.text });
  }
  return new CommunityQueries(repository, PreferenceStore.memory(clock));
}

function supportRepository(rows, principalId, observedAt) {
  const repository = inMemoryCaseRepository(() => observedAt);
  for (const row of rows.map(admit)) {
    repository.append({
      synthetic: true, id: row.id + "-opened", caseId: row.id, actorId: principalId,
      role: "requester", at: observedAt, type: "opened", category: row.category,
      subjectId: account.id, summary: row.summary, financialImpact: row.financialImpact, references: [],
    }, 0);
  }
  // Only owner-scoped repository READS are exposed to the adapter below.
  return { get: id => repository.get(id), history: id => repository.history(id) };
}

export function createR1Options(scenario, keys, principalId) {
  admit(scenario);
  const input = admit(scenario.r1);
  const { projectId, observedAt } = scenario;
  const reference = { id: "synthetic-r1-observation", source: "synthetic-fixture", observedAt };
  const evidence = value => value === undefined ? unknown() :
    { status: "observed", value, evidence: reference };
  const record = value => ({ synthetic: true, account, value: evidence(value) });
  const allowed = ctx => ctx.account.id === account.id && ctx.account.mode === account.mode && ctx.beneficiaryId === beneficiaryId;
  const checkRead = ctx => {
    if (scenario.scenario === "error") throw new Error("Synthetic R1 store unavailable");
    return allowed(ctx);
  };
  const projection = input.discovery === undefined ? null : discoveryProjection(input.discovery, observedAt);
  const queries = input.community === undefined ? null : communityQueries(input.community, projectId, observedAt);
  const repository = input.support === undefined ? null : supportRepository(input.support, principalId, observedAt);

  function draft(row) {
    admit(row);
    const common = { quoteReference: unknown(), poolId: unknown(), lpControl: unknown() };
    if (row.path !== "curve" && row.path !== "directPool") throw new Error("Invalid synthetic draft path");
    return {
      synthetic: true, id: projectId, chain: "localnet", templateVersion: row.templateVersion, identity: row.identity,
      path: row.path === "curve" ?
        { kind: row.path, ...common, curveStateReference: unknown(), migrationTime: unknown() } :
        { kind: row.path, ...common },
      supply: {
        fixedSupply: {
          asset: { kind: "projectToken", projectId, chain: "localnet", decimals: row.fixedSupply.decimals },
          units: BigInt(row.fixedSupply.units),
        },
        team: row.team, ecosystemBps: row.ecosystemBps,
      },
    };
  }

  function lifecycle(row) {
    admit(row);
    return {
      synthetic: true, state: row.state,
      step: {
        stepId: row.stepId, actualStage: evidence(row.actualStage),
        confirmation: evidence(row.confirmation), finality: evidence(row.finality), ownership: unknown(),
        amountsSpent: unknown(), unusedReserves: unknown(),
        receipts: { sourceDebit: unknown(), inTransit: unknown(), destinationSpendability: unknown() },
        permittedNextActions: evidence(row.permittedNextActions),
      },
    };
  }

  function receipts(rows) {
    return rows.map(row => {
      admit(row);
      // Imported fixture metadata only. R1 keeps amounts F5-pending; no
      // entitlement, spendability, transfer or settlement is computed.
      return {
        synthetic: true, id: row.id, kind: "claimReceipt", projectId, beneficiaryId,
        claimRequestId: "synthetic-claim-request", recordedAt: observedAt,
        asset: { kind: "chainAsset", chain: "localnet", assetId: "synthetic-asset", decimals: 9 },
        amount: BigInt(row.units), idempotencyKey: "synthetic-receipt-" + row.id,
        evidence: { status: "observed", reference },
      };
    });
  }
  const binding = { synthetic: true, account, beneficiaryId, principalId, observedAt };
  return {
    synthetic: true,
    identity: new KeyIdentityProvider(keys, new Map([[principalId, { account, beneficiaryId, scopes: ["launchpad:read"] }]])),
    ports: {
      readDraft(ctx, id) {
        return checkRead(ctx) && id === projectId && input.draft !== undefined ? record(draft(input.draft)) : null;
      },
      readLifecycle(ctx, id) {
        return checkRead(ctx) && id === projectId && input.lifecycle !== undefined ? record(lifecycle(input.lifecycle)) : null;
      },
      listDiscovery(ctx, query) {
        return checkRead(ctx) && projection !== null ? record(discover(projection, query)) : null;
      },
      readClaimStatus(ctx, id) {
        return checkRead(ctx) && id === projectId && input.receipts !== undefined ?
          record({ status: "observed", facts: receipts(input.receipts) }) : null;
      },
      listReceipts(ctx, id) {
        return checkRead(ctx) && id === projectId && input.receipts !== undefined ? record(receipts(input.receipts)) : null;
      },
    },
    peripheral: {
      community(ctx, principal, id) {
        if (!checkRead(ctx) || principal !== principalId || id !== projectId) return null;
        // Model the real typed denial independently of the process profile:
        // do not change an ambient deployment profile in response to a header.
        if (scenario.scenario === "compliance-pending") throw new CompliancePendingError("publication");
        return queries === null ? null : {
          ...binding, projectId, viewer: { principalId, credential: { id: principalId, scopes: ["read"] }, roles: [], chatProjects: [] },
          queries,
        };
      },
      support(ctx, principal) {
        if (!checkRead(ctx) || principal !== principalId || repository === null) return null;
        return { ...binding, caseIds: input.support.map(row => row.id), repository };
      },
    },
  };
}
