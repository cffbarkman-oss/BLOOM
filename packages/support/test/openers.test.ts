import assert from "node:assert/strict";
import test from "node:test";
import { inMemoryCaseRepository, replayCase } from "../src/index.js";
import type { Case, CaseEntry, CaseRepository, ReferenceLink } from "../src/index.js";
import {
  openClaimCase, openOrderCase, openWalletAttemptCase, signatureEvidence, supportCaseIdFor,
} from "../src/openers.js";
import type {
  CaseLinks, CaseOpening, ClaimReceiptSource, ClaimRequestSource, OpenerContext, OrderSource, WalletAttemptSource,
} from "../src/openers.js";

// Real execution records prove the structural input types match the package that writes them.
// Loaded from the built package by URL: support declares no dependency on @bark/execution.
interface ExecutionRecord extends OrderSource { readonly lastValidBlockHeight: bigint }
interface Reconciler {
  register(input: { requestId: string; principal?: string; lastValidBlockHeight: bigint; now?: number }): ExecutionRecord;
  markHandedToWallet(requestId: string, now?: number): ExecutionRecord;
  markSigned(requestId: string, signature: string, now?: number): ExecutionRecord;
  markSubmitted(requestId: string, now?: number): ExecutionRecord;
  markRejected(requestId: string, reason: unknown, now?: number): ExecutionRecord;
  applyChainStatus(requestId: string, status: { slot: number; err: unknown; confirmationStatus: "finalized" },
    height: bigint, now?: number): ExecutionRecord;
  expireStale(height: bigint, now?: number): ExecutionRecord[];
  get(requestId: string): ExecutionRecord | null;
}
const execution = await import(new URL("../../../execution/dist/src/order-state.js", import.meta.url).href) as {
  OrderReconciler: new () => Reconciler;
};
const executionRecord = await import(new URL("../../../execution/dist/src/order-record.js", import.meta.url).href) as {
  WALLET_HANDOFF_NOTE: string;
};
const settlement = await import(new URL("../../../execution/dist/src/settlement.js", import.meta.url).href) as {
  reconcileSwap(intent: { inputMint: string; outputMint: string; inAmount: bigint; minOut: bigint },
    observed: { inputDelta: bigint; outputDelta: bigint }): { status: string };
};

const AT = "2026-12-17T10:00:00.000Z";
const LATER = "2026-12-17T11:00:00.000Z";
// A synthetic 88-character base58 transaction signature, built so no literal of that shape is in the file.
const SIGNATURE = "5".repeat(44) + "K".repeat(44);
const links: CaseLinks = {
  accountId: "account-1", reconciliationId: "recon-1", quoteId: "quote-1", consentId: "consent-1", receiptId: "receipt-1",
};
const claimLinks = { accountId: "account-1", reconciliationId: "recon-claim-1" };
const clock = () => AT;

function context(repository: CaseRepository = inMemoryCaseRepository(clock)): OpenerContext {
  return { repository, at: AT, synthetic: true };
}

function order(state: string, steps: readonly (string | [string, string])[], signature: string | null = SIGNATURE): OrderSource {
  return {
    requestId: "req-1",
    state,
    signature,
    history: steps.map((step, at) => typeof step === "string" ? { state: step, at } : { state: step[0], at, note: step[1] }),
  };
}
const HANDOFF: [string, string] = ["quoted", "handed to a wallet; awaiting its answer"];

function opened(result: CaseOpening): Extract<CaseOpening, { outcome: "opened" }> {
  assert.equal(result.outcome, "opened", JSON.stringify(result, (_k, v) => typeof v === "bigint" ? String(v) : v));
  return result as Extract<CaseOpening, { outcome: "opened" }>;
}

function opening(repository: CaseRepository, record: Case): Extract<CaseEntry, { type: "opened" }> {
  const [first, ...rest] = repository.history(record.id);
  assert.equal(rest.length, 0, "an opener appends exactly one entry");
  assert.equal(first.type, "opened");
  return first as Extract<CaseEntry, { type: "opened" }>;
}

