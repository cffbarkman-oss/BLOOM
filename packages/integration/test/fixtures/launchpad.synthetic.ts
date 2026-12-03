import assert from "node:assert/strict";
import { hashKey, KeyStore } from "@bark/auth";
import { InMemoryLedgerStore, createClaimStatusQuery, type ClaimReceipt } from "@bark/ledger";
import { InMemoryEventLog, type LifecycleStepRecord } from "@bark/lifecycle";
import { InMemoryRepository, quickPreset, validateProjectConfig, type Evidence, type EvidenceReference } from "@bark/project";
import { FixtureReplaySource, discover, projectEvents, type FixtureEvent, type VenueRegistry } from "@bark/projection";
import type { Quote } from "@bark/quote";
import { KeyIdentityProvider, InMemoryIdempotencyStore, type AccountContext, type DraftRecord,
  type LaunchpadOptions, type LaunchpadPorts, type Scoped } from "@bark/server";
import { eventId } from "@bark/stream";

export const synthetic = true;
export const at = "2026-01-01T00:00:00.000Z";
export const now = Date.parse(at) / 1000;
export const projectId = "synthetic-system-project";
const chain = "localnet";
const projectAccount = { mode: "paper", id: "synthetic-system-account" } as const;
const beneficiaryId = "synthetic-system-beneficiary";
export const bigUnits = 9007199254740993000123n;

// This literal is a non-secret test token accepted only by the local fixture key store.
export const token = "bk_synthetic-launchpad-system-token";
const keyId = "synthetic-system-key";

export const draft = {
  synthetic: true,
  body: {
    identity: { name: "Synthetic project", symbol: "SYN", description: "Local fixture only" },
    chain,
    templateVersion: "synthetic-template",
    path: "curve",
    fixedSupply: { units: bigUnits.toString(), decimals: 6 },
  },
} as const;

function reference(id: string): EvidenceReference {
  return { id, source: "synthetic-system-fixture", observedAt: at };
}

function observed<T>(value: T, ref: string): Evidence<T> {
  return { status: "observed", value, evidence: reference(ref) };
}

function scoped<T>(value: Evidence<T>): Scoped<Evidence<T>> {
  return { account: projectAccount, value, synthetic: true };
}

// Scripted, arbitrary amounts, not the result of a fee, quote, or reserve calculation.
const quoteAsset = { assetId: "synthetic-system-asset", chain, decimals: 9 } as const;
const quoteRecord = {
  synthetic: true,
  quote: {
    id: "synthetic-system-quote",
    action: "create",
    asset: quoteAsset,
    recipient: "synthetic-quote-recipient",
    route: { kind: "curve", id: "synthetic-provider-route" },
    expiry: { expiresAt: now + 60, freshness: "unknown" },
    minimumReceipt: { asset: quoteAsset, units: bigUnits },
    totalPotentialDebit: [{ asset: quoteAsset, units: 1n }],
    idempotencyKey: "synthetic-stored-quote-key",
    waterfall: {
      service: "unknown", creator: "unknown", restrictedSupport: "unknown",
      venueOrLp: "unknown", provider: "unknown", gas: "unknown", bridge: "unknown",
      spreadOrImpact: "unknown", financing: "unknown",
    },
    costs: { actualCost: "unknown", potentialCost: "unknown", recoverableReserve: "unknown" },
    cancellationConditions: "Synthetic record; not valid for execution",
    recoveryConditions: "Synthetic record; no execution exists",
    payer: "synthetic-quote-payer",
    gas: "unknown",
    reserve: { recoverable: "unknown", graduationFunding: "unknown" },
    minimums: [{ asset: quoteAsset, units: bigUnits }],
    aggregateRetryBound: { maxAttempts: 1, totalPotentialDebit: [{ asset: quoteAsset, units: 1n }] },
  },
} satisfies { synthetic: true; quote: Quote };

const lifecycleStep: LifecycleStepRecord = {
  stepId: "synthetic-validation-step",
  actualStage: observed("validated", "synthetic-validation-observation"),
  confirmation: { status: "unknown" },
  finality: { status: "unknown" },
  ownership: { status: "unknown" },
  amountsSpent: { status: "unknown" },
  unusedReserves: { status: "unknown" },
  receipts: {
    sourceDebit: { status: "unknown" },
    inTransit: { status: "unknown" },
    destinationSpendability: { status: "unknown" },
  },
  permittedNextActions: observed(["inspect-record"], "synthetic-review-actions"),
};

const receipt: ClaimReceipt = {
  synthetic: true,
  kind: "claimReceipt",
  id: "synthetic-system-receipt",
  projectId,
  recordedAt: at,
  evidence: { status: "observed", reference: reference("synthetic-receipt-evidence") },
  claimRequestId: "synthetic-system-claim",
  beneficiaryId,
  asset: { kind: "chainAsset", ...quoteAsset },
  amount: bigUnits,
  idempotencyKey: "synthetic-system-receipt-key",
};

