import assert from "node:assert/strict";
import test from "node:test";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { InMemoryRepository, FileRepository, type Repository } from "@bark/project";
import {
  barkOnlyAdmission, LISTING_POLICY_PENDING, LISTING_REQUEST_TRANSITIONS, ListingService, ListingWorkflow,
  type AdmissionSubject, type ListingRecord, type ListingRequest, type ListingWorkflowOptions,
} from "../src/index.js";

const fixture = {
  synthetic: true,
  input: { id: "request-alpha", projectId: "project-alpha", asset: { chain: "solana-localnet", address: "mint-alpha" }, evidenceRefs: ["request-evidence"] },
  requester: "requester-alpha", reviewer: "reviewer-alpha", decider: "decider-alpha",
  remover: "remover-alpha", independent: "reviewer-independent", affectedOwner: "owner-alpha",
  reference: { id: "origin-alpha", source: "synthetic-origin", observedAt: "2026-12-05T00:00:00.000Z" },
} as const;
const at = (second: number) => `2026-12-05T00:00:${String(second).padStart(2, "0")}.000Z`;
const origin = (value: "bark-launched" | "external"): AdmissionSubject["origin"] =>
  ({ status: "observed", value, evidence: fixture.reference });
const assertError = (action: () => unknown, code: string) =>
  assert.throws(action, { name: "ListingWorkflowError", code });
function setup(initialOrigin: AdmissionSubject["origin"] = origin("bark-launched"),
  repository: Repository<ListingRequest> = new InMemoryRepository(() => at(0))) {
  let current = { asset: fixture.input.asset as { chain: string; address: string }, origin: initialOrigin };
  let assigned = true;
  const legacy = new ListingService(new InMemoryRepository<ListingRecord>(() => at(0)));
  const options: ListingWorkflowOptions = {
    synthetic: true,
    assetOf: () => current,
    independentReviewer: (_id, principal) => assigned && principal !== fixture.affectedOwner,
    legacyListing: () => legacy.get(fixture.input.projectId),
  };
  const service = new ListingWorkflow(repository, options);
  const { id } = fixture.input;
  const submit = () => service.submit(fixture.input, fixture.requester, at(1));
  const startReview = () => service.startReview(id, fixture.reviewer, at(2));
  const decide = () => service.decide(id, fixture.decider, at(3));
  const admit = () => { submit(); startReview(); return decide(); };
  const remove = () => service.remove(id, "listing-policy", fixture.remover, at(4));
  const appeal = () => service.appeal(id, { evidenceRefs: ["appeal-alpha"] }, fixture.requester, at(5));
  return {
    service, options, repository, legacy, submit, startReview, decide, admit, remove, appeal,
    setCurrent: (next: typeof current) => { current = next; }, setAssigned: (value: boolean) => { assigned = value; },
  };
}

test("transition table is closed and has no appeal-to-admitted edge", () => {
  assert.deepEqual(LISTING_REQUEST_TRANSITIONS, {
    submitted: ["in-review"], "in-review": ["admitted", "rejected"], admitted: ["removed"],
    rejected: ["appealed"], removed: ["appealed"], appealed: ["rejected", "removed"],
  });
  assert.ok(Object.isFrozen(LISTING_REQUEST_TRANSITIONS));
  for (const edges of Object.values(LISTING_REQUEST_TRANSITIONS)) assert.ok(Object.isFrozen(edges));
});

test("workflow records every transition, role and timestamp", () => {
  const { service, repository, submit, startReview, decide, remove, appeal } = setup();
  const { id, projectId, asset } = fixture.input;
  assert.equal(submit().state, "submitted");
  assert.deepEqual(service.lookup(projectId, asset), { managed: true, listing: null, visible: false });
  assert.equal(startReview().state, "in-review");
  const admitted = decide();
  assert.equal(admitted.state, "admitted");
  assert.deepEqual(admitted.review, { actorId: fixture.reviewer, at: at(2) });
  assert.deepEqual(admitted.decision, {
    actorId: fixture.decider, at: at(3), admission: barkOnlyAdmission.evaluate({ projectId, origin: origin("bark-launched") }),
    originState: "observed", reason: "bark-origin-observed",
  });
  assert.equal(service.lookup(projectId, asset).visible, true);
  assert.equal(service.notice(id), null);
  assert.equal(remove().state, "removed");
  assert.equal(service.lookup(projectId, asset).visible, false);
  assert.deepEqual(service.lookup(projectId, asset).listing?.history.map(r => r.status), ["listed", "delisted"]);
  assert.equal(appeal().state, "appealed");
  const reviewed = service.decideAppeal(id, "reconsideration-requested", fixture.independent, at(6));
  assert.equal(reviewed.state, "removed");
  assert.equal(reviewed.appeal?.review?.outcome, "reconsideration-requested");
  assert.equal(service.lookup(projectId, asset).visible, false);
  assert.deepEqual(repository.history(id).map(r => r.value.state), ["submitted", "in-review", "admitted", "removed", "appealed", "removed"]);
});