function deepFreeze<T>(value: T): T {
  if (value && typeof value === "object") {
    for (const key of Reflect.ownKeys(value)) deepFreeze((value as Record<PropertyKey, unknown>)[key]);
    Object.freeze(value);
  }
  return value;
}

/** Records a matched reconciliation, then tries to resolve: a money case must still refuse. */
function assertUnresolvable(repository: CaseRepository, record: Case): void {
  const reconciliation = record.references.find(link => link.kind === "reconciliation");
  assert.ok(reconciliation, "every opened case links a reconciliation");
  const base = { synthetic: true, caseId: record.id, actorId: "agent-1", role: "support-agent", at: LATER } as const;
  repository.append({ ...base, id: record.id + ":recon", type: "reconciliation-recorded",
    observation: { reconciliationId: reconciliation.id, state: "observed", verdict: "matched" } }, 1);
  assert.throws(() => repository.append({ ...base, id: record.id + ":resolve", type: "status-changed", status: "resolved",
    resolution: { summary: "Closed.", evidence: [{ reference: reconciliation, state: "observed" }] } }, 2),
  /unresolved: frontier-pending/);
  assert.equal(repository.get(record.id)?.status, "open");
}

test("O-1 opens one money-related trading case for an order held with an unknown outcome", () => {
  const repository = inMemoryCaseRepository(clock);
  const result = opened(openOrderCase(context(repository),
    { order: order("unknown-pending-reconciliation", ["quoted", "signed", "submitted", "unknown-pending-reconciliation"]), links }));
  assert.equal(result.rule, "O-1");
  const entry = opening(repository, result.case);
  assert.equal(entry.caseId, supportCaseIdFor("order", "req-1"));
  assert.equal(entry.id, entry.caseId + ":opened");
  assert.equal(entry.actorId, "account-1");
  assert.equal(entry.role, "requester");
  assert.equal(entry.at, AT);
  assert.equal(entry.synthetic, true);
  assert.equal(entry.category, "trading");
  assert.equal(entry.financialImpact, "money-related");
  assert.equal(entry.summary, "O-1: Outcome unknown. Don't retry.");
  assert.deepEqual(entry.references, [
    { kind: "quote", id: "quote-1" }, { kind: "consent", id: "consent-1" }, { kind: "receipt", id: "receipt-1" },
    { kind: "reconciliation", id: "recon-1" }, { kind: "account", id: "account-1" }, signatureEvidence(SIGNATURE),
  ]);
  assert.deepEqual(result.case, replayCase(repository.history(result.case.id)));
  assertUnresolvable(repository, result.case);
});

test("the signature is linked as an exact digest evidence reference, never as the raw key-shaped string", () => {
  const repository = inMemoryCaseRepository(clock);
  const result = opened(openOrderCase(context(repository),
    { order: order("unknown-pending-reconciliation", ["quoted", "signed", "unknown-pending-reconciliation"]), links }));
  const evidence = result.case.references.filter(link => link.kind === "evidence");
  assert.equal(evidence.length, 1);
  assert.match(evidence[0].id, /^signature-sha256:[0-9a-f]{16}(?:-[0-9a-f]{16}){3}$/);
  assert.notDeepEqual(signatureEvidence(SIGNATURE), signatureEvidence(SIGNATURE.slice(0, -1) + "L"));
  assert.equal(JSON.stringify(repository.history(result.case.id)).includes(SIGNATURE), false);
  assert.equal(JSON.stringify(repository.history(result.case.id)).includes("req-1"), false);
});

test("O-1 without a signature, quote or consent names each unknown reference rather than dropping it silently", () => {
  const repository = inMemoryCaseRepository(clock);
  const result = opened(openOrderCase(context(repository), {
    order: order("unknown-pending-reconciliation", ["quoted", "signed", "unknown-pending-reconciliation"], null),
    links: { accountId: "account-1", reconciliationId: "recon-1" },
  }));
  assert.equal(result.rule, "O-1");
  assert.equal(result.case.summary, "O-1: Outcome unknown. Don't retry. Not linked (unknown): quote, consent, signature.");
  assert.deepEqual(result.case.references, [{ kind: "reconciliation", id: "recon-1" }, { kind: "account", id: "account-1" }]);
  assertUnresolvable(repository, result.case);
});

