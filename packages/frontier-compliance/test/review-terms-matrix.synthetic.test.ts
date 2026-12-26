import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import test from "node:test";
import { inspect } from "node:util";
import fc from "fast-check";
import { SyntheticTermsReview, checkSyntheticAcceptance, retentionReview, type Acceptance, type Terms } from "../src/review.js";

// Synthetic subjects, injected clocks and fixed seeds only. Nothing here clears real use.
const subject = "synthetic-subject";
const hash = "0123456789abcdef".repeat(4);
const terms: Terms = Object.freeze({ scope: "synthetic-scope", version: "V1", hash });
const accepted: Acceptance = Object.freeze({ synthetic: true, lane: "synthetic", profile: "test", subject, ...terms, acceptedAt: 100n });
const schedule = Object.freeze({ matrixVersion: "M1", recordClass: "class-A", purpose: "purpose-A", duration: 30n });
const refusal = { name: "Error", message: "terms-acceptance-required" };
/** A value the types forbid, handed over as a careless or hostile caller would. */
const forced = <T>(value: unknown): T => value as T;

interface Call { record: Acceptance | undefined; subject: string; current: Terms; now: bigint; grantedAt: bigint | undefined }
type Loose<T> = Partial<Record<keyof T, unknown>>;
/** One passing call, on every time boundary at once. Each case changes it in one place. */
const passing: Call = Object.freeze({ record: accepted, subject, current: terms, now: 100n, grantedAt: 100n });
function check(change: Loose<Call> = {}): void {
  const call = forced<Call>({ ...passing, ...change });
  assert.equal(checkSyntheticAcceptance(call.record, call.subject, call.current, call.now, call.grantedAt), undefined);
}
const onRecord = (change: Loose<Acceptance>) => check({ record: { ...accepted, ...change } });
const onCurrent = (change: Loose<Terms>) => check({ current: { ...terms, ...change } });
/** Record and current terms still agree, so only the shape check can refuse. */
const onBoth = (change: Loose<Terms>) => check({ record: { ...accepted, ...change }, current: { ...terms, ...change } });

/** Different strings that a trimming, folding, normalising, numeric or shortened comparison would merge. */
const lookalikes: readonly (readonly [string, string])[] = [
  ["a", "A"], ["a", "a "], ["a", "\ta"], ["a", "a\u200b"], ["a", "\u0430"], ["a", "\uff41"], ["\u00e9", "e\u0301"],
  ["fi", "\ufb01"], ["1", "01"], ["1", "1.0"], ["1", "1e0"], ["a", "aa"], ["a".repeat(99) + "1", "a".repeat(99) + "2"],
];

// --- checkSyntheticAcceptance ---

test("every guard of the acceptance check refuses alone when all the others are met", () => {
  check();
  const faults: Record<string, () => void> = {
    "record undefined": () => check({ record: undefined }), "record null": () => check({ record: null }),
    "subject differs": () => check({ subject: "synthetic-other" }),
    "acceptedAt below zero": () => check({ record: { ...accepted, acceptedAt: -1n } }),
    "acceptedAt after now": () => check({ now: 99n }),
    "acceptedAt after now without a grant": () => check({ now: 99n, grantedAt: undefined }),
    "acceptedAt after the grant": () => check({ grantedAt: 99n }),
    "acceptedAt a number": () => onRecord({ acceptedAt: 100 }),
    "now a number": () => check({ now: 100 }), "grant a number": () => check({ grantedAt: 100 }), "grant null": () => check({ grantedAt: null }),
  };
  const labels: Partial<Record<keyof Acceptance, readonly unknown[]>> = {
    synthetic: [false, undefined, 1, "true"],
    profile: ["localnet", "devnet", "mainnet", "production", "Test", "test ", undefined],
    lane: ["localnet", "devnet", "mainnet", "recorded", "live", "Synthetic", "synthetic ", undefined],
  };
  for (const [field, values] of Object.entries(labels))
    for (const value of values) faults[`${field} ${inspect(value)}`] = () => onRecord({ [field]: value });
  const other: Terms = { scope: "synthetic-other", version: "V2", hash: "f".repeat(64) };
  for (const field of ["scope", "version", "hash"] as const) {
    faults[field + " differs on the record"] = () => onRecord({ [field]: other[field] });
    faults[field + " differs on the current terms"] = () => onCurrent({ [field]: other[field] });
    // A one-item list equals its item under loose comparison.
    faults[field + " listed on the record"] = () => onRecord({ [field]: [terms[field]] });
    faults[field + " listed on both"] = () => onBoth({ [field]: [terms[field]] });
  }
  faults["subject listed on the record"] = () => onRecord({ subject: [subject] });
  assert.equal(Object.keys(faults).length, 43);
  for (const [name, fault] of Object.entries(faults)) assert.throws(fault, refusal, name);
});

