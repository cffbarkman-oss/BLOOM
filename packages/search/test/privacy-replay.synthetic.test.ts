import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { PrivacyRequests } from "@bark/compliance";
import { FileCommunityRepository, SocialService, type CommunityIdentity, type SocialRecord } from "@bark/community";
import { MessagingService, type MessagingRecord } from "@bark/messaging";
import { FileRepository } from "@bark/project";
import {
  createVenueRegistry, FixtureReplaySource, managedProjectView, projectEvents,
  type FixtureEvent, type PrivacyVisibility,
} from "@bark/projection";
import { SearchIndex, SearchSources, type ProjectSearchMetadata } from "../src/index.js";

const fixture = { synthetic: true, subject: "synthetic-alder", other: "synthetic-birch",
  project: "synthetic-project", otherProject: "synthetic-other-project", mint: "SyntheticMint",
  at: 1700000000 } as const;
const clock = () => fixture.at;
const iso = () => new Date(clock() * 1000).toISOString();
const identity = (principalId: string): CommunityIdentity => ({
  principalId, credential: { id: "synthetic-credential-" + principalId, scopes: ["read"] },
  chatProjects: [], roles: [],
});
const author = identity(fixture.subject), other = identity(fixture.other);
const actors = [author, other];
type Marker = { id: string; synthetic: true; state: "tombstoned" };
const marker = (subject: string): Marker => ({ id: subject, synthetic: true, state: "tombstoned" });

function sidecar(load: () => FileRepository<Marker> | null): PrivacyVisibility {
  return {
    synthetic: true,
    state(subject) {
      const journal = load();
      if (!journal || !actors.some(actor => actor.principalId === subject)) return "unknown";
      const record = journal.get(subject)?.value;
      if (record === undefined) return "active";
      return record.synthetic === true && record.id === subject && record.state === "tombstoned" ?
        "tombstoned" : "unknown";
    },
  };
}

const registry = createVenueRegistry([{ programId: "synthetic-program", name: "Synthetic venue", role: "curve", accounts: {} }]);
function event(projectId: string, mint: string, n: number): FixtureEvent {
  return {
    synthetic: true, id: "synthetic-signature-" + n + ":pumpfun:launch:0", signature: "synthetic-signature-" + n, index: 0, slot: n,
    blockTime: clock(), observedAt: iso(), kind: "launch", source: "pumpfun", programId: "synthetic-program",
    commitment: "finalized", chain: "solana-localnet", projectId, mint,
    payload: { type: "launch", creatorAddress: "synthetic-address-" + n },
  };
}
const events = [event(fixture.project, fixture.mint, 1), event(fixture.otherProject, "SyntheticOtherMint", 2)];
const replay = () => projectEvents(new FixtureReplaySource(events), registry);
const ownerOf = (projectId: string) =>
  projectId === fixture.project ? fixture.subject : projectId === fixture.otherProject ? fixture.other : null;