test("O-1b opens for a real execution order handed to a wallet that never answered", () => {
  assert.equal(executionRecord.WALLET_HANDOFF_NOTE, HANDOFF[1], "the opener's hand-off note matches execution");
  const reconciler = new execution.OrderReconciler();
  reconciler.register({ requestId: "req-1", principal: "key-1", lastValidBlockHeight: 100n, now: 1 });
  const handed = reconciler.markHandedToWallet("req-1", 2);
  const repository = inMemoryCaseRepository(clock);
  assert.deepEqual(openOrderCase(context(repository), { order: handed, links }),
    { outcome: "none", reason: "wallet attempt still in progress" });
  reconciler.expireStale(101n, 3);
  const held = reconciler.get("req-1")!;
  assert.equal(held.state, "unknown-pending-reconciliation");
  const result = opened(openOrderCase(context(repository), { order: held, links }));
  assert.equal(result.rule, "O-1b");
  assert.equal(result.case.category, "trading");
  assert.equal(result.case.financialImpact, "money-related");
  assert.equal(result.case.summary, "O-1b: handed to a wallet, no completed send; order shows " +
    "unknown-pending-reconciliation. Don't retry. Not linked (unknown): signature.");
  assertUnresolvable(repository, result.case);
});

test("O-1b opens for an order expired after a hand-off, and for every other end without a send", () => {
  for (const [state, steps, signature] of [
    ["expired", ["quoted", HANDOFF, "expired"], null],
    ["rejected", ["quoted", HANDOFF, "rejected"], null],
    ["unknown-pending-reconciliation", ["quoted", HANDOFF, "signed", "unknown-pending-reconciliation"], SIGNATURE],
    ["landed", ["quoted", HANDOFF, "signed", "landed"], SIGNATURE],
    ["failed", ["quoted", HANDOFF, HANDOFF, "signed", "failed"], SIGNATURE],
    ["reconciled-absent", ["quoted", HANDOFF, "signed", "unknown-pending-reconciliation", "rejected", "reconciled-absent"], SIGNATURE],
  ] as const) {
    const repository = inMemoryCaseRepository(clock);
    const result = opened(openOrderCase(context(repository),
      { order: order(state, steps, signature), settlement: { status: "filled" }, links }));
    assert.equal(result.rule, "O-1b", state);
    assert.ok(result.case.summary.startsWith("O-1b: handed to a wallet, no completed send; order shows " + state + "."));
    assert.equal(result.case.references.some(link => link.kind === "evidence"), signature !== null);
    assertUnresolvable(repository, result.case);
  }
});

test("a real wallet decline after a hand-off still opens O-1b; a send after the hand-off does not", () => {
  const reconciler = new execution.OrderReconciler();
  reconciler.register({ requestId: "req-1", principal: "key-1", lastValidBlockHeight: 100n, now: 1 });
  reconciler.markHandedToWallet("req-1", 2);
  const declined = reconciler.markRejected("req-1", "user declined", 3);
  assert.equal(opened(openOrderCase(context(), { order: declined, links })).rule, "O-1b");

  const sent = new execution.OrderReconciler();
  sent.register({ requestId: "req-2", principal: "key-1", lastValidBlockHeight: 100n, now: 1 });
  sent.markHandedToWallet("req-2", 2);
  assert.equal(openOrderCase(context(), { order: sent.markSigned("req-2", SIGNATURE, 3), links }).outcome, "none");
  sent.markSubmitted("req-2", 4);
  const landed = sent.applyChainStatus("req-2", { slot: 9, err: null, confirmationStatus: "finalized" }, 50n, 5);
  assert.equal(landed.state, "landed");
  assert.deepEqual(openOrderCase(context(), { order: landed, settlement: { status: "filled" }, links }),
    { outcome: "none", reason: "landed and filled" });
  const short = settlement.reconcileSwap({ inputMint: "in", outputMint: "out", inAmount: 100n, minOut: 50n },
    { inputDelta: -100n, outputDelta: 49n });
  assert.equal(short.status, "shortfall");
  const result = opened(openOrderCase(context(), { order: landed, settlement: short, links }));
  assert.equal(result.rule, "O-2");
});

