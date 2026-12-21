import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import {
  loadHarnessConfig, loadScenarios, parseHarnessConfig, parseScenario, runScenario,
  formatHarnessResult, runHarness, type Scenario,
} from "../src/index.js";
import { createActionContext } from "../src/action-context.js";

const scenarios = loadScenarios();
const config = loadHarnessConfig();
const checked = new Set<string>();
const pending = new Set<string>();

function scenario(id: string): Scenario {
  const result = scenarios.find(s => s.id === id);
  assert.ok(result, "Missing scenario: " + id);
  return result;
}

// Explicit test registration keeps scripts/index.mjs's static test count in sync.
// Every handler/expected assertion still comes from scenario data. The inventory
// test below fails if a new scenario or frontier is added without registration.
function implemented(id: string) {
  const s = scenario(id);
  assert.ok(!checked.has(id) && s.steps.some(step => step.kind === "assert"));
  checked.add(id);
  return async () => {
    const result = await runScenario(s, config);
    const notCovered = s.steps.filter(step => step.kind === "frontier");
    assert.equal(result.assertions.length, s.steps.length - notCovered.length);
    assert.equal(result.status, notCovered.length ? "not-covered" : "passed");
    assert.deepEqual(result.notCovered, notCovered);
  };
}

function frontier(id: string) {
  const s = scenario(id);
  const steps = s.steps.filter(step => step.kind === "frontier");
  assert.ok(!pending.has(id) && steps.length > 0);
  pending.add(id);
  // Separate TODO test, never a TODO callback around implemented assertions.
  return { todo: steps.map(step => step.action + " (" + step.reason + ")").join("; ") };
}

test("SYNTHETIC curve path launch — implemented assertions", implemented("curve-launch"));
test("SYNTHETIC direct-pool launch — implemented assertions", implemented("direct-pool-launch"));
test("SYNTHETIC interruption and recovery — implemented assertions", implemented("interruption-recovery"));
test("SYNTHETIC double-submit and scope — implemented assertions", implemented("double-submit"));
test("SYNTHETIC unknown outcome — implemented assertions", implemented("unknown-outcome"));
test("SYNTHETIC abandoned launch — implemented assertions", implemented("abandoned-launch"));
test("SYNTHETIC quote expiry — implemented assertions", implemented("quote-expiry"));
test("SYNTHETIC changed recipient — implemented assertions", implemented("recipient-change"));
test("SYNTHETIC claim replay — implemented assertions", implemented("claim-replay"));
test("SYNTHETIC community announcement — implemented assertions", implemented("community-announcement"));
test("SYNTHETIC support audit — implemented assertions", implemented("support-audit"));
test("SYNTHETIC missing evidence — implemented assertions", implemented("missing-evidence"));
test("SYNTHETIC fund class separation — implemented assertions", implemented("fund-class-separation"));

test("SYNTHETIC curve path launch — not-covered", frontier("curve-launch"));
test("SYNTHETIC direct-pool launch — not-covered", frontier("direct-pool-launch"));
test("SYNTHETIC interruption and recovery — not-covered", frontier("interruption-recovery"));
test("SYNTHETIC unknown outcome — not-covered", frontier("unknown-outcome"));
test("SYNTHETIC abandoned launch — not-covered", frontier("abandoned-launch"));
test("SYNTHETIC quote expiry — not-covered", frontier("quote-expiry"));
test("SYNTHETIC changed recipient — not-covered", frontier("recipient-change"));
test("SYNTHETIC claim replay — not-covered", frontier("claim-replay"));
test("SYNTHETIC fund class separation — not-covered", frontier("fund-class-separation"));
test("SYNTHETIC provider qualification — not-covered", frontier("provider-qualification"));

test("scenario report includes every scenario, pass count and explicit not-covered list", async t => {
  assert.deepEqual([...checked].sort(), scenarios.filter(s => s.steps.some(step => step.kind === "assert")).map(s => s.id).sort());
  assert.deepEqual([...pending].sort(), scenarios.filter(s => s.steps.some(step => step.kind === "frontier")).map(s => s.id).sort());
  const report = await runHarness(config, scenarios);
  assert.equal(report.scenarioCount, 14);
  assert.equal(report.passes, 4);
  assert.equal(report.notCovered.length, 10);
  assert.equal(report.checkedAssertions, 30);
  assert.equal(report.passes + report.notCovered.length, report.scenarioCount);
  assert.deepEqual(report.notCovered.map(s => s.id), scenarios.filter(s => s.steps.some(step => step.kind === "frontier")).map(s => s.id));
  t.diagnostic(formatHarnessResult(report));
});