test("external origin is policy-pending even with submitted evidence", () => {
  const { service, admit, appeal } = setup(origin("external"));
  const { id, projectId, asset } = fixture.input;
  const refused = admit();
  assert.equal(refused.state, "rejected");
  assert.equal(refused.decision?.reason, LISTING_POLICY_PENDING);
  assert.equal(refused.decision?.admission.state, "refused");
  assert.deepEqual(refused.decision?.admission, barkOnlyAdmission.evaluate({ projectId, origin: origin("external") }));
  assert.equal(service.lookup(projectId, asset).listing?.record.status, "refused");
  assert.equal(service.lookup(projectId, asset).visible, false);
  appeal();
  assert.equal(service.decideAppeal(id, "reconsideration-requested", fixture.independent, at(6)).state, "rejected");
  assert.equal(service.lookup(projectId, asset).visible, false);
  assert.equal(service.notice(id), null);
});

test("unknown and unavailable origin stay pending in the policy record", () => {
  for (const input of [{ status: "unknown" }, { status: "unavailable", reason: "synthetic-gap" }] as const) {
    const { service, admit } = setup(input);
    const result = admit();
    assert.equal(result.state, "rejected");
    assert.equal(result.decision?.reason, "origin-not-established");
    assert.equal(result.decision?.originState, input.status);
    assert.equal(result.decision?.admission.state, "pending");
    assert.deepEqual(result.decision?.admission.evidenceReferences, []);
    assert.equal(service.lookup(fixture.input.projectId, fixture.input.asset).visible, false);
  }
});

test("request review, decision, removal and appeals enforce state order", () => {
  const { service, submit, startReview, decide, remove, appeal } = setup();
  const { id } = fixture.input;
  assertError(startReview, "not-found");
  submit();
  assertError(decide, "conflict");
  assertError(remove, "conflict");
  assertError(appeal, "conflict");
  assertError(() => service.startReview(id, fixture.requester, at(2)), "denied");
  startReview();
  assertError(startReview, "conflict");
  assertError(() => service.decide(id, fixture.requester, at(3)), "denied");
  decide();
  assertError(decide, "conflict");
  assertError(appeal, "conflict");
  assertError(() => service.remove(id, "listing-policy", fixture.requester, at(4)), "denied");
  remove();
  assertError(remove, "conflict");
  assertError(() => service.appeal(id, { evidenceRefs: [] }, fixture.reviewer, at(5)), "denied");
  appeal();
  assertError(appeal, "conflict");
  service.decideAppeal(id, "upheld", fixture.independent, at(6));
  assertError(appeal, "conflict");
  assertError(() => service.decideAppeal(id, "upheld", fixture.independent, at(7)), "conflict");
  assertError(startReview, "conflict");
});

test("appeal independence survives review rotation and removal", () => {
  const { service, admit, remove, appeal, setAssigned } = setup();
  const { id } = fixture.input;
  admit(); remove(); appeal();
  for (const previous of [fixture.requester, fixture.reviewer, fixture.decider, fixture.remover, fixture.affectedOwner]) {
    assert.equal(service.isIndependentReviewer(id, previous), false);
    assertError(() => service.decideAppeal(id, "upheld", previous, at(6)), "denied");
  }
  setAssigned(false);
  assert.equal(service.isIndependentReviewer(id, fixture.independent), false);
  assertError(() => service.decideAppeal(id, "upheld", fixture.independent, at(6)), "denied");
  setAssigned(true);
  assert.equal(service.isIndependentReviewer(id, fixture.independent), true);
  assert.equal(service.decideAppeal(id, "upheld", fixture.independent, at(6)).state, "removed");
});