export function createFixture(): {
  readonly synthetic: true;
  readonly launchpad: LaunchpadOptions;
  readonly drafts: InMemoryRepository<DraftRecord>;
  appendReceiptFixture(): void;
} {
  const drafts = new InMemoryRepository<DraftRecord>(() => at);
  const lifecycle = new InMemoryEventLog(() => at);
  lifecycle.append({
    synthetic: true,
    type: "validation-recorded",
    launchId: projectId,
    idempotencyKey: "synthetic-lifecycle-record-key",
    evidenceRefs: [{ ...reference("synthetic-validation-observation"), purpose: "draft-validation" }],
    step: lifecycleStep,
  });

  const ledger = new InMemoryLedgerStore();
  const claimQuery = createClaimStatusQuery(ledger);
  // Existing unrelated receipt must not be mistaken for this account's claim evidence.
  ledger.append({
    ...receipt,
    id: "synthetic-other-receipt",
    beneficiaryId: "synthetic-other-beneficiary",
    idempotencyKey: "synthetic-other-receipt-key",
    amount: 7n,
  });

  const signature = "synthetic-stage-event";
  const programId = "synthetic-stage-program";
  const registry: VenueRegistry = new Map([[programId, {
    programId, name: "Synthetic venue", role: "curve", accounts: {},
  }]]);
  const event: FixtureEvent = {
    synthetic: true,
    id: eventId(signature, 0), signature, index: 0, slot: 1, blockTime: now,
    kind: "launch", source: "bark", projectId, chain, mint: "synthetic-stage-mint",
    programId, commitment: "confirmed", observedAt: at,
    payload: { type: "stage", stage: "validated" },
  };
  const projection = projectEvents(new FixtureReplaySource([event]), registry);

  function owns(context: AccountContext): boolean {
    return context.account.id === projectAccount.id && context.account.mode === projectAccount.mode &&
      context.beneficiaryId === beneficiaryId;
  }
  function hasDraft(context: AccountContext, id: string): boolean {
    return owns(context) && drafts.get(id) !== undefined;
  }

  const ports: LaunchpadPorts = {
    createDraft(context, input) {
      assert.ok(owns(context));
      // The fixture exercises only the curve draft metadata path.
      assert.equal(input.path, "curve");
      const config = quickPreset({
        identity: input.identity,
        fixedSupply: {
          asset: { kind: "projectToken", projectId, chain: input.chain, decimals: input.fixedSupply.decimals },
          units: input.fixedSupply.units,
        },
      });
      assert.deepEqual(validateProjectConfig(config), []);
      const saved = drafts.append({
        id: projectId, identity: config.identity, chain: input.chain, templateVersion: input.templateVersion,
        path: config.path, supply: config.supply,
      }, 0);
      return scoped(observed(saved.value, saved.revisionId));
    },
    readDraft(context, id) {
      if (!owns(context)) return null;
      const saved = drafts.get(id);
      return saved ? scoped(observed(saved.value, saved.revisionId)) : null;
    },
    readQuote(context, id) {
      return hasDraft(context, id) ? scoped(observed(quoteRecord.quote, "synthetic-quote-observation")) : null;
    },
    readLifecycle(context, id) {
      if (!hasDraft(context, id)) return null;
      const record = lifecycle.replay().find(entry => entry.event.launchId === id);
      return record ? scoped(observed({ state: "validated" as const, step: record.event.step }, record.id)) : scoped({ status: "unknown" });
    },
    listDiscovery(context, query) {
      return owns(context) ? scoped(observed(discover(projection, query), "synthetic-discovery-observation")) : null;
    },
    readClaimStatus(context, id) {
      return hasDraft(context, id)
        ? scoped(observed(claimQuery.claimStatus(id, context.beneficiaryId), "synthetic-claim-record-observation"))
        : null;
    },
    listReceipts(context, id) {
      if (!hasDraft(context, id)) return null;
      const records = ledger.records().filter((record): record is ClaimReceipt =>
        record.kind === "claimReceipt" && record.projectId === id && record.beneficiaryId === context.beneficiaryId);
      return scoped(observed(records.reverse(), "synthetic-receipts-observation"));
    },
  };

  const keys = new KeyStore([{
    id: keyId, prefix: "bk_synthet", hash: hashKey(token), scopes: ["read"],
    label: "synthetic system fixture", createdAt: now, expiresAt: null,
  }]);
  const identity = new KeyIdentityProvider(keys, new Map([[keyId, {
    account: projectAccount, beneficiaryId, scopes: ["launchpad:read", "launchpad:draft"],
  }]]));
  return {
    synthetic: true,
    launchpad: { identity, ports, idempotency: new InMemoryIdempotencyStore() },
    drafts,
    // Inject a fabricated historical record, not a claim request, payment or settlement.
    appendReceiptFixture() { ledger.append(receipt); },
  };
}
