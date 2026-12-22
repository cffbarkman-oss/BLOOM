import assert from "node:assert/strict";
import test from "node:test";
import { admissible, evaluate, evaluateRestore, type GuardView, type Path, type Proof } from "../src/guards.synthetic.js";
import type { Journal } from "../src/journal.synthetic.js";
import { check, classify, denomination, digest, type Witness } from "../src/model.synthetic.js";
import { parseUnits, scalar } from "../src/scalar.synthetic.js";
import { asset, evidence, fixture, funded, plan, proof, resource, Store, view } from "./fixture.synthetic.js";

test("denominations require a nonempty canonical tuple", () => {
  assert.deepEqual(denomination(asset), ["simulation", "Q", 0]);
  assert.deepEqual(denomination('["simulation","Q",255]'), ["simulation", "Q", 255]);
  for (const text of ["", '["","Q",0]', '["simulation","",0]', '["simulation","Q",256]', " " + asset]) {
    assert.throws(() => denomination(text), { message: "invalid asset binding" }, text);
  }
  for (const text of [" ", "\t\n"]) assert.throws(() => denomination(text), SyntaxError);
});

test("whitespace cannot identify a reviewed payer resource", () => {
  for (const parts of [[" ", "Q", 0], ["simulation", "\t", 0]]) {
    const request = { ...plan.request, resources: [{ resource: JSON.stringify(["payer", ...parts]), version: 0n }] };
    const full = plan.full.map(leg => ({ ...leg, asset: JSON.stringify(parts) }));
    assert.throws(() => classify({ ...plan, request, full, partial: undefined }, evidence),
      { message: "invalid payer resource" });
  }
});

test("a second asset cannot cover the reviewed payer debit", () => {
  const other = JSON.stringify(["simulation", "Q", 1]);
  const movements = [evidence.movements[0], { ...evidence.movements[1], asset: other }];
  assert.throws(() => classify({ ...plan, full: movements }, evidence), { message: "incomplete payer footprint" });

  // Both assets conserve independently. Only the reviewed denomination differs.
  const balances = [
    { ...evidence.balances[0], closing: 25n }, evidence.balances[1],
    { account: "payer", asset: other, opening: 5n, closing: 0n },
    { ...evidence.balances[2], asset: other },
  ];
  const result = classify(plan, { ...evidence, movements, balances });
  assert.equal(result.outcome, "mismatch");
  assert.deepEqual(result.differences, [{ index: "0", units: 0n }, { index: "1", units: null }]);
  assert.deepEqual(result.gross, [
    { resource, units: 95n },
    { resource: JSON.stringify(["payer", "simulation", "Q", 1]), units: 5n },
  ]);
});

test("scalar comparison isolates denominations above the safe integer range", () => {
  function reading(id: string, units: bigint, decimals: number) {
    return {
      status: "observed" as const,
      value: { units, asset: { kind: "chainAsset" as const, chain: "synthetic", assetId: "Q", decimals } },
      evidence: { id, source: "synthetic", observedAt: "2026-12-01T00:00:00Z" },
    };
  }
  const max = parseUnits("18446744073709551615");
  const input = { launchId: plan.project, stepId: plan.step, expected: reading("expected", max, 0) };
  const mixed = scalar({ ...input, observed: reading("actual", max, 1) });
  assert.equal(mixed.verdict, "mismatched");
  assert.deepEqual(mixed.difference, { status: "unknown" });
  const same = scalar({ ...input, observed: reading("actual", max - 1n, 0) });
  assert.equal(same.verdict, "mismatched");
  assert.equal(same.difference.status, "observed");
  assert.equal(same.difference.value, -1n);
  assert.throws(() => parseUnits("18446744073709551616"), { message: "invalid base units" });
});

test("proof digests bind value types and allocation order", () => {
  const { policy, ...rest } = proof;
  const expected = digest(proof);
  assert.equal(digest({ policy, ...rest }), expected);
  for (const allocations of [[40n, 60n], [61n, 39n], ["60", "40"]]) {
    const changed = { ...proof, policy: { ...policy, allocations } };
    assert.throws(() => check(digest(changed) === expected, "altered proof"), { message: "altered proof" });
  }
  assert.throws(() => digest({ ...proof, predecessor: undefined }), { message: "unsupported evidence value" });
});

