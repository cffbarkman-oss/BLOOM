import assert from "node:assert/strict";
import test from "node:test";
import { inspect } from "node:util";
import { InMemoryCommunityRepository, PostingService, type CommunityIdentity, type CommunityRecord } from "@bark/community";
import { PRIVACY_STORES, PrivacyRequests, type PrivacyRequestKind, type PrivacyRequestsOptions,
  type PrivacyStorePort } from "@bark/compliance";
import type { Hook, MatrixSource } from "../src/hooks.js";
import { privacyWorker } from "../src/privacy.js";
import { publicationHooks } from "../src/publication.js";
import { SyntheticTermsReview, checkSyntheticAcceptance, type Acceptance, type Terms } from "../src/review.js";
import { matrixFixture } from "../test-kit/index.js";

// Inputs that a caller, an adapter or an evidence source can still change after handing them over.
// Subjects are synthetic and clocks are injected. Nothing here clears real use.
// The hook reads a throwing source as an outage, so each source below records and the test asserts outside it.
const subject = "synthetic-subject", projectId = "synthetic-project", at = "2026-01-01T00:00:00.000Z";
const terms: Terms = Object.freeze({ scope: "synthetic-scope", version: "V1", hash: "0123456789abcdef".repeat(4) });
const accepted: Acceptance = Object.freeze({ synthetic: true, lane: "synthetic", profile: "test", subject, ...terms, acceptedAt: 100n });
/** A value the types forbid, handed over as a careless or hostile caller would. */
const forced = <T>(value: unknown): T => value as T;
const exactly = (message: string) => ({ name: "Error", message });
const refusal = exactly("terms-acceptance-required"), mismatch = exactly("terms-mismatch");
const text = (value: unknown) => inspect(value, { depth: null, breakLength: Infinity });

// --- acceptance: the subject and the current terms ---

const spaces = ["\t", "\n", "\v", "\f", "\r", " ", "\u00a0", "\u1680", "\u2003", "\u2028", "\u2029", "\u202f", "\u205f", "\u3000", "\ufeff"];
const unnamed: readonly unknown[] = [undefined, null, false, true, 0, 7, NaN, 7n, Symbol("synthetic"), {}, [], [subject],
  new String(subject), () => subject, { toString: () => subject, trim: () => subject }, "", ...spaces, spaces.join("")];

test("a blank or non-text subject is refused even if the record repeats it", () => {
  for (const who of unnamed.map(value => forced<string>(value))) {
    // The record holds the same value, so only the subject's own check can refuse.
    const record = { ...accepted, subject: who };
    for (const grantedAt of [undefined, 100n])
      assert.throws(() => checkSyntheticAcceptance(record, who, terms, 100n, grantedAt), refusal, text(who));
  }
  const { subject: _absent, ...anonymous } = accepted;
  assert.throws(() => checkSyntheticAcceptance(forced(anonymous), forced(undefined), terms, 100n), refusal);
});

test("the check refuses exactly the subjects the store refuses to record", () => {
  const verdicts = (who: string) => {
    const passes = (call: () => unknown) => { try { call(); return true; } catch { return false; } };
    return [passes(() => checkSyntheticAcceptance({ ...accepted, subject: who }, who, terms, 100n)),
      passes(() => new SyntheticTermsReview(() => 100n).accept(who, terms, terms))];
  };
  for (const who of unnamed) assert.deepEqual(verdicts(forced(who)), [false, false], text(who));
  // Padding, case and invisible marks are part of an opaque name. Neither side trims or cleans it.
  for (const who of [subject, ` ${subject}\t`, "0", "undefined", "null", "\0", "\u200b", "[]", "__proto__"])
    assert.deepEqual(verdicts(who), [true, true], text(who));
});