test("a blank scope or version is refused for every kind of white space", () => {
  const spaces = ["\t", "\n", "\v", "\f", "\r", " ", "\u00a0", "\u1680", "\u2003", "\u2028", "\u2029", "\u202f", "\u205f", "\u3000", "\ufeff"];
  for (const field of ["scope", "version"] as const) {
    for (const blank of ["", ...spaces, spaces.join("")]) assert.throws(() => onBoth({ [field]: blank }), refusal, field + inspect(blank));
    // Blank means nothing else is there: the same padding around one letter is an opaque value.
    for (const space of spaces) onBoth({ [field]: space + "x" + space });
  }
});

test("a hash is exactly 64 lowercase hex digits and each one is compared", () => {
  let agreed = 0, differed = 0;
  for (let at = 0; at < 64; at++) {
    const put = (text: string) => hash.slice(0, at) + text + hash.slice(at + 1);
    for (const digit of "0123456789abcdef") {
      const changed = put(digit);
      onBoth({ hash: changed });
      agreed++;
      if (changed === hash) continue;
      assert.throws(() => onRecord({ hash: changed }), refusal, `digit ${at}`);
      assert.throws(() => onCurrent({ hash: changed }), refusal, `digit ${at}`);
      differed++;
    }
    // Neighbours of both ranges, capitals, a full-width digit, then one digit too few and too many.
    for (const wrong of ["/", ":", "`", "g", "A", "F", "@", "G", " ", "\n", "\uff11", "", "00"])
      assert.throws(() => onBoth({ hash: put(wrong) }), refusal, `${inspect(wrong)} at ${at}`);
  }
  assert.deepEqual([agreed, differed], [64 * 16, 64 * 15]);
  for (const wrong of ["", "0", hash + hash, "0x" + hash, "0x" + hash.slice(2), hash + "\n", "\n" + hash, new String(hash), undefined, null, 0n])
    assert.throws(() => onBoth({ hash: wrong }), refusal, inspect(wrong));
});

test("subject, scope and version bind the exact string in both directions", () => {
  for (const [left, right] of lookalikes) for (const [held, asked] of [[left, right], [right, left]] as const) {
    check({ record: { ...accepted, subject: held }, subject: held });
    assert.throws(() => check({ record: { ...accepted, subject: held }, subject: asked }), refusal, "subject " + inspect([held, asked]));
    for (const field of ["scope", "version"] as const) {
      onBoth({ [field]: held });
      assert.throws(() => check({ record: { ...accepted, [field]: held }, current: { ...terms, [field]: asked } }), refusal,
        field + " " + inspect([held, asked]));
    }
  }
});

test("acceptance at zero, at the clock or at the grant passes and one unit beyond is refused", () => {
  const timed = (acceptedAt: bigint, now: bigint, grantedAt?: bigint) => check({ record: { ...accepted, acceptedAt }, now, grantedAt });
  // The large values are where units merge or wrap if a comparison leaves bigint.
  for (const at of [0n, 1n, 2n ** 53n, 2n ** 63n - 1n, 2n ** 64n - 1n, 2n ** 128n]) {
    timed(at, at);
    timed(at, at, at);
    timed(at, at + 1n, at);
    timed(at, at, at + 1n);
    assert.throws(() => timed(at + 1n, at), refusal, `now ${at}`);
    assert.throws(() => timed(at + 1n, at, at + 1n), refusal, `now ${at} before the grant`);
    assert.throws(() => timed(at + 1n, at + 1n, at), refusal, `grant ${at}`);
    assert.throws(() => timed(-1n - at, at, at), refusal, `accepted ${-1n - at}`);
    assert.throws(() => timed(-1n - at, at), refusal, `accepted ${-1n - at} without a grant`);
  }
});

// --- SyntheticTermsReview ---