const missingProof = { allowed: false, reason: "missing-bound-proof" };
const pending = { allowed: false, reason: "pending-obligation" };
const invalidStage = { allowed: false, reason: "invalid-predecessor" };
const missingPredicate = { allowed: false, reason: "missing-predicate" };
const nativeOnly = { allowed: false, reason: "native-evidence-required (F6/F7)" };
const reservation = {
  step: plan.step, reservation: plan.request.idempotencyKey, reserved: true, outcome: "unresolved" as const,
};
const matched = { ...reservation, reserved: false, outcome: "matched" as const };

test("draft refusals identify missing evidence and stale views", () => {
  assert.deepEqual(evaluate(view, "validateDraft", proof), { allowed: true, next: "validated" });
  assert.deepEqual(evaluate(view, "validateDraft"), missingProof);
  assert.deepEqual(evaluate(view, "validateDraft", { ...proof, guard: "beginFunding" }), missingProof);
  for (const change of [{ project: "other" }, { binding: "other" }, { predecessor: "old" }, { path: "direct-pool" }] as const) {
    assert.deepEqual(evaluate({ ...view, ...change }, "validateDraft", proof), missingProof);
  }
  assert.deepEqual(evaluate({ ...view, state: "validated" }, "validateDraft", proof), invalidStage);
  assert.deepEqual(evaluate(view, "validateDraft", { ...proof, mint: undefined }), missingPredicate);
  assert.deepEqual(evaluate({ ...view, attempts: [reservation] }, "validateDraft", proof), pending);
});

test("funding requires exactly one live matching reservation", () => {
  const packet: Proof = { ...proof, guard: "beginFunding" };
  const context: GuardView = { ...view, state: "validated", attempts: [reservation] };
  assert.deepEqual(evaluate(context, "beginFunding", packet), { allowed: true, next: "funding" });
  for (const attempts of [
    [{ ...reservation, reserved: false }], [matched], [reservation, { ...reservation, reservation: "other" }],
    [matched, { ...reservation, reservation: "retry" }],
  ]) {
    assert.deepEqual(evaluate({ ...context, attempts }, "beginFunding", packet),
      { allowed: false, reason: "funding-reservation-required" });
  }
  assert.deepEqual(evaluate(context, "beginFunding", { ...packet, funding: undefined }), missingPredicate);
});

test("publication distinguishes inconsistent receipts from unreconciled prerequisites", () => {
  const packet: Proof = { ...proof, guard: "observePublication" };
  const context: GuardView = { ...view, state: "funding", attempts: [matched, { ...matched, step: "publish-curve" }] };
  assert.deepEqual(evaluate(context, "observePublication", packet), { allowed: true, next: "published" });
  for (const patch of [{ source: 99n }, { spendable: 94n }, { spendable: null }]) {
    assert.deepEqual(evaluate(context, "observePublication", { ...packet, receipts: { ...proof.receipts!, ...patch } }),
      missingPredicate);
  }
  const prerequisite = { allowed: false, reason: "unreconciled-prerequisite" };
  assert.deepEqual(evaluate({ ...context, attempts: [matched] }, "observePublication", packet), prerequisite);
  assert.deepEqual(evaluate({ ...context, path: "direct-pool" }, "observePublication",
    { ...packet, path: "direct-pool" }), prerequisite);
});

test("failure evidence must describe the current stage and known balances", () => {
  const packet: Proof = { ...proof, guard: "recordFailure" };
  const context: GuardView = { ...view, state: "funding" };
  assert.deepEqual(evaluate(context, "recordFailure", packet), { allowed: true, next: "failed" });
  for (const patch of [{ stage: "validated" }, { spent: null }, { residual: -1n }, { ownership: "unknown" }] as const) {
    assert.deepEqual(evaluate(context, "recordFailure", { ...packet, snapshot: { ...proof.snapshot!, ...patch } }),
      missingPredicate);
  }
});

test("reconciliation needs an open attempt or explicit uncertainty", () => {
  const context: GuardView = { ...view, state: "funding", attempts: [matched] };
  const packet: Proof = { ...proof, guard: "requireReconciliation" };
  assert.deepEqual(evaluate(context, "requireReconciliation", packet), { allowed: false, reason: "no-obligation" });
  for (const uncertainty of ["missing-tail", "disputed-evidence"] as const) {
    assert.deepEqual(evaluate(context, "requireReconciliation", { ...packet, uncertainty }),
      { allowed: true, next: "awaiting-reconciliation" });
  }
});