test("managed project replay honors separate deletion journal", t => {
  const dir = mkdtempSync(join(tmpdir(), "bark-privacy-projection-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, "markers.synthetic.jsonl");
  let journal = new FileRepository<Marker>(path, iso);
  const privacy = sidecar(() => journal);
  const raw = replay();
  assert.deepEqual([...managedProjectView(raw, ownerOf, privacy).keys()], [fixture.project, fixture.otherProject]);

  journal.append(marker(fixture.subject), 0);
  const bytes = readFileSync(path);
  journal = new FileRepository<Marker>(path, iso);
  const rebuilt = replay();
  assert.deepEqual(rebuilt, raw); // raw source facts are retained, never rewritten
  assert.deepEqual([...managedProjectView(rebuilt, ownerOf, privacy).keys()], [fixture.otherProject]);
  assert.deepEqual([...managedProjectView(replay(), () => null, privacy).keys()], []);
  assert.equal(raw.projects.get(fixture.project)?.finalized.launch.status, "observed");
  assert.deepEqual(readFileSync(path), bytes);
  assert.deepEqual([...managedProjectView(rebuilt, ownerOf, sidecar(() => null)).keys()], []);
});

test("deletion hides stale search and survives source rebuild", t => {
  const dir = mkdtempSync(join(tmpdir(), "bark-privacy-search-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const socialPath = join(dir, "social.synthetic.jsonl"), roomPath = join(dir, "rooms.synthetic.jsonl");
  const markerPath = join(dir, "markers.synthetic.jsonl");
  let journal: FileRepository<Marker> | null = new FileRepository<Marker>(markerPath, iso);
  const privacy = sidecar(() => journal);

  function compose() {
    const socialRepo = new FileCommunityRepository<SocialRecord>(socialPath, iso);
    const roomsRepo = new FileCommunityRepository<MessagingRecord>(roomPath, iso);
    const social = new SocialService(socialRepo, clock);
    const messaging = new MessagingService(roomsRepo, clock, {
      retentionSeconds: 60, windowSeconds: 60, accountMax: 10, roomMax: 10, requestMax: 2,
      relationship: () => "others", eligibility: () => ({ eligible: true, reason: "eligible" }),
    });
    const index = new SearchIndex(), projection = replay();
    const sources = new SearchSources(index, {
      synthetic: true, privacy, social, messaging,
      projection: () => projection, ownerIdentity: id => actors.find(actor => actor.principalId === id) ?? null,
      project: (id): ProjectSearchMetadata | null => {
        const owner = ownerOf(id);
        return owner ? {
          synthetic: true, project: {
            id, creatorId: owner, chain: "solana-localnet", tokenId: { status: "unknown" },
            identity: { name: owner === fixture.subject ? "Alder project" : "Birch project", symbol: "SYN", description: "Synthetic project" },
          }, origin: { status: "unknown" }, verification: { status: "unknown" },
        } : null;
      },
      discovery: () => ({ state: "visible", visibility: "public" }), canView: () => true,
    });
    const rebuild = () => {
      for (const event of events) sources.projectionEvent(event);
      for (const record of socialRepo.all()) sources.socialEvent(record);
      for (const record of roomsRepo.all()) sources.messagingEvent(record);
    };
    return { index, sources, rebuild, social, messaging };
  }
  let model = compose();
  for (const actor of actors) {
    model.social.upsertProfile(actor, { handle: actor === author ? "alder" : "birch", displayName: actor === author ? "Alder" : "Birch",
      bio: "Synthetic bio", privacy: { visibility: "public" } });
  }
  model.social.publish(author, { kind: "ruff", text: "Alder private sentinel", visibility: "public",
    link: { kind: "asset", id: fixture.mint } });
  model.messaging.createRoom(author, { kind: "group", title: "Alder room" });
  model.rebuild();
  const read = (q: string) => model.index.search(q, model.sources.audience(author));
  assert.equal(read("Alder").total, 5); // project + token + profile + post + room
  assert.equal(read(fixture.mint).total, 2);
  const untouched = read("Birch");
  assert.equal(untouched.total, 3);
  const sourceBytes = [readFileSync(socialPath), readFileSync(roomPath)];

  const empty = () => {
    for (const q of ["Alder", "sentinel", fixture.mint]) {
      const result = read(q);
      assert.deepEqual([result.total, result.items, result.suggestions], [0, [], []]);
      // Even an overly broad audience cannot bypass the once-bound sidecar.
      assert.equal(model.index.search(q, { viewerId: author.principalId, canView: () => true }).total, 0);
    }
  };
  assert.throws(() => model.sources.withdrawSubject(fixture.subject));
  const adapter = model.sources.privacyStore(
    () => ({ triggerAt: BigInt(clock()), hold: false }),
    subject => {
      if (journal!.get(subject) === undefined) journal!.append(marker(subject), 0);
      empty(); // marker committed, before the worker's index purge
    },
  );
  const ownRows = adapter.exportRows(fixture.subject);
  assert.equal(ownRows.length, 5);
  assert.ok(ownRows.every(row => row.fields.every(field => field.subject === fixture.subject)));
  assert.ok(!JSON.stringify(ownRows).includes("sentinel"));
  const worker = new PrivacyRequests({
    synthetic: true, adapters: [adapter], retention: { "retention.search.seconds": 0n },
  });
  const request = worker.create(fixture.subject, "delete", BigInt(clock()));
  const outcome = worker.run(request.id, BigInt(clock()));
  assert.equal(outcome?.status, "review-required"); // the other stores remain unavailable
  assert.deepEqual(outcome?.stores.find(store => store.storeId === "search"), {
    storeId: "search", status: "purged",
  });
  assert.deepEqual(adapter.exportRows(fixture.subject), []);
  assert.deepEqual(model.index.removeOwner(fixture.subject), []);
  model.rebuild(); // old events from all original stores
  assert.deepEqual(model.index.removeOwner(fixture.subject), []);
  empty();
  assert.deepEqual(read("Birch"), untouched);
  assert.throws(() => model.index.bindPrivacy({ synthetic: true, state: () => "active" }));

  journal = null;
  assert.throws(() => adapter.exportRows(fixture.other));
  assert.equal(read("Birch").total, 0); // unavailable restore marker journal denies
  model = compose();
  model.rebuild();
  empty();
  journal = new FileRepository<Marker>(markerPath, iso);
  model = compose(); // rebuild from original file journals and replayed deletion markers
  model.rebuild();
  empty();
  assert.deepEqual(read("Birch"), untouched);
  assert.deepEqual([readFileSync(socialPath), readFileSync(roomPath)], sourceBytes); // kept pending Q05
});

test.todo("TODO(frontier: F14) Q05/Q08 live store erasure and restore of all managed copies");
