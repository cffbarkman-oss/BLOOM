import { openAlertJournal } from "../src/alerts.synthetic.js";
import type { Intent, Witness } from "../src/model.synthetic.js";
import type { Proof } from "../src/guards.synthetic.js";
import assert from "node:assert/strict";
import { it } from "node:test";
import { asset, evidence, plan, proof, Store } from "./fixture.synthetic.js";

async function exposed(intent: Intent, observations: Witness[]) {
  let packet: Proof | undefined;
  const ctx = openAlertJournal({ plans: [intent], observations }, new Store(), () => true, () => packet);
  for (const guard of ["validateDraft", "beginFunding"] as const) {
    packet = { ...proof, guard, predecessor: ctx.journal.revision() };
    assert.equal(ctx.journal.transition(intent.id, guard, "verified").allowed, true);
    if (guard === "validateDraft") assert.equal(await ctx.journal.reserve(intent.id), true);
  }
  ctx.journal.expose(intent.id, "sign");
  return ctx;
}

it("only a finalized owner transaction projects a private replay-stable alert", async t => {
  const confirmed = { ...evidence, commitment: "confirmed" as const, ref: "progress" };
  const ctx = await exposed(plan, [confirmed, evidence]);
  ctx.journal.observe(plan.id, confirmed.ref);
  assert.equal(ctx.transactionFinalizedAlert(plan.id), null);
  ctx.journal.observe(plan.id, evidence.ref);
  const event = ctx.transactionFinalizedAlert(plan.id);
  assert.ok(event);
  assert.match(event.eventId, /^[a-f0-9]{64}$/);
  assert.deepEqual(event, { synthetic: true, profile: "test", type: "transaction-finalized", outcome: "succeeded",
    recipient: plan.request.account, eventId: event.eventId });
  ctx.restart(ctx.journal.checkpoint().entries);
  assert.deepEqual(ctx.transactionFinalizedAlert(plan.id), event);
  assert.equal(ctx.transactionFinalizedAlert("followed-wallet"), null);

  // rev12-w-011: a finalized alert always names its reconciled outcome, so a failed,
  // partial or unreconciled transaction never reads the same as a successful one.
  await t.test("a failed, partial or unknown finalized outcome is named, never read as success", async () => {
    const fee = [{ index: "0", from: "payer", to: "fees", asset, amount: 1n }];
    const failedPlan = { ...plan, failureFee: fee };
    const rolledBack = { ...evidence, ref: "rolled-back", execution: "rolled-back" as const, movements: fee,
      balances: [{ account: "payer", asset, opening: 120n, closing: 119n }, { account: "fees", asset, opening: 0n, closing: 1n }] };
    const partial = { ...evidence, ref: "partial", branch: "partial" as const, preLiquidity: 80n, movements: plan.partial!,
      balances: [{ account: "payer", asset, opening: 120n, closing: 60n }, { account: "vault", asset, opening: 8n, closing: 68n }] };
    const unreconciled = { ...evidence, ref: "execution-unknown", execution: "unknown" as const };
    const cases = [
      [failedPlan, rolledBack, "finalized-no-success", "failed"],
      [plan, partial, "partial", "partial"],
      [plan, unreconciled, "finalized-unreconciled", "unknown"],
    ] as const;
    const ids = new Set([event.eventId]);
    for (const [intent, witness, reconciled, outcome] of cases) {
      const run = await exposed(intent, [witness]);
      assert.equal(run.journal.observe(intent.id, witness.ref).outcome, reconciled);
      const alert = run.transactionFinalizedAlert(intent.id);
      assert.ok(alert, outcome);
      assert.deepEqual(alert, { synthetic: true, profile: "test", type: "transaction-finalized", outcome,
        recipient: intent.request.account, eventId: alert.eventId });
      assert.notEqual(alert.outcome, "succeeded");
      ids.add(alert.eventId);
      run.restart(run.journal.checkpoint().entries);
      assert.deepEqual(run.transactionFinalizedAlert(intent.id), alert);
    }
    // The same transaction with another outcome is another event, so deduplication on
    // the event ID can never hide the outcome change.
    assert.equal(ids.size, cases.length + 1);
  });

  await t.test("an unknown outcome reconciled later yields a new succeeded event; disputes yield none", async () => {
    const unreconciled = { ...evidence, ref: "execution-unknown", execution: "unknown" as const };
    const run = await exposed(plan, [unreconciled, evidence]);
    run.journal.observe(plan.id, unreconciled.ref);
    const unknown = run.transactionFinalizedAlert(plan.id);
    assert.ok(unknown);
    assert.equal(unknown.outcome, "unknown");
    assert.equal(run.journal.observe(plan.id, evidence.ref).outcome, "matched");
    const settled = run.transactionFinalizedAlert(plan.id);
    assert.ok(settled);
    assert.equal(settled.outcome, "succeeded");
    assert.equal(settled.eventId, event.eventId);
    assert.notEqual(settled.eventId, unknown.eventId);

    const wrong = { ...evidence, ref: "wrong-amount", movements: [{ ...evidence.movements[0]!, amount: 94n }, evidence.movements[1]!] };
    const disputed = await exposed(plan, [wrong]);
    assert.equal(disputed.journal.observe(plan.id, wrong.ref).outcome, "mismatch");
    assert.equal(disputed.transactionFinalizedAlert(plan.id), null);
  });
});

it("a non-owner role cannot project an alert even after finalization", async () => {
  const delegated = { ...plan, request: { ...plan.request, role: "delegate" } };
  const ctx = await exposed(delegated, [evidence]);
  assert.equal(ctx.journal.observe(plan.id, evidence.ref).outcome, "matched");
  assert.equal(ctx.transactionFinalizedAlert(plan.id), null);
});