test("hundreds of subjects in one scope each keep their own acceptance", () => {
  let now = 0n;
  const store = new SyntheticTermsReview(() => now);
  const names = [...new Set([...lookalikes.flat(), "__proto__", "constructor", "undefined", "null", "0", "[]", '"', "\\", "\0",
    ...Array.from({ length: 300 }, (_, i) => "synthetic-" + i)])];
  assert.ok(names.length > 320);
  const own = (i: number): Terms => ({ scope: terms.scope, version: "V" + i, hash: i.toString(16).padStart(64, "0") });
  const receipts = names.map((name, i) => {
    now = BigInt(i);
    // Asked twice, because the first refusal must not leave anything behind.
    for (let ask = 0; ask < 2; ask++) assert.throws(() => store.requireBeforeConsent(name, own(i)), refusal, inspect(name));
    return store.accept(name, own(i), own(i));
  });
  names.forEach((name, i) => {
    // Consent does not use the acceptance up, and its time is still this subject's.
    for (let ask = 0; ask < 2; ask++) store.requireBeforeConsent(name, own(i), BigInt(i));
    assert.throws(() => store.requireBeforeConsent(name, own(i), BigInt(i) - 1n), refusal, inspect(name));
    assert.throws(() => store.requireBeforeConsent(name, own((i + 1) % names.length)), refusal, inspect(name));
    assert.deepEqual(receipts[i], { synthetic: true, lane: "synthetic", profile: "test", subject: name, ...own(i), acceptedAt: BigInt(i) });
  });
});

test("a subject and scope pair is never confused with another split, order or spelling of it", () => {
  const second = { version: "V2", hash: "f".repeat(64) };
  const pairs: (readonly [readonly [string, string], readonly [string, string]])[] = [
    ...["", ",", ":", "|", "/", " ", "\0", "\n", "\u001f", '"', "\\", '","'].map(mark =>
      [["a" + mark + "b", "c"], ["a", "b" + mark + "c"]] as const),
    [["a", "b"], ["b", "a"]],
    ...lookalikes.map(([left, right]) => [["a", left], ["a", right]] as const),
  ];
  for (const [[who, scope], [otherWho, otherScope]] of pairs) {
    const store = new SyntheticTermsReview(() => 1n), label = inspect([who, scope, otherWho, otherScope]);
    const first = { ...terms, scope }, other = { ...second, scope: otherScope };
    store.accept(who, first, first);
    assert.throws(() => store.requireBeforeConsent(otherWho, { ...terms, scope: otherScope }), refusal, label);
    store.accept(otherWho, other, other);
    store.requireBeforeConsent(who, first);
    store.requireBeforeConsent(otherWho, other);
    assert.throws(() => store.requireBeforeConsent(who, { ...second, scope }), refusal, label);
  }
});

test("any mix of calls leaves every subject with exactly its own latest acceptance", () => {
  const people = ["synthetic-a", "synthetic-A", "synthetic-b"], scopes = ["scope-1", "scope-2"], versions = ["V1", "V2"];
  const document = (scope: string, version: string): Terms => ({ scope, version, hash: (version === "V1" ? "1" : "2").repeat(64) });
  const step = fc.record({ who: fc.constantFrom(...people), scope: fc.constantFrom(...scopes), version: fc.constantFrom(...versions),
    tick: fc.constantFrom(0n, 1n), action: fc.constantFrom("accept", "accept", "mismatch", "ask", "rewind", "retention") });
  let honoured = 0, refused = 0;
  fc.assert(fc.property(fc.array(step, { minLength: 8, maxLength: 16 }), steps => {
    let now = 1n;
    const store = new SyntheticTermsReview(() => now);
    // The model is a plain journal read from the end, so it shares no key or map with the store.
    const journal: { who: string; scope: string; version: string; at: bigint }[] = [];
    for (const { who, scope, version, tick, action } of steps) {
      now += tick;
      const current = document(scope, version);
      if (action === "accept") {
        store.accept(who, current, current);
        journal.push({ who, scope, version, at: now });
      } else if (action === "mismatch") {
        assert.throws(() => store.accept(who, document(scope, version === "V1" ? "V2" : "V1"), current), { message: "terms-mismatch" });
      } else if (action === "ask") {
        assert.throws(() => store.requireBeforeConsent("synthetic-stranger", current), refusal);
      } else if (action === "rewind") {
        // Take one reading first, so the store has seen this second before the clock steps back.
        assert.throws(() => store.requireBeforeConsent("synthetic-stranger", current), refusal);
        now--;
        assert.throws(() => store.accept(who, current, current), { message: "clock-unavailable" });
        now++;
      } else {
        assert.equal(retentionReview(schedule, { ...schedule, trigger: 0n }, now + 30n, false, false), "disposal-review");
      }
      for (const person of people) for (const area of scopes) {
        const latest = journal.filter(entry => entry.who === person && entry.scope === area).at(-1);
        for (const candidate of versions) {
          const ask = (grantedAt?: bigint) => store.requireBeforeConsent(person, document(area, candidate), grantedAt);
          if (latest?.version === candidate) {
            ask(latest.at);
            assert.throws(() => ask(latest.at - 1n), refusal);
            honoured++;
          } else {
            assert.throws(() => ask(), refusal);
            refused++;
          }
        }
      }
    }
  }), { seed: 20261226, numRuns: 60 });
  assert.ok(honoured > 500 && refused > 500, `${honoured} honoured, ${refused} refused`);
});

