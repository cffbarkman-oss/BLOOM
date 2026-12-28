import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { inspect, isDeepStrictEqual } from "node:util";
import { PRIVACY_STORES, loadEligibilityMatrix, type DenialReason, type PrivacyExportField, type PrivacyExportRow,
  type PrivacyRequestKind, type PrivacyRequestRecord, type PrivacyRequestsOptions, type PrivacyRetentionFacts,
  type PrivacyStoreId, type PrivacyStorePort } from "@bark/compliance";
import type { Hook, MatrixSource } from "../src/hooks.js";
import { privacyWorker } from "../src/privacy.js";
import { publicationHooks } from "../src/publication.js";

// Fail-closed edges of both compositions. Subjects are synthetic, clocks are injected. No keys and no network.
// Nothing here clears real use. The hook reads a throwing source as an outage, so an assertion failing inside
// a source would be lost. The sources below just note what they were asked.
const subject = "synthetic-subject", leaver = "synthetic-leaver", stranger = "synthetic-stranger";
const viewer = "synthetic-viewer", feed = "synthetic-feed", projectId = "synthetic-project", at = "2026-01-01T00:00:00.000Z";
type Evidence = NonNullable<ReturnType<MatrixSource>>;
type Handlers = ReturnType<typeof publicationHooks>;
/** A value the types forbid, handed over as a careless or hostile caller would. */
const forced = <T>(value: unknown): T => value as T;
const exactly = (message: string) => ({ name: "Error", message });
const text = (value: unknown) => inspect(value, { depth: null, maxArrayLength: null, breakLength: Infinity });

/** Freeze every nested object, so any write by the code under test throws. */
function deepFreeze<T>(value: T): T {
  if (typeof value === "object" && value !== null && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const inner of Object.values(value)) deepFreeze(inner);
  }
  return value;
}

// --- evidence ---

const privacyHooks = (kind: PrivacyRequestKind) => PRIVACY_STORES.map(def => `privacy-${kind}-${def.id}` as const);
const everyHook: readonly Hook[] = ["listing-admit", "listing-remove", "community-post", "publication", "promotion",
  ...privacyHooks("export"), ...privacyHooks("delete")];
const axes = { country: "synthetic-home", ageTier: "synthetic-tier", verificationLevel: "synthetic-level" };
const documentHash = "c".repeat(64);
const rows = (disposition: string, services: readonly string[] = everyHook) =>
  services.map(service => ({ ...axes, service: "synthetic-" + service, disposition }));
const policy = (list: readonly object[], change: object = {}) => ({ synthetic: true, schemaVersion: 1,
  id: "synthetic-edge-policy", generation: "1", effectiveAt: "100", expiresAt: "200", sourceDocumentHash: documentHash,
  approval: { approvedBy: "counsel", ownerApprovalRef: "synthetic-test-only", documentHash }, rows: list, ...change });
const granting = (list: readonly object[]): Evidence => ({ synthetic: true, profile: "test", now: 101n,
  matrix: loadEligibilityMatrix(policy(list)), context: { synthetic: true, deployment: "synthetic", ...axes } });

// The second territory is known to the matrix, but no hook under test is listed for it.
const permitted = granting([...rows("permit"), { ...rows("permit", ["quote"])[0], country: "synthetic-away" }]);
const only = { export: granting(rows("permit", privacyHooks("export"))), delete: granting(rows("permit", privacyHooks("delete"))) };
const located = (change: object): Evidence => ({ ...permitted, context: { ...permitted.context, ...change } });
const refusing = { deny: granting(rows("deny")), review: granting(rows("review-required")), other: granting(rows("permit", ["quote"])) };
type Refusal = DenialReason | "eligibility-unavailable";
// A full Record: a new denial reason fails typecheck until it is listed here.
const refusals: Record<Refusal, () => Evidence> = {
  "matrix-unapproved": () => ({ ...permitted, matrix: { ...permitted.matrix } }),
  "context-invalid": () => located({ country: "" }),
  "non-synthetic-context": () => located({ deployment: "production" }),
  "clock-unavailable": () => ({ ...permitted, now: -1n }),
  "matrix-not-effective": () => ({ ...permitted, now: 99n }),
  "matrix-expired": () => ({ ...permitted, now: 200n }),
  "unknown-service": () => refusing.other,
  "unknown-country": () => located({ country: "synthetic-elsewhere" }),
  "unknown-age": () => located({ ageTier: "synthetic-elsewhere" }),
  "unknown-verification": () => located({ verificationLevel: "synthetic-elsewhere" }),
  "scope-unlisted": () => located({ country: "synthetic-away" }),
  "row-refused": () => refusing.deny,
  "review-required": () => refusing.review,
  "eligibility-unavailable": () => { throw new Error("synthetic host outage"); },
};
const reasons = Object.keys(refusals) as Refusal[];

// --- a recorded privacy worker ---

interface Question { hook: Hook; subject: unknown; kind: PrivacyRequestKind; operation: string; retentionKey: string; duration: unknown }
const external = PRIVACY_STORES.filter(def => def.id !== "privacy-requests");
const everyRetention = Object.freeze(Object.fromEntries(PRIVACY_STORES.map(def => [def.retentionKey, 10n])));
const due: PrivacyRetentionFacts = Object.freeze({ hold: false, triggerAt: 0n });

