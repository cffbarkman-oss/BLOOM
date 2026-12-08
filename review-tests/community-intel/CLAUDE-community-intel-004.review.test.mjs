// CLAUDE-community-intel-004: owner decision 12 (6 Dec 2026) gives listing moderation one free
// independent appeal plus material-error correction. A correction restores a listing that was
// rejected or removed in error, does not use the appeal, and leaves every earlier step on record.
import assert from "node:assert/strict";
import { test } from "node:test";
import { InMemoryRepository } from "../../packages/project/dist/src/index.js";
import { LISTING_REQUEST_TRANSITIONS, ListingWorkflow } from "../../packages/market/dist/src/index.js";

const input = { id: "request-alpha", projectId: "project-alpha", asset: { chain: "solana-localnet", address: "mint-alpha" }, evidenceRefs: ["request-evidence"] };
const reference = { id: "origin-alpha", source: "synthetic-origin", observedAt: "2026-12-05T00:00:00.000Z" };
const at = second => `2026-12-05T00:00:${String(second).padStart(2, "0")}.000Z`;
const origin = value => ({ status: "observed", value, evidence: reference });
const refused = (action, code) => assert.throws(action, { name: "ListingWorkflowError", code });
const evidenceRefs = ["correction-evidence"];

function setup(initial = origin("bark-launched"), corrector = "corrector-alpha") {
  let current = { asset: input.asset, origin: initial };
  let legacy = null;
  const repository = new InMemoryRepository(() => at(0));
  const service = new ListingWorkflow(repository, {
    synthetic: true, assetOf: () => current, legacyListing: () => legacy,
    independentReviewer: (_id, principal) => principal === "reviewer-independent",
    ...(corrector === null ? {} : { materialErrorCorrector: (_id, principal) => principal === corrector }),
  });
  const admit = () => { service.submit(input, "requester-alpha", at(1)); service.startReview(input.id, "reviewer-alpha", at(2)); return service.decide(input.id, "decider-alpha", at(3)); };
  const remove = (second = 4, actor = "remover-alpha") => service.remove(input.id, "listing-policy", actor, at(second));
  const appeal = (second = 5) => service.appeal(input.id, { evidenceRefs: ["appeal-alpha"] }, "requester-alpha", at(second));
  const correct = (second = 9, actor = "corrector-alpha", refs = evidenceRefs) => service.correct(input.id, { evidenceRefs: refs }, actor, at(second));
  const visible = () => service.lookup(input.projectId, input.asset).visible;
  return { service, repository, admit, remove, appeal, correct, visible,
    setOrigin: value => { current = { ...current, origin: value }; }, setLegacy: value => { legacy = value; } };
}

test("the ordinary transition table is unchanged: an appeal still cannot restore a listing", () => {
  assert.deepEqual(LISTING_REQUEST_TRANSITIONS.appealed, ["rejected", "removed"]);
  assert.deepEqual(LISTING_REQUEST_TRANSITIONS.removed, ["appealed"]);
  assert.deepEqual(LISTING_REQUEST_TRANSITIONS.rejected, ["appealed"]);
});

test("a removal made in error is corrected without using the appeal", () => {
  const { service, repository, admit, remove, appeal, correct, visible } = setup();
  admit(); const removed = remove();
  assert.equal(visible(), false);
  const restored = correct(6);
  assert.equal(restored.state, "admitted");
  assert.equal(restored.removal, null);
  assert.equal(restored.appeal, null, "the appeal is still unused");
  assert.deepEqual(restored.corrections, [{ actorId: "corrector-alpha", at: at(6), evidenceRefs, corrected: "removal", superseded: removed.removal }]);
  assert.equal(visible(), true);
  assert.equal(service.notice(input.id), null);
  // The public history shows the admission, the delisting and the restoration.
  const { record, history } = service.lookup(input.projectId, input.asset).listing;
  assert.deepEqual(history.map(r => [r.audit.action, r.status, r.audit.actorId, r.audit.at]), [
    ["admission", "listed", "decider-alpha", at(3)], ["delist", "delisted", "remover-alpha", at(4)], ["admission", "listed", "corrector-alpha", at(6)]]);
  assert.equal(record.status, "listed");
  // Append-only: every earlier revision is still there, unchanged.
  assert.deepEqual(repository.history(input.id).map(r => r.value.state), ["submitted", "in-review", "admitted", "removed", "admitted"]);
  assert.deepEqual(repository.history(input.id)[3].value, removed);
  // A later removal can still be appealed, once.
  remove(7, "remover-beta");
  assert.equal(appeal(8).state, "appealed");
  assert.equal(service.decideAppeal(input.id, "upheld", "reviewer-independent", at(9)).state, "removed");
  refused(() => appeal(10), "conflict");
});

