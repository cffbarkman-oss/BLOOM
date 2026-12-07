import { openAlertJournal } from "../src/alerts.synthetic.js";
import type { Intent, Witness } from "../src/model.synthetic.js";
import type { Proof } from "../src/guards.synthetic.js";
import assert from "node:assert/strict";
import { it } from "node:test";
import { evidence, plan, proof, Store } from "./fixture.synthetic.js";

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

it("only a finalized owner transaction projects a private replay-stable alert", async () => {
  const confirmed = { ...evidence, commitment: "confirmed" as const, ref: "progress" };
  const ctx = await exposed(plan, [confirmed, evidence]);
  ctx.journal.observe(plan.id, confirmed.ref);
  assert.equal(ctx.transactionFinalizedAlert(plan.id), null);
  ctx.journal.observe(plan.id, evidence.ref);
  const event = ctx.transactionFinalizedAlert(plan.id);
  assert.ok(event);
  assert.match(event.eventId, /^[a-f0-9]{64}$/);
  assert.deepEqual(event, { synthetic: true, profile: "test", type: "transaction-finalized",
    recipient: plan.request.account, eventId: event.eventId });
  ctx.restart(ctx.journal.checkpoint().entries);
  assert.deepEqual(ctx.transactionFinalizedAlert(plan.id), event);
  assert.equal(ctx.transactionFinalizedAlert("followed-wallet"), null);
});

it("a non-owner role cannot project an alert even after finalization", async () => {
  const delegated = { ...plan, request: { ...plan.request, role: "delegate" } };
  const ctx = await exposed(delegated, [evidence]);
  assert.equal(ctx.journal.observe(plan.id, evidence.ref).outcome, "matched");
  assert.equal(ctx.transactionFinalizedAlert(plan.id), null);
});