test("with no hand-off recorded, an expired or rejected order opens no case (B1)", () => {
  for (const [state, steps] of [["expired", ["quoted", "expired"]], ["rejected", ["quoted", "rejected"]]] as const) {
    const repository = inMemoryCaseRepository(clock);
    assert.deepEqual(openOrderCase(context(repository), { order: order(state, steps, null), links }),
      { outcome: "none", reason: "order " + state + " opens no case" });
    assert.deepEqual(repository.all(), []);
  }
  for (const state of ["quoted", "signed", "submitted", "pending", "failed", "reconciled-absent"]) {
    assert.equal(openOrderCase(context(), { order: order(state, ["quoted", state]), links }).outcome, "none", state);
  }
});

test("O-2 opens for every landed settlement other than filled, and refuses a missing or unknown one", () => {
  for (const status of ["shortfall", "partial", "empty", "excess-input", "anomaly"]) {
    const repository = inMemoryCaseRepository(clock);
    const result = opened(openOrderCase(context(repository),
      { order: order("landed", ["quoted", "signed", "submitted", "landed"]), settlement: { status }, links }));
    assert.equal(result.rule, "O-2");
    assert.equal(result.case.summary, "O-2: landed with settlement " + status + ".");
    assert.equal(result.case.category, "trading");
    assertUnresolvable(repository, result.case);
  }
  const noReceipt = opened(openOrderCase(context(), { order: order("landed", ["quoted", "signed", "landed"]),
    settlement: { status: "shortfall" }, links: { ...links, receiptId: undefined } }));
  assert.equal(noReceipt.case.summary, "O-2: landed with settlement shortfall. Not linked (unknown): receipt.");
  const repository = inMemoryCaseRepository(clock);
  assert.throws(() => openOrderCase(context(repository), { order: order("landed", ["quoted", "signed", "landed"]), links }),
    /a landed order needs its settlement/);
  assert.throws(() => openOrderCase(context(repository),
    { order: order("landed", ["quoted", "signed", "landed"]), settlement: { status: "overfilled" }, links }), /settlement status/);
  assert.deepEqual(repository.all(), []);
});

test("O-1b opens for a wallet gate attempt that committed a hand-off and did not complete its send", () => {
  for (const committedStage of ["handoff", "verified", "simulation", "dispatch"] as const) {
    const repository = inMemoryCaseRepository(clock);
    const result = opened(openWalletAttemptCase(context(repository),
      { attempt: { attempt: "attempt-1", committedStage, dispatchCompleted: false }, links }));
    assert.equal(result.rule, "O-1b");
    assert.equal(result.case.id, supportCaseIdFor("wallet-attempt", "attempt-1"));
    assert.equal(result.case.summary, "O-1b: handed to a wallet, no completed send; last stage " + committedStage +
      ". Don't retry. Not linked (unknown): signature.");
    assertUnresolvable(repository, result.case);
  }
  assert.deepEqual(openWalletAttemptCase(context(),
    { attempt: { attempt: "attempt-1", committedStage: null, dispatchCompleted: false }, links }),
  { outcome: "none", reason: "no hand-off recorded" });
  assert.deepEqual(openWalletAttemptCase(context(),
    { attempt: { attempt: "attempt-1", committedStage: "dispatch", dispatchCompleted: true }, links }),
  { outcome: "none", reason: "send completed" });
});