test("public removal notices retain reason and time but no private fields", () => {
  const { service, admit, remove, appeal } = setup();
  const { id, projectId, asset } = fixture.input;
  admit(); remove();
  const expected = { projectId, asset, reason: "listing-policy", at: at(4) };
  assert.deepEqual(service.notice(id), expected);
  assert.deepEqual(service.publicNotice(projectId), expected);
  appeal();
  service.decideAppeal(id, "reconsideration-requested", fixture.independent, at(6));
  const notice = service.publicNotice(projectId)!;
  assert.deepEqual(notice, expected);
  Object.assign(notice.asset, { address: "changed" });
  assert.deepEqual(service.publicNotice(projectId), expected);
});

test("workflow refuses duplicate asset claims and changed bindings", () => {
  const { service, submit, startReview, decide, setCurrent } = setup();
  const { id, projectId, asset } = fixture.input;
  submit();
  assertError(submit, "conflict");
  assertError(() => service.submit({ ...fixture.input, id: "request-beta", projectId: "project-beta" }, fixture.requester, at(1)), "conflict");
  assertError(() => service.submit({ ...fixture.input, id: "request-beta", asset: { ...asset, address: "mint-beta" } }, fixture.requester, at(1)), "conflict");
  assert.deepEqual(service.lookup("project-beta", asset), { managed: true, listing: null, visible: false });
  assert.deepEqual(service.lookup(projectId), { managed: true, listing: null, visible: false });
  const changed = { ...asset, address: "mint-beta" };
  setCurrent({ asset: changed, origin: origin("bark-launched") });
  assert.deepEqual(service.lookup(projectId, changed), { managed: true, listing: null, visible: false });
  startReview();
  assertError(decide, "conflict");
  assert.equal(service.get(id)?.state, "in-review");
});

test("existing legacy listing cannot be adopted or resurrected", () => {
  const { service, legacy, submit } = setup();
  const { projectId, asset } = fixture.input;
  legacy.review({ projectId, origin: origin("bark-launched") }, fixture.reviewer, at(1));
  assert.deepEqual(service.lookup(projectId, asset), { managed: false, listing: null, visible: false });
  assertError(submit, "conflict");
  legacy.delist(projectId, "owner-request", fixture.remover, at(2));
  assertError(submit, "conflict");
  assert.equal(service.lookup(projectId, asset).listing?.record.status, "delisted");
  assert.equal(service.lookup(projectId, asset).visible, false);
  assert.deepEqual(service.lookup("project-beta", asset), { managed: true, listing: null, visible: false });
});

test("a later legacy terminal record cannot restore workflow visibility", () => {
  const { service, legacy, admit, remove } = setup();
  const { projectId, asset } = fixture.input;
  admit();
  assert.equal(service.lookup(projectId, asset).visible, true);
  legacy.review({ projectId, origin: origin("bark-launched") }, fixture.reviewer, at(3));
  legacy.delist(projectId, "owner-request", fixture.remover, at(4));
  assert.equal(service.lookup(projectId, asset).visible, false);
  remove();
  assert.equal(service.lookup(projectId, asset).visible, false);
  assert.equal(service.publicNotice(projectId)?.reason, "listing-policy");
});

test("strict inputs and detached workflow output preserve recorded identity", () => {
  const { service, repository } = setup();
  const input = structuredClone(fixture.input);
  assertError(() => service.submit({ ...input, evidenceRefs: ["same", "same"] }, fixture.requester, at(1)), "invalid");
  assertError(() => service.submit({ ...input, asset: { ...input.asset, extra: true } } as typeof input, fixture.requester, at(1)), "invalid");
  assertError(() => service.submit({ ...input, origin: "bark-launched" } as typeof input, fixture.requester, at(1)), "invalid");
  assertError(() => service.submit(input, fixture.requester, "2026-12-05"), "invalid");
  const result = service.submit(input, fixture.requester, at(1));
  Object.assign(input.asset, { address: "changed" });
  Object.assign(result.asset, { address: "changed-again" });
  assert.deepEqual(service.get(fixture.input.id)?.asset, fixture.input.asset);
  assertError(() => service.startReview(fixture.input.id, fixture.reviewer, at(0)), "invalid");
  assert.equal(repository.history(fixture.input.id).length, 1);
});

