import assert from "node:assert/strict";
import test from "node:test";
import { PRIVACY_STORES, PrivacyRequests, loadEligibilityMatrix, type PrivacyRequestsOptions,
  type PrivacyStorePort } from "@bark/compliance";
import type { CommunityIdentity } from "@bark/community";
import { OwnerDecisionPending } from "@bark/frontier-gates/decisions";
import type { Hook, MatrixSource } from "../src/hooks.js";
import { privacyWorker } from "../src/privacy.js";
import { publicationHooks } from "../src/publication.js";
import { SyntheticTermsReview, checkSyntheticAcceptance, retentionReview, type Acceptance, type Terms } from "../src/review.js";
import { matrixFixture } from "../test-kit/index.js";

// Class C4 invariants: synthetic subjects and injected clocks only. Nothing here clears real use.
// They pin what the source does today, including two gaps left open on purpose.
const subject = "synthetic-subject", projectId = "synthetic-project", at = "2026-01-01T00:00:00.000Z";
const terms: Terms = Object.freeze({ scope: "synthetic-quote", version: "V1", hash: "a".repeat(64) });
const accepted: Acceptance = Object.freeze({ synthetic: true, lane: "synthetic", profile: "test", subject, ...terms, acceptedAt: 100n });
/** A value the types forbid, handed over as a careless or hostile caller would. */
const forced = <T>(value: unknown): T => value as T;
const exactly = (message: string) => ({ name: "Error", message });
const refusal = exactly("terms-acceptance-required");
type Evidence = NonNullable<ReturnType<MatrixSource>>;

// --- terms acceptance ---

test("acceptance time orders exactly against the clock and the grant at every neighbouring second", () => {
  // The second window sits where neighbouring seconds collapse if anything passes through Number.
  for (const [start, expected] of [[-1n, 20], [2n ** 53n - 1n, 40]] as const) {
    const seconds = [0n, 1n, 2n, 3n].map(offset => start + offset);
    let passes = 0;
    seconds.forEach((acceptedAt, a) => seconds.forEach((now, n) => [...seconds, undefined].forEach((grantedAt, g) => {
      const check = () => checkSyntheticAcceptance({ ...accepted, acceptedAt }, subject, terms, now, grantedAt);
      // Position 4 is the absent grant, which no acceptance can postdate.
      if (acceptedAt !== -1n && a <= n && a <= g) {
        assert.equal(check(), undefined);
        passes++;
      } else assert.throws(check, refusal, `accepted ${acceptedAt}, now ${now}, granted ${grantedAt}`);
    })));
    assert.equal(passes, expected);
  }
});

test("a record that lacks one field or holds a near miss is refused", () => {
  checkSyntheticAcceptance(accepted, subject, terms, 100n);
  for (const absent of [undefined, null, {}, [], "synthetic"])
    assert.throws(() => checkSyntheticAcceptance(forced(absent), subject, terms, 100n), refusal);
  const nearMisses: Record<keyof Acceptance, readonly unknown[]> = {
    synthetic: [1, "true", false], lane: ["Synthetic", "synthetic ", "recorded"], profile: ["TEST", "test ", "localnet"],
    subject: [subject + " ", subject.toUpperCase(), ""], scope: [terms.scope + " ", "Synthetic-quote", ""],
    version: ["V1 ", "v1", "V2"], hash: ["A".repeat(64), "a".repeat(63), "b".repeat(64)], acceptedAt: [100, "100", null],
  };
  for (const [field, values] of Object.entries(nearMisses)) {
    const partial: Record<string, unknown> = { ...accepted };
    delete partial[field];
    assert.throws(() => checkSyntheticAcceptance(forced(partial), subject, terms, 100n), refusal, field + " absent");
    for (const value of values)
      assert.throws(() => checkSyntheticAcceptance(forced({ ...accepted, [field]: value }), subject, terms, 100n),
        refusal, `${field} ${String(value)}`);
  }
});

test("malformed current terms are refused even if the record repeats them", () => {
  const malformed: Partial<Record<keyof Terms, unknown>>[] = [
    { scope: "" }, { scope: " \t\n" }, { scope: 7 }, { scope: undefined }, { version: "" }, { version: "\u00a0" }, { version: 1 },
    { hash: "" }, { hash: "a".repeat(63) }, { hash: "a".repeat(65) }, { hash: "A".repeat(64) }, { hash: "g".repeat(64) },
    { hash: "a".repeat(64) + "\n" }, { hash: ["a".repeat(64)] },
  ];
  for (const change of malformed) {
    const current = forced<Terms>({ ...terms, ...change });
    // Record and terms share each value, so only the shape check can refuse here.
    assert.throws(() => checkSyntheticAcceptance({ ...accepted, ...current }, subject, current, 100n), refusal, JSON.stringify(change));
    assert.throws(() => new SyntheticTermsReview(() => 100n).accept(subject, current, current), exactly("terms-mismatch"));
  }
});

test("non-bigint clocks and grants are refused instead of coerced", () => {
  for (const now of [100, 101.5, "101", true, null, undefined, NaN, Infinity])
    assert.throws(() => checkSyntheticAcceptance(accepted, subject, terms, forced(now)), refusal, `now ${String(now)}`);
  // An absent grant is allowed; a null one is a malformed grant, not an absent one.
  for (const grantedAt of [100, 101, "101", true, null, NaN])
    assert.throws(() => checkSyntheticAcceptance(accepted, subject, terms, 101n, forced(grantedAt)), refusal, `grant ${String(grantedAt)}`);
});