test("scenario runner is deterministic across two full runs", async () => {
  const hash = (report: unknown) => createHash("sha256").update(JSON.stringify(report)).digest("hex");
  const first = await runHarness(config);
  const second = await runHarness(config);
  assert.equal(hash(first), hash(second));
  assert.deepEqual(first, second);
});

test("seeded contexts have stable clocks and ids without sharing mutable state", () => {
  const one = createActionContext(config.seed, "test", config.planning);
  const two = createActionContext(config.seed, "test", config.planning);
  const other = createActionContext(config.seed + 1, "test", config.planning);
  const initial = one.now();
  assert.equal(one.iso(), two.iso());
  const firstId = one.nextId("project");
  assert.equal(firstId, two.nextId("project"));
  assert.notEqual(firstId, other.nextId("project"));
  assert.notEqual(firstId, one.nextId("project"));
  one.advance(17);
  assert.equal(one.now(), initial + 17);
  assert.equal(two.now(), initial);
  assert.throws(() => two.advance(-1), /clock advance/);
});

test("scenario parser rejects unknown actions and unlabelled or falsely frontier data", () => {
  const original = scenario("curve-launch");
  assert.throws(() => parseScenario({ ...original, synthetic: false }), /Invalid synthetic scenario/);
  assert.throws(() => parseScenario({ ...original, steps: [] }), /Invalid synthetic scenario/);
  assert.throws(() => parseScenario({ ...original, steps: [{ kind: "assert", action: "unknown-action", expected: { ok: true } }] }), /Unregistered/);
  assert.throws(() => parseScenario({ ...original, steps: [{ kind: "assert", action: "curve-execution", expected: { ok: true } }] }), /Unregistered/);
  assert.throws(() => parseScenario({ ...original, steps: [{ kind: "frontier", action: "project-validation", expected: "pass", reason: "TODO(frontier: F1): no" }] }), /Unregistered/);
  assert.throws(() => parseScenario({ ...original, steps: [{ kind: "frontier", action: "curve-execution", expected: "pass", reason: "skip" }] }), /TODO reason/);
  assert.throws(() => parseScenario({ ...original, steps: [{ kind: "assert", action: "project-validation", expected: {} }] }), /assertion cannot be empty/);
});

test("scenario parser requires a valid frontier item and diagnostic reason", () => {
  const original = scenario("curve-launch");
  const step = { kind: "frontier", action: "curve-execution", expected: "pass" };
  // Construct test inputs rather than introducing mock TODOs into the registry.
  const prefix = "TODO" + "(frontier";
  for (const reason of [prefix + ": F1): pending", prefix + ": F17): pending"]) {
    assert.deepEqual(parseScenario({ ...original, steps: [{ ...step, reason }] }).steps, [{ ...step, reason }]);
  }
  for (const reason of [prefix + "): pending", prefix + ": F0): pending", prefix + ": F18): pending",
    prefix + ": F01): pending", prefix + ": F1)", "unrelated " + prefix + ": F1): pending"]) {
    assert.throws(() => parseScenario({ ...original, steps: [{ ...step, reason }] }), /TODO reason/);
  }
});

