/** When the listing workflow reads and checks its rows again. All records are synthetic. */
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { FileRepository, InMemoryRepository, type Repository, type VersionedRecord } from "@bark/project";
import {
  ListingWorkflow, type ListingHistory, type ListingRequest, type ListingWorkflowLookup, type ListingWorkflowOptions,
} from "../src/index.js";

type Inner = InMemoryRepository<ListingRequest>;
const at = (second: number) => `2026-12-05T00:00:${String(second).padStart(2, "0")}.000Z`;
const project = (n: number) => `project-${n}`;
const id = (n: number) => `request-${n}`;
const asset = (n: number) => ({ chain: "solana-localnet", address: `mint-${n}` });
const evidence = { id: "origin-alpha", source: "synthetic-origin", observedAt: at(0) };
const unavailable = (action: () => unknown) => assert.throws(action, { name: "ListingWorkflowError", code: "unavailable" });
const unmanaged: ListingWorkflowLookup = { managed: false, listing: null, visible: false };

function host(overrides: Partial<ListingWorkflowOptions> = {}): ListingWorkflowOptions {
  return {
    synthetic: true,
    assetOf: projectId => ({ asset: asset(Number(projectId.split("-")[1])), origin: { status: "observed", value: "bark-launched", evidence } }),
    independentReviewer: (_id, principal) => principal === "independent",
    materialErrorCorrector: (_id, principal) => principal === "corrector",
    legacyListing: () => null,
    ...overrides,
  };
}
/** The port of a host that counts full reads. Its revision is the one it is given. */
function counted(inner: Inner, revision: () => unknown = () => inner.revision) {
  const reads = { all: 0 };
  const repository: Repository<ListingRequest> = {
    append: (value, expectedVersion) => inner.append(value, expectedVersion),
    get: requestId => inner.get(requestId),
    history: requestId => inner.history(requestId),
    all: () => { reads.all++; return inner.all(); },
    get revision() { return revision() as number | undefined; },
  };
  return { repository, reads };
}
function submit(workflow: ListingWorkflow, n: number): void {
  workflow.submit({ id: id(n), projectId: project(n), asset: asset(n), evidenceRefs: [`evidence-${n}`] }, "requester", at(1));
}
function admit(workflow: ListingWorkflow, n: number): void {
  submit(workflow, n);
  workflow.startReview(id(n), "reviewer", at(2));
  workflow.decide(id(n), "decider", at(3));
}
const remove = (workflow: ListingWorkflow, n: number) => workflow.remove(id(n), "listing-policy", "remover", at(4));
function listings(count = 5): Inner {
  const inner = new InMemoryRepository<ListingRequest>(() => at(0));
  const workflow = new ListingWorkflow(inner, host());
  for (let n = 0; n < count; n++) admit(workflow, n);
  return inner;
}
const visible = (workflow: ListingWorkflow, n: number) => workflow.lookup(project(n), asset(n)).visible;

test("20 lookups over 5 unchanged listings read all rows once", () => {
  const { repository, reads } = counted(listings());
  const workflow = new ListingWorkflow(repository, host());
  for (let i = 0; i < 20; i++) {
    const result = workflow.lookup(project(i % 5), asset(i % 5));
    assert.equal(result.visible, true);
    assert.equal(result.listing?.record.id, project(i % 5));
  }
  assert.equal(reads.all, 1);
  // The other reads share the same rows.
  assert.equal(workflow.list().length, 5);
  assert.equal(workflow.get(id(2))?.projectId, project(2));
  assert.equal(workflow.publicNotice(project(2)), null);
  assert.equal(reads.all, 1);
});

test("a removal by another workflow shows in the next lookup", () => {
  const inner = listings();
  const { repository, reads } = counted(inner);
  const other = new ListingWorkflow(inner, host());
  // Request 1 is read through the counting port, request 2 straight from the shared repository.
  for (const [n, port] of [[1, repository], [2, inner]] as const) {
    const reader = new ListingWorkflow(port, host());
    assert.equal(visible(reader, n), true);
    remove(other, n);
    const result = reader.lookup(project(n), asset(n));
    assert.equal(result.visible, false);
    assert.equal(result.listing?.record.status, "delisted");
    assert.equal(reader.publicNotice(project(n))?.reason, "listing-policy");
    assert.equal(visible(reader, 0), true, "the other listings stay visible");
  }
  assert.equal(reads.all, 2, "one read before the removal and one after it");
});