test("the store keeps subject and scope pairs apart and honours only the latest acceptance", () => {
  let now = 100n;
  const store = new SyntheticTermsReview(() => now);
  // Each neighbour would share a key if the pair were joined by a separator or left unescaped.
  const pairs = [["a,b", "c"], ["a", "b,c"], ['x","y', "z"], ["x", 'y","z'], ["ab", "c"], ["a", "bc"]] as const;
  for (const [who, scope] of pairs) store.accept(who, { ...terms, scope }, { ...terms, scope });
  for (const [who, scope] of pairs) store.requireBeforeConsent(who, { ...terms, scope });
  assert.throws(() => store.requireBeforeConsent("a,b", { ...terms, scope: "b,c" }), refusal);
  store.accept(subject, terms, terms);
  store.requireBeforeConsent(subject, terms, 110n);
  now = 120n;
  assert.equal(store.accept(subject, terms, terms).acceptedAt, 120n);
  // A grant made under the earlier acceptance needs fresh consent after the later one.
  assert.throws(() => store.requireBeforeConsent(subject, terms, 119n), refusal);
  store.requireBeforeConsent(subject, terms, 120n);
});

test("a refused acceptance or broken clock never replaces the stored record", () => {
  let now: unknown = 100n;
  const store = new SyntheticTermsReview(() => forced(now));
  const next = { ...terms, version: "V2" };
  store.accept(subject, terms, terms);
  assert.throws(() => store.accept(subject, terms, next), exactly("terms-mismatch"));
  for (const blank of ["", "  ", undefined]) assert.throws(() => store.accept(forced(blank), terms, terms), exactly("terms-mismatch"));
  for (now of [101, "101", undefined, null, -1n, 99n]) {
    assert.throws(() => store.accept(subject, next, next), exactly("clock-unavailable"), String(now));
    assert.throws(() => store.requireBeforeConsent(subject, terms), exactly("clock-unavailable"), String(now));
  }
  now = 100n;
  store.requireBeforeConsent(subject, terms);
  assert.throws(() => store.requireBeforeConsent(subject, next), refusal);
  // A refused lookup still advances the clock floor, so time cannot be wound back behind it.
  now = 200n;
  assert.throws(() => store.requireBeforeConsent("synthetic-stranger", terms), refusal);
  now = 199n;
  assert.throws(() => store.requireBeforeConsent(subject, terms), exactly("clock-unavailable"));
  // Zero is the earliest reading a new store takes.
  const firstReading = (start: bigint) => new SyntheticTermsReview(() => start).accept(subject, terms, terms).acceptedAt;
  assert.equal(firstReading(0n), 0n);
  assert.throws(() => firstReading(-1n), exactly("clock-unavailable"));
});

// --- retention review ---

const schedule = Object.freeze({ matrixVersion: "M1", recordClass: "class-A", purpose: "purpose-A", duration: 30n });
type ReviewArgs = Parameters<typeof retentionReview>;
type Verdict = ReturnType<typeof retentionReview>;

test("retention changes verdict only at the trigger second and at the due second", () => {
  const cases: [bigint, bigint, bigint[], Verdict[]][] = [];
  // Epoch zero, the 32-bit edge, a leap day, the Number limit, then 64 bits.
  for (const trigger of [0n, 2n ** 31n - 1n, 1_709_164_800n, 2n ** 53n - 1n, 2n ** 64n]) {
    cases.push([trigger, 0n, [-1n, 0n, 1n], ["policy-unavailable", "disposal-review", "disposal-review"]]);
    cases.push([trigger, 3n, [-1n, 0n, 1n, 2n, 3n, 4n],
      ["policy-unavailable", "not-due", "not-due", "not-due", "disposal-review", "disposal-review"]]);
    for (const long of [31_536_000n, 2n ** 53n + 1n]) cases.push([trigger, long, [-1n, 0n, long - 1n, long, long + 1n],
      ["policy-unavailable", "not-due", "not-due", "disposal-review", "disposal-review"]]);
  }
  assert.equal(cases.length, 20);
  for (const [trigger, duration, offsets, verdicts] of cases) {
    const rule = Object.freeze({ ...schedule, duration }), record = Object.freeze({ ...schedule, trigger });
    const review = (offset: bigint) => retentionReview(rule, record, trigger + offset, false, false);
    assert.deepEqual(offsets.map(review), verdicts, `trigger ${trigger}, duration ${duration}`);
    // Asking in the opposite order gives the same answers, so no call remembers an earlier clock.
    assert.deepEqual([...offsets].reverse().map(review).reverse(), verdicts);
  }
});

test("known holds outrank the due date while an unknown hold or an early clock outranks both", () => {
  const record = { ...schedule, trigger: 100n };
  const verdicts = (held: boolean | undefined, unresolved: boolean | undefined) =>
    [99n, 100n, 129n, 130n].map(now => retentionReview(schedule, record, now, held, unresolved));
  const early = "policy-unavailable", unknown = Array(4).fill(early);
  const table: [boolean | undefined, boolean | undefined, string[]][] = [
    [false, false, [early, "not-due", "not-due", "disposal-review"]],
    [true, false, [early, "held", "held", "held"]],
    [false, true, [early, "held", "held", "held"]],
    [true, true, [early, "held", "held", "held"]],
    // One known hold does not excuse the other status being unknown.
    [true, undefined, unknown], [undefined, true, unknown],
    [false, undefined, unknown], [undefined, false, unknown], [undefined, undefined, unknown],
  ];
  for (const [held, unresolved, expected] of table) assert.deepEqual(verdicts(held, unresolved), expected, `${held}/${unresolved}`);
  for (const imposter of [0, 1, "", "false", null, {}]) {
    assert.deepEqual(verdicts(forced(imposter), false), unknown);
    assert.deepEqual(verdicts(false, forced(imposter)), unknown);
  }
});

test("a due record needs a complete schedule that matches it exactly", () => {
  const review = (rule: object, record: object = {}, now: unknown = 130n) => retentionReview(
    forced<ReviewArgs[0]>({ ...schedule, ...rule }), forced<ReviewArgs[1]>({ ...schedule, trigger: 100n, ...record }),
    forced(now), false, false);
  assert.equal(review({}), "disposal-review");
  const unavailable: [string, Verdict][] = [];
  for (const field of ["matrixVersion", "recordClass", "purpose"] as const) {
    // Equal on both sides, so agreement alone must not be enough.
    for (const blank of ["", " \t", undefined, null]) unavailable.push([field + " blank", review({ [field]: blank }, { [field]: blank })]);
    for (const other of [schedule[field] + " ", schedule[field].toUpperCase() + "2", undefined])
      unavailable.push([field + " mismatch", review({}, { [field]: other })]);
  }
  for (const duration of [-1n, 30, "30", null, undefined]) unavailable.push(["duration " + duration, review({ duration })]);
  for (const trigger of [-1n, 100, "100", null, undefined]) unavailable.push(["trigger " + trigger, review({}, { trigger })]);
  for (const now of [130, "130", null, NaN]) unavailable.push(["now " + now, review({}, {}, now)]);
  assert.equal(unavailable.length, 35);
  for (const [label, verdict] of unavailable) assert.equal(verdict, "policy-unavailable", label);
  assert.equal(retentionReview(forced(null), { ...schedule, trigger: 100n }, 130n, false, false), "policy-unavailable");
});

