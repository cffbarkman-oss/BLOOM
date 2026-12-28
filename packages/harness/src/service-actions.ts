/** Exercise the implemented local service contracts with synthetic fixtures only. */
import assert from "node:assert/strict";
import { isDeepStrictEqual } from "node:util";
import { InMemoryCommunityRepository, PostingService, type CommunityIdentity, type CommunityRecord } from "@bark/community";
import { inMemoryCaseRepository, replayCase, type CaseEntry } from "@bark/support";
import { createEvidenceBundle, evidence } from "@bark/evidence";
import { evidenceView } from "@bark/market";
import { PAPER_MODE, referenceDisclosure } from "@bark/paper";
import { isTerminal, OrderReconciler, OrderStateError, reconcileSwap, type SwapIntent } from "@bark/execution";
import { OrderEntry, OrderEntryError } from "@bark/orderentry";
import { FrontierPendingError } from "@bark/frontier";
import { draftFixture, draftPath, withSyntheticServer } from "./service-fixtures.synthetic.js";
import type { ActionContext, ScenarioAction } from "./action-context.js";

// SYNTHETIC buy/sell recovery fixtures (Task 004, BLOOM #34; owner decision 6 Dec 2026 #7).
// Fictional assets in base units. No venue, price, fee, wallet or network is implied or reached.
type TradeSide = "buy" | "sell";
interface TradeFixture {
  readonly inputMint: string;
  readonly outputMint: string;
  /** Base units the order may spend. */
  readonly inAmount: bigint;
  readonly minOut: bigint;
  readonly quotedOut: bigint;
  readonly totalLamports: bigint;
  /** Observed deltas of a fill that met the minimum and left part of the input unspent. */
  readonly partial: { readonly inputDelta: bigint; readonly outputDelta: bigint };
}
const QUOTE_ASSET = "SYNTHETIC-quote-asset";
const PROJECT_TOKEN = "SYNTHETIC-project-token";
const LAST_VALID_BLOCK_HEIGHT = 1_000n;
/** How long the priced review asked for on the fresh-consent route stays open, in the milliseconds the
 * reconciler counts: inside its two-minute cap (rev12-w-009). The scenario clock counts seconds, so the
 * route passes that clock in milliseconds. No system clock is read. */
const CONSENT_REVIEW_MS = 60_000;
const trades: Readonly<Record<TradeSide, TradeFixture>> = {
  buy: {
    inputMint: QUOTE_ASSET, outputMint: PROJECT_TOKEN, inAmount: 1_000_000n, minOut: 240_000n, quotedOut: 250_000n,
    totalLamports: 1_005_000n, partial: { inputDelta: -990_000n, outputDelta: 245_000n },
  },
  sell: {
    inputMint: PROJECT_TOKEN, outputMint: QUOTE_ASSET, inAmount: 250_000n, minOut: 960_000n, quotedOut: 1_000_000n,
    totalLamports: 5_000n, partial: { inputDelta: -247_500n, outputDelta: 970_000n },
  },
};

function tradeOf(input: Readonly<Record<string, unknown>>): { side: TradeSide; trade: TradeFixture } {
  const side = input.side;
  if (side !== "buy" && side !== "sell") throw new TypeError("Unknown trade fixture side");
  return { side, trade: trades[side] };
}

function intentOf(trade: TradeFixture): SwapIntent {
  return {
    inputMint: trade.inputMint, outputMint: trade.outputMint,
    inAmount: trade.inAmount, minOut: trade.minOut, quotedOut: trade.quotedOut,
  };
}

type Refusal = typeof OrderEntryError | typeof OrderStateError | typeof FrontierPendingError;

/** True only when the call is refused with one of the named error classes. A call that goes
 * through is false, and any other error propagates: neither is counted as a refusal. */
function refused(call: () => unknown, ...classes: readonly Refusal[]): boolean {
  try {
    call();
  } catch (error) {
    if (classes.some(type => error instanceof type)) return true;
    throw error;
  }
  return false;
}

