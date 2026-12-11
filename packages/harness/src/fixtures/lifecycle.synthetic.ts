/** Artificial observations and records only; never interpreted as provider or financial facts. */
import type { ClaimReceipt, FundClass, JournalEntry } from "@bark/ledger";
import type { LifecycleStepRecord } from "@bark/lifecycle";
import { REVIEW_ACTIONS } from "@bark/lifecycle";
import type { Amount, Evidence, EvidenceReference, ProjectConfiguration } from "@bark/project";
import { quickPreset } from "@bark/project";
import type { FixtureEvent, FixturePayload } from "@bark/projection";
import { createVenueRegistry } from "@bark/projection";
import type { Quote, QuoteRequest, SyntheticQuoteRecord } from "@bark/quote";
import type { ActionContext } from "../action-context.js";

export const unknown = { status: "unknown" } as const;

export function syntheticId(ctx: ActionContext, kind: string): string {
  return ctx.nextId(kind);
}

export function syntheticReference(ctx: ActionContext): EvidenceReference {
  return { id: syntheticId(ctx, "evidence"), source: "SYNTHETIC-script", observedAt: ctx.iso() };
}

function observed<T>(value: T, evidence: EvidenceReference): Evidence<T> {
  return { status: "observed", value, evidence };
}

export function projectFixture(ctx: ActionContext, kind: "curve" | "directPool") {
  const projectId = syntheticId(ctx, "project");
  // Explicit zero-decimal simulation token, not an assumption about a provider/quote asset (Q01).
  // Use only the planning inventory value; no allocation, price or fee derivation.
  const configuration = quickPreset({
    identity: {
      name: "SYNTHETIC project", symbol: "SYN", description: "SYNTHETIC harness fixture only",
    },
    fixedSupply: {
      asset: { kind: "projectToken", projectId, chain: "simulation", decimals: 0 },
      units: BigInt(ctx.planning.maxSupply),
    },
  });
  const direct: ProjectConfiguration = {
    ...configuration, path: { kind: "directPool", quoteReference: unknown, poolId: unknown, lpControl: unknown },
  };
  return { synthetic: true as const, projectId, configuration: kind === "curve" ? configuration : direct };
}

/** Pure scripted projection data. The synthetic registry describes event categories, not executable venues. */
export function projectionFixture(ctx: ActionContext) {
  const projectId = syntheticId(ctx, "project");
  const mint = syntheticId(ctx, "mint");
  const curveId = syntheticId(ctx, "curve");
  const poolId = syntheticId(ctx, "pool");
  const curveProgramId = syntheticId(ctx, "curve-program");
  const poolProgramId = syntheticId(ctx, "pool-program");
  const registry = createVenueRegistry([
    { programId: curveProgramId, name: "SYNTHETIC curve venue", role: "curve", accounts: {} },
    { programId: poolProgramId, name: "SYNTHETIC pool venue", role: "pool", accounts: {} },
  ]);
  function event(
    payload: FixturePayload, kind: FixtureEvent["kind"], programId: string, slot: number,
    pool?: string,
  ): FixtureEvent {
    const signature = syntheticId(ctx, "observation"); // Identifier only; not a cryptographic signature.
    return {
      synthetic: true, projectId, chain: "simulation", mint, programId, commitment: "confirmed",
      id: signature + ":0", signature, source: "bark", kind, slot, index: 0,
      blockTime: ctx.now(), observedAt: ctx.iso(), ...(pool !== undefined ? { pool } : {}), payload,
    };
  }
  return {
    synthetic: true as const, projectId, mint, poolId, registry,
    curveEvent: event({ type: "stage", stage: "curve-trading" }, "launch", curveProgramId, 1),
    migration: event({ type: "migration", fromCurve: curveId }, "graduation", poolProgramId, 2, poolId),
    directEvent: event({ type: "stage", stage: "direct-pool-created" }, "launch", poolProgramId, 1),
  };
}

