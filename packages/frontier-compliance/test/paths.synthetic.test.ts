import assert from "node:assert/strict";
import test from "node:test";
import { PRIVACY_STORES } from "@bark/compliance";
import { InMemoryCommunityRepository, PostingService, type CommunityIdentity, type CommunityRecord } from "@bark/community";
import { publicationHooks } from "../src/publication.js";
import { privacyWorker } from "../src/privacy.js";
import { matrixFixture } from "../test-kit/index.js";

const fixture = { synthetic: true, profile: "test", project: "synthetic-project", actor: "synthetic-subject" } as const;

test("publication scopes deny listing changes, scheduled publication and reuse before calling the domain", () => {
  const handlers = publicationHooks();
  const unexpected = () => assert.fail("domain reached");
  const projectId = fixture.project, at = "2026-01-01T00:00:00.000Z";
  assert.throws(() => handlers.review({ review: unexpected }, { projectId, origin: { status: "unknown" } }, fixture.actor, at), /matrix-unapproved/);
  assert.throws(() => handlers.delist({ delist: unexpected }, projectId, "listing-policy", fixture.actor, at), /matrix-unapproved/);
  assert.throws(() => handlers.admit({ decide: unexpected }, "synthetic-listing", fixture.actor, at), /matrix-unapproved/);
  assert.throws(() => handlers.remove({ remove: unexpected }, "synthetic-listing", "listing-policy", fixture.actor, at), /matrix-unapproved/);
  assert.throws(() => handlers.publish({ publish: unexpected }, fixture.actor, projectId, "synthetic-post", "synthetic-retry", {}), /matrix-unapproved/);
  const scope = { revision: "synthetic-copy", audience: "synthetic-viewer", channel: "synthetic-feed" };
  assert.throws(() => handlers.reuse(scope), /matrix-unapproved/);
  assert.equal(publicationHooks(matrixFixture("promotion")).reuse(scope).state, "unavailable");
});

test("revoked community scope withholds replay and previously visible content", () => {
  const matrix = matrixFixture("community-post", "publication");
  let live = true;
  const handlers = publicationHooks((...args) => live ? matrix(...args) : undefined);
  const repo = new InMemoryCommunityRepository<CommunityRecord>(() => "2026-01-01T00:00:00.000Z");
  const service = new PostingService(repo, () => 101);
  const identity: CommunityIdentity = { principalId: fixture.actor, roles: [], chatProjects: [fixture.project],
    credential: { id: "synthetic-credential", scopes: ["read"] } };
  const input = { projectId: fixture.project, kind: "chat", text: "synthetic text", source: { origin: "bark" },
    idempotencyKey: "synthetic-retry" } as const;
  const post = handlers.post(service, identity, input);
  assert.deepEqual(handlers.post(service, identity, input), post);
  assert.deepEqual(handlers.visible([post], fixture.actor, "synthetic-feed"), [post]);
  live = false;
  assert.throws(() => handlers.post(service, identity, input), /matrix-unapproved/);
  assert.deepEqual(handlers.visible([post], fixture.actor, "synthetic-feed"), []);
  assert.equal(repo.all().length, 1);
});

test("privacy jobs bind every Sol 74 retention key and recheck before adapter disposal", () => {
  let live = true, purges = 0;
  const observed: string[] = [];
  const matrix = matrixFixture(...PRIVACY_STORES.flatMap(def =>
    [`privacy-delete-${def.id}`, `privacy-export-${def.id}`] as const));
  const worker = privacyWorker({ synthetic: true, retention: { "retention.alerts.seconds": 0n },
    adapters: [{ id: "alerts", synthetic: true, exportRows: () => [], retentionFacts: () => ({ hold: false, triggerAt: 0n }),
      tombstone() { live = false; }, purge() { purges++; }, pseudonymize() { assert.fail(); } }] },
  (hook, scope) => {
    observed.push((scope as { retentionKey: string }).retentionKey);
    return live ? matrix(hook, scope) : undefined;
  });
  const job = worker.create(fixture.actor, "delete", 101n);
  assert.deepEqual(observed, PRIVACY_STORES.map(def => def.retentionKey));
  assert.equal(worker.run(job.id, 101n)?.status, "review-required");
  assert.equal(live, false);
  assert.equal(purges, 0);
  assert.throws(() => worker.run(job.id, 101n), /matrix-unapproved/);
  assert.throws(() => worker.create(fixture.actor, "export", 101n), /matrix-unapproved/);
  assert.throws(() => worker.bundle(fixture.actor, job.id, 101n), /matrix-unapproved/);
});

test("revoked privacy status is withheld from both requester and orchestration reads", () => {
  const grant = matrixFixture(...PRIVACY_STORES.map(def => `privacy-export-${def.id}` as const));
  let live = true;
  const retention = { "retention.alerts.seconds": 10n };
  const phases = new Set<string>();
  const worker = privacyWorker({ synthetic: true, retention, adapters: [] }, (hook, request) => {
    const scope = request as {duration:bigint | string; operation:string; subject:string};
    assert.equal(scope.subject, fixture.actor);
    if (hook === "privacy-export-alerts") {
      assert.equal(scope.duration, 10n);
      phases.add(scope.operation);
    }
    return live ? grant(hook, request) : undefined;
  });
  retention["retention.alerts.seconds"] = 20n;
  const job = worker.create(fixture.actor, "export", 101n);
  assert.equal(worker.get(fixture.actor, job.id)?.id, job.id);
  assert.equal(worker.getAdmin(job.id)?.id, job.id);
  assert.deepEqual([...phases], ["create","status","admin-status"]);
  live = false;
  assert.throws(() => worker.get(fixture.actor, job.id), /matrix-unapproved/);
  assert.throws(() => worker.getAdmin(job.id), /matrix-unapproved/);
});