test("a wallet attempt that claims a send it could not have made, or has no clear outcome, is refused", () => {
  const repository = inMemoryCaseRepository(clock);
  for (const attempt of [
    { attempt: "attempt-1", committedStage: "simulation", dispatchCompleted: true },
    { attempt: "attempt-1", committedStage: null, dispatchCompleted: true },
    { attempt: "attempt-1", committedStage: "dispatch", dispatchCompleted: "yes" },
    { attempt: "attempt-1", committedStage: "dispatch" },
    { attempt: "attempt-1", committedStage: "signed", dispatchCompleted: false },
    { attempt: "", committedStage: "handoff", dispatchCompleted: false },
  ]) {
    assert.throws(() => openWalletAttemptCase(context(repository),
      { attempt: attempt as unknown as WalletAttemptSource, links }), /Case opener refused/, JSON.stringify(attempt));
  }
  assert.deepEqual(repository.all(), []);
});

const request: ClaimRequestSource = { id: "claim-1", beneficiaryId: "beneficiary-1", idempotencyKey: "claim-key-1" };
const receipt: ClaimReceiptSource = {
  id: "claim-receipt-1", claimRequestId: "claim-1", beneficiaryId: "beneficiary-1", idempotencyKey: "claim-key-1",
};

test("O-5 opens a claims case for a claim request that has no receipt", () => {
  const repository = inMemoryCaseRepository(clock);
  const other = { ...receipt, id: "claim-receipt-2", claimRequestId: "claim-2" };
  const result = opened(openClaimCase(context(repository), { request, receipts: [other], links: claimLinks }));
  assert.equal(result.rule, "O-5");
  const entry = opening(repository, result.case);
  assert.equal(entry.caseId, supportCaseIdFor("claim-request", "claim-1"));
  assert.equal(entry.category, "claims");
  assert.equal(entry.financialImpact, "money-related");
  assert.equal(entry.actorId, "account-1");
  assert.equal(entry.summary, "O-5: claim request with no receipt.");
  assert.deepEqual(entry.references, [
    { kind: "claim", id: "claim-1" }, { kind: "reconciliation", id: "recon-claim-1" }, { kind: "account", id: "account-1" },
  ]);
  assertUnresolvable(repository, result.case);
});

test("O-5: a matching receipt opens nothing; a receipt that disagrees with the request is linked, not trusted", () => {
  assert.deepEqual(openClaimCase(context(), { request, receipts: [receipt], links: claimLinks }),
    { outcome: "none", reason: "claim receipt recorded" });
  for (const conflict of [{ beneficiaryId: "beneficiary-2" }, { idempotencyKey: "claim-key-2" }]) {
    const repository = inMemoryCaseRepository(clock);
    const wrong = { ...receipt, ...conflict };
    const result = opened(openClaimCase(context(repository), { request, receipts: [wrong, wrong], links: claimLinks }));
    assert.equal(result.case.summary, "O-5: claim receipts disagree with the request.");
    assert.deepEqual(result.case.references, [
      { kind: "claim", id: "claim-1" }, { kind: "receipt", id: "claim-receipt-1" },
      { kind: "reconciliation", id: "recon-claim-1" }, { kind: "account", id: "account-1" },
    ]);
    assertUnresolvable(repository, result.case);
  }
  // One matching receipt is enough, even next to a disagreeing one.
  assert.equal(openClaimCase(context(), { request,
    receipts: [{ ...receipt, id: "claim-receipt-0", beneficiaryId: "beneficiary-2" }, receipt], links: claimLinks }).outcome, "none");
  const repository = inMemoryCaseRepository(clock);
  for (const receipts of [undefined, [null], [{ ...receipt, idempotencyKey: " " }]]) {
    assert.throws(() => openClaimCase(context(repository),
      { request, receipts: receipts as unknown as ClaimReceiptSource[], links: claimLinks }), /Case opener refused/);
  }
  assert.deepEqual(repository.all(), []);
});