test("an invalid outside record makes the next lookup unavailable", () => {
  const admitted = listings(1).get(id(0))!.value;
  const fresh: ListingRequest = { ...admitted, id: id(7), projectId: project(7), asset: asset(7), state: "submitted", review: null, decision: null };
  const cases: readonly (readonly [string, ListingRequest, number])[] = [
    ["a transition the workflow forbids", { ...admitted, state: "submitted" }, 3],
    ["a changed immutable field", { ...admitted, requesterId: "someone-else" }, 3],
    ["a first revision that starts admitted", { ...admitted, id: id(7), projectId: project(7), asset: asset(7) }, 0],
    ["a second request for one project", { ...fresh, projectId: project(0) }, 0],
    ["a second request for one asset", { ...fresh, asset: asset(0) }, 0],
  ];
  for (const [name, record, expectedVersion] of cases) {
    const inner = listings(2);
    const { repository, reads } = counted(inner);
    const workflow = new ListingWorkflow(repository, host());
    assert.equal(visible(workflow, 0), true, name);
    inner.append(record, expectedVersion);
    // No answer is kept for a revision that failed, and no earlier answer returns.
    unavailable(() => workflow.lookup(project(0), asset(0)));
    unavailable(() => workflow.lookup(project(1), asset(1)));
    unavailable(() => remove(workflow, 1));
    assert.equal(reads.all, 4, name);
  }
  // The same record shape is accepted when nothing about it conflicts.
  const inner = listings(2);
  const workflow = new ListingWorkflow(inner, host());
  assert.equal(visible(workflow, 0), true);
  inner.append(fresh, 0);
  assert.deepEqual(workflow.lookup(project(7), asset(7)), { managed: true, listing: null, visible: false });
});

test("a repository without a usable revision is validated on every lookup", () => {
  for (const revision of [undefined, null, Number.NaN, Number.POSITIVE_INFINITY, 1.5, "7", 2 ** 53]) {
    const inner = listings(2);
    const { repository, reads } = counted(inner, () => revision);
    const workflow = new ListingWorkflow(repository, host());
    for (let i = 1; i <= 4; i++) {
      assert.equal(visible(workflow, 0), true);
      assert.equal(reads.all, i, String(revision));
    }
    remove(new ListingWorkflow(inner, host()), 0);
    assert.equal(visible(workflow, 0), false, String(revision));
  }
  const { append, get, history, all } = InMemoryRepository.prototype;
  const inner = listings(2);
  // The port as it was before: the property does not exist at all.
  const plain: Repository<ListingRequest> = {
    append: append.bind(inner) as Inner["append"], get: get.bind(inner) as Inner["get"],
    history: history.bind(inner) as Inner["history"], all: all.bind(inner) as Inner["all"],
  };
  const workflow = new ListingWorkflow(plain, host());
  assert.equal(visible(workflow, 1), true);
  remove(new ListingWorkflow(inner, host()), 1);
  assert.equal(visible(workflow, 1), false);
});

test("replacing a read method withdraws the revision", () => {
  const replacements: Record<"get" | "history" | "all", (inner: Inner) => void> = {
    get: inner => { inner.get = () => undefined; },
    history: inner => { inner.history = () => []; },
    all: inner => { inner.all = () => []; },
  };
  for (const [name, replace] of Object.entries(replacements)) {
    const inner = listings(1);
    const workflow = new ListingWorkflow(inner, host());
    assert.equal(visible(workflow, 0), true);
    assert.equal(inner.revision, 3);
    replace(inner);
    assert.equal(inner.revision, undefined, name);
    // The replaced read decides at once: no rows, or rows that no longer agree.
    if (name === "all") assert.deepEqual(workflow.lookup(project(0), asset(0)), unmanaged);
    else unavailable(() => workflow.lookup(project(0), asset(0)));
    Reflect.deleteProperty(inner, name);
    assert.equal(inner.revision, 3);
    assert.equal(visible(workflow, 0), true);
  }
  class Overriding extends InMemoryRepository<ListingRequest> { override all() { return super.all(); } }
  assert.equal(new Overriding(() => at(0)).revision, undefined);
});

test("a legacy delisting between two reads applies on the next lookup", () => {
  const { repository, reads } = counted(listings(2));
  let legacy: ListingHistory | null = null;
  const workflow = new ListingWorkflow(repository, host({ legacyListing: () => legacy }));
  const managed = workflow.lookup(project(0), asset(0));
  assert.equal(managed.visible, true);
  assert.deepEqual(workflow.lookup(project(9), asset(9)), unmanaged);
  const record = { ...managed.listing!.record, status: "delisted" as const, delistReason: "administrative" as const,
    audit: { action: "delist" as const, actorId: "legacy-admin", at: at(5), reason: "administrative" as const, status: "delisted" as const } };
  legacy = { record, history: [managed.listing!.record, record] };
  assert.deepEqual(workflow.lookup(project(0), asset(0)), { managed: true, listing: legacy, visible: false });
  assert.deepEqual(workflow.lookup(project(9), asset(9)), { managed: true, listing: null, visible: false }, "an unmanaged asset too");
  legacy = null;
  assert.equal(visible(workflow, 0), true);
  assert.equal(reads.all, 1, "legacy state is read live, the rows are not read again");
});