/** Preview, sign and submit a synthetic order. */
function submittedOrder(ctx: ActionContext, side: TradeSide) {
  const trade = trades[side];
  const requestId = ctx.nextId(side + "-order");
  const signature = ctx.nextId(side + "-signature");
  const entry = new OrderEntry();
  entry.receiveQuote({
    requestId, expectedOut: trade.quotedOut, minOut: trade.minOut, totalLamports: trade.totalLamports,
    lastValidBlockHeight: LAST_VALID_BLOCK_HEIGHT, quotedAt: ctx.now(),
  }, entry.requestQuote());
  const reconciler = new OrderReconciler();
  reconciler.register({ requestId, lastValidBlockHeight: LAST_VALID_BLOCK_HEIGHT, now: ctx.now() });
  const shown = entry.previewQuote();
  entry.beginSigning(LAST_VALID_BLOCK_HEIGHT - 1n, shown);
  entry.markSigned();
  reconciler.markSigned(requestId, signature, ctx.now());
  entry.markSubmitted();
  reconciler.markSubmitted(requestId, ctx.now());
  return { trade, requestId, signature, entry, shown, reconciler };
}

/**
 * Tries every way this order, its signed transaction or its order entry could cause a second
 * effect, and names the routes that were refused and the routes that went through.
 *
 * The fresh-consent route asks for a priced review with a cost and an expiry the reconciler would
 * accept, so only the order itself can refuse it. In an ordinary process the owner-decision fence
 * refuses first and the order-state rule would refuse without it: either alone keeps the route
 * refused. In the test profile the fence is open and the order-state rule alone refuses, so an
 * order that is held, submitted or landed and still gets a review shows up under "offered". The
 * rules for a release with both proofs are pinned in @bark/execution's own tests, not here.
 *
 * None of these orders has recovery terms, so none is compared by payer and destination, and no
 * registration here is a replacement (QuoteInput.replaces). The retry after a release, quoted as the
 * released order's replacement, runs in packages/harness/test/scenarios.test.ts (releaseHalf).
 */
function secondEffects(ctx: ActionContext, order: ReturnType<typeof submittedOrder>) {
  const { trade, requestId, signature, entry, shown, reconciler } = order;
  const again = { requestId, lastValidBlockHeight: LAST_VALID_BLOCK_HEIGHT, now: ctx.now() };
  const other = ctx.nextId("second-order");
  reconciler.register({ ...again, requestId: other });
  const routes: readonly (readonly [string, () => boolean])[] = [
    ["entry-cancel", () => refused(() => entry.cancel(), OrderEntryError)],
    ["entry-requote", () => refused(() => entry.requestQuote(), OrderEntryError)],
    ["entry-sign", () => refused(() => entry.beginSigning(LAST_VALID_BLOCK_HEIGHT - 1n, shown), OrderEntryError)],
    ["entry-submit", () => refused(() => entry.markSubmitted(), OrderEntryError)],
    ["register-again", () => refused(() => reconciler.register(again), OrderStateError)],
    ["sign-again", () => refused(() => reconciler.markSigned(requestId, ctx.nextId("second-signature"), ctx.now()), OrderStateError)],
    ["submit-again", () => refused(() => reconciler.markSubmitted(requestId, ctx.now()), OrderStateError)],
    ["close-as-rejected", () => refused(() => reconciler.markRejected(requestId, "SYNTHETIC refusal", ctx.now()), OrderStateError)],
    ["same-signature", () => refused(() => reconciler.markSigned(other, signature, ctx.now()), OrderStateError)],
    ["fresh-consent", () =>
      refused(() => reconciler.requestFreshConsent(requestId, trade.inAmount, ctx.now() * 1000 + CONSENT_REVIEW_MS, ctx.now() * 1000),
        OrderStateError, FrontierPendingError) &&
      refused(() => reconciler.confirmFreshConsent(requestId, ctx.nextId("consent"), ctx.now() * 1000), OrderStateError, FrontierPendingError)],
  ];
  const tried = routes.map(([name, attempt]) => [name, attempt()] as const);
  return {
    refused: tried.filter(([, wasRefused]) => wasRefused).map(([name]) => name),
    offered: tried.filter(([, wasRefused]) => !wasRefused).map(([name]) => name),
    inFlight: reconciler.inFlight().length,
  };
}