test("re-opening the same source returns the same case and appends nothing, whatever the source shows now", () => {
  const repository = inMemoryCaseRepository(clock);
  const held = order("unknown-pending-reconciliation", ["quoted", "signed", "submitted", "unknown-pending-reconciliation"]);
  const first = opened(openOrderCase(context(repository), { order: held, links }));
  const history = repository.history(first.case.id);
  const again = openOrderCase({ repository, at: LATER, synthetic: true }, { order: held, links: { ...links, quoteId: "quote-2" } });
  assert.deepEqual(again, { outcome: "existing", case: first.case });
  // The order later landed and filled: still the same case, which stays open.
  const landed = order("landed", ["quoted", "signed", "submitted", "unknown-pending-reconciliation", "landed"]);
  assert.deepEqual(openOrderCase(context(repository), { order: landed, settlement: { status: "filled" }, links }),
    { outcome: "existing", case: first.case });
  assert.deepEqual(repository.history(first.case.id), history);
  assert.equal(repository.all().length, 1);

  const attempt = { attempt: "attempt-1", committedStage: "handoff", dispatchCompleted: false } as const;
  const opening1 = opened(openWalletAttemptCase(context(repository), { attempt, links }));
  assert.deepEqual(openWalletAttemptCase(context(repository), { attempt, links }), { outcome: "existing", case: opening1.case });
  const claim = opened(openClaimCase(context(repository), { request, receipts: [], links: claimLinks }));
  // A receipt that turns up later does not close or hide the case.
  assert.deepEqual(openClaimCase(context(repository), { request, receipts: [receipt], links: claimLinks }),
    { outcome: "existing", case: claim.case });
  assert.equal(repository.all().length, 3);
});

test("each source kind and ID gets its own case, and one ID in two kinds never shares a case", () => {
  const ids = [supportCaseIdFor("order", "x"), supportCaseIdFor("wallet-attempt", "x"),
    supportCaseIdFor("claim-request", "x"), supportCaseIdFor("order", "y"), supportCaseIdFor("order", "x ")];
  assert.equal(new Set(ids).size, ids.length);
  for (const id of ids) assert.match(id, /^case:[a-z-]+:[0-9a-f]{16}(?:-[0-9a-f]{16}){3}$/);
  assert.equal(supportCaseIdFor("order", "x"), supportCaseIdFor("order", "x"));
  assert.throws(() => supportCaseIdFor("order", ""), /source id/);
});

test("a concurrent opener that wins the race is returned as the existing case", () => {
  const inner = inMemoryCaseRepository(clock);
  const held = order("unknown-pending-reconciliation", ["quoted", "signed", "unknown-pending-reconciliation"]);
  const winner = opened(openOrderCase(context(inner), { order: held, links }));
  let lookups = 0;
  // The first lookup misses the case the other writer just appended, as a lagging read would.
  const lagging: CaseRepository = {
    append: (entry, version) => inner.append(entry, version),
    get: caseId => (lookups++ === 0 ? undefined : inner.get(caseId)),
    history: caseId => inner.history(caseId),
    all: () => inner.all(),
  };
  assert.deepEqual(openOrderCase(context(lagging), { order: held, links }), { outcome: "existing", case: winner.case });
  assert.equal(lookups, 2);
  assert.equal(inner.history(winner.case.id).length, 1);
});

test("a case under the derived ID that belongs to another source is refused and never returned", () => {
  const repository = inMemoryCaseRepository(clock);
  const caseId = supportCaseIdFor("order", "req-1");
  const foreign: ReferenceLink[] = [{ kind: "account", id: "account-9" }];
  repository.append({ synthetic: true, id: "foreign-open", caseId, actorId: "account-9", role: "requester", at: AT,
    type: "opened", category: "account", subjectId: "account-9", summary: "Other.", financialImpact: "unknown",
    references: foreign }, 0);
  assert.throws(() => openOrderCase(context(repository),
    { order: order("unknown-pending-reconciliation", ["quoted", "signed", "unknown-pending-reconciliation"]), links }),
  /case ID belongs to another source/);
  assert.equal(repository.history(caseId).length, 1);
});