test("current terms that are not an object get the documented refusal at every entry", () => {
  const fields = { ...terms };
  // The last one carries every matching field, so only its kind is wrong.
  const absent: readonly unknown[] = [null, undefined, false, true, 0, 1n, NaN, "", terms.scope, Symbol("synthetic"), () => terms,
    Object.assign(() => undefined, fields)];
  const store = new SyntheticTermsReview(() => 100n);
  const receipt = store.accept(subject, terms, terms);
  for (const current of absent.map(value => forced<Terms>(value))) {
    for (const record of [accepted, receipt, undefined])
      assert.throws(() => checkSyntheticAcceptance(record, subject, current, 100n), refusal, text(current));
    assert.throws(() => store.requireBeforeConsent(subject, current), refusal, text(current));
    assert.throws(() => store.accept(subject, terms, current), mismatch, text(current));
    // The refused calls left the earlier acceptance as it was.
    store.requireBeforeConsent(subject, terms, 100n);
  }
  // The same fields on an ordinary object do pass.
  checkSyntheticAcceptance(accepted, subject, fields, 100n);
});

test("absent terms never outrank a broken clock and never stop it from moving on", () => {
  let now: unknown = 100n;
  const store = new SyntheticTermsReview(() => forced(now)), ask = () => store.requireBeforeConsent(subject, forced(null));
  store.accept(subject, terms, terms);
  for (now of [99n, -1n, 100, undefined]) assert.throws(ask, exactly("clock-unavailable"), text(now));
  now = 200n;
  assert.throws(ask, refusal);
  now = 199n;
  assert.throws(() => store.requireBeforeConsent(subject, terms), exactly("clock-unavailable"));
});

// --- privacy: an adapter relabelled after construction ---

const permitPrivacy = matrixFixture(...PRIVACY_STORES.flatMap(def => [`privacy-export-${def.id}`, `privacy-delete-${def.id}`] as const));
const everyRetention = Object.freeze(Object.fromEntries(PRIVACY_STORES.map(def => [def.retentionKey, 10n])));
type Step = "exportRows" | "retentionFacts" | "tombstone" | "purge" | "pseudonymize";

