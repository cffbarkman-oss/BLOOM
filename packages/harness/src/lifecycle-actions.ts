import { isDeepStrictEqual } from "node:util";
import { InMemoryLedgerStore } from "@bark/ledger";
import type { FundClass, JournalEntry } from "@bark/ledger";
import { canTransition, evaluateTransitionGuard, InMemoryEventLog, REVIEW_ACTIONS } from "@bark/lifecycle";
import type { LifecycleEvent, LifecycleStepRecord } from "@bark/lifecycle";
import { validateProjectConfig } from "@bark/project";
import type { Amount, Evidence } from "@bark/project";
import { FixtureReplaySource, projectEvents } from "@bark/projection";
import { canonicalJson, createDisclosure, DisclosureValidationError, quoteHash } from "@bark/quote";
import { ScriptedMockProvider } from "./mock-provider.js";
import type { ActionContext, ScenarioAction } from "./action-context.js";
import {
  claimReceiptFixture, journalFixture, lifecycleStep, projectFixture, projectionFixture,
  quoteFixture, quoteRequest, syntheticId, syntheticReference, unknown,
} from "./fixtures/lifecycle.synthetic.js";

const policy = { synthetic: true, providerPolicies: unknown } as const;

function observationValue<T>(e: Evidence<T>): T | "unknown" | "unavailable" {
  return e.status === "observed" ? e.value : e.status;
}

function units(e: Evidence<readonly Amount[]>): string {
  // This read-only fixture has exactly one amount. Never add amounts or default a missing one to zero.
  if (e.status !== "observed") return e.status;
  return e.value.length === 1 ? e.value[0]!.units.toString() : "unavailable";
}

function stage(step: Evidence<LifecycleStepRecord>): string {
  return step.status === "observed" ? observationValue(step.value.actualStage) : step.status;
}

function assertQuoteCompleteness(ctx: ActionContext) {
  const { quote } = quoteFixture(ctx);
  const complete = createDisclosure(quote);
  const incompleteRejected = Object.keys(quote).every(field => {
    const incomplete = structuredClone(quote);
    Reflect.deleteProperty(incomplete, field);
    try {
      createDisclosure(incomplete);
      return false;
    } catch (error) {
      if (!(error instanceof DisclosureValidationError)) throw error;
      return error.issues.some(issue => issue.path === field);
    }
  });
  return {
    complete: isDeepStrictEqual(complete, quote),
    incompleteRejected,
    feeSheetUnknown: projectFixture(ctx, "curve").configuration.fees.sheetReference.status === "unknown" &&
      Object.values(complete.waterfall).every(fee => fee === "unknown"),
  };
}