test("a frontier declaration never masks a failed implemented assertion", async () => {
  const original = scenario("curve-launch");
  const notCovered = original.steps.find(step => step.kind === "frontier");
  const assertion = original.steps.find(step => step.kind === "assert");
  assert.ok(notCovered && assertion && assertion.kind === "assert");
  await assert.rejects(runScenario({
    ...original,
    steps: [notCovered, { ...assertion, expected: { ...assertion.expected, valid: false } }],
  }, config), /Scenario curve-launch: assertion project-validation failed/);
  await assert.rejects(runHarness(config, []), /No harness scenarios/);
  await assert.rejects(runHarness(config, [original, original]), /Duplicate scenario/);

  // Task 004 (BLOOM #34) buy/sell recovery contract cases, pinning owner decision 6 Dec 2026 #7.
  const recoveryCases = [
    ["unknown-outcome", "order-unknown-outcome"], ["unknown-outcome", "order-expiry-without-proof"],
    ["interruption-recovery", "order-partial-fill"], ["double-submit", "order-double-submit"],
  ] as const;
  // Named in the scenario files as having no scenario step. The two closures and the settlement input
  // check wait for prot-01c-unproven-closures. The retry after both proofs, and a height-only release
  // refused while complete proof releases, need the reconciler's test profile, which no scenario step
  // may depend on: they are asserted at the end of this test, in a child process started in that profile.
  // same-intent-new-request and held-order-after-restart have no queue item yet.
  const recoveryNotCovered = [
    ["unknown-outcome", ["sender-refusal-closes-signed-order", "wallet-handoff-closes-at-expiry",
      "same-intent-new-request", "held-order-after-restart", "height-only-release-refused-complete-proof-releases"]],
    ["interruption-recovery", ["retry-after-both-proofs-with-fresh-consent", "settlement-input-validation"]],
  ] as const;
  for (const [id, names] of recoveryNotCovered) {
    const listed = (await runScenario(scenario(id), config)).notCovered.map(step => step.expected).join("\n");
    for (const name of names) assert.ok(listed.includes(name), id + " must list " + name + " as not covered");
  }
  for (const [id, action] of recoveryCases) {
    const recovery = scenario(id);
    const steps = recovery.steps.flatMap(step => step.kind === "assert" && step.action === action ? [step] : []);
    // Every case is declared once for a buy and once for a sell.
    assert.deepEqual(steps.map(step => step.input?.side), ["buy", "sell"], id + "/" + action);
    // A case fails on a route reported as offered, on a changed state or remaining quantity,
    // and on a side that is neither buy nor sell. A not-covered entry beside it masks none of these.
    const failed = new RegExp("Scenario " + id + ": assertion " + action + " failed");
    const beside = recovery.steps.filter(step => step.kind === "frontier");
    for (const step of steps) {
      const refused = step.expected.refused;
      assert.ok(Array.isArray(refused) && refused.length === 10);
      for (const changed of [
        { ...step, expected: { ...step.expected, refused: refused.slice(1), offered: [refused[0]] } },
        { ...step, expected: { ...step.expected, [action === "order-partial-fill" ? "remaining" : "state"]: "SYNTHETIC mismatch" } },
        { ...step, input: { side: "hold" } },
      ]) await assert.rejects(runScenario({ ...recovery, steps: [...beside, changed] }, config), failed);
    }
  }

  // Task 004 release half (owner decisions 6 Dec 2026 #7 and 8 Dec 2026 evening B2), buy and sell.
  // Only the test profile opens the release path. Every other profile stops at the owner-decision fence:
  // unset, empty, a capitalised "Test", and each network name including mainnet.
  for (const order of releaseOrders) {
    assert.deepEqual(releaseHalfIn("test", order), releaseExpected(order));
    for (const profile of [undefined, "", "Test", "localnet", "devnet", "testnet", "mainnet"]) {
      assert.deepEqual(releaseHalfIn(profile, order), { side: order.side, releasePath: "fenced", entryPoints: {
        "register-with-recovery-terms": "fence", "reconcile-absence": "fence",
        "request-fresh-consent": "fence", "confirm-fresh-consent": "fence",
      } });
    }
  }
});

test("preferred and alternate configuration stay planning-only and all scenarios run against both", async () => {
  const alternate = loadHarnessConfig(new URL("../../config/alternate.synthetic.json", import.meta.url));
  assert.notEqual(config.seed, alternate.seed);
  assert.notEqual(config.planning.maxSupply, alternate.planning.maxSupply);
  assert.deepEqual(config.undecided, alternate.undecided);
  const report = await runHarness(alternate);
  assert.equal(report.config.planning.maxSupply, alternate.planning.maxSupply);
  assert.equal(report.scenarioCount, 14);
  assert.equal(report.passes, 4);
  assert.equal(report.checkedAssertions, 30);
  assert.equal(report.notCovered.length, 10);
  assert.throws(() => parseHarnessConfig({
    ...config,
    undecided: { ...config.undecided, provider: { status: "observed", todo: "TODO(Q01)" } },
  }), /Undecided policy/);
  assert.throws(() => parseHarnessConfig({ ...config, synthetic: false }), /Invalid synthetic/);
});