test("a failed append still poisons the workflow, although its kept rows are current", () => {
  const failures: readonly (readonly [string, (inner: Inner, value: ListingRequest, version: number) => VersionedRecord<ListingRequest>])[] = [
    ["nothing was stored", () => { throw new Error("synthetic write failure"); }],
    ["the acknowledgement was lost", (inner, value, version) => { inner.append(value, version); throw new Error("synthetic lost acknowledgement"); }],
    ["nothing was stored, yet it was acknowledged", inner => inner.get(id(0))!],
  ];
  for (const [name, append] of failures) {
    const inner = listings(2);
    const { repository, reads } = counted(inner);
    const workflow = new ListingWorkflow({ ...repository, get revision() { return inner.revision; },
      append: (value, version) => append(inner, value, version) }, host());
    assert.equal(visible(workflow, 0), true);
    unavailable(() => remove(workflow, 0));
    const before = reads.all;
    unavailable(() => workflow.lookup(project(0), asset(0)));
    unavailable(() => workflow.lookup(project(1), asset(1)));
    unavailable(() => workflow.list());
    unavailable(() => remove(workflow, 1));
    assert.equal(reads.all, before, `${name}: a poisoned workflow reads nothing`);
    // A validated reopen shows what was really stored.
    assert.equal(visible(new ListingWorkflow(inner, host()), 0), name !== "the acknowledgement was lost", name);
  }
});

test("each write validates the stored result once", () => {
  const { repository, reads } = counted(listings(3));
  const workflow = new ListingWorkflow(repository, host());
  assert.equal(visible(workflow, 0), true);
  assert.equal(reads.all, 1);
  assert.equal(remove(workflow, 0).state, "removed");
  assert.equal(reads.all, 2);
  assert.equal(visible(workflow, 0), false);
  assert.equal(workflow.appeal(id(0), { evidenceRefs: [] }, "requester", at(5)).state, "appealed");
  assert.equal(reads.all, 3);
  // A refused operation stores nothing: the kept rows stay in use.
  assert.throws(() => remove(workflow, 0), { code: "conflict" });
  assert.throws(() => submit(workflow, 1), { code: "conflict" });
  assert.throws(() => workflow.startReview("absent", "reviewer", at(6)), { code: "not-found" });
  assert.equal(visible(workflow, 1), true);
  assert.equal(reads.all, 3);
});

test("a revision stored while rows are checked is not missed", () => {
  const inner = listings(3);
  const other = new ListingWorkflow(inner, host());
  const { repository, reads } = counted(inner);
  let pending = true;
  const workflow = new ListingWorkflow({ ...repository, get revision() { return inner.revision; },
    history: requestId => {
      // Request 0 has passed its checks by now, so these rows still show it as admitted.
      if (pending && requestId === id(2)) { pending = false; remove(other, 0); }
      return inner.history(requestId);
    } }, host());
  assert.equal(visible(workflow, 1), true);
  assert.equal(pending, false);
  assert.equal(visible(workflow, 0), false);
  assert.equal(reads.all, 2);
  assert.equal(visible(workflow, 2), true);
  assert.equal(reads.all, 2);
});

test("host callbacks and callers cannot change the kept rows", () => {
  const { repository, reads } = counted(listings(2));
  const seen: { address: string }[] = [];
  let hostile = false;
  const workflow = new ListingWorkflow(repository, host({ legacyListing: (_project, current) => {
    seen.push(current);
    if (hostile) (current as { address: string }).address = "mint-1";
    return null;
  } }));
  const first = workflow.lookup(project(0), asset(0));
  assert.ok(Object.isFrozen(seen[0]));
  hostile = true;
  assert.throws(() => workflow.lookup(project(0), asset(0)), TypeError);
  hostile = false;
  // Every answer is a separate, writable copy.
  const expected = structuredClone(first);
  Object.assign(first.listing!.record, { status: "delisted" });
  (first.listing!.history as unknown[]).length = 0;
  Object.assign(workflow.get(id(0))!.asset, { address: "mint-1" });
  Object.assign(workflow.list()[0]!, { state: "removed" });
  assert.deepEqual(workflow.lookup(project(0), asset(0)), expected);
  assert.equal(workflow.get(id(0))?.asset.address, "mint-0");
  assert.equal(reads.all, 1);
});