/** An adapter with private state: a call without its receiver throws and leaves no line behind. */
class Shelf implements PrivacyStorePort {
  readonly synthetic = true;
  readonly #calls: string[];
  constructor(readonly id: string, calls: string[], readonly facts: () => PrivacyRetentionFacts,
    readonly content: (id: string) => readonly PrivacyExportRow[]) { this.#calls = calls; }
  #note(step: string, who: string) { this.#calls.push(`${this.id} ${step} ${who}`); }
  exportRows(who: string) { this.#note("exportRows", who); return this.content(this.id); }
  retentionFacts(who: string) { this.#note("retentionFacts", who); return this.facts(); }
  tombstone(who: string) { this.#note("tombstone", who); }
  purge(who: string) { this.#note("purge", who); }
  pseudonymize(who: string) { this.#note("pseudonymize", who); }
}

interface Setup {
  judge: (question: Question) => Evidence; retention: unknown; facts: () => PrivacyRetentionFacts;
  content: (id: string) => readonly PrivacyExportRow[]; order: readonly (typeof external)[number][];
}
/** A worker over every external store. Each question and each adapter call is kept in order. */
function open(change: Partial<Setup> = {}) {
  // Spread instead of default parameters: an explicit undefined must stay undefined.
  const { judge, retention, facts, content, order }: Setup = { judge: () => permitted, retention: everyRetention, facts: () => due,
    content: () => [], order: external, ...change };
  const calls: string[] = [], questions: Question[] = [], host = { judge };
  const options = Object.freeze({ synthetic: true, retention: forced<PrivacyRequestsOptions["retention"]>(retention),
    adapters: Object.freeze(order.map(def => Object.freeze(new Shelf(def.id, calls, facts, content)))) } as const);
  const worker = privacyWorker(options, (hook, scope) => {
    const question = { hook, ...scope as Omit<Question, "hook"> };
    questions.push(question);
    return host.judge(question);
  });
  return { worker, calls, questions, host };
}
const outcome = (job: PrivacyRequestRecord | null, id: PrivacyStoreId) => {
  const store = job?.stores.find(entry => entry.storeId === id);
  return [store?.status, store?.reason];
};
/** Every question passes, and there was at least one to pass. */
const all = (questions: readonly Question[], holds: (question: Question) => boolean) => questions.length > 0 && questions.every(holds);
/** Every distinct period the host was shown for one retention key. */
const told = (questions: readonly Question[], key: string) =>
  new Set(questions.filter(question => question.retentionKey === key).map(question => question.duration));
const callsTo = (calls: readonly string[], id: string) => calls.filter(line => line.startsWith(id + " ")).map(line => line.split(" ")[1]);

/** A finished export, a pending deletion, and every way to ask about either. */
function withJobs() {
  const bench = open(), { worker } = bench;
  const copy = worker.create(subject, "export", 101n), finished = worker.run(copy.id, 101n), bundle = worker.bundle(subject, copy.id, 101n);
  const erasure = worker.create(leaver, "delete", 101n), newcomer = "synthetic-newcomer";
  assert.equal(finished?.status, "complete");
  assert.notEqual(bundle, null);
  const surfaces: readonly { kind: PrivacyRequestKind; operation: string; who: string; call: () => unknown }[] = [
    { kind: "export", operation: "create", who: newcomer, call: () => worker.create(newcomer, "export", 101n) },
    { kind: "export", operation: "status", who: subject, call: () => worker.get(subject, copy.id) },
    { kind: "export", operation: "admin-status", who: subject, call: () => worker.getAdmin(copy.id) },
    { kind: "export", operation: "run", who: subject, call: () => worker.run(copy.id, 101n) },
    { kind: "export", operation: "bundle", who: subject, call: () => worker.bundle(subject, copy.id, 101n) },
    { kind: "delete", operation: "create", who: newcomer, call: () => worker.create(newcomer, "delete", 101n) },
    { kind: "delete", operation: "status", who: leaver, call: () => worker.get(leaver, erasure.id) },
    { kind: "delete", operation: "admin-status", who: leaver, call: () => worker.getAdmin(erasure.id) },
    { kind: "delete", operation: "run", who: leaver, call: () => worker.run(erasure.id, 101n) },
  ];
  /** Both jobs, the bundle and the stores are exactly as they were, and no refused request left a job. */
  const assertUnchanged = () => {
    bench.host.judge = () => permitted;
    assert.deepEqual(bench.calls, []);
    assert.equal(worker.getAdmin(copy.id), finished);
    assert.equal(worker.bundle(subject, copy.id, 101n), bundle);
    assert.equal(worker.getAdmin(erasure.id), erasure);
    // An open job would come back with its old time, so the later time proves these two are new.
    for (const kind of ["export", "delete"] as const) assert.equal(worker.create(newcomer, kind, 102n).createdAt, 102n);
  };
  bench.calls.length = 0;
  bench.questions.length = 0;
  return { ...bench, surfaces, assertUnchanged };
}

// --- privacy: missing or refused evidence ---

test("every refusal closes every job surface with its own reason and changes no job", () => {
  const { host, questions, surfaces, assertUnchanged } = withJobs();
  for (const reason of reasons) {
    host.judge = refusals[reason];
    for (const { kind, operation, who, call } of surfaces) {
      assert.throws(call, exactly(reason), `${kind} ${operation} ${reason}`);
      // Asked once, about the first store, with exactly the six facts a host needs.
      assert.deepEqual(questions.splice(0), [{ hook: `privacy-${kind}-alerts`, subject: who, kind, operation,
        retentionKey: "retention.alerts.seconds", duration: 10n }]);
    }
  }
  assertUnchanged();
});

test("each store can veto each job surface, and no surface asks only some of the stores", () => {
  const { host, questions, surfaces, assertUnchanged } = withJobs();
  for (const { kind, operation, call } of surfaces) {
    const hooks = privacyHooks(kind);
    hooks.forEach((vetoed, position) => {
      host.judge = ({ hook }) => hook === vetoed ? refusing.deny : permitted;
      assert.throws(call, exactly("row-refused"), `${operation} ${vetoed}`);
      assert.deepEqual(questions.splice(0).map(question => question.hook), hooks.slice(0, position + 1));
    });
  }
  assertUnchanged();
});

test("a job runs on grants of its own kind, down to each adapter step", () => {
  const steps: Record<string, string[]> = { purge: ["retentionFacts", "tombstone", "purge"],
    "retain-history": ["retentionFacts", "tombstone", "pseudonymize"], "review-required": [] };
  for (const kind of ["export", "delete"] as const) {
    const { worker, calls, questions, host } = open({ judge: () => only[kind] });
    const job = worker.create(subject, kind, 101n), result = worker.run(job.id, 101n);
    assert.equal(worker.get(subject, job.id), result);
    assert.equal(worker.getAdmin(job.id), result);
    assert.equal(result?.status, kind === "export" ? "complete" : "review-required");
    for (const { id, disposition } of external)
      assert.deepEqual(callsTo(calls, id), kind === "export" ? ["exportRows"] : steps[disposition], id);
    assert.ok(all(questions, question => question.hook.startsWith(`privacy-${kind}-`) && question.kind === kind));
    // The other kind's grants open none of it.
    host.judge = () => only[kind === "export" ? "delete" : "export"];
    for (const call of [() => worker.create(leaver, kind, 101n), () => worker.get(subject, job.id),
      () => worker.getAdmin(job.id), () => worker.run(job.id, 101n)]) assert.throws(call, exactly("unknown-service"));
  }
});

test("any refusal at one adapter step leaves only that step undone and spares every other store", () => {
  const table = [["exportRows", "export", "alerts", []], ["retentionFacts", "delete", "alerts", []],
    ["tombstone", "delete", "alerts", ["retentionFacts"]], ["purge", "delete", "alerts", ["retentionFacts", "tombstone"]],
    ["pseudonymize", "delete", "ledger", ["retentionFacts", "tombstone"]]] as const;
  for (const [step, kind, store, done] of table) {
    const run = (judge: (question: Question) => Evidence) => {
      const { worker, calls } = open({ judge }), job = worker.create(subject, kind, 101n);
      return { result: worker.run(job.id, 101n), bundle: worker.bundle(subject, job.id, 101n), calls };
    };
    const others = (calls: readonly string[]) => calls.filter(line => !line.startsWith(store + " "));
    const control = run(() => permitted);
    assert.ok(callsTo(control.calls, store).includes(step));
    for (const reason of reasons) {
      const label = `${step} ${reason}`;
      const { result, bundle, calls } = run(({ hook, operation }) =>
        operation === step && hook === `privacy-${kind}-${store}` ? refusals[reason]() : permitted);
      assert.deepEqual(callsTo(calls, store), done, label);
      // A written tombstone stays on record. Without one the store was never reached.
      assert.deepEqual(outcome(result, store), [done.length === 2 ? "tombstoned" : "unavailable", "adapter-failed"], label);
      assert.deepEqual(others(calls), others(control.calls), label);
      assert.deepEqual([result?.status, bundle], ["review-required", null], label);
    }
  }
});

// --- privacy: malformed requests ---

test("a job id or subject that is not exactly right finds nothing and tells the host nothing", () => {
  const { worker, calls, questions } = open();
  const job = worker.create(subject, "export", 101n);
  worker.run(job.id, 101n);
  const bundle = worker.bundle(subject, job.id, 101n);
  assert.notEqual(bundle, null);
  calls.length = 0;
  questions.length = 0;
  const near = (value: string): unknown[] => [value.toUpperCase(), ` ${value}`, `${value}\n`, `${value}\u200b`, value.slice(0, -1),
    [value], new String(value), { toString: () => value }];
  const never = [undefined, null, "", 0, 1n, true, {}, Symbol("synthetic"), "__proto__", "constructor"];
  // An id drawn without letters equals its own upper case. An exact copy is no near miss.
  const ids = [...near(job.id), `{${job.id}}`, `urn:uuid:${job.id}`, ...never].filter(id => id !== job.id);
  for (const id of ids.map(id => forced<string>(id))) {
    for (const read of [() => worker.get(subject, id), () => worker.getAdmin(id), () => worker.run(id, 101n)])
      assert.equal(read(), null, text(id));
    assert.equal(questions.length, 0, text(id));
    // A bundle read asks about its own caller first, so it cannot reveal which ids exist.
    assert.equal(worker.bundle(subject, id, 101n), null, text(id));
    assert.equal(questions.splice(0).length, PRIVACY_STORES.length);
  }
  for (const who of [stranger, ...near(subject), ...never].map(value => forced<string>(value))) {
    assert.equal(worker.get(who, job.id), null, text(who));
    assert.equal(questions.length, 0, text(who));
    assert.equal(worker.bundle(who, job.id, 101n), null, text(who));
    // The host hears the caller's own spelling, not the owner's name.
    assert.ok(all(questions.splice(0), question => question.subject === who), text(who));
  }
  assert.deepEqual(calls, []);
  assert.equal(worker.bundle(subject, job.id, 101n), bundle);
});

test("a time that is not a current whole second starts, runs and discloses nothing", () => {
  const { worker, calls } = open(), unavailable = { name: "RangeError", message: "privacy clock unavailable" };
  const finished = worker.create(subject, "export", 101n), waiting = worker.create(leaver, "delete", 101n);
  worker.run(finished.id, 101n);
  const bundle = worker.bundle(subject, finished.id, 101n);
  assert.notEqual(bundle, null);
  calls.length = 0;
  const times = [101, 101.5, "101", "", true, null, undefined, NaN, Infinity, [101n], new Date(101_000), { valueOf: () => 101n },
    Object(101n), -1n, 0n, 100n];
  for (const now of times.map(value => forced<bigint>(value))) {
    assert.throws(() => worker.create(stranger, "delete", now), unavailable, text(now));
    for (const { id } of [finished, waiting]) assert.throws(() => worker.run(id, now), unavailable, text(now));
    assert.equal(worker.bundle(subject, finished.id, now), null, text(now));
  }
  assert.deepEqual(calls, []);
  assert.equal(worker.getAdmin(waiting.id), waiting);
  // No refused time moved the clock forward, lost the bundle or stored a request.
  assert.equal(worker.bundle(subject, finished.id, 101n), bundle);
  assert.equal(worker.create(stranger, "delete", 102n).createdAt, 102n);
  assert.equal(outcome(worker.run(waiting.id, 102n), "alerts")[0], "purged");
  // Before any clock was seen, second zero is a valid time and minus one is not.
  const early = open(), first = early.worker.create(subject, "export", 0n);
  assert.throws(() => early.worker.run(first.id, -1n), unavailable);
  assert.throws(() => open().worker.create(subject, "export", -1n), unavailable);
  assert.deepEqual(early.calls, []);
  assert.equal(early.worker.run(first.id, 0n)?.status, "complete");
  assert.equal(early.worker.bundle(subject, first.id, -1n), null);
  assert.notEqual(early.worker.bundle(subject, first.id, 0n), null);
});

test("a malformed request is refused for its evidence first and for its shape second", () => {
  const { worker, calls, questions, host } = open(), shape = { name: "TypeError", message: "invalid privacy request" };
  const longest = "s".repeat(256);
  const subjects = ["", " ", "two words", ` ${subject}`, `${subject}\n`, `${subject}\u200b`, "s\u00fcbject", longest + "s",
    undefined, null, 7, 7n, {}, [subject], new String(subject)];
  for (const who of subjects.map(value => forced<string>(value))) for (const kind of ["export", "delete"] as const) {
    host.judge = refusals["matrix-unapproved"];
    // Even a broken clock beside the broken subject does not outrank missing evidence.
    assert.throws(() => worker.create(who, kind, forced(undefined)), exactly("matrix-unapproved"), text(who));
    host.judge = () => permitted;
    questions.length = 0;
    assert.throws(() => worker.create(who, kind, 101n), shape, text(who));
    // The host judged the value as it came, neither trimmed nor turned into text.
    assert.ok(questions.length === PRIVACY_STORES.length && all(questions, question => question.subject === who), text(who));
  }
  // A kind has no spelling variants, because no store has a hook for them.
  const kinds = { "unknown-service": ["exports", "erase", "constructor", undefined, null],
    "context-invalid": ["", "Export", " export", "export "] };
  for (const [reason, list] of Object.entries(kinds)) for (const kind of list)
    assert.throws(() => worker.create(subject, forced(kind), 101n), exactly(reason), String(kind));
  assert.deepEqual(calls, []);
  assert.equal(worker.create(longest, "export", 101n).subject, longest);
});

// --- privacy: malformed retention matrix ---

test("a retention entry that is not whole bigint seconds stays unresolved and never becomes a period", () => {
  const key = "retention.alerts.seconds", { [key]: _alerts, ...others } = everyRetention;
  const unresolved = ["review-required", "retention-unresolved"];
  const judged = (retention: unknown, kind: PrivacyRequestKind) => {
    const { worker, calls, questions } = open({ retention }), job = worker.create(subject, kind, 101n), result = worker.run(job.id, 101n);
    return { alerts: outcome(result, "alerts"), status: result?.status, bundled: worker.bundle(subject, job.id, 101n) !== null,
      calls: callsTo(calls, "alerts"), told: told(questions, key) };
  };
  const entries: [string, object, unknown][] = [["absent", {}, "unresolved"],
    ["other case", { "retention.ALERTS.seconds": 0n }, "unresolved"],
    ["store name only", { alerts: 0n }, "unresolved"], ["other unit", { "retention.alerts.days": 0n }, "unresolved"],
    ...[-1n, 0, 10, 10.5, NaN, Infinity, "0", "10", "", "unresolved", true, false, {}, Object(0n), [0n]].map(value =>
      [text(value), { [key]: value }, value] as [string, object, unknown]),
    ["undefined", { [key]: undefined }, "unresolved"], ["null", { [key]: null }, "unresolved"]];
  for (const [label, entry, shown] of entries) {
    const retention = Object.freeze({ ...others, ...entry });
    // The host sees the broken entry as it is and may refuse it. The job never reads it as time.
    assert.deepEqual(judged(retention, "export"),
      { alerts: unresolved, status: "review-required", bundled: false, calls: [], told: new Set([shown]) }, label);
    const erased = judged(retention, "delete");
    assert.deepEqual([erased.alerts, erased.calls, erased.told], [unresolved, [], new Set([shown])], label);
  }
  // An entry the record only inherits is absent too.
  const inherited = judged(Object.assign(Object.create({ [key]: 0n }) as object, others), "delete");
  assert.deepEqual([inherited.alerts, inherited.calls, inherited.told], [unresolved, [], new Set(["unresolved"])]);
  // Whole seconds do count, even zero and very long ones: only the shape was at fault above.
  for (const [period, disposal] of [[0n, ["purged", undefined]], [101n, ["purged", undefined]],
    [102n, ["review-required", "retention-window"]], [2n ** 64n, ["review-required", "retention-window"]]] as const) {
    const copied = judged({ ...others, [key]: period }, "export");
    assert.deepEqual([copied.alerts, copied.status, copied.bundled], [["exported", undefined], "complete", true]);
    assert.deepEqual(copied.told, new Set([period]));
    assert.deepEqual(judged({ ...others, [key]: period }, "delete").alerts, disposal);
  }
});

test("a missing retention matrix resolves no store, so nothing is read, bundled or disposed", () => {
  const missing = [undefined, null, {}, [], [0n], "0", 0, 0n, true, new Map(Object.entries(everyRetention)), () => everyRetention];
  for (const retention of missing) {
    for (const kind of ["export", "delete"] as const) {
      const { worker, calls, questions } = open({ retention }), job = worker.create(subject, kind, 101n);
      const result = worker.run(job.id, 101n);
      assert.deepEqual(calls, [], text(retention));
      assert.ok(all(questions, question => question.duration === "unresolved"), text(retention));
      assert.equal(result?.status, "review-required");
      assert.deepEqual(result?.stores.map(store => store.storeId), PRIVACY_STORES.map(def => def.id));
      for (const store of result?.stores ?? []) {
        const guarded = kind === "delete" && (store.storeId === "auth-keys" || store.storeId === "auth-bindings");
        const reason = guarded ? "protected-store" : "retention-unresolved";
        assert.deepEqual([store.status, store.reason], ["review-required", reason], store.storeId);
      }
      assert.equal(worker.bundle(subject, job.id, 101n), null);
    }
  }
});

test("the job applies the period the host judged, even when the record changes", () => {
  let reads = 0;
  // A hostile record: a long period for the first reader and none for anybody after that.
  const retention = Object.defineProperty({ ...everyRetention }, "retention.alerts.seconds",
    { enumerable: true, get: () => reads++ === 0 ? 1_000n : 0n });
  const { worker, calls, questions } = open({ retention });
  assert.equal(reads, 1);
  const result = worker.run(worker.create(subject, "delete", 101n).id, 101n);
  assert.deepEqual(outcome(result, "alerts"), ["review-required", "retention-window"]);
  assert.deepEqual(told(questions, "retention.alerts.seconds"), new Set([1_000n]));
  assert.deepEqual([callsTo(calls, "alerts"), reads], [["retentionFacts"], 1]);
});

test("a host that rewrites its question changes neither the job nor the next question", () => {
  const asked: Question[] = [], work: string[] = [];
  const worker = privacyWorker({ synthetic: true, retention: everyRetention,
    adapters: external.map(def => new Shelf(def.id, work, () => due, () => [])) }, (hook, scope) => {
    asked.push({ hook, ...scope as Omit<Question, "hook"> });
    Object.assign(scope as object, { subject: stranger, kind: "export", operation: "status", retentionKey: "", duration: 0n });
    return only.delete;
  });
  const expected = PRIVACY_STORES.map(def => ({ hook: `privacy-delete-${def.id}`, subject, kind: "delete", operation: "create",
    retentionKey: def.retentionKey, duration: 10n }));
  const job = worker.create(subject, "delete", 101n);
  assert.deepEqual(asked.splice(0), expected);
  // A repeated request asks the same questions again, untouched by the first rewriting.
  assert.equal(worker.create(subject, "delete", 101n), job);
  assert.deepEqual(asked.splice(0), expected);
  assert.deepEqual(outcome(worker.run(job.id, 101n), "alerts"), ["purged", undefined]);
  assert.ok(work.length > 0 && work.every(line => line.endsWith(" " + subject)));
  assert.ok(all(asked, question => question.subject === subject && question.kind === "delete" && question.duration === 10n));
});

// --- both compositions: malformed and unknown matrix entries ---

const copyScope = Object.freeze({ revision: "synthetic-copy", audience: viewer, channel: feed });
/** Stands in for a domain method that did its work. */
const receipt = (): never => forced("synthetic-receipt");

test("a policy the loader refuses opens nothing, loaded late or handed over raw", () => {
  const valid = rows("permit"), [head, ...tail] = valid, sparse = [...valid], { verificationLevel: _level, ...partial } = head!;
  delete sparse[3];
  const approval = policy([]).approval;
  const documents: Record<string, unknown> = {
    "unknown disposition": policy([{ ...head, disposition: "allow" }, ...tail]),
    "missing axis": policy([partial, ...tail]), "extra field": policy([{ ...head, note: "synthetic" }, ...tail]),
    "unlabelled territory": policy([{ ...head, country: "home" }, ...tail]), "row of text": policy([forced("permit"), ...tail]),
    "contradicting rows": policy([...valid, { ...head, disposition: "deny" }]), "repeated row": policy([...valid, { ...head }]),
    "hole in the rows": policy(sparse), "no rows": policy(forced(undefined)), "rows by name": policy(forced({ ...valid })),
    "no approval": policy(valid, { approval: undefined }),
    "other approver": policy(valid, { approval: { ...approval, approvedBy: "agent" } }),
    "approval of another document": policy(valid, { approval: { ...approval, documentHash: "d".repeat(64) } }),
    "generation zero": policy(valid, { generation: "0" }), "reversed interval": policy(valid, { effectiveAt: "200", expiresAt: "100" }),
    "number times": policy(valid, { effectiveAt: 100, expiresAt: 200 }), "newer schema": policy(valid, { schemaVersion: 2 }),
    "not synthetic": policy(valid, { synthetic: false }), "serialized": JSON.stringify(policy(valid)), "nothing": undefined,
  };
  const outcomes = (source: MatrixSource) => {
    const worker = privacyWorker({ synthetic: true, retention: everyRetention, adapters: [] }, source), handlers = publicationHooks(source);
    const calls: (() => unknown)[] = [() => worker.create(subject, "export", 101n).status,
      () => worker.create(subject, "delete", 101n).status, () => handlers.admit({ decide: receipt }, "synthetic-listing", subject, at),
      () => handlers.reuse(copyScope).state, () => handlers.visible(["item"], viewer, feed).length];
    return calls.map(call => { try { return call(); } catch (error) { return (error as Error).message; } });
  };
  const loading = (document: unknown): MatrixSource => () => ({ ...permitted, matrix: loadEligibilityMatrix(document) });
  const raw = (document: unknown): MatrixSource => () => ({ ...permitted, matrix: forced(document) });
  const closed = (reason: string) => [reason, reason, reason, reason, 0];
  // The sound document is the control: loaded it opens all five, and raw it opens none.
  assert.deepEqual(outcomes(loading(policy(valid))), ["pending", "pending", "synthetic-receipt", "unavailable", 1]);
  assert.deepEqual(outcomes(raw(policy(valid))), closed("matrix-unapproved"));
  for (const [label, document] of Object.entries(documents)) {
    assert.deepEqual(outcomes(loading(document)), closed("eligibility-unavailable"), label);
    assert.deepEqual(outcomes(raw(document)), closed("matrix-unapproved"), label);
  }
});

test("a row for a store or route that does not exist stands in for no real one", () => {
  const near = (hook: string) => [hook + "s", hook.slice(0, -1), hook + "-v2", "all-" + hook, hook.split("-").reverse().join("-")];
  const worker = (evidence: Evidence) => privacyWorker({ synthetic: true, retention: everyRetention, adapters: [] }, () => evidence);
  const cases: [Hook, (evidence: Evidence) => unknown][] = [
    ["privacy-export-alerts", evidence => worker(evidence).create(subject, "export", 101n)],
    ["privacy-delete-stream", evidence => worker(evidence).create(subject, "delete", 101n)],
    ["listing-admit", evidence => publicationHooks(() => evidence).admit({ decide: receipt }, "synthetic-listing", subject, at)]];
  for (const [missing, call] of cases) {
    const stray = rows("permit", near(missing).filter(name => !everyHook.includes(name as Hook)));
    const others = rows("permit", everyHook.filter(hook => hook !== missing));
    assert.ok(stray.length >= 4);
    assert.throws(() => call(granting([...others, ...stray])), exactly("unknown-service"), missing);
    // Beside the real row a stray is harmless: refusing it refuses nothing real.
    assert.ok(call(granting([...rows("permit"), ...stray.map(row => ({ ...row, disposition: "deny" }))])));
  }
});

// --- publication: refused and unapproved targets ---

const listing = { projectId, origin: { status: "unknown" } }, draft = { revision: 1n };
const author = { principalId: subject, roles: [], chatProjects: [projectId], credential: { id: "synthetic-credential", scopes: ["read"] } };
const post = { projectId, kind: "chat", text: "synthetic text", source: { origin: "bark" }, idempotencyKey: "synthetic-retry" };
type Route = Exclude<keyof Handlers, "visible" | "reuse">;
// A full Record: a new publication route fails typecheck until it is listed here. Frozen, so a write to an argument throws.
const routes: Record<Route, { hook: Hook; member: string; args: readonly unknown[] }> = deepFreeze({
  review: { hook: "listing-admit", member: "review", args: [listing, subject, at] },
  delist: { hook: "listing-remove", member: "delist", args: [projectId, "listing-policy", subject, at] },
  admit: { hook: "listing-admit", member: "decide", args: ["synthetic-listing", subject, at] },
  remove: { hook: "listing-remove", member: "remove", args: ["synthetic-listing", "listing-policy", subject, at] },
  post: { hook: "community-post", member: "post", args: [author, post] },
  publish: { hook: "publication", member: "publish", args: [subject, projectId, "synthetic-post", "synthetic-retry", draft] },
});
const routeNames = Object.keys(routes) as Route[];
const send = (handlers: Handlers, route: Route, service: unknown, args: readonly unknown[] = routes[route].args) =>
  forced<(service: unknown, ...args: readonly unknown[]) => unknown>(handlers[route])(service, ...args);

test("a refused publication names its reason before the domain service is even looked at", () => {
  const touched: PropertyKey[] = [], asked: Hook[] = [];
  const watched = new Proxy({}, { get(_target, key) { touched.push(key); return undefined; },
    has(_target, key) { touched.push(key); return false; } });
  for (const reason of reasons) {
    const handlers = publicationHooks(hook => { asked.push(hook); return refusals[reason](); });
    for (const route of routeNames) for (const service of [watched, undefined, null]) {
      assert.throws(() => send(handlers, route, service), exactly(reason), `${route} ${reason}`);
      assert.deepEqual(asked.splice(0), [routes[route].hook]);
    }
    assert.throws(() => handlers.reuse(copyScope), exactly(reason));
    assert.deepEqual(asked.splice(0), ["promotion"]);
  }
  assert.deepEqual(touched, []);
});

test("a permitted route without a working domain method throws and never reads as done", () => {
  const handlers = publicationHooks(() => permitted);
  for (const route of routeNames) {
    const { member } = routes[route];
    for (const service of [undefined, null, {}, { [member]: undefined }, { [member]: null }, { [member]: "synthetic" }])
      assert.throws(() => send(handlers, route, service), TypeError, `${route} ${text(service)}`);
    assert.equal(send(handlers, route, { [member]: () => "synthetic-receipt" }), "synthetic-receipt");
  }
});

test("approval of one exact target opens no other target, before or after use", () => {
  for (const route of routeNames) {
    const { args, member } = routes[route], seen: unknown[] = [], reached: unknown[][] = [];
    const handlers = publicationHooks((_hook, scope) => {
      seen.push([...scope as unknown[]]);
      return isDeepStrictEqual(scope, args) ? permitted : undefined;
    });
    const service = { [member]: (...given: unknown[]) => { reached.push(given); return "synthetic-receipt"; } };
    const altered = (value: unknown): unknown[] => [undefined, null, "", ...typeof value === "string"
      ? [value.toUpperCase(), value + " ", value + "\u200b"] : [{}, { ...value as object, projectId: "synthetic-other-project" }]];
    // The time is upper case already: that spelling is the approved target and is left out.
    const wrong = [...args.flatMap((value, position) => altered(value).filter(other => other !== value)
      .map(other => args.map((kept, index) => index === position ? other : kept))),
      [], args.slice(0, -1), args.slice(1), [...args, undefined], [...args].reverse()];
    for (const target of wrong) {
      const label = `${route} ${text(target)}`;
      assert.throws(() => send(handlers, route, service, target), exactly("matrix-unapproved"), label);
      assert.deepEqual(reached, [], label);
      // The host saw every argument in its own place, gaps included.
      assert.deepEqual(seen.splice(0), [target], label);
      assert.equal(send(handlers, route, service), "synthetic-receipt");
      assert.deepEqual([reached.splice(0), seen.splice(0)], [[args], [args]]);
    }
  }
});

test("a listing approved for one audience and channel shows nothing under any similar name", () => {
  const seen: unknown[] = [], items = Object.freeze(["approved", "unapproved", "approved"]);
  const handlers = publicationHooks((_hook, scope) => {
    seen.push(scope);
    return isDeepStrictEqual(scope, { item: "approved", audience: viewer, channel: feed }) ? permitted : undefined;
  });
  assert.deepEqual(handlers.visible(items, viewer, feed), ["approved", "approved"]);
  seen.length = 0;
  // Compatibility folding makes the full-width letter plain, and that must never happen here.
  const near = (name: string) => [name.toUpperCase(), name[0]!.toUpperCase() + name.slice(1), "\uff53" + name.slice(1),
    " " + name, name + "\t", name + "\u200b", name.slice(0, -1), name + "s", name.replace("-", "\u2010")];
  const targets: (readonly [string, string])[] = [[feed, viewer], ...near(viewer).map(name => [name, feed] as const),
    ...near(feed).map(name => [viewer, name] as const)];
  for (const [audience, channel] of targets) {
    assert.deepEqual(handlers.visible(items, audience, channel), [], text([audience, channel]));
    assert.deepEqual(seen.splice(0), items.map(item => ({ item, audience, channel })));
  }
  assert.deepEqual(handlers.visible(items, viewer, feed), ["approved", "approved"]);
  assert.deepEqual(items, ["approved", "unapproved", "approved"]);
});

// --- valid evidence keeps redaction and retention ---

const field = (name: string, value: PrivacyExportField["value"], change: Partial<PrivacyExportField> = {}): PrivacyExportField =>
  ({ name, subject, disclosure: "subject-only", value, ...change });

test("a permitted export carries only the subject's own disclosed fields, byte for byte the same each time", () => {
  const withheld = "synthetic-withheld-text", foreign = "synthetic-foreign-text";
  const content = (id: string) => deepFreeze([
    { fields: [field("zeta", 2n ** 64n + 1n), field("contact", withheld, { disclosure: "withhold" }), field("alpha", id),
      field("peer", foreign, { subject: stranger })] },
    { fields: [field("peer", foreign, { subject: stranger })] }, { fields: [field("alpha", "0")] }]);
  const digest = (value: unknown) => createHash("sha256").update(JSON.stringify(value), "utf8").digest("hex");
  const bundles = [external, [...external].reverse()].map(order => {
    const { worker } = open({ content, order, judge: () => only.export });
    const other = worker.create(stranger, "export", 101n), job = worker.create(subject, "export", 101n);
    assert.equal(worker.run(job.id, 101n)?.status, "complete");
    const bundle = worker.bundle(subject, job.id, 110n)!, shown = JSON.stringify(bundle);
    for (const secret of [withheld, foreign, stranger, other.id]) assert.equal(shown.includes(secret), false, secret);
    for (const { id } of external)
      assert.deepEqual(bundle.stores.find(store => store.storeId === id)?.rows,
        [{ alpha: "0" }, { alpha: id, zeta: "18446744073709551617" }], id);
    assert.deepEqual(bundle.manifest.stores,
      bundle.stores.map(store => ({ storeId: store.storeId, rowCount: store.rows.length, sha256: digest(store.rows) })));
    assert.equal(bundle.manifestSha256, digest(bundle.manifest));
    // Kept for exactly the approved ten seconds, then gone for good.
    assert.deepEqual([bundle.manifest.createdAt, bundle.manifest.expiresAt], ["101", "111"]);
    assert.equal(worker.bundle(subject, job.id, 111n), null);
    return bundle;
  });
  // The worker's own store lists random request ids, so it alone may differ between two workers.
  const [first, second] = bundles.map(bundle => bundle.manifest.stores.filter(store => store.storeId !== "privacy-requests"));
  assert.equal(first?.length, external.length);
  assert.deepEqual(second, first);
  // A field whose disclosure nobody decided withholds the whole export, not only itself.
  for (const disclosure of ["public", "", undefined]) {
    const undecided = [{ fields: [field("alpha", "0", { disclosure: forced(disclosure) })] }];
    const { worker } = open({ content: id => id === "alerts" ? undecided : content(id) });
    const job = worker.create(subject, "export", 101n), result = worker.run(job.id, 101n);
    assert.deepEqual([outcome(result, "alerts"), result?.status], [["unavailable", "adapter-failed"], "review-required"]);
    assert.equal(worker.bundle(subject, job.id, 101n), null);
  }
});

test("a permitted deletion still waits for the last second, for any hold and for every unknown fact", () => {
  const facts = (hold: unknown, triggerAt: unknown) => forced<PrivacyRetentionFacts>(Object.freeze({ hold, triggerAt }));
  const waits = (reason: string) => ["review-required", reason], failed = ["unavailable", "adapter-failed"];
  type Row = [PrivacyRetentionFacts, string[]];
  const table: Row[] = [
    // The period is ten seconds: a trigger at 91 falls due at 101.
    [facts(false, 92n), waits("retention-window")], [facts(false, 101n), waits("retention-window")],
    [facts(true, 0n), waits("legal-hold")],
    ...["unknown", undefined, null, 0, "", "false", "true", 1].map((hold): Row => [facts(hold, 0n), waits("hold-unknown")]),
    ...[null, undefined, 0, "0", -1n, 102n].map((triggerAt): Row => [facts(false, triggerAt), waits("trigger-unknown")]),
    [forced(undefined), failed], [forced(null), failed]];
  const disposable = external.filter(def => def.disposition !== "review-required");
  const run = (answer: PrivacyRetentionFacts) => {
    const { worker, calls } = open({ facts: () => answer, judge: () => only.delete });
    return { calls, result: worker.run(worker.create(subject, "delete", 101n).id, 101n) };
  };
  for (const [answer, expected] of table) {
    const { calls, result } = run(answer);
    for (const def of disposable) assert.deepEqual(outcome(result, def.id), expected, `${def.id} ${text(answer)}`);
    // Facts were read once per disposable store, and nothing was written.
    assert.deepEqual(calls, disposable.map(def => `${def.id} retentionFacts ${subject}`), text(answer));
  }
  const { calls, result } = run(facts(false, 91n));
  for (const { id, disposition } of external) {
    const guarded = id === "auth-keys" || id === "auth-bindings" ? "protected-store" : "retention-unresolved";
    assert.deepEqual(outcome(result, id), disposition === "purge" ? ["purged", undefined]
      : disposition === "retain-history" ? ["retained-pseudonymous", "history-required"] : waits(guarded), id);
    if (disposition === "review-required") assert.deepEqual(callsTo(calls, id), [], id);
  }
  // The request record itself is never erased, so even this run does not claim to be complete.
  assert.deepEqual([outcome(result, "privacy-requests"), result?.status], [waits("retention-unresolved"), "review-required"]);
});