// --- privacy worker ---

const exportHooks = PRIVACY_STORES.map(def => `privacy-export-${def.id}` as const);
const deleteHooks = PRIVACY_STORES.map(def => `privacy-delete-${def.id}` as const);
const externalStores = PRIVACY_STORES.filter(def => def.id !== "privacy-requests");
const everyRetention = Object.freeze(Object.fromEntries(PRIVACY_STORES.map(def => [def.retentionKey, 10n])));
const permitPrivacy = matrixFixture(...exportHooks, ...deleteHooks);
interface PrivacyScope { subject: string; kind: string; operation: string; retentionKey: string; duration: bigint | "unresolved" }

/** An in-memory adapter that writes every call it receives to the shared trace. */
function tracedAdapter(id: string, trace: string[], change: Partial<PrivacyStorePort> = {}): PrivacyStorePort {
  const note = (operation: string, who: string) => { trace.push(`call ${id} ${operation} ${who}`); };
  return { id, synthetic: true,
    exportRows(who) { note("exportRows", who); return []; },
    retentionFacts(who) { note("retentionFacts", who); return { hold: false, triggerAt: 0n }; },
    tombstone(who) { note("tombstone", who); },
    purge(who) { note("purge", who); },
    pseudonymize(who) { note("pseudonymize", who); }, ...change };
}

test("privacyWorker is a synthetic job service whose construction touches no source and no adapter", () => {
  const untouched: MatrixSource = () => assert.fail("source consulted");
  const trace: string[] = [];
  const build = (change: object = {}) =>
    privacyWorker(forced<PrivacyRequestsOptions>({ synthetic: true, retention: {}, adapters: [], ...change }), untouched);
  const worker = build({ adapters: externalStores.map(def => tracedAdapter(def.id, trace)) });
  assert.ok(worker instanceof PrivacyRequests);
  assert.equal(worker.synthetic, true);
  const alerts = tracedAdapter("alerts", trace);
  for (const synthetic of [false, 1, "true", undefined])
    assert.throws(() => build({ synthetic }), { name: "TypeError", message: "synthetic privacy service only" });
  for (const adapters of [[alerts, alerts], [tracedAdapter("privacy-requests", trace)],
    [{ ...alerts, synthetic: false }], [{ ...alerts, synthetic: "true" }], [{ ...alerts, synthetic: undefined }]])
    assert.throws(() => build({ adapters }), { name: "TypeError", message: "invalid privacy adapter inventory" });
  for (const id of ["not-registered", "", "ALERTS", "alerts ", "__proto__", "constructor", undefined, null])
    assert.throws(() => build({ adapters: [alerts, { ...alerts, id }] }), exactly("unknown privacy store"), String(id));
  assert.deepEqual(trace, []);
});

test("one missing store grant blocks the whole request and leaves no job behind", () => {
  for (const kind of ["export", "delete"] as const) {
    const hooks = kind === "export" ? exportHooks : deleteHooks;
    for (const missing of hooks) {
      let source = matrixFixture(...hooks.filter(hook => hook !== missing));
      const worker = privacyWorker({ synthetic: true, retention: {}, adapters: [] }, (hook, scope) => source(hook, scope));
      assert.throws(() => worker.create(subject, kind, 101n), exactly("unknown-service"), missing);
      source = permitPrivacy;
      // An open job is returned as it was, so the later time proves nothing was stored earlier.
      assert.equal(worker.create(subject, kind, 102n).createdAt, 102n, missing);
    }
    const oppositeOnly = privacyWorker({ synthetic: true, retention: {}, adapters: [] },
      matrixFixture(...(kind === "export" ? deleteHooks : exportHooks)));
    assert.throws(() => oppositeOnly.create(subject, kind, 101n), exactly("unknown-service"));
  }
  const worker = privacyWorker({ synthetic: true, retention: {}, adapters: [] }, permitPrivacy);
  assert.throws(() => worker.create(subject, forced("erase"), 101n), exactly("unknown-service"));
  // With every grant in place the domain's own request and clock checks still apply.
  assert.throws(() => worker.create("two words", "export", 101n), { name: "TypeError", message: "invalid privacy request" });
  for (const now of [101, -1n, undefined])
    assert.throws(() => worker.create(subject, "export", forced(now)), { name: "RangeError", message: "privacy clock unavailable" });
});

test("an unset retention period reaches the evidence source as unresolved and never as zero", () => {
  const durations: [Hook, unknown][] = [];
  const retention = { "retention.alerts.seconds": 0n, "retention.search.seconds": "unresolved" } as const;
  privacyWorker({ synthetic: true, retention, adapters: [] }, (hook, scope) => {
    durations.push([hook, (scope as PrivacyScope).duration]);
    return permitPrivacy(hook, scope);
  }).create(subject, "export", 101n);
  assert.deepEqual(durations, exportHooks.map(hook => [hook, hook === "privacy-export-alerts" ? 0n : "unresolved"]));
});