test("a repository keeps its own objects writable", () => {
  const live = listings(1).history(id(0)) as VersionedRecord<ListingRequest>[];
  const repository: Repository<ListingRequest> = {
    append: () => { throw new Error("read only"); },
    get: () => live.at(-1), history: () => live, all: () => [live.at(-1)!], revision: 3,
  };
  const workflow = new ListingWorkflow(repository, host());
  assert.equal(visible(workflow, 0), true);
  for (const row of live) for (const part of [row, row.value, row.value.asset, row.value.evidenceRefs]) assert.equal(Object.isFrozen(part), false);
});

/** Every public answer about each project, paired with its own, another, no and an unknown asset. */
function answers(workflow: ListingWorkflow, count: number): unknown[] {
  const all: unknown[] = [workflow.list()];
  for (let n = 0; n <= count; n++) {
    all.push(workflow.get(id(n)), workflow.notice(id(n)), workflow.publicNotice(project(n)), workflow.lookup(project(n)));
    for (let other = 0; other <= count; other++) all.push(workflow.lookup(project(n), asset(other)));
  }
  return all;
}

test("kept rows give the same answers as a full validation in every state", () => {
  const inner = new InMemoryRepository<ListingRequest>(() => at(0));
  const kept = new ListingWorkflow(inner, host()), other = new ListingWorkflow(inner, host());
  const steps: readonly ((workflow: ListingWorkflow) => unknown)[] = [
    w => submit(w, 0), w => w.startReview(id(0), "reviewer", at(2)), w => w.decide(id(0), "decider", at(3)),
    w => admit(w, 1), w => remove(w, 0), w => submit(w, 2),
    w => w.appeal(id(0), { evidenceRefs: ["appeal-0"] }, "requester", at(5)),
    w => w.decideAppeal(id(0), "reconsideration-requested", "independent", at(6)),
    w => w.correct(id(0), { evidenceRefs: ["correction-0"] }, "corrector", at(7)),
    w => remove(w, 1),
  ];
  let shown = 0;
  for (const [i, step] of steps.entries()) {
    // Alternate the writer, so half of the changes come from outside.
    step(i % 2 === 0 ? kept : other);
    const plain = new ListingWorkflow(counted(inner, () => undefined).repository, host());
    const expected = answers(plain, 3);
    assert.deepEqual(answers(kept, 3), expected, `after step ${i}`);
    assert.deepEqual(answers(kept, 3), expected, `after step ${i}, from kept rows`);
    if (visible(kept, 0)) shown++;
  }
  assert.equal(shown, 4, "admitted for two steps and corrected for two");
  // An alias project, another asset or a missing asset never publishes a listing.
  assert.equal(visible(kept, 0), true);
  for (const result of [kept.lookup(project(0)), kept.lookup(project(0), asset(1)), kept.lookup(project(3), asset(0))])
    assert.deepEqual(result, { managed: true, listing: null, visible: false });
  assert.deepEqual(kept.lookup(project(3)), unmanaged);
});

test("the revision counts every stored revision and nothing else", t => {
  const dir = mkdtempSync(join(tmpdir(), "bark-listing-reads-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, "listings.synthetic.jsonl");
  const row = (rowId: string) => ({ id: rowId, synthetic: true });
  for (const repository of [new InMemoryRepository(() => at(0)), new FileRepository(path, () => at(0))]) {
    assert.equal(repository.revision, 0);
    repository.append(row("a"), 0);
    assert.equal(repository.revision, 1);
    repository.append(row("b"), 0);
    assert.equal(repository.revision, 2, "another id counts too");
    assert.throws(() => repository.append(row("a"), 0), { name: "VersionConflictError" });
    assert.throws(() => repository.append(Object.assign(row("c"), { bad: undefined }), 0));
    repository.get("a"); repository.history("a"); repository.all(); repository.stored("a");
    assert.equal(repository.revision, 2, "refused writes and reads do not count");
    repository.append(row("a"), 1);
    assert.equal(repository.revision, 3);
  }
  assert.equal(new FileRepository(path, () => at(0)).revision, 3, "a replayed journal counts its revisions");
  class Failing extends InMemoryRepository<{ id: string }> {
    protected override persist(): void { throw new Error("synthetic disk failure"); }
  }
  const failing = new Failing(() => at(0));
  assert.throws(() => failing.append({ id: "a" }, 0), /synthetic disk failure/);
  assert.equal(failing.revision, 0);
});