export function lifecycleStep(ctx: ActionContext): LifecycleStepRecord {
  const evidence = syntheticReference(ctx);
  const asset: Amount["asset"] = {
    kind: "chainAsset", chain: "simulation", assetId: syntheticId(ctx, "asset"), decimals: 0,
  };
  return {
    stepId: syntheticId(ctx, "step"),
    actualStage: observed("funding", evidence),
    confirmation: observed("confirmed", evidence),
    finality: unknown,
    ownership: unknown,
    amountsSpent: observed([{ asset, units: 37n }], evidence),
    unusedReserves: observed([{ asset, units: 11n }], evidence),
    receipts: {
      sourceDebit: unknown, inTransit: { status: "unavailable", reason: "SYNTHETIC missing observation" },
      destinationSpendability: unknown,
    },
    permittedNextActions: observed([...REVIEW_ACTIONS], evidence),
  };
}

/** A complete disclosure shape populated with literal synthetic facts, never a fee calculation. */
export function quoteFixture(ctx: ActionContext): SyntheticQuoteRecord {
  const asset = { chain: "simulation", assetId: syntheticId(ctx, "quote-asset"), decimals: 0 };
  const amount = { asset, units: 101n };
  const quote: Quote = {
    id: syntheticId(ctx, "quote"), action: "create", asset, recipient: syntheticId(ctx, "recipient"),
    route: { kind: "curve", id: syntheticId(ctx, "route") },
    expiry: { expiresAt: ctx.now() + 1, freshness: "unknown" },
    minimumReceipt: amount, totalPotentialDebit: [amount], idempotencyKey: syntheticId(ctx, "key"),
    waterfall: {
      service: "unknown", creator: "unknown", restrictedSupport: "unknown", venueOrLp: "unknown",
      provider: "unknown", gas: "unknown", bridge: "unknown", spreadOrImpact: "unknown", financing: "unknown",
    },
    costs: { actualCost: "unknown", potentialCost: "unknown", recoverableReserve: "unknown" },
    cancellationConditions: "SYNTHETIC cancellation conditions",
    recoveryConditions: "SYNTHETIC recovery conditions",
    payer: syntheticId(ctx, "payer"), gas: "unknown",
    reserve: { recoverable: "unknown", graduationFunding: "buyers-over-time" },
    minimums: [amount], aggregateRetryBound: { maxAttempts: 1, totalPotentialDebit: [amount] },
  };
  return { synthetic: true, quote };
}

export function quoteRequest(quote: Quote): QuoteRequest {
  return {
    action: quote.action, asset: quote.asset, recipient: quote.recipient, route: quote.route,
    requestedAmount: quote.minimumReceipt, idempotencyKey: quote.idempotencyKey,
  };
}

function ledgerCommon(ctx: ActionContext) {
  return {
    synthetic: true as const, id: syntheticId(ctx, "ledger-record"), projectId: syntheticId(ctx, "project"),
    recordedAt: ctx.iso(), evidence: unknown, idempotencyKey: syntheticId(ctx, "ledger-key"),
    asset: {
      kind: "chainAsset" as const, chain: "simulation", assetId: syntheticId(ctx, "asset"), decimals: 0,
    },
    amount: 53n,
  };
}

export function claimReceiptFixture(ctx: ActionContext): ClaimReceipt {
  return {
    ...ledgerCommon(ctx), kind: "claimReceipt", claimRequestId: syntheticId(ctx, "claim-request"),
    beneficiaryId: syntheticId(ctx, "beneficiary"),
  };
}

export function journalFixture(ctx: ActionContext, fundClass: FundClass): JournalEntry {
  return {
    ...ledgerCommon(ctx), kind: "journalEntry", beneficiary: unknown,
    debitAccount: { id: syntheticId(ctx, "debit-account"), fundClass },
    creditAccount: { id: syntheticId(ctx, "credit-account"), fundClass },
  };
}