/** An adapter whose label sits behind an accessor. Every read of it and every step land in one trace. */
class Labelled implements PrivacyStorePort {
  label: unknown = true;
  constructor(readonly id: string, readonly trace: string[], readonly during: (step: Step, adapter: Labelled) => void) {}
  get synthetic(): true { this.trace.push(`${this.id} label ${String(this.label)}`); return this.label as true; }
  #step(step: Step, who: string) { this.trace.push(`${this.id} ${step} ${who}`); this.during(step, this); }
  exportRows(who: string) { this.#step("exportRows", who); return []; }
  retentionFacts(who: string) { this.#step("retentionFacts", who); return { hold: false, triggerAt: 0n }; }
  tombstone(who: string) { this.#step("tombstone", who); }
  purge(who: string) { this.#step("purge", who); }
  pseudonymize(who: string) { this.#step("pseudonymize", who); }
}
type Build = (options: PrivacyRequestsOptions) => PrivacyRequests;
const base: Build = options => new PrivacyRequests(options), worker: Build = options => privacyWorker(options, permitPrivacy);
const storeIds = PRIVACY_STORES.map(def => def.id).filter(id => id !== "privacy-requests");

/** One job over three runs. The hooks relabel adapters between the calls or in the middle of a step. */
function life(build: Build, kind: PrivacyRequestKind, change: { opened?: (all: readonly Labelled[]) => void;
  created?: (all: readonly Labelled[]) => void; during?: (step: Step, adapter: Labelled) => void; ran?: (all: readonly Labelled[]) => void }) {
  const trace: string[] = [];
  const adapters = storeIds.map(id => new Labelled(id, trace, change.during ?? (() => {})));
  const jobs = build({ synthetic: true, retention: everyRetention, adapters });
  change.opened?.(adapters);
  const job = jobs.create(subject, kind, 101n);
  change.created?.(adapters);
  const outcomes = [101n, 102n, 103n].map(now => {
    trace.push(`run ${now}`);
    const result = jobs.run(job.id, now);
    change.ran?.(adapters);
    return { status: result?.status, stores: result?.stores.map(store => [store.storeId, store.status, store.reason]),
      bundled: jobs.bundle(subject, job.id, now) !== null };
  });
  return { trace, outcomes };
}

test("a worker follows every relabelling exactly as the base service does", () => {
  const relabel = (label: unknown, id?: string) => (all: readonly Labelled[]) => {
    for (const adapter of all) if (id === undefined || adapter.id === id) adapter.label = label;
  };
  const steps: Record<PrivacyRequestKind, readonly Step[]> = { export: ["exportRows"], delete: ["retentionFacts", "tombstone", "purge", "pseudonymize"] };
  let compared = 0;
  for (const kind of ["export", "delete"] as const) for (const label of [false, undefined, null, 0, 1, "true", {}, Object(true), true]) {
    const scripts: Parameters<typeof life>[2][] = [
      { opened: relabel(label) }, { created: relabel(label) }, { ran: relabel(label) },
      // One store at a time needs only one wrong label: the kinds of label are covered by the other scripts.
      ...(label === false ? storeIds.map(id => ({ created: relabel(label, id) })) : []),
      ...steps[kind].map(step => ({ during: (now: Step, adapter: Labelled) => { if (now === step) adapter.label = label; } })),
      // Withdrawn before the first run and put back before the second.
      { created: relabel(label), ran: relabel(true) },
    ];
    for (const [position, script] of scripts.entries()) {
      // Every label read is in the trace, so a remembered label shows even if no outcome changed.
      assert.deepEqual(life(worker, kind, script), life(base, kind, script), `${kind} ${text(label)} script ${position}`);
      compared++;
    }
  }
  // Four scripts and one per step for each of nine labels, then every store alone, both for each kind.
  assert.equal(compared, 9 * (4 + steps.export.length) + 9 * (4 + steps.delete.length) + 2 * storeIds.length);
});

test("a withdrawn label closes the store at once and a restored one reopens it", () => {
  for (const label of [false, 1, "true", undefined]) for (const kind of ["export", "delete"] as const) {
    const trace: string[] = [], alerts = new Labelled("alerts", trace, () => {}), asked: string[] = [];
    const jobs = privacyWorker({ synthetic: true, retention: everyRetention, adapters: [alerts] }, (hook, scope) => {
      const { operation } = scope as { operation: string };
      if (hook === `privacy-${kind}-alerts`) asked.push(operation);
      return permitPrivacy(hook, scope);
    });
    const job = jobs.create(subject, kind, 101n);
    const run = (now: bigint) => {
      trace.length = 0;
      asked.length = 0;
      const store = jobs.run(job.id, now)?.stores.find(entry => entry.storeId === "alerts");
      return [store?.status, store?.reason];
    };
    alerts.label = label;
    assert.deepEqual(run(101n), ["unavailable", "store-unavailable"], `${kind} ${text(label)}`);
    // The label was read once. Nothing was asked of the adapter or about it.
    assert.deepEqual([trace, asked], [[`alerts label ${String(label)}`], ["run"]]);
    alerts.label = true;
    assert.deepEqual(run(102n), [kind === "export" ? "exported" : "purged", undefined]);
    const done = kind === "export" ? ["exportRows"] : ["retentionFacts", "tombstone", "purge"];
    assert.deepEqual(trace, ["alerts label true", ...done.map(step => `alerts ${step} ${subject}`)]);
    assert.deepEqual(asked, ["run", ...done]);
  }
});

test("a label that is already wrong at construction is refused and a throwing one is not hidden", () => {
  for (const label of [false, 1, "true", undefined, null]) {
    const alerts = new Labelled("alerts", [], () => {});
    alerts.label = label;
    for (const build of [base, worker]) assert.throws(() => build({ synthetic: true, retention: {}, adapters: [alerts] }),
      { name: "TypeError", message: "invalid privacy adapter inventory" }, text(label));
  }
  const outage = new Error("synthetic label outage");
  for (const build of [base, worker]) {
    let broken = false;
    const trace: string[] = [], alerts = new Labelled("alerts", trace, () => {});
    Object.defineProperty(alerts, "synthetic", { get() { if (broken) throw outage; return true; } });
    const jobs = build({ synthetic: true, retention: everyRetention, adapters: [alerts] }), job = jobs.create(subject, "delete", 101n);
    broken = true;
    assert.throws(() => jobs.run(job.id, 101n), error => error === outage);
    assert.deepEqual(trace, []);
  }
});

test("an adapter that changes its id is still judged as the store it was found for", () => {
  // The first read says alerts. Every later read says ledger, where a deletion ends another way.
  let reads = 0;
  const trace: string[] = [], alerts = new Labelled("alerts", trace, () => {}), asked: string[] = [];
  Object.defineProperty(alerts, "id", { get: () => reads++ === 0 ? "alerts" : "ledger" });
  const jobs = privacyWorker({ synthetic: true, retention: everyRetention, adapters: [alerts] }, (hook, scope) => {
    const { operation } = scope as { operation: string };
    if (operation !== "create" && operation !== "run") asked.push(`${hook} ${operation}`);
    return permitPrivacy(hook, scope);
  });
  const result = jobs.run(jobs.create(subject, "delete", 101n).id, 101n);
  const status = (id: string) => result?.stores.find(store => store.storeId === id)?.status;
  assert.deepEqual([status("alerts"), status("ledger")], ["purged", "unavailable"]);
  assert.deepEqual(asked, ["retentionFacts", "tombstone", "purge"].map(step => `privacy-delete-alerts ${step}`));
});

// --- publication: a source that writes to its scope ---

const identity: CommunityIdentity = { principalId: subject, roles: [], chatProjects: [projectId],
  credential: { id: "synthetic-credential", scopes: ["read"] } };
const post = { projectId, kind: "chat", text: "synthetic text", source: { origin: "bark" }, idempotencyKey: "synthetic-retry" };
type Handlers = ReturnType<typeof publicationHooks>;
type Route = Exclude<keyof Handlers, "visible" | "reuse">;
// A full Record: a new publication route fails typecheck until it is listed here.
const routes: Record<Route, { hook: Hook; member: string; args: () => unknown[] }> = {
  review: { hook: "listing-admit", member: "review", args: () => [{ projectId, origin: { status: "unknown" } }, subject, at] },
  delist: { hook: "listing-remove", member: "delist", args: () => [projectId, "listing-policy", subject, at] },
  admit: { hook: "listing-admit", member: "decide", args: () => ["synthetic-listing", subject, at, { evidenceRefs: ["synthetic-evidence"] }] },
  remove: { hook: "listing-remove", member: "remove", args: () => ["synthetic-listing", "listing-policy", subject, at] },
  post: { hook: "community-post", member: "post", args: () => [identity, post] },
  publish: { hook: "publication", member: "publish",
    args: () => [subject, projectId, "synthetic-post", "synthetic-retry", { expectedVersion: 1, revision: 2n ** 64n }] },
};
const routeNames = Object.keys(routes) as Route[];
const permitPublication = matrixFixture("listing-admit", "listing-remove", "community-post", "publication");
/** Send fresh arguments down one route. The caller keeps `args` to see what became of them. */
function send(route: Route, source: MatrixSource, args: unknown[]) {
  const reached: unknown[][] = [];
  const service = { [routes[route].member]: (...given: unknown[]) => { reached.push(given); return "synthetic-receipt"; } };
  const call = () => forced<(service: unknown, ...args: unknown[]) => unknown>(publicationHooks(source)[route])(service, ...args);
  return { reached, call };
}
/** The domain got the caller's own values, each unchanged and in its own place. */
function assertIntact(route: Route, reached: readonly unknown[][], args: readonly unknown[], label: string) {
  assert.deepEqual(reached, [routes[route].args()], label);
  args.forEach((value, position) => assert.equal(reached[0]?.[position], value, label));
}

test("no way of writing to the argument list reaches the domain on any route", () => {
  const writes: Record<string, (list: unknown[]) => unknown> = {
    "index": list => { list[1] = "synthetic-other"; }, "push": list => list.push("synthetic-extra"), "pop": list => list.pop(),
    "shift": list => list.shift(), "length": list => { list.length = 0; }, "reverse": list => list.reverse(),
    "splice": list => list.splice(0, 2, "synthetic-other"), "fill": list => list.fill("synthetic-other"),
    "delete": list => { delete list[0]; }, "assign": list => Object.assign(list, ["synthetic-other"]),
    "define": list => Object.defineProperty(list, 0, { value: "synthetic-other" }),
    "iterator": list => { list[Symbol.iterator] = () => ["synthetic-other"][Symbol.iterator](); },
    "prototype": list => Object.setPrototypeOf(list, null),
  };
  for (const route of routeNames) for (const [name, write] of Object.entries(writes)) {
    const label = `${route} ${name}`, args = routes[route].args(), caught: unknown[] = [];
    // Left to throw, the write is an outage of the source. The domain never hears of the call.
    const failing = send(route, (hook, scope) => { write(scope as unknown[]); return permitPublication(hook, scope); }, args);
    assert.throws(failing.call, exactly("eligibility-unavailable"), label);
    assert.deepEqual(failing.reached, [], label);
    // Swallowed, it changes nothing and the grant holds for the arguments as they were.
    const hiding = send(route, (hook, scope) => {
      try { write(scope as unknown[]); } catch (error) { caught.push(error); }
      return permitPublication(hook, scope);
    }, args);
    assert.equal(hiding.call(), "synthetic-receipt", label);
    assert.ok(caught.length === 1 && caught[0] instanceof TypeError, label);
    assertIntact(route, hiding.reached, args, label);
  }
});

test("every call gives the source its own frozen list of the caller's values", () => {
  // The last value is of a kind that no copying of contents could carry.
  const odd = Object.freeze([undefined, null, 2n ** 64n, Symbol("synthetic"), () => "synthetic", new Proxy({}, {})]);
  for (const route of routeNames) {
    const args = [...routes[route].args(), ...odd], scopes: (readonly unknown[])[] = [];
    const { reached, call } = send(route, (hook, scope) => { scopes.push(scope as unknown[]); return permitPublication(hook, scope); }, args);
    for (let round = 0; round < 3; round++) assert.equal(call(), "synthetic-receipt");
    // A list per call, so a source that keeps one holds nothing a later question will use.
    assert.deepEqual([scopes.length, new Set(scopes).size, reached.length], [3, 3, 3], route);
    assert.ok(scopes.every(list => Object.isFrozen(list)), route);
    for (const list of [...scopes, ...reached]) {
      assert.equal(list.length, args.length, route);
      // By reference: the host is asked about the very objects the domain gets.
      list.forEach((value, position) => assert.ok(Object.is(value, args[position]), `${route} ${position}`));
    }
  }
});

test("the real posting service stores the caller's post although the source names another author", () => {
  const repository = new InMemoryCommunityRepository<CommunityRecord>(() => at), service = new PostingService(repository, () => 101);
  const other: CommunityIdentity = { ...identity, principalId: "synthetic-other", chatProjects: ["synthetic-other-project"] };
  const input = forced<Parameters<PostingService["post"]>[1]>(post), written: boolean[] = [];
  const handlers = publicationHooks((hook, scope) => {
    // Both replacements fit together, so the service itself would accept them.
    const swapped = [other, { ...post, projectId: "synthetic-other-project", text: "synthetic replacement" }];
    swapped.forEach((value, position) => written.push(Reflect.set(scope as unknown[], position, value)));
    return permitPublication(hook, scope);
  });
  const stored = handlers.post(service, identity, input);
  assert.deepEqual(written, [false, false]);
  assert.deepEqual([stored.authorId, stored.projectId, stored.content.map(node => node.text).join("")], [subject, projectId, "synthetic text"]);
  assert.equal(repository.all().length, 1);
});