test("a complete export asks before each store read and is withheld again after revocation", () => {
  let live = true;
  const trace: string[] = [];
  const source: MatrixSource = (hook, scope) => {
    const { operation, subject: who, retentionKey, duration, kind } = scope as PrivacyScope;
    const store = PRIVACY_STORES.find(def => def.retentionKey === retentionKey)?.id;
    assert.deepEqual([hook, who, duration], [`privacy-${kind}-${store}`, subject, 10n]);
    trace.push(`ask ${hook} ${operation}`);
    return live ? permitPrivacy(hook, scope) : undefined;
  };
  const rows = [{ fields: [{ name: "note", subject, disclosure: "subject-only", value: 7n }] }] as const;
  const worker = privacyWorker({ synthetic: true, retention: everyRetention, adapters: externalStores.map(def =>
    tracedAdapter(def.id, trace, def.id === "alerts"
      ? { exportRows(who) { trace.push(`call alerts exportRows ${who}`); return rows; } } : {})) }, source);
  const job = worker.create(subject, "export", 101n);
  assert.deepEqual([job.status, job.createdAt], ["pending", 101n]);
  assert.deepEqual(trace.splice(0), exportHooks.map(hook => `ask ${hook} create`));
  assert.equal(worker.run(job.id, 101n)?.status, "complete");
  assert.deepEqual(trace.splice(0), [
    ...exportHooks.map(hook => `ask ${hook} run`),
    ...externalStores.flatMap(def => [`ask privacy-export-${def.id} exportRows`, `call ${def.id} exportRows ${subject}`]),
  ]);
  const bundle = worker.bundle(subject, job.id, 110n);
  assert.deepEqual(bundle?.stores.map(store => store.storeId), PRIVACY_STORES.map(def => def.id));
  assert.deepEqual(bundle?.stores[0]?.rows, [{ note: "7" }]);
  live = false;
  trace.length = 0;
  for (const read of [() => worker.bundle(subject, job.id, 110n), () => worker.run(job.id, 110n), () => worker.get(subject, job.id)])
    assert.throws(read, exactly("matrix-unapproved"));
  // Each refusal stops at the very first store.
  assert.deepEqual(trace, ["bundle", "run", "status"].map(operation => `ask privacy-export-alerts ${operation}`));
  live = true;
  assert.equal(worker.bundle(subject, job.id, 110n), bundle);
  assert.equal(worker.bundle(subject, job.id, 111n), null);
});

test("an export read refused for one store skips its adapter and yields no bundle", () => {
  const trace: string[] = [];
  const worker = privacyWorker({ synthetic: true, retention: everyRetention,
    adapters: externalStores.map(def => tracedAdapter(def.id, trace)) }, (hook, scope) =>
    hook === "privacy-export-ledger" && (scope as PrivacyScope).operation === "exportRows" ? undefined : permitPrivacy(hook, scope));
  const job = worker.create(subject, "export", 101n), result = worker.run(job.id, 101n);
  assert.equal(result?.status, "review-required");
  assert.deepEqual(result?.stores.filter(store => store.status !== "exported"),
    [{ storeId: "ledger", status: "unavailable", reason: "adapter-failed" }]);
  assert.equal(trace.length, externalStores.length - 1);
  assert.equal(trace.some(line => line.includes(" ledger ")), false);
  assert.equal(worker.bundle(subject, job.id, 101n), null);
});

test("unknown and foreign job ids read as absent without telling the evidence source", () => {
  let asked = 0;
  const worker = privacyWorker({ synthetic: true, retention: everyRetention,
    adapters: externalStores.map(def => tracedAdapter(def.id, [])) }, (hook, scope) => {
    asked++;
    return permitPrivacy(hook, scope);
  });
  const job = worker.create(subject, "export", 101n);
  assert.equal(worker.run(job.id, 101n)?.status, "complete");
  assert.equal(worker.bundle(subject, job.id, 101n)?.manifest.requestId, job.id);
  asked = 0;
  for (const read of [() => worker.get("synthetic-stranger", job.id), () => worker.get(subject, "synthetic-missing"),
    () => worker.getAdmin("synthetic-missing"), () => worker.run("synthetic-missing", 101n)]) assert.equal(read(), null);
  assert.equal(asked, 0);
  // A bundle read asks about the caller's own subject first, then withholds the finished foreign bundle.
  assert.equal(worker.bundle("synthetic-stranger", job.id, 101n), null);
  assert.equal(asked, PRIVACY_STORES.length);
  assert.throws(() => privacyWorker({ synthetic: true, retention: {}, adapters: [] }).bundle(subject, "synthetic-missing", 101n),
    exactly("matrix-unapproved"));
});

test("deletion stops at the exact adapter step whose evidence is refused", () => {
  const done = { alerts: ["purged", undefined], ledger: ["retained-pseudonymous", "history-required"] } as const;
  const failed = ["unavailable", "adapter-failed"], stopped = ["tombstoned", "adapter-failed"];
  const facts = "retentionFacts", mark = "tombstone";
  const table: [string, string[], string[], readonly unknown[], readonly unknown[]][] = [
    ["none", [facts, mark, "purge"], [facts, mark, "pseudonymize"], done.alerts, done.ledger],
    [facts, [], [], failed, failed],
    [mark, [facts], [facts], failed, failed],
    ["purge", [facts, mark], [facts, mark, "pseudonymize"], stopped, done.ledger],
    ["pseudonymize", [facts, mark, "purge"], [facts, mark], done.alerts, stopped],
  ];
  for (const [blocked, alertsCalls, ledgerCalls, alerts, ledger] of table) {
    const trace: string[] = [], references: string[] = [];
    const pseudonymize = (who: string, reference: string) => {
      trace.push(`call ledger pseudonymize ${who}`);
      references.push(reference);
    };
    const worker = privacyWorker({ synthetic: true, retention: { "retention.alerts.seconds": 0n, "retention.ledger.seconds": 0n },
      adapters: [tracedAdapter("ledger", trace, { pseudonymize }), tracedAdapter("alerts", trace)] }, (hook, scope) =>
      (scope as PrivacyScope).operation === blocked ? undefined : permitPrivacy(hook, scope));
    const result = worker.run(worker.create(subject, "delete", 101n).id, 101n);
    assert.deepEqual(trace, [...alertsCalls.map(step => `call alerts ${step} ${subject}`),
      ...ledgerCalls.map(step => `call ledger ${step} ${subject}`)], blocked);
    const outcome = (id: string) => result?.stores.filter(store => store.storeId === id).map(store => [store.status, store.reason]);
    assert.deepEqual([outcome("alerts"), outcome("ledger")], [[alerts], [ledger]], blocked);
    assert.equal(result?.status, "review-required");
    assert.equal(references.length, ledgerCalls.includes("pseudonymize") ? 1 : 0);
    for (const reference of references) assert.match(reference, /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/);
  }
});