test("step admission separates both curve routes from direct funding", () => {
  const direct = "create-direct-pool-and-deposit";
  for (const path of ["launchlab-cpmm", "dbc-damm-v2", "direct-pool"] as const) {
    assert.equal(admissible("validated", path, "initial-funding"), true);
    assert.equal(admissible("funding", path, "initial-funding"), false);
    assert.equal(admissible("funding", path, "funding-continuation"), true);
    assert.equal(admissible("funding", path, direct), path === "direct-pool");
    assert.equal(admissible("funding", path, "publish-curve"), path !== "direct-pool");
    for (const step of ["ordinary-buy", "ordinary-sell", "final-fill"]) {
      assert.equal(admissible("curve-trading", path, step), path !== "direct-pool");
      assert.equal(admissible("funding", path, step), false);
    }
    assert.equal(admissible("incomplete", path, "funding-continuation"), false);
    assert.equal(admissible("funding", path, "unknown-step"), false);
  }
  assert.equal(admissible("validated", "unknown-route" as Path, "initial-funding"), false);
});

const held: GuardView = { ...view, state: "awaiting-reconciliation", attempts: [matched] };
const restore: Proof = {
  ...proof, guard: "restore",
  recovery: { anchor: "funding", coverage: "complete", reviewed: true, obligationsClosed: true, authorityCurrent: true },
};
const restored = { allowed: true, next: "funding" };

test("restore binds both hold states to the last active stage", () => {
  for (const state of ["incomplete", "awaiting-reconciliation"] as const) {
    const context = { ...held, state };
    assert.deepEqual(evaluateRestore(context, "funding", "funding", restore, true), restored);
    for (const anchor of [undefined, "validated"] as const) {
      assert.deepEqual(evaluateRestore(context, anchor, "funding", restore, true), invalidStage);
    }
    assert.deepEqual(evaluateRestore(context, "migrating", "migrating", restore, true), nativeOnly);
  }
  assert.deepEqual(evaluateRestore(view, "funding", "funding", restore, true), invalidStage);
});

test("direct pools cannot restore a published curve", () => {
  for (const path of ["launchlab-cpmm", "dbc-damm-v2", "direct-pool"] as const) {
    const packet: Proof = { ...restore, path, recovery: { ...restore.recovery!, anchor: "published" } };
    assert.deepEqual(evaluateRestore({ ...held, path }, "published", "published", packet, true),
      path === "direct-pool" ? invalidStage : { allowed: true, next: "published" });
  }
});

test("restore rejects stale revisions and incomplete policy evidence", () => {
  const policy = proof.policy!;
  for (const packet of [
    undefined, { ...restore, guard: "validateDraft" as const }, { ...restore, predecessor: "old" },
    { ...restore, path: "direct-pool" as const }, { ...restore, binding: "other" }, { ...restore, project: "other" },
    { ...restore, policy: undefined }, { ...restore, recovery: undefined },
    ...[{ version: "" }, { timing: 0n }, { timing: -1n }, { config: "other" }].map(patch =>
      ({ ...restore, policy: { ...policy, ...patch } })),
  ]) {
    assert.deepEqual(evaluateRestore(held, "funding", "funding", packet, true), missingProof);
  }
});

test("restore requires independent authority and complete reviewed closure", () => {
  assert.deepEqual(evaluateRestore(held, "funding", "funding", restore, false), missingProof);
  for (const patch of [
    { anchor: "draft" }, { coverage: "partial" }, { reviewed: false }, { obligationsClosed: false }, { authorityCurrent: false },
  ] as const) {
    const packet = { ...restore, recovery: { ...restore.recovery!, ...patch } };
    assert.deepEqual(evaluateRestore(held, "funding", "funding", packet, true), missingProof);
  }
});

test("a closed local attempt cannot mask an open shared obligation", () => {
  for (const outcome of ["confirmed", "unresolved", "partial", "incident", "finalized-unreconciled", "mismatch",
    "matched", "proven-no-dispatch", "finalized-no-success"] as const) {
    const shared = { ...matched, step: "shared-resource", reservation: "other", outcome };
    const closed = ["matched", "proven-no-dispatch", "finalized-no-success"].includes(outcome);
    for (const attempts of [[shared, matched], [matched, shared]]) {
      assert.deepEqual(evaluateRestore({ ...held, attempts }, "funding", "funding", restore, true),
        closed ? restored : pending, outcome);
    }
  }
});