test("a refused acceptance changes nothing for its own subject or for any other", () => {
  let now: unknown = 100n;
  const store = new SyntheticTermsReview(() => forced(now)), next: Terms = { ...terms, version: "V2", hash: "f".repeat(64) };
  const people = [subject, "synthetic-other"];
  for (const who of people) store.accept(who, terms, terms);
  const mismatch = "terms-mismatch", clock = "clock-unavailable";
  const attempts: [string, unknown, Loose<Terms>, Loose<Terms>, unknown][] = [
    ...["", " \t", undefined, null, 7, [subject]].map((who): typeof attempts[number] => [mismatch, who, next, next, 100n]),
    ...["scope", "version", "hash"].flatMap((field): typeof attempts => [
      // Presented terms differ from the host's in one field, then both agree on a blank one.
      [mismatch, subject, { ...next, [field]: next[field as keyof Terms] + "0" }, next, 100n],
      [mismatch, subject, { ...next, [field]: "" }, { ...next, [field]: "" }, 100n]]),
    ...[99n, -1n, 100, "100", null, undefined].map((reading): typeof attempts[number] => [clock, subject, next, next, reading]),
  ];
  assert.equal(attempts.length, 18);
  for (const [message, who, presented, current, reading] of attempts) {
    now = reading;
    assert.throws(() => store.accept(forced(who), forced(presented), forced(current)), { name: "Error", message }, inspect([who, presented, reading]));
    now = 100n;
    for (const person of people) {
      store.requireBeforeConsent(person, terms, 100n);
      assert.throws(() => store.requireBeforeConsent(person, next), refusal);
    }
  }
  // The clock floor starts at zero for a new store, so no earlier reading can be recorded.
  assert.equal(new SyntheticTermsReview(() => 0n).accept(subject, terms, terms).acceptedAt, 0n);
  assert.throws(() => new SyntheticTermsReview(() => -1n).accept(subject, terms, terms), { name: "Error", message: clock });
});

test("two stores share neither acceptances nor clocks", () => {
  const early = new SyntheticTermsReview(() => 5n), late = new SyntheticTermsReview(() => 500n);
  late.accept(subject, terms, terms);
  assert.throws(() => early.requireBeforeConsent(subject, terms), refusal);
  assert.equal(early.accept(subject, terms, terms).acceptedAt, 5n);
  // The acceptance in the other store still carries its own time.
  assert.throws(() => late.requireBeforeConsent(subject, terms, 499n), refusal);
  late.requireBeforeConsent(subject, terms, 500n);
});

test("the store shows no other subject and later edits by a caller do not reach it", () => {
  const store = new SyntheticTermsReview(() => 100n), secret = "synthetic-private-subject";
  const current = { ...terms }, second = { version: "V2", hash: "f".repeat(64) };
  let reads = 0;
  // The presented terms may change once compared. The record keeps the host's terms.
  const receipt = store.accept(secret, { ...terms, get version() { return reads++ ? "V2" : "V1"; } }, current);
  assert.ok(reads > 0);
  assert.equal(receipt.version, "V1");
  Object.assign(current, second);
  store.requireBeforeConsent(secret, terms);
  assert.throws(() => store.requireBeforeConsent(secret, current), refusal);
  assert.throws(() => Object.assign(receipt, second), TypeError);

  assert.ok(!inspect(store, { showHidden: true, depth: null }).includes(secret));
  assert.ok(!JSON.stringify(store).includes(secret));
  // A stranger gets the same answer whether or not somebody else accepted these terms.
  const answer = (asked: SyntheticTermsReview) => {
    try { asked.requireBeforeConsent("synthetic-stranger", terms); } catch (error) { return `${(error as Error).name}: ${(error as Error).message}`; }
    return "passed";
  };
  assert.equal(answer(store), "Error: terms-acceptance-required");
  assert.equal(answer(new SyntheticTermsReview(() => 100n)), answer(store));
});

// --- retentionReview ---