test("evidence expiring between tombstone and purge halts disposal until renewal", () => {
  let evidenceClock = 199n, expiresMidRun = true;
  const trace: string[] = [];
  const tombstone = (who: string) => {
    trace.push(`call alerts tombstone ${who}`);
    if (expiresMidRun) evidenceClock = 200n;
  };
  const worker = privacyWorker({ synthetic: true, retention: { "retention.alerts.seconds": 0n },
    adapters: [tracedAdapter("alerts", trace, { tombstone })] },
  (hook, scope) => ({ ...permitPrivacy(hook, scope)!, now: evidenceClock }));
  const job = worker.create(subject, "delete", 101n);
  const outcome = () => worker.getAdmin(job.id)?.stores.find(store => store.storeId === "alerts");
  worker.run(job.id, 101n);
  assert.deepEqual(trace.splice(0), ["retentionFacts", "tombstone"].map(step => `call alerts ${step} ${subject}`));
  for (const retry of [() => worker.run(job.id, 101n), outcome]) assert.throws(retry, exactly("matrix-expired"));
  assert.deepEqual(trace, []);
  expiresMidRun = false;
  evidenceClock = 199n;
  assert.deepEqual(outcome(), { storeId: "alerts", status: "tombstoned", reason: "adapter-failed" });
  // The same job rereads its facts, then finishes the owed purge.
  worker.run(job.id, 101n);
  assert.deepEqual(trace, ["retentionFacts", "tombstone", "purge"].map(step => `call alerts ${step} ${subject}`));
  assert.deepEqual(outcome(), { storeId: "alerts", status: "purged" });
});

// --- repeated, retried and out-of-order privacy requests ---

test("a repeated request returns the open job until a finished export allows another", () => {
  let live = true;
  const trace: string[] = [], leaver = "synthetic-leaver";
  const worker = privacyWorker({ synthetic: true, retention: everyRetention,
    adapters: externalStores.map(def => tracedAdapter(def.id, trace)) },
  (hook, scope) => live ? permitPrivacy(hook, scope) : undefined);
  const copy = worker.create(subject, "export", 101n), erasure = worker.create(leaver, "delete", 101n);
  assert.notEqual(copy.id, erasure.id);
  assert.equal(worker.create(subject, "export", 102n), copy);
  assert.equal(worker.create(leaver, "delete", 102n), erasure);
  // Revoked evidence refuses even a repeat, and the open job outlives that refusal.
  live = false;
  assert.throws(() => worker.create(subject, "export", 103n), exactly("matrix-unapproved"));
  live = true;
  assert.equal(worker.create(subject, "export", 103n), copy);
  const finished = worker.run(copy.id, 103n);
  assert.equal(finished?.status, "complete");
  assert.equal(trace.splice(0).length, externalStores.length);
  assert.equal(worker.run(copy.id, 104n), finished);
  assert.deepEqual(trace, []);
  // A finished export allows a fresh one. A deletion waiting for review stays one job.
  assert.notEqual(worker.create(subject, "export", 104n).id, copy.id);
  assert.equal(worker.run(erasure.id, 104n)?.status, "review-required");
  assert.equal(worker.create(leaver, "delete", 105n).id, erasure.id);
});

test("retrying a deletion repeats no finished effect and reuses the same receipt reference", () => {
  const trace: string[] = [], references: string[] = [];
  let outage = true, held = false;
  const worker = privacyWorker({ synthetic: true,
    retention: { "retention.alerts.seconds": 0n, "retention.ledger.seconds": 0n, "retention.search.seconds": 0n },
    adapters: [tracedAdapter("alerts", trace),
      tracedAdapter("ledger", trace, { pseudonymize(who, reference) {
        trace.push(`call ledger pseudonymize ${who}`);
        references.push(reference);
        if (outage) throw Error("synthetic outage");
      } }),
      tracedAdapter("search", trace, {
        retentionFacts(who) { trace.push(`call search retentionFacts ${who}`); return { hold: held, triggerAt: 0n }; },
        purge(who) { trace.push(`call search purge ${who}`); if (outage) throw Error("synthetic outage"); },
      })] }, permitPrivacy);
  const job = worker.create(subject, "delete", 101n);
  const calls = (id: string, ...steps: string[]) => steps.map(step => `call ${id} ${step} ${subject}`);
  const outcomes = (record: ReturnType<PrivacyRequests["run"]>) => ["alerts", "ledger", "search"].map(id => {
    const store = record?.stores.find(entry => entry.storeId === id);
    return [store?.status, store?.reason];
  });
  const purged = ["purged", undefined], retained = ["retained-pseudonymous", "history-required"];
  assert.deepEqual(outcomes(worker.run(job.id, 101n)), [purged, ["tombstoned", "adapter-failed"], ["tombstoned", "adapter-failed"]]);
  assert.deepEqual(trace.splice(0), [...calls("alerts", "retentionFacts", "tombstone", "purge"),
    ...calls("ledger", "retentionFacts", "tombstone", "pseudonymize"), ...calls("search", "retentionFacts", "tombstone", "purge")]);
  // A hold placed after the failed purge stops the retry, and the tombstone stays on record.
  outage = false;
  held = true;
  assert.deepEqual(outcomes(worker.run(job.id, 102n)), [purged, retained, ["tombstoned", "legal-hold"]]);
  assert.deepEqual(trace.splice(0), [...calls("ledger", "retentionFacts", "tombstone", "pseudonymize"),
    ...calls("search", "retentionFacts")]);
  assert.equal(references.length, 2);
  assert.equal(references[1], references[0]);
  held = false;
  assert.deepEqual(outcomes(worker.run(job.id, 103n)), [purged, retained, purged]);
  assert.deepEqual(trace.splice(0), calls("search", "retentionFacts", "tombstone", "purge"));
  // All effects that could finish have finished, so another run touches no adapter.
  const last = worker.run(job.id, 104n);
  assert.deepEqual(outcomes(last), [purged, retained, purged]);
  assert.equal(last?.status, "review-required");
  assert.deepEqual(trace, []);
});