test("file reopen preserves request history and terminal removal", t => {
  const dir = mkdtempSync(join(tmpdir(), "bark-listing-workflow-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, "listing-workflow.synthetic.jsonl");
  const { service, options, admit, remove, appeal } = setup(origin("bark-launched"), new FileRepository(path, () => at(0)));
  const { id, projectId, asset } = fixture.input;
  admit(); remove(); appeal();
  service.decideAppeal(id, "upheld", fixture.independent, at(6));
  const reopened = new ListingWorkflow(new FileRepository(path, () => at(0)), options);
  assert.deepEqual(reopened.list(), service.list());
  assert.deepEqual(reopened.notice(id), service.notice(id));
  assert.deepEqual(reopened.lookup(projectId, asset), service.lookup(projectId, asset));
  assertError(() => reopened.startReview(id, fixture.reviewer, at(7)), "conflict");
});

test("invalid historical workflow revision denies reads and changes", () => {
  const { service, repository, admit, remove } = setup();
  const { id, projectId, asset } = fixture.input;
  admit();
  const removed = remove();
  // Append a record that generic storage accepts but workflow state forbids.
  repository.append({ ...removed, state: "admitted" }, 4);
  assertError(() => service.get(id), "unavailable");
  assertError(() => service.lookup(projectId, asset), "unavailable");
  assertError(() => service.appeal(id, { evidenceRefs: [] }, fixture.requester, at(5)), "unavailable");
});

test("ambiguous repository failure blocks projections until reopen", () => {
  class UncertainRepository extends InMemoryRepository<ListingRequest> {
    override append(value: ListingRequest, expectedVersion: number) {
      const stored = super.append(value, expectedVersion);
      if (value.state === "removed") throw new Error("synthetic missing acknowledgement");
      return stored;
    }
  }
  const repository = new UncertainRepository(() => at(0));
  const { service, options, admit, remove } = setup(origin("bark-launched"), repository);
  const { projectId, asset } = fixture.input;
  admit();
  assertError(remove, "unavailable");
  assertError(() => service.lookup(projectId, asset), "unavailable");
  const reopened = new ListingWorkflow(repository, options);
  assert.equal(reopened.lookup(projectId, asset).visible, false);
  assert.equal(reopened.publicNotice(projectId)?.reason, "listing-policy");
});

test("workflow requires explicit synthetic host configuration", () => {
  const { repository, options } = setup();
  assertError(() => new ListingWorkflow(repository, { ...options, synthetic: false } as unknown as ListingWorkflowOptions), "invalid");
});
test.todo("F14 approved real listing authority, review assignments and evidence/notice retention (Q05/Q07)");

test("non-test listing workflow effects refuse Q05 without mutating retained synthetic history", () => {
  const prior = process.env.BARK_FRONTIER_PROFILE;
  try {
    process.env.BARK_FRONTIER_PROFILE = "test";
    const pending = setup(), submitted = setup(), reviewing = setup(), admitted = setup(), removed = setup(), appealed = setup();
    submitted.submit();
    reviewing.submit(); reviewing.startReview();
    admitted.admit();
    removed.admit(); removed.remove();
    appealed.admit(); appealed.remove(); appealed.appeal();
    const cases = [
      [pending, pending.submit],
      [submitted, submitted.startReview],
      [reviewing, reviewing.decide],
      [admitted, admitted.remove],
      [removed, removed.appeal],
      [appealed, () => appealed.service.decideAppeal(fixture.input.id, "upheld", fixture.independent, at(6))],
    ] as const;
    for (const profile of ["devnet", "localnet", "production", "unknown"]) {
      process.env.BARK_FRONTIER_PROFILE = profile;
      for (const [item, effect] of cases) {
        const before = item.service.list();
        assert.throws(effect, { code: "compliance-pending", question: "Q05" });
        assert.deepEqual(item.service.list(), before, "read-only workflow history is unchanged");
      }
      assert.equal(admitted.service.lookup(fixture.input.projectId, fixture.input.asset).visible, false);
      assert.equal(admitted.service.get(fixture.input.id)?.state, "admitted", "historical admission is not erased");
      assert.throws(() => removed.service.publicNotice(fixture.input.projectId), { code: "compliance-pending" });
      assert.equal(removed.service.notice(fixture.input.id)?.reason, "listing-policy", "internal redacted notice retained");
    }
  } finally {
    if (prior === undefined) delete process.env.BARK_FRONTIER_PROFILE;
    else process.env.BARK_FRONTIER_PROFILE = prior;
  }
});