export const serviceActions: Record<string, ScenarioAction> = {
  async "api-double-submit"(ctx) {
    return withSyntheticServer(ctx, { scopes: ["launchpad:draft"] }, async fixture => {
      const body = draftFixture(ctx);
      const key = ctx.nextId("idempotency");

      const missing = await fixture.request(draftPath, body, null);
      assert.equal(missing.status, 400);
      assert.equal(missing.body.error?.code, "bad_request");
      assert.equal(fixture.draftCalls(), 0);

      const first = await fixture.request(draftPath, body, key);
      assert.equal(first.body.synthetic, true);
      assert.equal(first.body.mode, "paper");
      const replay = await fixture.request(draftPath, body, key);
      const conflict = await fixture.request(draftPath, { ...body, identity: {
        ...body.identity, name: "SYNTHETIC different draft",
      } }, key);
      assert.equal(conflict.body.error?.code, "idempotency-conflict");
      return {
        first: first.status, replay: replay.status,
        sameResponse: isDeepStrictEqual(first.body, replay.body),
        conflict: conflict.status, draftCalls: fixture.draftCalls(),
      };
    });
  },

  async "api-scope"(ctx) {
    return withSyntheticServer(ctx, { scopes: ["launchpad:read"] }, async fixture => {
      const key = ctx.nextId("idempotency");
      const draft = await fixture.request(draftPath, draftFixture(ctx), key);
      const path = "/launchpad/projects/" + encodeURIComponent(fixture.projectId);
      const consent = await fixture.request(path + "/consent?mode=paper", {}, key);
      const claim = await fixture.request(path + "/claims?mode=paper", {}, key);
      for (const response of [draft, consent, claim]) assert.equal(response.body.error?.code, "unauthorized");
      return { draft: draft.status, consent: consent.status, claim: claim.status, draftCalls: fixture.draftCalls() };
    });
  },

  async "api-unknown-outcome"(ctx) {
    return withSyntheticServer(ctx, { scopes: ["launchpad:draft"], unknownOutcome: true }, async fixture => {
      const key = ctx.nextId("idempotency");
      const body = draftFixture(ctx);
      const first = await fixture.request(draftPath, body, key);
      const replay = await fixture.request(draftPath, body, key);
      // Server-generated correlation ids are inspected but not copied into the
      // deterministic result. No diagnostic/provider payload is persisted.
      for (const response of [first, replay]) {
        assert.ok(response.body.error?.requestId);
        assert.equal(response.body.mode, "paper");
        assert.ok(!JSON.stringify(response.body).includes("SYNTHETIC uncertain draft result"));
      }
      return {
        first: first.status, replay: replay.status,
        firstCode: first.body.error?.code, replayCode: replay.body.error?.code,
        draftCalls: fixture.draftCalls(),
      };
    });
  },

  "community-announcement"(ctx) {
    const projectId = ctx.nextId("project");
    const owner: CommunityIdentity = {
      principalId: ctx.nextId("creator"),
      credential: { id: ctx.nextId("community-identity"), scopes: ["read"] },
      roles: [{ role: "creator", projectId }],
      chatProjects: [projectId],
    };
    const member: CommunityIdentity = {
      principalId: ctx.nextId("member"),
      credential: { id: ctx.nextId("community-identity"), scopes: ["read"] },
      roles: [],
      chatProjects: [projectId],
    };
    const repo = new InMemoryCommunityRepository<CommunityRecord>(() => ctx.iso());
    const service = new PostingService(repo, () => ctx.now());
    const input = {
      projectId, kind: "announcement", text: "SYNTHETIC community announcement",
      source: { origin: "bark" }, idempotencyKey: ctx.nextId("announcement"),
    } as const;
    const first = service.post(owner, input);
    const replay = service.post(owner, input);
    assert.throws(() => service.post(member, input), /grant/);
    return {
      sameRecord: isDeepStrictEqual(first, replay), recordCount: repo.all().length,
      attribution: first.attribution.statement, nonCreatorRejected: true,
    };
  },

  "support-audit"(ctx) {
    const repo = inMemoryCaseRepository(() => ctx.iso());
    const receipt = { kind: "receipt", id: ctx.nextId("receipt") } as const;
    const opening: Extract<CaseEntry, { type: "opened" }> = {
      synthetic: true, id: ctx.nextId("entry"), caseId: ctx.nextId("case"),
      actorId: ctx.nextId("requester"), role: "requester", at: ctx.iso(),
      type: "opened", category: "trading", subjectId: ctx.nextId("account"),
      summary: "SYNTHETIC disputed receipt", financialImpact: "unknown", references: [receipt],
    };
    repo.append(opening, 0);
    const attemptedResolution: CaseEntry = {
      synthetic: true, id: ctx.nextId("entry"), caseId: opening.caseId,
      actorId: ctx.nextId("support-agent"), role: "support-agent", at: ctx.iso(),
      type: "status-changed", status: "resolved",
      resolution: { summary: "SYNTHETIC attempted resolution", evidence: [{ reference: receipt, state: "unknown" }] },
    };
    assert.throws(() => repo.append(attemptedResolution, 1), /Financial impact is unknown/);
    const history = repo.history(opening.caseId);
    const record = repo.get(opening.caseId);
    assert.ok(record);
    return {
      replayMatches: isDeepStrictEqual(record, replayCase(history)), status: record.status,
      financialImpact: record.financialImpact, entries: history.length, unresolvedResolutionRejected: true,
    };
  },

  "missing-evidence"(ctx) {
    // An observed project identity does not imply any risk observation.
    const address = evidence("fact", "synthetic-address", {
      state: "observed", value: { chain: "simulation", address: ctx.nextId("token") },
    });
    const view = evidenceView({ evidence, createEvidenceBundle }, ctx.nextId("project"), address, [], ctx.now());
    assert.equal(view.state, "unknown");
    const entry = view.bundle?.entries[0];
    assert.ok(entry);
    assert.equal(view.bundle?.entries.length, 1);
    assert.deepEqual(view.bundle?.grade.dataQuality, { observed: 0, unknown: 1, unavailable: 0 });
    return { state: entry.state, value: entry.value, confidence: entry.confidence, coverage: entry.coverage };
  },

  "paper-disclosure"(ctx) {
    const disclosure = referenceDisclosure(ctx.seed);
    assert.equal(disclosure.simulated, true);
    return {
      mode: PAPER_MODE, verification: disclosure.verification,
      deterministic: isDeepStrictEqual(disclosure, referenceDisclosure(ctx.seed)),
    };
  },

  // The submission was accepted and the status lookup then finds nothing, before the height passes.
  "order-unknown-outcome"(ctx, input) {
    const order = submittedOrder(ctx, tradeOf(input).side);
    const held = order.reconciler.applyChainStatus(order.requestId, null, LAST_VALID_BLOCK_HEIGHT - 1n, ctx.now());
    return {
      entryStatus: order.entry.getStatus(), state: held.state, message: held.history.at(-1)?.note,
      terminal: isTerminal(held.state), replaceable: held.replaceable,
      ...secondEffects(ctx, order),
    };
  },

  // The height passes with no status for the signature. Expiry is the only evidence there is.
  "order-expiry-without-proof"(ctx, input) {
    const { side } = tradeOf(input);
    const order = submittedOrder(ctx, side);
    const { requestId, signature, reconciler } = order;
    // A second order was signed, but its submission was never recorded.
    const signedOnly = ctx.nextId(side + "-signed-order");
    reconciler.register({ requestId: signedOnly, lastValidBlockHeight: LAST_VALID_BLOCK_HEIGHT, now: ctx.now() });
    reconciler.markSigned(signedOnly, ctx.nextId(side + "-signature"), ctx.now());
    const past = LAST_VALID_BLOCK_HEIGHT + 1n;
    const closed = reconciler.expireStale(past, ctx.now());
    const afterExpiry = reconciler.get(requestId)?.state;
    reconciler.applyChainStatus(requestId, null, past, ctx.now());
    // No release is available for this order. This does not test the evidence offered: an ordinary
    // process is refused by the owner-decision fence before any evidence is read, and in the test
    // profile this order has no recovery terms, so any evidence is refused. Named as not covered in
    // the scenario file: height-only-release-refused-complete-proof-releases.
    const releasePathClosed = refused(() => reconciler.reconcileAbsence(requestId, {
      synthetic: true, profile: "test", signature, commitment: "finalized", status: null, blockHeight: past,
    }, ctx.now()), OrderStateError, FrontierPendingError);
    const held = reconciler.get(requestId);
    assert.ok(held);
    return {
      closedAtExpiry: closed.length, stateAfterExpiry: afterExpiry, signedOnlyState: reconciler.get(signedOnly)?.state,
      releasePathClosed, state: held.state, message: held.history.at(-1)?.note,
      terminal: isTerminal(held.state), replaceable: held.replaceable,
      ...secondEffects(ctx, order),
    };
  },

  // The transaction landed and spent less input than the order allowed, at or above the minimum output.
  "order-partial-fill"(ctx, input) {
    const { side, trade } = tradeOf(input);
    const order = submittedOrder(ctx, side);
    const { requestId, reconciler } = order;
    const landed = reconciler.applyChainStatus(
      requestId, { slot: 1, err: null, confirmationStatus: "finalized" }, LAST_VALID_BLOCK_HEIGHT, ctx.now());
    const intent = intentOf(trade);
    const observation = { ...trade.partial };
    const report = reconcileSwap(intent, observation);
    const replay = reconcileSwap(intent, observation);
    // The same debit seen twice over is reported as excess input, never as a second fill.
    const doubled = reconcileSwap(intent, { ...observation, inputDelta: 2n * observation.inputDelta });
    // A later empty lookup cannot move a landed order back into reconciliation.
    const later = reconciler.applyChainStatus(requestId, null, LAST_VALID_BLOCK_HEIGHT + 1n, ctx.now());
    return {
      orderState: landed.state, stateAfterLaterLookup: later.state,
      status: report.status, spent: report.spent.toString(), remaining: (trade.inAmount - report.spent).toString(),
      received: report.received.toString(), underSpent: report.underSpent, excessInput: report.excessInput.toString(),
      explanation: report.explanation,
      replayMatches: isDeepStrictEqual(report, replay),
      inputsUnchanged: isDeepStrictEqual(intent, intentOf(trade)) && isDeepStrictEqual(observation, trade.partial),
      doubledDebit: { status: doubled.status, excessInput: doubled.excessInput.toString() },
      ...secondEffects(ctx, order),
    };
  },

  // The same order, the same signed transaction and the same order entry are submitted a second time.
  "order-double-submit"(ctx, input) {
    const order = submittedOrder(ctx, tradeOf(input).side);
    const effects = secondEffects(ctx, order);
    const record = order.reconciler.get(order.requestId);
    assert.ok(record);
    return {
      entryStatus: order.entry.getStatus(), state: record.state,
      submissions: record.history.filter(step => step.state === "submitted").length,
      ...effects,
    };
  },
};