test("a deletion request withdraws the finished export and holds later exports without reading them", () => {
  const trace: string[] = [], asked: string[] = [];
  const worker = privacyWorker({ synthetic: true, retention: everyRetention,
    adapters: externalStores.map(def => tracedAdapter(def.id, trace)) }, (hook, scope) => {
    asked.push((scope as PrivacyScope).operation);
    return permitPrivacy(hook, scope);
  });
  const copy = worker.create(subject, "export", 101n), done = worker.run(copy.id, 101n);
  assert.notEqual(worker.bundle(subject, copy.id, 101n), null);
  // The request alone withdraws the bundle, before any deletion step runs.
  worker.create(subject, "delete", 102n);
  assert.equal(worker.bundle(subject, copy.id, 102n), null);
  assert.equal(worker.run(copy.id, 102n), done);
  assert.equal(worker.bundle(subject, copy.id, 102n), null);
  trace.length = 0;
  asked.length = 0;
  const later = worker.create(subject, "export", 103n);
  assert.notEqual(later.id, copy.id);
  const blocked = worker.run(later.id, 103n);
  assert.equal(blocked?.status, "review-required");
  assert.deepEqual(blocked?.stores,
    PRIVACY_STORES.map(def => ({ storeId: def.id, status: "review-required", reason: "deletion-requested" })));
  assert.equal(worker.bundle(subject, later.id, 103n), null);
  assert.deepEqual(trace, []);
  assert.equal(asked.includes("exportRows"), false);
  // Another subject is not caught by that deletion request.
  const other = worker.create("synthetic-other", "export", 103n);
  assert.equal(worker.run(other.id, 103n)?.status, "complete");
});

test("early, unknown or rewound calls change nothing and read no store", () => {
  const trace: string[] = [];
  const worker = privacyWorker({ synthetic: true, retention: everyRetention,
    adapters: externalStores.map(def => tracedAdapter(def.id, trace)) }, permitPrivacy);
  const job = worker.create(subject, "export", 105n);
  // Read before the job has run, there is no bundle to hand out.
  assert.equal(worker.bundle(subject, job.id, 105n), null);
  assert.equal(worker.run("synthetic-missing", 105n), null);
  const rewound = { name: "RangeError", message: "privacy clock unavailable" };
  assert.throws(() => worker.run(job.id, 104n), rewound);
  assert.throws(() => worker.create(subject, "delete", 104n), rewound);
  assert.deepEqual(trace, []);
  assert.equal(worker.get(subject, job.id), job);
  // A stored deletion would hold this export, so completion proves the refused one left no job.
  assert.equal(worker.run(job.id, 105n)?.status, "complete");
  assert.equal(worker.bundle(subject, job.id, 104n), null);
  assert.notEqual(worker.bundle(subject, job.id, 105n), null);
  // Follow-up: the wrapper answers an unknown id before any clock check. The base service would throw.
  assert.equal(worker.run("synthetic-missing", 1n), null);
});

// --- publication hooks ---

interface DeskCall { method: string; self: unknown; args: unknown[] }
const identity: CommunityIdentity = { principalId: subject, roles: [], chatProjects: [projectId],
  credential: { id: "synthetic-credential", scopes: ["read"] } };
const postInput = { projectId, kind: "chat", text: "synthetic text", source: { origin: "bark" },
  idempotencyKey: "synthetic-retry" } as const;
const admission = { projectId, origin: { status: "unknown" } } as const, draft = {};
const reuseScope = { revision: "synthetic-copy", audience: "synthetic-viewer", channel: "synthetic-feed" };

/** One stand-in for all four domain services; every member records its receiver and arguments. */
function recordingDesk(calls: DeskCall[], answer: () => unknown) {
  const member = (method: string) => function (this: unknown, ...args: unknown[]): never {
    calls.push({ method, self: this, args });
    return answer() as never;
  };
  return { review: member("review"), delist: member("delist"), decide: member("decide"), remove: member("remove"),
    post: member("post"), publish: member("publish") };
}
type Desk = ReturnType<typeof recordingDesk>;
interface Route {
  name: string; hook: Hook; method: string; args: unknown[];
  call(handlers: ReturnType<typeof publicationHooks>, desk: Desk): unknown;
}
const routes: readonly Route[] = [
  { name: "review", hook: "listing-admit", method: "review", args: [admission, subject, at],
    call: (handlers, desk) => handlers.review(desk, admission, subject, at) },
  { name: "delist", hook: "listing-remove", method: "delist", args: [projectId, "listing-policy", subject, at],
    call: (handlers, desk) => handlers.delist(desk, projectId, "listing-policy", subject, at) },
  { name: "admit", hook: "listing-admit", method: "decide", args: ["synthetic-listing", subject, at],
    call: (handlers, desk) => handlers.admit(desk, "synthetic-listing", subject, at) },
  { name: "remove", hook: "listing-remove", method: "remove", args: ["synthetic-listing", "listing-policy", subject, at],
    call: (handlers, desk) => handlers.remove(desk, "synthetic-listing", "listing-policy", subject, at) },
  { name: "post", hook: "community-post", method: "post", args: [identity, postInput],
    call: (handlers, desk) => handlers.post(desk, identity, postInput) },
  { name: "publish", hook: "publication", method: "publish", args: [subject, projectId, "synthetic-post", "synthetic-retry", draft],
    call: (handlers, desk) => handlers.publish(desk, subject, projectId, "synthetic-post", "synthetic-retry", draft) },
];