test("a retention verdict depends on its own record alone, whatever was reviewed before it", () => {
  let subjectReads = 0;
  // Healthy records differ only by subject and trigger, so any remembered hold or time would show.
  const record = (who: string, trigger: bigint, change: object = {}) =>
    ({ ...schedule, trigger, ...change, get subject() { subjectReads++; return who; } });
  const first = record("synthetic-a", 100n), second = record("synthetic-b", 100n);
  type Review = [rule: object | undefined, item: ReturnType<typeof record>, held: unknown, unresolved: unknown, verdict: string];
  const reviews: Review[] = [
    [schedule, first, true, false, "held"], [schedule, first, false, false, "disposal-review"],
    [schedule, second, false, true, "held"], [schedule, second, false, false, "disposal-review"],
    [schedule, record("synthetic-b", 101n), false, false, "not-due"],
    // An unknown hold is neither a hold nor a clearance, for this subject or the next.
    [schedule, first, undefined, false, "policy-unavailable"], [schedule, first, false, undefined, "policy-unavailable"],
  ];
  // Every other fault, each on a record that is otherwise due and not held.
  const unavailable = (rule: object | undefined, item = first) => reviews.push([rule, item, false, false, "policy-unavailable"]);
  unavailable(undefined);
  unavailable({ ...schedule, duration: -1n });
  unavailable({ ...schedule, duration: 30 });
  unavailable(schedule, record("synthetic-c", 131n));
  unavailable({ ...schedule, duration: 0n }, record("synthetic-c", -1n));
  for (const field of ["matrixVersion", "recordClass", "purpose"]) {
    unavailable(schedule, record("synthetic-c", 100n, { [field]: "other" }));
    for (const blank of ["", " \t"]) unavailable({ ...schedule, [field]: blank }, record("synthetic-c", 100n, { [field]: blank }));
  }
  assert.equal(reviews.length, 21);
  const contents = () => reviews.map(([, item]) => [item.matrixVersion, item.recordClass, item.purpose, item.trigger]);
  const before = contents();
  for (const one of reviews) for (const other of reviews) for (const [rule, item, held, unresolved, verdict] of [one, other, one])
    assert.equal(retentionReview(forced(rule), item, 130n, forced(held), forced(unresolved)), verdict, inspect([one, other], { breakLength: Infinity }));
  // The review takes no subject, reads none off the record and edits none of its input.
  assert.equal(subjectReads, 0);
  assert.deepEqual(contents(), before);
  assert.equal(first.subject + second.subject, "synthetic-asynthetic-b");
  assert.equal(subjectReads, 2);
});

// --- profile fence ---

test("only the test profile with F14 off opens any of the four entry points", () => {
  const body = `const answers = {};
    const attempt = async (name, run) => { try { await run(); answers[name] = "open"; } catch (error) { answers[name] = error.name; } };
    let review, store = {};
    await attempt("load", async () => { review = await import(${JSON.stringify(new URL("../src/review.js", import.meta.url).href)}); });
    if (review) {
      const terms = { scope: "scope", version: "V1", hash: "a".repeat(64) };
      const record = { ...terms, synthetic: true, lane: "synthetic", profile: "test", subject: "subject", acceptedAt: 1n };
      const rule = { matrixVersion: "M1", recordClass: "class", purpose: "purpose", duration: 0n };
      await attempt("check", () => review.checkSyntheticAcceptance(record, "subject", terms, 1n));
      await attempt("construct", () => { store = new review.SyntheticTermsReview(() => 1n); });
      await attempt("accept", () => review.SyntheticTermsReview.prototype.accept.call(store, "subject", terms, terms));
      await attempt("retention", () => review.retentionReview(rule, { ...rule, trigger: 1n }, 1n, false, false));
    }
    console.log(JSON.stringify(answers));`;
  const answers = (env: Record<string, string>) => {
    const child = spawnSync(process.execPath, ["--input-type=module", "-e", body], { env, encoding: "utf8" });
    assert.equal(child.status, 0, child.stderr);
    return JSON.parse(child.stdout);
  };
  const all = (answer: string) => ({ load: "open", check: answer, construct: answer, accept: answer, retention: answer });
  const closed = "OwnerDecisionPending";
  assert.deepEqual(answers({ BARK_FRONTIER_PROFILE: "test" }), all("open"));
  assert.deepEqual(answers({ BARK_FRONTIER_PROFILE: "test", BARK_FRONTIER_F14: "off" }), all("open"));
  assert.deepEqual(answers({ BARK_FRONTIER_PROFILE: "test", BARK_FRONTIER_F14: "test" }), all(closed));
  for (const profile of ["localnet", "devnet"]) assert.deepEqual(answers({ BARK_FRONTIER_PROFILE: profile }), all(closed), profile);
  // An unset or unknown profile stops the module before any entry point exists.
  assert.deepEqual(answers({}), { load: closed });
  assert.deepEqual(answers({ BARK_FRONTIER_PROFILE: "mainnet" }), { load: closed });
});
