/** Explicit, allowlisted HTTP views. Never pass through a domain record or provider payload. */
import { decodeCursor, encodeCursor, paginate, LAUNCHPAD_DISCOVERY_CURSOR_SCOPE, type LaunchpadAmount, type LaunchpadAsset, type LaunchpadCoverage, type LaunchpadEvidence } from "@bark/api";
import type { Amount, AssetIdentity, Evidence, EvidenceReference } from "@bark/project";
import type { DiscoveryRow, Observation } from "@bark/projection";
import type { AssetIdentity as QuoteAsset, CostAmounts, FeeAmount, Quote } from "@bark/quote";
import type { ClaimFact, RecordEvidence } from "@bark/ledger";
import type { AccountContext, DraftRecord, LaunchpadResult, LifecycleRecord } from "./ports.js";

export class LaunchpadViewError extends Error {
  override readonly name = "LaunchpadViewError";
  constructor() { super("launchpad result does not match its scope or response contract"); }
}

function absent<T>(state: "unknown" | "unavailable"): LaunchpadEvidence<T> {
  return state === "unknown"
    ? { state: "unknown", value: null, source: null, observedAt: null, coverage: "unknown" }
    : { state: "unavailable", value: null, source: null, observedAt: null, coverage: "unknown" };
}

function text(value: string): string {
  if (typeof value !== "string") throw new LaunchpadViewError();
  return value;
}

function integer(value: number): number {
  if (!Number.isSafeInteger(value)) throw new LaunchpadViewError();
  return value;
}

function units(value: bigint): string {
  if (typeof value !== "bigint" || value < 0n) throw new LaunchpadViewError();
  return value.toString(10);
}

function present<T>(value: T, reference: Pick<EvidenceReference, "source" | "observedAt">, coverage: LaunchpadCoverage = "unknown"): LaunchpadEvidence<T> {
  if (!["unknown", "observed", "partial", "truncated"].includes(coverage)) throw new LaunchpadViewError();
  return { state: "observed", value, source: text(reference.source), observedAt: text(reference.observedAt), coverage };
}

function evidence<T, U>(record: Evidence<T>, map: (value: T, reference: EvidenceReference) => U): LaunchpadEvidence<U> {
  switch (record.status) {
    case "unknown":
    case "unavailable":
      // Domain reasons can contain provider payloads. Do not expose them.
      return absent(record.status);
    case "observed":
      // Project evidence supplies provenance but not coverage. Do not invent it.
      return present(map(record.value, record.evidence), record.evidence);
    default:
      throw new LaunchpadViewError();
  }
}

function observation<T, U>(record: Observation<T>, map: (value: T) => U): LaunchpadEvidence<U> {
  switch (record.status) {
    case "unknown":
      return absent("unknown");
    case "unavailable":
      return { state: "unavailable", value: null, source: text(record.source),
        observedAt: text(record.observedAt), coverage: "unknown" };
    case "observed":
      return present(map(record.value), record, record.coverage);
    default:
      throw new LaunchpadViewError();
  }
}

function asset(value: AssetIdentity | QuoteAsset): LaunchpadAsset {
  const chain = text(value.chain);
  const decimals = integer(value.decimals);
  if (decimals < 0) throw new LaunchpadViewError();
  if ("kind" in value) {
    if (value.kind === "projectToken") return { kind: "projectToken", chain, decimals, projectId: text(value.projectId) };
    if (value.kind !== "chainAsset") throw new LaunchpadViewError();
  }
  // Quote uses a chain/assetId descriptor without the project model's discriminant.
  return { kind: "chainAsset", chain, decimals, assetId: text(value.assetId) };
}

function amount(value: { readonly asset: AssetIdentity | QuoteAsset; readonly units: bigint }): LaunchpadAmount {
  return { asset: asset(value.asset), units: units(value.units) };
}