test("publicationHooks exposes exactly its eight handlers and consults nothing until one is used", () => {
  const handlers = publicationHooks(() => assert.fail("source consulted"));
  assert.deepEqual(Object.keys(handlers).sort(), ["admit", "delist", "post", "publish", "remove", "reuse", "review", "visible"]);
  for (const handler of Object.values(handlers)) assert.equal(typeof handler, "function");
  assert.deepEqual(handlers.visible([], "synthetic-viewer", "synthetic-feed"), []);
});

test("each publication route opens for its own grant only and forwards the call untouched", () => {
  let opened = 0;
  const unrelated: Hook[] = ["quote", "consent", "claim-reserve", "privacy-export-alerts"];
  for (const granted of ["listing-admit", "listing-remove", "community-post", "publication", "promotion", ...unrelated] as Hook[]) {
    const asked: [Hook, unknown][] = [], calls: DeskCall[] = [];
    const grant = matrixFixture(granted), receipt = Object.freeze({ synthetic: true });
    const handlers = publicationHooks((hook, scope) => {
      asked.push([hook, scope]);
      return grant(hook, scope);
    });
    const desk = recordingDesk(calls, () => receipt);
    for (const route of routes) {
      const label = `${route.name} under ${granted}`;
      if (route.hook === granted) {
        assert.equal(route.call(handlers, desk), receipt, label);
        opened++;
        const [call, ...extra] = calls.splice(0);
        assert.deepEqual([call?.method, extra.length, call?.args], [route.method, 0, route.args], label);
        assert.equal(call?.self, desk, label);
        // Same references, so the domain judges the very objects the host was asked about.
        route.args.forEach((value, position) => assert.equal(call?.args[position], value, label));
      } else {
        assert.throws(() => route.call(handlers, desk), exactly("unknown-service"), label);
        assert.deepEqual(calls, [], label);
      }
      assert.deepEqual(asked.splice(0), [[route.hook, route.args]], label);
    }
    if (granted === "promotion") assert.deepEqual(handlers.reuse(reuseScope), { state: "unavailable", reason: "frontier-pending" });
    else assert.throws(() => handlers.reuse(reuseScope), exactly("unknown-service"));
    assert.deepEqual(asked, [["promotion", reuseScope]]);
  }
  assert.equal(opened, routes.length);
});

test("a domain refusal passes through as the same error after a single attempt", () => {
  const failure = new RangeError("synthetic domain refusal"), calls: DeskCall[] = [];
  const handlers = publicationHooks(matrixFixture("listing-admit", "listing-remove", "community-post", "publication"));
  const desk = recordingDesk(calls, () => { throw failure; });
  for (const route of routes) assert.throws(() => route.call(handlers, desk), error => error === failure, route.name);
  assert.deepEqual(calls.map(call => call.method), routes.map(route => route.method));
});

test("visible asks for every item and hides only those refused, keeping order and identity", () => {
  const grant = matrixFixture("publication"), scopes: unknown[] = [];
  const items = ["a", "b", "c", "d", "e"].map(id => Object.freeze({ id })), frozen = Object.freeze([...items]);
  const handlers = publicationHooks((hook, scope) => {
    assert.equal(hook, "publication");
    scopes.push(scope);
    const { id } = (scope as { item: { id: string } }).item;
    if (id === "c") throw new Error("synthetic host outage");
    return id === "b" ? undefined : grant(hook, scope);
  });
  const shown = handlers.visible(frozen, "synthetic-viewer", "synthetic-feed");
  assert.deepEqual(shown.map(item => item.id), ["a", "d", "e"]);
  shown.forEach((item, position) => assert.equal(item, items[[0, 3, 4][position]!]));
  assert.deepEqual(scopes, items.map(item => ({ item, audience: "synthetic-viewer", channel: "synthetic-feed" })));
  scopes.length = 0;
  for (const blank of ["", "   ", "\t\n", "\u00a0"]) {
    assert.deepEqual(handlers.visible(frozen, blank, "synthetic-feed"), []);
    assert.deepEqual(handlers.visible(frozen, "synthetic-viewer", blank), []);
  }
  assert.deepEqual(scopes, []);
  assert.throws(() => handlers.visible(frozen, forced(undefined), "synthetic-feed"), TypeError);
});

test("visible never disguises a pending owner decision as a hidden item", () => {
  const grant = matrixFixture("publication"), pending = new OwnerDecisionPending("synthetic pending decision");
  const failingWith = (error: Error): MatrixSource => (hook, scope) =>
    Object.defineProperty({ ...grant(hook, scope)! }, "context", { get() { throw error; } });
  const show = (source: MatrixSource) => publicationHooks(source).visible(["synthetic-item"], "synthetic-viewer", "synthetic-feed");
  assert.deepEqual(show(grant), ["synthetic-item"]);
  assert.throws(() => show(failingWith(pending)), error => error === pending);
  assert.deepEqual(show(failingWith(new Error("synthetic failure"))), []);
  // Thrown by the source itself, the same error is only an outage, and the item stays hidden.
  assert.deepEqual(show(() => { throw pending; }), []);
});

// --- hostile evidence, both compositions ---