// ---------------------------------------------------------------------------------------------
// Task 004 release half (BLOOM #34). Owner decision 6 Dec 2026 #7: prove that the transaction can
// no longer land AND that it did not execute, then show the remaining quantity and the cost and ask
// for fresh consent. SYNTHETIC ids and amounts only: no price, fee, venue, wallet or network is
// implied or reached, and nothing here is signed or sent.
//
// The reconciler opens this path only in its test profile. This file does not change its own
// process: scenario steps must keep running the way an ordinary process runs them. The case runs in
// a child process whose whole environment is the one profile setting (or nothing), the way other
// suites in this repository start a child in a chosen profile.
//
// The import and the helpers stay below the registered tests: docs/frontier-todos.md pins a line
// number in the upper part of this file.
import { spawnSync } from "node:child_process";

interface ReleaseOrder {
  readonly side: "buy" | "sell";
  // Base units as decimal strings, because a bigint does not survive JSON.
  /** Units of the order still outstanding when the lost transaction was quoted. */
  readonly remainingQuantity: string;
  /** Total cost shown by the first review. */
  readonly firstCost: string;
  /** Total cost shown after a price refresh. */
  readonly currentCost: string;
}

const releaseOrders: readonly ReleaseOrder[] = [
  { side: "buy", remainingQuantity: "1000000", firstCost: "1005000", currentCost: "1012000" },
  { side: "sell", remainingQuantity: "250000", firstCost: "5000", currentCost: "5200" },
];

/** Every way the evidence can fall short of both proofs. Listed here as well as in the child, so a
 * case dropped from the child fails the comparison. */
const INCOMPLETE_EVIDENCE = [
  "height-passed-only", "no-execution-only", "not-finalized", "status-found", "debit-found", "credit-found",
  "debit-not-checked", "credit-not-checked", "history-starts-after-order", "history-start-missing",
  "bank-before-order", "bank-slot-missing", "bank-before-processed-slot",
  "another-signature", "another-payer", "another-destination", "not-labelled-synthetic", "another-profile",
  "status-not-looked-up", "signature-missing", "commitment-missing", "profile-missing",
  "payer-missing", "destination-missing", "height-missing",
] as const;

/**
 * Runs in the child process. The parent passes this function to the child as source text, so it
 * must use nothing but its argument and its own imports.
 *
 * It reports facts and judges nothing: each route is "accepted", refused by the owner-decision
 * "fence", refused for want of a fresh consent ("consent-rule", FreshConsentRequiredError), or refused
 * by another "order-rule". Any other error ends the child with a failure.
 */