function draftView(value: DraftRecord, projectId?: string) {
  if (projectId !== undefined && value.id !== projectId) throw new LaunchpadViewError();
  const team = value.supply.team;
  return {
    id: text(value.id),
    identity: {
      name: text(value.identity.name),
      symbol: text(value.identity.symbol),
      description: text(value.identity.description),
    },
    chain: text(value.chain),
    templateVersion: text(value.templateVersion),
    path: { kind: text(value.path.kind) },
    // Requested draft configuration only, not a supply observation or issuance.
    supply: {
      fixedSupply: amount(value.supply.fixedSupply),
      team: team.kind === "linear" ? {
        kind: "linear", allocationBps: integer(team.allocationBps),
        cliffMonths: integer(team.cliffMonths), linearMonths: integer(team.linearMonths),
      } : { kind: text(team.kind), allocationBps: integer(team.allocationBps) },
      ecosystemBps: integer(value.supply.ecosystemBps),
    },
  };
}

function fee(value: FeeAmount, reference: EvidenceReference) {
  if (value === "unknown") return absent("unknown");
  const exactUnits = value.exactUnits;
  return present({
    amount: amount(value.amount),
    exactUnits: exactUnits === "unknown" ? absent("unknown") : present({
      numerator: units(exactUnits.numerator),
      denominator: units(exactUnits.denominator),
    }, reference),
  }, reference);
}

function costs(value: CostAmounts, reference: EvidenceReference) {
  return value === "unknown" ? absent<LaunchpadAmount[]>("unknown") : present(value.map(amount), reference);
}

function quoteView(value: Quote, reference: EvidenceReference) {
  const freshness = value.expiry.freshness;
  const waterfall = value.waterfall;
  return {
    id: text(value.id),
    action: text(value.action),
    route: { kind: text(value.route.kind) },
    expiry: {
      expiresAt: integer(value.expiry.expiresAt),
      freshness: freshness === "unknown" ? absent("unknown") : present({
        quotedAt: integer(freshness.quotedAt),
        lastValidBlockHeight: units(freshness.lastValidBlockHeight),
      }, reference),
    },
    asset: asset(value.asset),
    minimumReceipt: amount(value.minimumReceipt),
    totalPotentialDebit: value.totalPotentialDebit.map(amount),
    waterfall: {
      service: fee(waterfall.service, reference),
      creator: fee(waterfall.creator, reference),
      restrictedSupport: fee(waterfall.restrictedSupport, reference),
      venueOrLp: fee(waterfall.venueOrLp, reference),
      provider: fee(waterfall.provider, reference),
      gas: fee(waterfall.gas, reference),
      bridge: fee(waterfall.bridge, reference),
      spreadOrImpact: fee(waterfall.spreadOrImpact, reference),
      financing: fee(waterfall.financing, reference),
    },
    costs: {
      actualCost: costs(value.costs.actualCost, reference),
      potentialCost: costs(value.costs.potentialCost, reference),
      recoverableReserve: costs(value.costs.recoverableReserve, reference),
    },
    // No payer, recipient, provider route id, freeform recovery text or order-entry preview.
  };
}

function lifecycleView(value: LifecycleRecord) {
  const step = value.step;
  return {
    state: text(value.state),
    step: {
      stepId: text(step.stepId),
      actualStage: evidence(step.actualStage, text),
      confirmation: evidence(step.confirmation, text),
      finality: evidence(step.finality, text),
      amountsSpent: evidence(step.amountsSpent, (amounts: readonly Amount[]) => amounts.map(amount)),
      unusedReserves: evidence(step.unusedReserves, (amounts: readonly Amount[]) => amounts.map(amount)),
      permittedNextActions: evidence(step.permittedNextActions, actions => actions.map(text)),
      // Omit ownership, private accounts and transfer receipt associations.
    },
  };
}

function publicAddress(value: { readonly chain: string; readonly address: string }) {
  return { chain: text(value.chain), address: text(value.address) };
}

function discoveryView(row: DiscoveryRow) {
  if (row.synthetic !== true) throw new LaunchpadViewError();
  const facts = row.facts;
  return {
    synthetic: true as const,
    id: text(row.id),
    commitment: text(row.commitment),
    facts: {
      stage: observation(facts.stage, text),
      tokenId: observation(facts.tokenId, publicAddress),
      curveId: observation(facts.curveId, text),
      curveProgramId: observation(facts.curveProgramId, text),
      poolId: observation(facts.poolId, publicAddress),
      poolProgramId: observation(facts.poolProgramId, text),
      migrationTime: observation(facts.migrationTime, text),
      lastObservedActivity: observation(facts.lastObservedActivity, text),
    },
    // The domain's grouping, not a stage/recency or safety calculation.
    interpretation: { group: text(row.interpretation.group) },
  };
}