test("hostile or stale evidence closes privacy jobs and publication with one plain reason", () => {
  const grant = matrixFixture("listing-admit", ...exportHooks);
  const using = (change: (evidence: Evidence) => object): MatrixSource => (hook, scope) => {
    const evidence = grant(hook, scope)!;
    return forced<Evidence>({ ...evidence, ...change(evidence) });
  };
  const context = (change: object) => using(evidence => ({ context: { ...evidence.context, ...change } }));
  const cases: [string, MatrixSource | undefined, string | null][] = [
    ["unchanged", using(() => ({})), null],
    ["first effective second", using(() => ({ now: 100n })), null],
    ["last effective second", using(() => ({ now: 199n })), null],
    ["no source", undefined, "matrix-unapproved"],
    ["empty answer", () => undefined, "matrix-unapproved"],
    ["promised answer", forced(async (hook: Hook, scope: unknown) => grant(hook, scope)), "matrix-unapproved"],
    ["copied matrix", using(evidence => ({ matrix: { ...evidence.matrix } })), "matrix-unapproved"],
    ["throwing source", () => { throw new Error("synthetic-host-detail"); }, "eligibility-unavailable"],
    ["not a function", forced({}), "eligibility-unavailable"],
    ["devnet label", using(() => ({ profile: "devnet" })), "context-invalid"],
    ["truthy synthetic label", using(() => ({ synthetic: 1 })), "context-invalid"],
    ["extra context field", context({ note: "synthetic-note" }), "context-invalid"],
    ["blank territory", context({ country: "" }), "context-invalid"],
    ["production deployment", context({ deployment: "production" }), "non-synthetic-context"],
    ["other territory", context({ country: "synthetic-elsewhere" }), "unknown-country"],
    ["number clock", using(() => ({ now: 101 })), "clock-unavailable"],
    ["negative clock", using(() => ({ now: -1n })), "clock-unavailable"],
    ["early clock", using(() => ({ now: 99n })), "matrix-not-effective"],
    ["expired clock", using(() => ({ now: 200n })), "matrix-expired"],
  ];
  for (const [label, source, reason] of cases) {
    const calls: DeskCall[] = [], desk = recordingDesk(calls, () => "synthetic-receipt");
    const surfaces = [() => routes[0]!.call(publicationHooks(source), desk),
      () => privacyWorker({ synthetic: true, retention: {}, adapters: [] }, source).create(subject, "export", 101n).status];
    if (reason === null) assert.deepEqual(surfaces.map(surface => surface()), ["synthetic-receipt", "pending"], label);
    else for (const surface of surfaces) assert.throws(surface, exactly(reason), label);
    assert.equal(calls.length, reason === null ? 1 : 0, label);
  }
});

test("the host cannot rename the service it answers for, and a listed refusal stays a refusal", () => {
  const calls: DeskCall[] = [], desk = recordingDesk(calls, () => undefined);
  const grant = matrixFixture("publication");
  const renamed = publicationHooks((hook, scope) => {
    const evidence = grant(hook, scope)!;
    return { ...evidence, context: { ...evidence.context, service: "synthetic-publication" } };
  });
  for (const route of routes) if (route.hook !== "publication")
    assert.throws(() => route.call(renamed, desk), exactly("unknown-service"), route.name);
  const axes = { country: "synthetic-territory", ageTier: "synthetic-tier", verificationLevel: "synthetic-level" };
  const documentHash = "b".repeat(64);
  const matrix = loadEligibilityMatrix({ synthetic: true, schemaVersion: 1, id: "synthetic-refusals", generation: "1",
    effectiveAt: "100", expiresAt: "200", sourceDocumentHash: documentHash,
    approval: { approvedBy: "counsel", ownerApprovalRef: "synthetic-test-only", documentHash },
    rows: [{ ...axes, service: "synthetic-listing-admit", disposition: "deny" },
      { ...axes, service: "synthetic-listing-remove", disposition: "review-required" }] });
  const refusing = publicationHooks(() => ({ synthetic: true, profile: "test", matrix, now: 101n,
    context: { synthetic: true, deployment: "synthetic", ...axes } }));
  const reasons: Partial<Record<Hook, string>> = { "listing-admit": "row-refused", "listing-remove": "review-required" };
  for (const route of routes)
    assert.throws(() => route.call(refusing, desk), exactly(reasons[route.hook] ?? "unknown-service"), route.name);
  assert.deepEqual(calls, []);
});

// --- the three former follow-ups; more cases are in acceptance-privacy-scope.synthetic.test.ts ---

test("the acceptance check refuses an unnamed subject and absent terms on its own", () => {
  // Absent or blank on both sides, so agreement between record and caller must not be enough.
  const { subject: _absent, ...anonymous } = accepted;
  assert.throws(() => checkSyntheticAcceptance(forced(anonymous), forced(undefined), terms, 100n), refusal);
  assert.throws(() => checkSyntheticAcceptance({ ...accepted, subject: "" }, "", terms, 100n), refusal);
  assert.throws(() => checkSyntheticAcceptance(accepted, subject, forced(null), 100n), refusal);
  // Still open: a grant dated after the current clock passes, because only its order after acceptance is checked.
  checkSyntheticAcceptance(accepted, subject, terms, 100n, 2n ** 64n);
  assert.throws(() => retentionReview(schedule, forced(null), 130n, false, false), TypeError);
});

test("the worker rereads the synthetic label exactly like the base service", () => {
  const statusAfterRelabel = (build: (options: PrivacyRequestsOptions) => PrivacyRequests) => {
    const trace: string[] = [], adapter = { ...tracedAdapter("alerts", trace) };
    const jobs = build({ synthetic: true, retention: { "retention.alerts.seconds": 0n }, adapters: [adapter] });
    Object.assign(adapter, { synthetic: false });
    const result = jobs.run(jobs.create(subject, "delete", 101n).id, 101n);
    return [result?.stores.find(store => store.storeId === "alerts")?.status, trace.length];
  };
  assert.deepEqual(statusAfterRelabel(options => new PrivacyRequests(options)), ["unavailable", 0]);
  assert.deepEqual(statusAfterRelabel(options => privacyWorker(options, permitPrivacy)), ["unavailable", 0]);
});

test("an evidence source cannot alter the arguments the domain receives", () => {
  const grant = matrixFixture("listing-admit"), calls: DeskCall[] = [];
  const admitUnder = (write: (scope: unknown) => void) => publicationHooks((hook, scope) => {
    write(scope);
    return grant(hook, scope);
  }).admit(recordingDesk(calls, () => undefined), "synthetic-listing", subject, at);
  // A plain write to the frozen list throws, so the source has failed and nothing is admitted.
  assert.throws(() => admitUnder(scope => { (scope as unknown[])[1] = "synthetic-other-actor"; }), exactly("eligibility-unavailable"));
  assert.equal(calls.length, 0);
  // A write that fails in silence changes nothing either.
  let written: boolean | undefined;
  admitUnder(scope => { written = Reflect.set(scope as unknown[], 1, "synthetic-other-actor"); });
  assert.equal(written, false);
  assert.deepEqual(calls.map(call => call.args), [["synthetic-listing", subject, at]]);
});