async function releaseHalf(order: ReleaseOrder) {
  const { OrderReconciler, OrderStateError, FreshConsentRequiredError, isTerminal } = await import("@bark/execution");
  const { FrontierPendingError } = await import("@bark/frontier");
  type Reconciler = InstanceType<typeof OrderReconciler>;
  // The reconciler reads the wall clock for consent expiry. This process exists only for this case,
  // so it gets a fixed clock that moves only when the case moves it.
  let clock = 1_800_000_000_000;
  Date.now = () => clock;
  const HEIGHT = 1_000n;
  const START_SLOT = 500;
  const REVIEW_MS = 60_000;
  const id = (name: string) => "SYNTHETIC-" + order.side + "-" + name;
  const terms = {
    payer: id("payer"), destination: id("destination"), startSlot: START_SLOT,
    remainingQuantity: BigInt(order.remainingQuantity),
  };
  const firstCost = BigInt(order.firstCost);
  const currentCost = BigInt(order.currentCost);

  const attempt = (call: () => unknown): "accepted" | "fence" | "consent-rule" | "order-rule" => {
    try {
      call();
    } catch (error) {
      if (error instanceof FrontierPendingError) return "fence";
      if (error instanceof FreshConsentRequiredError) return "consent-rule";
      if (error instanceof OrderStateError) return "order-rule";
      throw error;
    }
    return "accepted";
  };

  // The four entry points of the release path, tried on an order that has no recovery terms.
  const plain = new OrderReconciler();
  plain.register({ requestId: id("plain-order"), lastValidBlockHeight: HEIGHT, now: clock });
  const entryPoints = {
    "register-with-recovery-terms": attempt(() => plain.register({
      requestId: id("probe-order"), lastValidBlockHeight: HEIGHT, now: clock, recoveryTerms: terms,
    })),
    "reconcile-absence": attempt(() => plain.reconcileAbsence(id("plain-order"), {}, clock)),
    "request-fresh-consent": attempt(() => plain.requestFreshConsent(id("plain-order"), firstCost, clock + REVIEW_MS)),
    "confirm-fresh-consent": attempt(() => plain.confirmFreshConsent(id("plain-order"), id("consent"))),
  };
  if (Object.values(entryPoints).includes("fence")) return { side: order.side, releasePath: "fenced", entryPoints };

  /** Quote with recovery terms (by default the shared payer and destination), sign and submit one order. */
  const submitted = (book: Reconciler, name: string, own: typeof terms = terms) => {
    const requestId = id(name);
    const signature = id(name + "-signature");
    book.register({ requestId, lastValidBlockHeight: HEIGHT, now: clock, recoveryTerms: own });
    book.markSigned(requestId, signature, clock);
    book.markSubmitted(requestId, clock);
    // Both proofs in one finalized observation: the height has passed with no status for the
    // signature, and account history over the whole validity window shows no debit and no credit.
    const complete: Readonly<Record<string, unknown>> = {
      synthetic: true, profile: "test", signature, commitment: "finalized", status: null,
      blockHeight: HEIGHT + 1n, slot: START_SLOT + 10, historyFromSlot: START_SLOT,
      payer: own.payer, destination: own.destination, matchingDebit: false, matchingCredit: false,
    };
    return { book, requestId, signature, complete };
  };
  /** The same order after a status lookup past the height found nothing: held. With a processed
   * slot, the transaction was first seen processed at that slot, and only then lost. */
  const held = (book: Reconciler, name: string, processedSlot?: number, own: typeof terms = terms) => {
    const result = submitted(book, name, own);
    if (processedSlot !== undefined) {
      book.applyChainStatus(result.requestId, { slot: processedSlot, err: null, confirmationStatus: "processed" }, HEIGHT, clock);
    }
    book.applyChainStatus(result.requestId, null, HEIGHT + 1n, clock);
    return result;
  };
  const view = (book: Reconciler, requestId: string) => {
    const record = book.get(requestId);
    if (!record) throw new Error("SYNTHETIC order missing: " + requestId);
    return {
      state: record.state, note: record.history.at(-1)?.note ?? null, terminal: isTerminal(record.state),
      absence: record.absence ?? null, retryConsent: record.consentReceipt ? "recorded" : "none",
      inFlight: book.inFlight().length,
    };
  };
  const review = (book: Reconciler, requestId: string, cost: bigint) =>
    attempt(() => book.requestFreshConsent(requestId, cost, clock + REVIEW_MS));
  const without = (evidence: Readonly<Record<string, unknown>>, key: string) =>
    Object.fromEntries(Object.entries(evidence).filter(([name]) => name !== key));

  // 1. Held, before any proof: no review and no consent.
  const book = new OrderReconciler();
  const main = held(book, "order");
  const { requestId } = main;
  const beforeProof = {
    ...view(book, requestId), replaceable: book.get(requestId)?.replaceable ?? null,
    review: review(book, requestId, firstCost),
    consent: attempt(() => book.confirmFreshConsent(requestId, id("consent"))),
  };

  // 2. Evidence short of both proofs never releases. Each case gets its own held order.
  const short: Readonly<Record<string, (complete: Readonly<Record<string, unknown>>) => Readonly<Record<string, unknown>>>> = {
    // Proof one only: the height has passed, and nothing says whether the order executed.
    "height-passed-only": complete => ({
      synthetic: true, profile: "test", signature: complete.signature, commitment: "finalized", status: null,
      blockHeight: complete.blockHeight,
    }),
    // Proof two only: no execution seen, while the transaction can still land.
    "no-execution-only": complete => ({ ...complete, blockHeight: HEIGHT }),
    "not-finalized": complete => ({ ...complete, commitment: "confirmed" }),
    "status-found": complete => ({ ...complete, status: { slot: START_SLOT + 5, err: null, confirmationStatus: "finalized" } }),
    "debit-found": complete => ({ ...complete, matchingDebit: true }),
    "credit-found": complete => ({ ...complete, matchingCredit: true }),
    "debit-not-checked": complete => without(complete, "matchingDebit"),
    "credit-not-checked": complete => without(complete, "matchingCredit"),
    "history-starts-after-order": complete => ({ ...complete, historyFromSlot: START_SLOT + 1 }),
    // Nothing says where the account history starts, or which bank the evidence describes.
    "history-start-missing": complete => without(complete, "historyFromSlot"),
    "bank-before-order": complete => ({ ...complete, slot: START_SLOT - 1 }),
    "bank-slot-missing": complete => without(complete, "slot"),
    // Complete for an order never seen on chain, but this order was seen processed at a later slot
    // than the bank the evidence describes (see PROCESSED_AFTER_BANK below).
    "bank-before-processed-slot": complete => complete,
    "another-signature": complete => ({ ...complete, signature: id("another-signature") }),
    "another-payer": complete => ({ ...complete, payer: id("another-payer") }),
    "another-destination": complete => ({ ...complete, destination: id("another-destination") }),
    "not-labelled-synthetic": complete => without(complete, "synthetic"),
    "another-profile": complete => ({ ...complete, profile: "devnet" }),
    // A field left out is never read as acceptable. With the five cases above that leave out the
    // label, the bank slot, the history start, the debit check or the credit check, each of the twelve
    // fields of the complete evidence has a case in which it alone is absent.
    // The signature was never looked up, so nothing says it has no status.
    "status-not-looked-up": complete => without(complete, "status"),
    "signature-missing": complete => without(complete, "signature"),
    "commitment-missing": complete => without(complete, "commitment"),
    "profile-missing": complete => without(complete, "profile"),
    "payer-missing": complete => without(complete, "payer"),
    "destination-missing": complete => without(complete, "destination"),
    "height-missing": complete => without(complete, "blockHeight"),
  };
  // The complete evidence describes the bank at START_SLOT + 10.
  const PROCESSED_AFTER_BANK: Readonly<Record<string, number>> = { "bank-before-processed-slot": START_SLOT + 50 };
  const incomplete = Object.fromEntries(Object.entries(short).map(([name, evidence]) => {
    const own = new OrderReconciler();
    const candidate = held(own, name, PROCESSED_AFTER_BANK[name]);
    const release = attempt(() => own.reconcileAbsence(candidate.requestId, evidence(candidate.complete), clock));
    return [name, { release, ...view(own, candidate.requestId), review: review(own, candidate.requestId, firstCost) }];
  }));

  // 3. Both proofs release the order. The release alone is not consent, and the lost transaction
  //    cannot be signed, submitted or released again.
  const release = attempt(() => book.reconcileAbsence(requestId, main.complete, clock));
  const released = {
    release, ...view(book, requestId),
    consentWithoutReview: attempt(() => book.confirmFreshConsent(requestId, id("consent"))),
    signAgain: attempt(() => book.markSigned(requestId, id("second-signature"), clock)),
    submitAgain: attempt(() => book.markSubmitted(requestId, clock)),
    releaseAgain: attempt(() => book.reconcileAbsence(requestId, main.complete, clock)),
    reviewWithNegativeCost: review(book, requestId, -1n),
    reviewAlreadyExpired: attempt(() => book.requestFreshConsent(requestId, firstCost, clock)),
    retryConsentAfter: view(book, requestId).retryConsent,
  };

  // 4. A review shows the remaining quantity and the cost. Only the newest review of this order,
  //    unexpired, can be confirmed.
  const shown = (offer: ReturnType<Reconciler["requestFreshConsent"]>, forOrder: string) => ({
    forThisOrder: offer.requestId === forOrder, remainingQuantity: offer.remainingQuantity.toString(),
    currentCost: offer.currentCost.toString(), expiresInMs: offer.expiresAt - clock,
    synthetic: offer.synthetic, profile: offer.profile,
  });
  const first = book.requestFreshConsent(requestId, firstCost, clock + REVIEW_MS);
  const firstReview = shown(first, requestId);
  // A second released order in the same book, with a review that runs out sooner. It has its own payer
  // and destination: after the release, an order for this one's is quoted only as its replacement (6.).
  const other = held(book, "other-order", undefined, { ...terms, payer: id("other-payer"), destination: id("other-destination") });
  book.reconcileAbsence(other.requestId, other.complete, clock);
  const otherOffer = book.requestFreshConsent(other.requestId, firstCost, clock + 1_000);
  const refused = {
    unknownConsentId: attempt(() => book.confirmFreshConsent(requestId, id("consent"))),
    consentForAnotherOrder: attempt(() => book.confirmFreshConsent(requestId, otherOffer.consentId)),
    retryConsentAfter: view(book, requestId).retryConsent,
  };
  // A price refresh replaces the review: the earlier consent id is dead.
  const second = book.requestFreshConsent(requestId, currentCost, clock + REVIEW_MS);
  const refresh = {
    ...shown(second, requestId), newConsentId: second.consentId !== first.consentId,
    consentToEarlierReview: attempt(() => book.confirmFreshConsent(requestId, first.consentId)),
    retryConsentAfter: view(book, requestId).retryConsent,
  };
  // A refused price refresh ends the earlier review as well: the caller asked for a new price, so the
  // old one may no longer be confirmed. A separate released order in its own book, so no other case moves.
  // The earlier review is unexpired and for this order, so only the refresh attempt can make the
  // confirmation fail.
  const lone = new OrderReconciler();
  const stale = held(lone, "refused-refresh-order");
  const staleRelease = attempt(() => lone.reconcileAbsence(stale.requestId, stale.complete, clock));
  const staleOffer = lone.requestFreshConsent(stale.requestId, firstCost, clock + REVIEW_MS);
  const refusedRefresh = {
    release: staleRelease, earlierReview: shown(staleOffer, stale.requestId),
    refreshWithNegativeCost: review(lone, stale.requestId, -1n),
    consentToEarlierReview: attempt(() => lone.confirmFreshConsent(stale.requestId, staleOffer.consentId)),
    ...view(lone, stale.requestId),
  };
  // The other order's review runs out before it is confirmed.
  clock += 1_000;
  const expired = {
    consentAfterExpiry: attempt(() => book.confirmFreshConsent(other.requestId, otherOffer.consentId)),
    retryConsentAfter: view(book, other.requestId).retryConsent,
  };

  // 5. Fresh consent to the newest review is recorded once. It creates no order that could run.
  const ordersBefore = book.all().length;
  const consent = attempt(() => book.confirmFreshConsent(requestId, second.consentId));
  const receipt = book.get(requestId)?.consentReceipt;
  const consented = {
    consent, ...view(book, requestId),
    receipt: receipt === undefined ? null : {
      forNewestReview: receipt.consentId === second.consentId, currentCost: receipt.currentCost,
      expiresInMs: receipt.expiresAt - clock,
    },
    signatureUnchanged: book.get(requestId)?.signature === main.signature,
    newOrders: book.all().length - ordersBefore,
    consentAgain: attempt(() => book.confirmFreshConsent(requestId, second.consentId)),
    reviewAgain: review(book, requestId, currentCost),
    signAfterConsent: attempt(() => book.markSigned(requestId, id("retry-signature"), clock)),
    submitAfterConsent: attempt(() => book.markSubmitted(requestId, clock)),
  };

  // 6. The retry (owner decision 6 Dec 2026 #7; t253u of 16 Dec 2026). After the release, an order for
  //    the same payer and destination is quoted only as this order's replacement, under its consent, at
  //    the consented quantity and cost. A refused quote creates no order, so nothing is signed or handed
  //    to a wallet. Signing the replacement uses the consent; a later order is then a new order.
  const quote = (name: string, replaces?: { requestId: string; consentId: string; currentCost: bigint }) => attempt(() =>
    book.register({
      requestId: id(name), lastValidBlockHeight: HEIGHT + 500n, now: clock,
      recoveryTerms: { ...terms, startSlot: START_SLOT + 20 }, ...(replaces && { replaces }),
    }));
  const consentTerms = { requestId, consentId: second.consentId, currentCost };
  const retry = {
    withoutReplaces: quote("retry-without-consent"),
    atEarlierCost: quote("retry-at-earlier-cost", { ...consentTerms, currentCost: firstCost }),
    underEarlierReview: quote("retry-under-earlier-review", { ...consentTerms, consentId: first.consentId }),
    replacement: quote("replacement-order", consentTerms),
    secondReplacement: quote("second-replacement-order", consentTerms),
    otherOrderBeforeSigning: quote("order-beside-replacement"),
    signReplacement: attempt(() => book.markSigned(id("replacement-order"), id("replacement-signature"), clock)),
    secondReplacementAfterSigning: quote("late-replacement-order", consentTerms),
    newOrderAfterSigning: quote("new-order"),
  };

  // 7. An order that finalized evidence shows landed, or landed and reverted, is never released as
  //    absent and gets no review, whatever absence evidence is offered.
  const withOutcome = (name: string, err: unknown) => {
    const own = new OrderReconciler();
    const order = submitted(own, name);
    own.applyChainStatus(order.requestId, { slot: START_SLOT + 5, err, confirmationStatus: "finalized" }, HEIGHT, clock);
    const release = attempt(() => own.reconcileAbsence(order.requestId, order.complete, clock));
    return {
      release, ...view(own, order.requestId), review: review(own, order.requestId, firstCost),
      consent: attempt(() => own.confirmFreshConsent(order.requestId, id("consent"))),
    };
  };
  const outcomes = { landed: withOutcome("landed-order", null), failed: withOutcome("failed-order", "SYNTHETIC revert") };

  return {
    side: order.side, releasePath: "open", entryPoints, beforeProof, incomplete, released, firstReview,
    refused, refresh, refusedRefresh, expired, consented, retry, outcomes,
  };
}