function recordAmount(record: ClaimFact): LaunchpadEvidence<LaunchpadAmount> {
  const evidence: RecordEvidence = record.evidence;
  switch (evidence.status) {
    case "observed":
      return present(amount({ asset: record.asset, units: record.amount }), evidence.reference);
    case "unknown":
    case "unavailable":
      return absent(evidence.status);
    default:
      throw new LaunchpadViewError();
  }
}

function recordView(record: ClaimFact) {
  return {
    id: text(record.id),
    kind: text(record.kind),
    recordedAt: text(record.recordedAt),
    amount: recordAmount(record),
    ...(record.synthetic === true ? { synthetic: true as const } : {}),
  };
}

function permitted(record: ClaimFact, context: AccountContext, projectId: string): boolean {
  if (record.projectId !== projectId) return false;
  if (record.kind === "claimReceipt") return record.beneficiaryId === context.beneficiaryId;
  if (record.kind === "journalEntry") return record.beneficiary.status === "observed" && record.beneficiary.value === context.beneficiaryId;
  return false;
}

function pageView<T>(page: { items: T[]; nextCursor?: string }, scope: string) {
  if (page.nextCursor === undefined) return { items: page.items };
  const position = decodeCursor(page.nextCursor);
  if (position === null) throw new LaunchpadViewError();
  return { items: page.items, nextCursor: encodeCursor(position, scope) };
}

/** The transport already checks authorization. Guard scoped data before serializing as well. */
export function safeView(result: LaunchpadResult, context: AccountContext, projectId?: string, cursorScope?: string): object {
  const record = result.record;
  if (!record || record.account.id !== context.account.id || record.account.mode !== context.account.mode ||
      (record.account.mode === "event" && (context.account.mode !== "event" || record.account.eventId !== context.account.eventId))) {
    throw new LaunchpadViewError();
  }
  let synthetic = record.synthetic === true ? { synthetic: true as const } : {};
  let view: LaunchpadEvidence<unknown>;
  switch (result.kind) {
    case "draft":
      view = evidence(result.record!.value, value => draftView(value, projectId));
      break;
    case "quote":
      view = evidence(result.record!.value, quoteView);
      break;
    case "lifecycle":
      view = evidence(result.record!.value, lifecycleView);
      break;
    case "discovery":
      if (record.synthetic !== undefined && record.synthetic !== true) throw new LaunchpadViewError();
      view = evidence(result.record!.value, value => {
        // Derive from the admitted replay page, not the wrapper or its row count.
        if (value.synthetic !== true || !Array.isArray(value.items)) throw new LaunchpadViewError();
        synthetic = { synthetic: true };
        return { synthetic: true as const, ...pageView({ items: Array.from(value.items, discoveryView),
          nextCursor: value.nextCursor }, cursorScope ?? LAUNCHPAD_DISCOVERY_CURSOR_SCOPE) };
      });
      break;
    case "claimStatus": {
      if (projectId === undefined) throw new LaunchpadViewError();
      const claimEvidence = result.record!.value;
      if (claimEvidence.status !== "observed") view = absent(claimEvidence.status);
      else {
        const status = claimEvidence.value;
        if (status.status !== "observed") view = absent(status.status);
        else {
          const records = status.facts.filter(fact => permitted(fact, context, projectId));
          // Record presence alone never establishes claimability or an amount owed.
          view = records.length === 0 ? absent("unknown") :
            present({ facts: records.map(recordView) }, claimEvidence.evidence);
        }
      }
      break;
    }
    case "receipts": {
      if (projectId === undefined) throw new LaunchpadViewError();
      const receiptEvidence = result.record!.value;
      if (receiptEvidence.status !== "observed") view = absent(receiptEvidence.status);
      else {
        const authorized = receiptEvidence.value.filter(fact => fact.kind === "claimReceipt" && permitted(fact, context, projectId));
        if (receiptEvidence.value.length !== 0 && authorized.length === 0) view = absent("unknown");
        else view = present(pageView(paginate(authorized.map(recordView), result.page.limit, result.page.cursor), cursorScope ?? "/launchpad/projects/:projectId/receipts"), receiptEvidence.evidence);
      }
      break;
    }
  }
  return { ...synthetic, evidence: view };
}