// The fixture store overwrites by reservation key. Count calls too.
class CountingStore extends Store {
  calls = 0;
  override reconcile(event: Parameters<Store["reconcile"]>[0]) {
    this.calls++;
    super.reconcile(event);
  }
}

async function heldJournal(witness: Witness = evidence, ...others: Witness[]) {
  const store = new CountingStore();
  const ctx = fixture([plan], [witness, ...others], store);
  await funded(ctx);
  assert.deepEqual(ctx.transition(plan, "requireReconciliation"), { allowed: true, next: "awaiting-reconciliation" });
  const bind = () => ctx.proofs.set("restore", { ...restore, predecessor: ctx.journal.revision() });
  bind();
  return { ctx, store, bind };
}

// The journal supplies conservation outcomes to evaluateRestore through its attempts.
test("a one-unit compartment imbalance blocks restoration after restart", async () => {
  for (const deltas of [[1n, 0n, 0n], [0n, 1n, 0n], [0n, 0n, 1n], [0n, 1n, -1n]]) {
    const balances = evidence.balances.map((b, i) => ({ ...b, closing: b.closing + deltas[i] }));
    const witness = { ...evidence, balances };
    assert.equal(classify(plan, witness).outcome, "mismatch", deltas.join(","));
    const { ctx, store, bind } = await heldJournal(witness);
    const result = ctx.journal.observe(plan.id, evidence.ref);
    assert.equal(result.outcome, "mismatch", deltas.join(","));
    assert.equal(result.gross, null);
    assert.deepEqual([...store.quarantines], [plan.request.idempotencyKey]);
    const head = ctx.journal.checkpoint();
    ctx.journal = ctx.journal.restart(head.entries);
    bind();
    assert.deepEqual(ctx.journal.status(plan.id), result);
    assert.equal(ctx.journal.restoreStage(plan.id, "funding", "restore"), false);
    assert.deepEqual(ctx.journal.checkpoint(), head);
    assert.equal(ctx.journal.receipt(plan.id), null);
    assert.equal(store.calls, 0);
  }
});

test("missing balances keep the obligation open without inventing a debit", async () => {
  const { ctx, store, bind } = await heldJournal({ ...evidence, balances: evidence.balances.slice(0, -1) });
  assert.equal(ctx.journal.observe(plan.id, evidence.ref).outcome, "finalized-unreconciled");
  bind();
  const head = ctx.journal.checkpoint();
  assert.equal(ctx.journal.restoreStage(plan.id, "funding", "restore"), false);
  assert.deepEqual(ctx.journal.checkpoint(), head);
  assert.equal(store.calls, 0);
});

test("balanced closure invalidates the earlier restore proof", async () => {
  const { ctx, bind } = await heldJournal();
  const journal = ctx.journal;
  assert.equal(journal.observe(plan.id, evidence.ref).outcome, "matched");
  const head = journal.checkpoint();
  assert.equal(journal.restoreStage(plan.id, "funding", "restore"), false);
  bind();
  ctx.authority.current = false;
  assert.equal(journal.restoreStage(plan.id, "funding", "restore"), false);
  assert.deepEqual(journal.checkpoint(), head);
  ctx.authority.current = true;
  assert.equal(journal.restoreStage(plan.id, "funding", "restore"), true);
  assert.equal(journal.state(plan.project), "funding");
  assert.equal(journal.restoreStage(plan.id, "funding", "restore"), false);
  assert.equal(journal.checkpoint().entries.length, head.entries.length + 1);
});

async function settledJournal() {
  const { ctx, store } = await heldJournal();
  const result = ctx.journal.observe(plan.id, evidence.ref);
  assert.equal(result.outcome, "matched");
  assert.deepEqual(store.posts.get(plan.request.idempotencyKey), [100n]);
  assert.equal(store.calls, 1);
  return { ctx, store, result, head: ctx.journal.checkpoint() };
}