test("openers never write to their source records", () => {
  const held = deepFreeze(order("unknown-pending-reconciliation", ["quoted", HANDOFF, "signed", "unknown-pending-reconciliation"]));
  const landed = deepFreeze(order("landed", ["quoted", "signed", "submitted", "landed"]));
  const report = deepFreeze({ status: "partial", received: 5n, minimum: 4n });
  const attempt = deepFreeze({ attempt: "attempt-1", committedStage: "verified", dispatchCompleted: false } as const);
  const claim = deepFreeze({ ...request, amount: 10n, projectId: "project-1" });
  const receipts = deepFreeze([{ ...receipt, beneficiaryId: "beneficiary-2", amount: 10n }]);
  const frozenLinks = deepFreeze({ ...links });
  const before = structuredClone({ held, landed, report, attempt, claim, receipts, frozenLinks });
  const repository = inMemoryCaseRepository(clock);
  const results = [
    openOrderCase(context(repository), { order: held, links: frozenLinks }),
    openOrderCase(context(repository), { order: landed, settlement: report, links: frozenLinks }),
    openWalletAttemptCase(context(repository), { attempt, links: frozenLinks }),
    openClaimCase(context(repository), { request: claim, receipts, links: claimLinks }),
  ];
  assert.deepEqual(results.map(result => result.outcome), ["opened", "existing", "opened", "opened"]);
  assert.deepEqual({ held, landed, report, attempt, claim, receipts, frozenLinks }, before);
  // The returned case is a copy, so editing it changes neither the journal nor the source record.
  const copy = results[0] as unknown as { case: { references: ReferenceLink[] } };
  copy.case.references.push({ kind: "account", id: "account-2" });
  assert.equal(repository.get(supportCaseIdFor("order", "req-1"))?.references.length, 6);
});

test("malformed sources, links and contexts are refused and nothing is appended", () => {
  const repository = inMemoryCaseRepository(clock);
  const held = order("unknown-pending-reconciliation", ["quoted", "signed", "unknown-pending-reconciliation"]);
  const bad: [string, () => unknown][] = [
    ["unknown state", () => openOrderCase(context(repository), { order: { ...held, state: "settled" }, links })],
    ["history ends elsewhere", () => openOrderCase(context(repository), { order: { ...held, state: "expired" }, links })],
    ["empty history", () => openOrderCase(context(repository), { order: { ...held, history: [] }, links })],
    ["unknown history state", () => openOrderCase(context(repository),
      { order: { ...held, history: [{ state: "teleported" }, { state: "unknown-pending-reconciliation" }] }, links })],
    ["non-text note", () => openOrderCase(context(repository),
      { order: { ...held, history: [{ state: "quoted", note: 7 as unknown as string }, { state: "unknown-pending-reconciliation" }] }, links })],
    ["blank request ID", () => openOrderCase(context(repository), { order: { ...held, requestId: " " }, links })],
    ["empty signature", () => openOrderCase(context(repository), { order: { ...held, signature: "" }, links })],
    ["no account", () => openOrderCase(context(repository), { order: held, links: { ...links, accountId: "" } })],
    ["no reconciliation", () => openOrderCase(context(repository),
      { order: held, links: { accountId: "account-1" } as unknown as CaseLinks })],
    ["blank quote", () => openOrderCase(context(repository), { order: held, links: { ...links, quoteId: " " } })],
    ["no order", () => openOrderCase(context(repository), { links } as unknown as Parameters<typeof openOrderCase>[1])],
    ["unlabelled synthetic flag", () => openOrderCase({ repository, at: AT, synthetic: false as unknown as true },
      { order: held, links })],
  ];
  for (const [label, call] of bad) assert.throws(call, /Case opener refused/, label);
  // The journal's own checks still apply: the append refuses a bad time or a key-shaped ID.
  assert.throws(() => openOrderCase({ repository, at: "yesterday" }, { order: held, links }), /Invalid support record/);
  assert.throws(() => openOrderCase(context(repository), { order: held, links: { ...links, accountId: SIGNATURE } }),
    /never provide credentials/);
  assert.deepEqual(repository.all(), []);
});