test("a correction is the follow-on to a used appeal and leaves the appeal record as it was", () => {
  const { service, admit, remove, appeal, correct, visible } = setup();
  admit(); remove(); appeal();
  refused(() => correct(6), "conflict"); // a pending appeal is decided first
  const reviewed = service.decideAppeal(input.id, "reconsideration-requested", "reviewer-independent", at(6));
  const restored = correct(7);
  assert.equal(restored.state, "admitted");
  assert.deepEqual(restored.appeal, reviewed.appeal);
  assert.equal(visible(), true);
  // The one appeal was used before the correction; a later removal cannot be appealed again.
  remove(8, "remover-beta");
  refused(() => appeal(9), "conflict");
  // It can be corrected again, by someone who took no earlier part.
  refused(() => correct(10), "denied");
});

test("a rejection made on wrong origin evidence is corrected by evaluating the policy again", () => {
  const { service, admit, correct, setOrigin, visible } = setup({ status: "unknown" });
  const rejected = admit();
  assert.equal(rejected.state, "rejected");
  refused(() => correct(4), "conflict"); // the current evidence still does not admit it: nothing is recorded
  assert.equal(service.get(input.id).corrections, undefined);
  setOrigin(origin("external"));
  refused(() => correct(4), "conflict");
  setOrigin(origin("bark-launched"));
  const restored = correct(5);
  assert.equal(restored.state, "admitted");
  assert.equal(restored.decision.admission.state, "admitted");
  assert.deepEqual([restored.decision.actorId, restored.decision.at], ["corrector-alpha", at(5)]);
  assert.deepEqual(restored.corrections, [{ actorId: "corrector-alpha", at: at(5), evidenceRefs, corrected: "rejection", superseded: rejected.decision }]);
  assert.equal(restored.appeal, null);
  assert.equal(visible(), true);
  assert.deepEqual(service.lookup(input.projectId, input.asset).listing.history.map(r => [r.status, r.audit.actorId]),
    [["pending", "decider-alpha"], ["listed", "corrector-alpha"]]);
});

test("a correction needs its own grant, an uninvolved actor, evidence and a correctable state", () => {
  const noGrant = setup(origin("bark-launched"), null);
  noGrant.admit(); noGrant.remove();
  refused(() => noGrant.correct(6), "denied"); // fail closed when the host supplies no grant
  refused(() => noGrant.correct(6, "reviewer-independent"), "denied"); // the appeal-reviewer assignment is not a correction grant

  for (const actor of ["requester-alpha", "reviewer-alpha", "decider-alpha", "remover-alpha"]) {
    const involved = setup(origin("bark-launched"), actor);
    involved.admit(); involved.remove();
    refused(() => involved.correct(6, actor), "denied");
  }
  const { service, admit, remove, correct, setOrigin, setLegacy } = setup();
  refused(() => correct(1), "not-found");
  service.submit(input, "requester-alpha", at(1));
  refused(() => correct(2), "conflict");
  service.startReview(input.id, "reviewer-alpha", at(2));
  refused(() => correct(3), "conflict");
  service.decide(input.id, "decider-alpha", at(3));
  refused(() => correct(4), "conflict"); // admitted: nothing to correct
  remove();
  refused(() => correct(6, "someone-else"), "denied");
  refused(() => correct(6, "corrector-alpha", []), "invalid");
  refused(() => correct(6, "corrector-alpha", ["not a reference"]), "invalid");
  refused(() => correct(3), "invalid"); // dated before the removal
  setOrigin({ status: "unavailable", reason: "synthetic outage" });
  refused(() => correct(6), "conflict"); // restoring publishes again, so the asset must be admissible now
  setOrigin(origin("bark-launched"));
  setLegacy({ record: { status: "delisted" }, history: [] });
  refused(() => correct(6), "conflict");
  setLegacy(null);
  assert.equal(correct(6).state, "admitted");
});

test("retained correction history is validated on every read", () => {
  const tamper = change => {
    const { service, repository, admit, remove, correct } = setup();
    admit(); remove(); const restored = correct(6);
    repository.append(change(structuredClone(restored), service), repository.get(input.id).version);
    return service;
  };
  const removed = (record, extra = {}) => ({ ...record, state: "removed", removal: { actorId: "remover-beta", at: at(7), reason: "listing-policy" }, ...extra });
  // Control: an ordinary later removal that keeps the corrections is valid.
  assert.equal(tamper(record => removed(record)).get(input.id).state, "removed");
  for (const change of [
    record => removed(record, { corrections: [] }),
    record => { const { corrections: _dropped, ...rest } = removed(record); return rest; },
    record => removed(record, { corrections: [{ ...record.corrections[0], evidenceRefs: ["rewritten"] }] }),
    record => removed(record, { corrections: [{ ...record.corrections[0], superseded: { ...record.corrections[0].superseded, reason: "owner-request" } }] }),
    record => removed(record, { corrections: [...record.corrections, { ...record.corrections[0], at: at(7) }] }),
  ]) refused(() => tamper(change).get(input.id), "unavailable");

  // A restoration written without a correction entry is not a transition.
  const { service, repository, admit, remove } = setup();
  admit(); const current = remove();
  repository.append({ ...current, state: "admitted", removal: null }, repository.get(input.id).version);
  refused(() => service.get(input.id), "unavailable");
});