test("identical replay preserves every balance and posts exactly once", async () => {
  const { ctx, store, result, head } = await settledJournal();
  const receipt = ctx.journal.receipt(plan.id);
  assert.ok(receipt);
  assert.deepEqual((await settledJournal()).head, head);
  for (let restart = 0; restart < 2; restart++) {
    const prior = ctx.journal;
    ctx.journal = prior.restart(head.entries);
    assert.throws(() => prior.observe(plan.id, evidence.ref), { message: "stale journal writer" });
    assert.deepEqual(ctx.journal.observe(plan.id, evidence.ref), result);
    assert.deepEqual(ctx.journal.receipt(plan.id), receipt);
    const replay = ctx.journal.checkpoint();
    assert.deepEqual(replay, head);
    const snapshots = replay.entries.flatMap(entry =>
      entry.phase === "observation" || entry.phase === "settling" ? [entry.witness.balances] : []);
    assert.deepEqual(snapshots, [evidence.balances, evidence.balances]);
    assert.deepEqual([...store.posts], [[plan.request.idempotencyKey, [100n]]]);
    assert.equal(store.calls, 1);
  }
});

test("conflicting finalized balances revoke the receipt without a second debit", async () => {
  // Both observations conserve the same flows but disagree about vault balances.
  const balances = evidence.balances.map(b => b.account === "vault"
    ? { ...b, opening: b.opening + 1n, closing: b.closing + 1n } : b);
  const conflict = { ...evidence, ref: "synthetic-conflict", balances };
  assert.equal(classify(plan, conflict).outcome, "matched");
  const { ctx, store, bind } = await heldJournal(evidence, conflict);
  assert.equal(ctx.journal.observe(plan.id, evidence.ref).outcome, "matched");
  assert.ok(ctx.journal.receipt(plan.id));
  const prior = ctx.journal.checkpoint();
  ctx.journal = ctx.journal.restart(prior.entries);
  assert.equal(ctx.journal.observe(plan.id, conflict.ref).outcome, "incident");
  const disputed = ctx.journal.checkpoint();
  assert.deepEqual(disputed.entries.slice(0, prior.entries.length), prior.entries);
  assert.deepEqual([...store.quarantines], [plan.request.idempotencyKey]);
  ctx.journal = ctx.journal.restart(disputed.entries);
  assert.equal(ctx.journal.observe(plan.id, evidence.ref).outcome, "incident");
  assert.equal(ctx.journal.receipt(plan.id), null);
  bind();
  assert.equal(ctx.journal.restoreStage(plan.id, "funding", "restore"), false);
  assert.deepEqual(ctx.journal.checkpoint(), disputed);
  assert.deepEqual([...store.posts], [[plan.request.idempotencyKey, [100n]]]);
  assert.equal(store.calls, 1);
});

type Entries = ReturnType<Journal["checkpoint"]>["entries"];

async function rejectReplay(tamper: (entries: Entries) => Entries) {
  const { ctx, store, head, result } = await settledJournal();
  const receipt = ctx.journal.receipt(plan.id);
  assert.ok(receipt);
  const changed = tamper(structuredClone(head.entries));
  assert.throws(() => ctx.journal.restart(changed), { message: "journal continuity failure" });
  assert.deepEqual(ctx.journal.checkpoint(), head);
  assert.deepEqual(ctx.journal.status(plan.id), result);
  assert.deepEqual(ctx.journal.receipt(plan.id), receipt);
  assert.deepEqual(ctx.journal.restart(head.entries).checkpoint(), head);
  assert.equal(store.calls, 1);
  assert.deepEqual([...store.posts], [[plan.request.idempotencyKey, [100n]]]);
}

test("reordered settlement and observation entries fail continuity", async () => {
  await rejectReplay(entries => {
    const settling = entries.at(-2)!;
    const observation = entries.at(-1)!;
    assert.equal(settling.phase, "settling");
    assert.equal(observation.phase, "observation");
    return [...entries.slice(0, -2), observation, settling];
  });
});

test("a duplicate observation with a conflicting balance cannot replace history", async () => {
  await rejectReplay(entries => {
    const last = entries.at(-1);
    assert.ok(last?.phase === "observation");
    const balances = last.witness.balances.map(b => ({ ...b, closing: b.closing + 1n }));
    return [...entries, { ...last, witness: { ...last.witness, balances } }];
  });
});

test("changing only a historical proof breaks journal continuity", async () => {
  await rejectReplay(entries => {
    const first = entries[0];
    assert.equal(first.phase, "transition");
    first.proof.predecessor = "forged";
    return entries;
  });
});