/** Assertions of local read-only package behavior, not execution or financial authorization. */
export const lifecycleActions: Record<string, ScenarioAction> = {
  "project-validation": (ctx, input) => {
    const path = input.path;
    if (path !== "curve" && path !== "directPool") throw new TypeError("Unknown project fixture path");
    const { configuration } = projectFixture(ctx, path);
    const missingDisclosureRejected = ["identity", "warnings", "authority", "fees"].every(field => {
      const incomplete = structuredClone(configuration);
      Reflect.deleteProperty(incomplete, field);
      return validateProjectConfig(incomplete).some(issue => issue.path === field);
    });
    return {
      valid: validateProjectConfig(configuration).length === 0,
      missingDisclosureRejected,
      supplyMatchesConfig: configuration.supply.fixedSupply.units === BigInt(ctx.planning.maxSupply),
      path: configuration.path.kind,
    };
  },
  "mock-plan": async (ctx, input) => {
    const path = input.path;
    if (path !== "curve" && path !== "direct-pool") throw new TypeError("Unknown provider fixture path");
    const provider = new ScriptedMockProvider({ providerId: syntheticId(ctx, "provider"), policy });
    const draft = await provider.draft({ launchId: syntheticId(ctx, "launch"), path });
    const plan = await provider.plan(draft);
    return {
      synthetic: plan.synthetic, unsigned: plan.unsigned, broadcastable: plan.broadcastable,
      kind: plan.kind, execution: plan.execution, path: plan.path,
    };
  },
  "curve-projection": ctx => {
    const fixture = projectionFixture(ctx);
    const before = projectEvents(new FixtureReplaySource([fixture.curveEvent]), fixture.registry);
    const after = projectEvents(new FixtureReplaySource([fixture.curveEvent, fixture.migration]), fixture.registry);
    const prior = before.projects.get(fixture.projectId);
    const project = after.projects.get(fixture.projectId);
    if (!prior || !project) throw new Error("Synthetic projected project missing");
    const oldToken = prior.confirmed.tokenId;
    const newToken = project.confirmed.tokenId;
    const nextStage = project.confirmed.stage;
    const attachedPool = project.confirmed.poolId;
    return {
      sameProject: before.projects.size === 1 && after.projects.size === 1 && prior.id === project.id,
      sameToken: oldToken.status === "observed" && newToken.status === "observed" &&
        isDeepStrictEqual(oldToken.value, newToken.value),
      confirmedStage: nextStage.status === "observed" ? nextStage.value : nextStage.status,
      finalizedStage: project.finalized.stage.status,
      risk: project.confirmed.risk.status,
      poolAttached: attachedPool.status === "observed" && attachedPool.value.address === fixture.poolId,
    };
  },
  "direct-projection": ctx => {
    const fixture = projectionFixture(ctx);
    const projection = projectEvents(new FixtureReplaySource([fixture.directEvent]), fixture.registry);
    const project = projection.projects.get(fixture.projectId);
    if (!project) throw new Error("Synthetic direct-pool projected project missing");
    const nextStage = project.confirmed.stage;
    return {
      confirmedStage: nextStage.status === "observed" ? nextStage.value : nextStage.status,
      finalizedStage: project.finalized.stage.status,
      risk: project.confirmed.risk.status,
    };
  },
  "interruption-record": async ctx => {
    const launchId = syntheticId(ctx, "launch");
    const step = { status: "observed", value: lifecycleStep(ctx), evidence: syntheticReference(ctx) } as const;
    const provider = new ScriptedMockProvider({
      providerId: syntheticId(ctx, "provider"), policy,
      receipts: [
        { synthetic: true, launchId, step },
        { synthetic: true, launchId, step: unknown },
      ],
    });
    const first = await provider.observe(launchId);
    const second = await provider.observe(launchId);
    const exhausted = await provider.observe(launchId);
    if (first.step.status !== "observed") throw new Error("Scripted first observation missing");
    const actions = first.step.value.permittedNextActions;
    return {
      firstStage: stage(first.step),
      confirmation: first.step.value.confirmation.status,
      finality: first.step.value.finality.status,
      secondObservation: second.step.status,
      exhausted: exhausted.step.status,
      reviewOnly: actions.status === "observed" && actions.value.length > 0 &&
        actions.value.every(action => REVIEW_ACTIONS.includes(action)),
    };
  },
  "unknown-transition": ctx => {
    // The reported key is fixed by unknown-outcome.synthetic.json, so it stays graph membership and
    // says so. Membership authorizes nothing, so the assertion also requires the product's own
    // fail-closed transition guard to refuse the retry. Runtime effect quarantine is explicitly a
    // frontier scenario step.
    const retry: LifecycleEvent = {
      synthetic: true, launchId: syntheticId(ctx, "launch"), idempotencyKey: syntheticId(ctx, "key"),
      type: "funding-started",
      evidenceRefs: [{ ...syntheticReference(ctx), purpose: "funding-authorization" }],
      step: lifecycleStep(ctx),
    };
    const refusal = evaluateTransitionGuard("awaiting-reconciliation", retry);
    if (refusal.allowed !== false || refusal.reason !== "illegal transition") {
      throw new Error("Lifecycle guard did not refuse a funding retry from awaiting-reconciliation");
    }
    return { fundingRetryInGraph: canTransition("awaiting-reconciliation", "funding-started") };
  },
  "abandoned-record": ctx => {
    const event: LifecycleEvent = {
      synthetic: true, launchId: syntheticId(ctx, "launch"), idempotencyKey: syntheticId(ctx, "key"),
      type: "creator-departure-recorded",
      evidenceRefs: [{ ...syntheticReference(ctx), purpose: "creator-departure" }],
      step: lifecycleStep(ctx),
    };
    const log = new InMemoryEventLog(() => ctx.iso());
    const first = log.append(event);
    const duplicate = log.append(event);
    const records = log.replay();
    const step = records[0]?.event.step;
    if (!step) throw new Error("Synthetic lifecycle event not recorded");
    // Do not apply transition guards, reconcile the supplied facts, or authorize the review actions.
    return {
      actualStage: observationValue(step.actualStage), spentUnits: units(step.amountsSpent),
      unusedReserveUnits: units(step.unusedReserves), confirmation: step.confirmation.status,
      finality: step.finality.status, permittedActions: observationValue(step.permittedNextActions),
      deduplicated: records.length === 1 && isDeepStrictEqual(first, duplicate),
    };
  },
  "quote-disclosure": assertQuoteCompleteness,
  "expired-quote": async ctx => {
    const record = quoteFixture(ctx);
    const provider = new ScriptedMockProvider({ providerId: syntheticId(ctx, "provider"), policy, quotes: [record] });
    const quote = await provider.getQuote(quoteRequest(record.quote));
    if (quote.status !== "synthetic") throw new Error("Scripted quote unavailable");
    ctx.advance(2);
    // Compare two synthetic clock facts, not a consent validity decision. No product expiry check
    // runs here: the expiry guards live in packages the harness does not declare a dependency on.
    return { syntheticQuote: quote.synthetic, clockPastScriptedExpiry: ctx.now() > quote.quote.expiry.expiresAt };
  },
  "changed-recipient": ctx => {
    const { quote } = quoteFixture(ctx);
    const reviewed = createDisclosure(quote);
    const originalHash = quoteHash(quote);
    const reviewedBytes = canonicalJson(reviewed);
    Reflect.set(quote, "recipient", syntheticId(ctx, "replacement-recipient"));
    return {
      hashChanged: quoteHash(quote) !== originalHash,
      originalSnapshotUnchanged: canonicalJson(reviewed) === reviewedBytes,
    };
  },
  "claim-receipt-replay": ctx => {
    const receipt = claimReceiptFixture(ctx);
    const store = new InMemoryLedgerStore();
    const first = store.append(receipt);
    const replay = store.append(receipt);
    return { first, replay, recordCount: store.records().length };
  },
  "fund-class-tags": ctx => {
    const classes: readonly FundClass[] = [
      "user-funds", "restricted-programme-funds", "beneficiary-liabilities", "bark-operating-money",
    ];
    const store = new InMemoryLedgerStore();
    for (const fundClass of classes) store.append(journalFixture(ctx, fundClass));
    const malformed: JournalEntry = journalFixture(ctx, "user-funds");
    Reflect.set(malformed.debitAccount, "fundClass", "SYNTHETIC-unknown-fund-class");
    let unknownClassRejected = false;
    try {
      store.append(malformed);
    } catch (error) {
      if (!(error instanceof Error) || error.message !== "Unknown ledger fund class") throw error;
      unknownClassRejected = true;
    }
    const records = store.records();
    return {
      classes: records.map(record => {
        if (record.kind !== "journalEntry" || record.creditAccount.fundClass !== record.debitAccount.fundClass) {
          throw new Error("Synthetic record fund class changed");
        }
        return record.debitAccount.fundClass;
      }),
      unknownClassRejected,
    };
  },
};