/** Runs releaseHalf in a child process whose whole environment is the given profile, or nothing. */
function releaseHalfIn(profile: string | undefined, order: ReleaseOrder): unknown {
  const child = spawnSync(process.execPath, [
    "--input-type=module", "-e",
    "process.stdout.write(JSON.stringify(await (" + releaseHalf.toString() + ")(JSON.parse(process.argv[1]))))",
    JSON.stringify(order),
  ], {
    cwd: new URL("../../", import.meta.url), encoding: "utf8",
    env: profile === undefined ? {} : { BARK_FRONTIER_PROFILE: profile },
  });
  assert.equal(child.status, 0, child.stderr);
  return JSON.parse(child.stdout);
}

/** What the test profile must report for one order. */
function releaseExpected(order: ReleaseOrder) {
  const held = {
    state: "unknown-pending-reconciliation", note: "Outcome unknown. Don't retry.", terminal: false,
    absence: null, retryConsent: "none", inFlight: 1,
  };
  const released = {
    state: "reconciled-absent", note: "Finalized reconciliation found no execution.", terminal: true,
    absence: { slot: 510, blockHeight: "1001", historyFromSlot: 500 }, retryConsent: "none", inFlight: 0,
  };
  const review = { forThisOrder: true, remainingQuantity: order.remainingQuantity, expiresInMs: 60_000, synthetic: true, profile: "test" };
  return {
    side: order.side,
    releasePath: "open",
    entryPoints: {
      "register-with-recovery-terms": "accepted", "reconcile-absence": "order-rule",
      "request-fresh-consent": "order-rule", "confirm-fresh-consent": "order-rule",
    },
    beforeProof: { ...held, replaceable: false, review: "order-rule", consent: "order-rule" },
    incomplete: Object.fromEntries(INCOMPLETE_EVIDENCE.map(name => [name, { release: "order-rule", ...held, review: "order-rule" }])),
    released: {
      release: "accepted", ...released,
      consentWithoutReview: "order-rule", signAgain: "order-rule", submitAgain: "order-rule", releaseAgain: "order-rule",
      reviewWithNegativeCost: "order-rule", reviewAlreadyExpired: "order-rule", retryConsentAfter: "none",
    },
    firstReview: { ...review, currentCost: order.firstCost },
    refused: { unknownConsentId: "order-rule", consentForAnotherOrder: "order-rule", retryConsentAfter: "none" },
    refresh: {
      ...review, currentCost: order.currentCost, newConsentId: true,
      consentToEarlierReview: "order-rule", retryConsentAfter: "none",
    },
    refusedRefresh: {
      release: "accepted", earlierReview: { ...review, currentCost: order.firstCost },
      refreshWithNegativeCost: "order-rule", consentToEarlierReview: "order-rule", ...released,
    },
    expired: { consentAfterExpiry: "order-rule", retryConsentAfter: "none" },
    consented: {
      consent: "accepted", ...released, retryConsent: "recorded",
      receipt: { forNewestReview: true, currentCost: order.currentCost, expiresInMs: 59_000 },
      signatureUnchanged: true, newOrders: 0,
      consentAgain: "order-rule", reviewAgain: "order-rule", signAfterConsent: "order-rule", submitAfterConsent: "order-rule",
    },
    retry: {
      withoutReplaces: "consent-rule", atEarlierCost: "consent-rule", underEarlierReview: "consent-rule",
      replacement: "accepted", secondReplacement: "consent-rule", otherOrderBeforeSigning: "consent-rule",
      signReplacement: "accepted", secondReplacementAfterSigning: "consent-rule", newOrderAfterSigning: "accepted",
    },
    outcomes: {
      landed: { release: "order-rule", ...released, state: "landed", note: "confirmed at slot 505", absence: null, review: "order-rule", consent: "order-rule" },
      failed: { release: "order-rule", ...released, state: "failed", note: "landed and reverted", absence: null, review: "order-rule", consent: "order-rule" },
    },
  };
}
