import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import {
  ALPHA_ADULT_AGE_TIER, ALPHA_ADULT_SELF_CONFIRMED, ALPHA_SERVICE, alphaEligibility,
} from "../src/alpha-eligibility.js";
import {
  ALPHA_NOTICE_LANGUAGE, ALPHA_NOTICE_PENDING_POINTS, ALPHA_NOTICE_POINTS, ALPHA_NOTICE_SOURCE,
  ALPHA_NOTICE_VERSION, alphaNoticeCanonicalText, alphaNoticeVersion, checkNoticeAgreement, noticeAgreed,
} from "../src/alpha-notice.js";
import type { AlphaNoticePoint } from "../src/alpha-notice.js";
import { exactRecord, isLoadedMatrix, loadEligibilityMatrix, syntheticRef } from "../src/policy.js";
import { PRIVACY_STORES } from "../src/privacy-inventory.js";
import type { PrivacyStoreId } from "../src/privacy-inventory.js";
import { PrivacyRequests, PrivacyTombstones } from "../src/privacy.js";
import type {
  PrivacyExportRow, PrivacyRequestKind, PrivacyRequestRecord, PrivacyRetentionConfig,
  PrivacyRetentionFacts, PrivacyStoreOutcome, PrivacyStorePort,
} from "../src/privacy.js";

// Every subject, territory, approval, clock and retention window here is fictitious.
// The suite pins what the synthetic reference does today.
// It approves no policy at all.

const TERRITORY = "synthetic-territory-a";
const HASH = "ab".repeat(32);
const ALICE = "synthetic-alice";
const BOB = "synthetic-bob";
const CAROL = "synthetic-carol";

type Fields = Record<string, unknown>;

function alphaRow(overrides: Fields = {}): Fields {
  return {
    service: "synthetic-service-private-alpha", country: TERRITORY, ageTier: "synthetic-age-tier-adult",
    verificationLevel: "synthetic-verification-adult-self-confirmed", disposition: "permit", ...overrides,
  };
}

function approval(overrides: Fields = {}): Fields {
  return { approvedBy: "counsel", documentHash: HASH, ownerApprovalRef: "synthetic-owner-ref", ...overrides };
}

function wire(overrides: Fields = {}): Fields {
  return {
    schemaVersion: 1, id: "synthetic-matrix-invariants", synthetic: true, generation: "7",
    effectiveAt: "100", expiresAt: "200", sourceDocumentHash: HASH, approval: approval(),
    rows: [alphaRow()], ...overrides,
  };
}

function person(overrides: Fields = {}): Fields {
  return {
    synthetic: true, deployment: "synthetic", country: TERRITORY,
    ageTier: ALPHA_ADULT_AGE_TIER, adultConfirmed: true, ...overrides,
  };
}

function without(source: Fields, key: string): Fields {
  const { [key]: _removed, ...rest } = source;
  return rest;
}

/** Runs `body` with `key` on Object.prototype, then removes it. */
function whilePolluted<T>(key: string, value: unknown, body: () => T): T {
  assert.equal(key in {}, false);
  Object.defineProperty(Object.prototype, key, { configurable: true, enumerable: true, writable: true, value });
  try {
    assert.equal(({} as Fields)[key], value);
    return body();
  } finally {
    delete (Object.prototype as unknown as Fields)[key];
  }
}

// ---- Alpha eligibility ----

test("eligibility: only a row naming all three pinned alpha references admits", () => {
  assert.equal(ALPHA_SERVICE, "synthetic-service-private-alpha");
  assert.equal(ALPHA_ADULT_AGE_TIER, "synthetic-age-tier-adult");
  assert.equal(ALPHA_ADULT_SELF_CONFIRMED, "synthetic-verification-adult-self-confirmed");
  const decide = (row: Fields) => alphaEligibility(loadEligibilityMatrix(wire({ rows: [row] })), person(), 150n);
  // The row uses literals, so a changed constant is caught.
  assert.deepEqual(decide(alphaRow()), {
    state: "permit", reason: "synthetic-match", synthetic: true,
    matrixId: "synthetic-matrix-invariants", generation: 7n, validUntil: 200n,
  });
  // One character more or less on any axis is another scope.
  for (const [axis, reason] of [
    ["service", "unknown-service"], ["country", "unknown-country"],
    ["ageTier", "unknown-age"], ["verificationLevel", "unknown-verification"],
  ] as const) {
    const exact = alphaRow()[axis] as string;
    for (const near of [exact + "x", exact.slice(0, -1) + "0"]) {
      assert.deepEqual(decide(alphaRow({ [axis]: near })), { state: "not-eligible-yet", reason }, near);
    }
  }
});

test("eligibility: a permit for another service never leaks into the alpha", () => {
  const other = "synthetic-service-public-launch";
  const denied = loadEligibilityMatrix(wire({ rows: [alphaRow({ service: other }), alphaRow({ disposition: "deny" })] }));
  assert.deepEqual(alphaEligibility(denied, person(), 150n), { state: "not-eligible-yet", reason: "row-refused" });
  // The alpha is listed for a second territory only, so every axis is known but the scope is not.
  const elsewhere = loadEligibilityMatrix(wire({
    rows: [alphaRow({ service: other }), alphaRow({ country: "synthetic-territory-b" })],
  }));
  assert.deepEqual(alphaEligibility(elsewhere, person(), 150n), { state: "not-eligible-yet", reason: "scope-unlisted" });
  // Even naming the right service is refused.
  for (const extra of [{ service: ALPHA_SERVICE }, { verificationLevel: ALPHA_ADULT_SELF_CONFIRMED }]) {
    assert.deepEqual(alphaEligibility(loadEligibilityMatrix(wire()), person(extra), 150n),
      { state: "not-eligible-yet", reason: "input-invalid" });
  }
});

test("eligibility: refusals follow one fixed order, with the adult checks ahead of the matrix", () => {
  // Everything is wrong at first. Each step repairs one fault.
  let matrix: unknown = wire();
  let now: unknown = -1n;
  let input = person({
    synthetic: false, deployment: "production", country: "SE", ageTier: "synthetic-age-tier-minor",
    adultConfirmed: false, note: "extra",
  });
  const steps: [string, () => void][] = [
    ["input-invalid", () => { input = without(input, "note"); }],
    ["adult-not-confirmed", () => { input = { ...input, adultConfirmed: true }; }],
    ["age-tier-not-adult", () => { input = { ...input, ageTier: ALPHA_ADULT_AGE_TIER }; }],
    ["matrix-unapproved", () => { matrix = loadEligibilityMatrix(matrix); }],
    ["non-synthetic-context", () => { input = { ...input, synthetic: true }; }],
    ["non-synthetic-context", () => { input = { ...input, deployment: "synthetic" }; }],
    ["context-invalid", () => { input = { ...input, country: TERRITORY }; }],
    ["clock-unavailable", () => { now = 99n; }],
    ["matrix-not-effective", () => { now = 200n; }],
    ["matrix-expired", () => { now = 199n; }],
  ];
  for (const [reason, repair] of steps) {
    const decision = alphaEligibility(matrix, input, now);
    assert.deepEqual(decision, { state: "not-eligible-yet", reason });
    assert.ok(Object.isFrozen(decision), reason);
    repair();
  }
  assert.equal(alphaEligibility(matrix, input, now).state, "permit");
});

test("eligibility: a polluted prototype or hidden field confirms nothing", () => {
  const matrix = loadEligibilityMatrix(wire());
  const refused = { state: "not-eligible-yet", reason: "input-invalid" };
  for (const key of Object.keys(person())) {
    const gap = without(person(), key);
    const decisions = whilePolluted(key, person()[key], () => [
      alphaEligibility(matrix, gap, 150n),
      alphaEligibility(matrix, { ...gap, filler: true }, 150n),
      alphaEligibility(matrix, Object.assign(Object.create(null) as Fields, gap), 150n),
    ]);
    assert.deepEqual(decisions, [refused, refused, refused], key);
  }
  const hidden = Object.defineProperty(person(), "adultConfirmed", { enumerable: false });
  assert.deepEqual(alphaEligibility(matrix, hidden, 150n), refused);
  assert.deepEqual(alphaEligibility(matrix, { ...person(), [Symbol("note")]: 1 }, 150n), refused);
  // A record without any prototype has nothing to inherit, so it is accepted.
  assert.equal(alphaEligibility(matrix, Object.assign(Object.create(null) as Fields, person()), 150n).state, "permit");
});

// ---- Participant notice ----

function digestOf(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

test("notice: the canonical text splits back into exactly the published points", () => {
  assert.equal(ALPHA_NOTICE_LANGUAGE, "en");
  assert.ok(ALPHA_NOTICE_SOURCE.endsWith("#A20"));
  const canonical = alphaNoticeCanonicalText(ALPHA_NOTICE_POINTS);
  const lines = canonical.split("\n");
  assert.equal(lines.shift(), "bark-alpha-participant-notice\tformat-1\ten");
  assert.equal(lines.pop(), "");
  const recovered = lines.map(line => {
    const cells = line.split("\t");
    assert.equal(cells.length, 3, line);
    return { number: Number(cells[0]), status: cells[1], text: cells[2] };
  });
  assert.deepEqual(recovered, ALPHA_NOTICE_POINTS.map(entry => ({ ...entry })));
  assert.equal(digestOf(canonical), ALPHA_NOTICE_VERSION);
  assert.equal(alphaNoticeVersion(ALPHA_NOTICE_POINTS), ALPHA_NOTICE_VERSION);
  // Field order, extra fields and a missing prototype are not part of the notice.
  const reshaped = ALPHA_NOTICE_POINTS.map(({ number, text, status }) =>
    Object.assign(Object.create(null) as Fields, { note: "ignored", status, text, number }));
  assert.equal(alphaNoticeVersion(reshaped as unknown as AlphaNoticePoint[]), ALPHA_NOTICE_VERSION);
});

test("notice: each point field is read once, before it is hashed", () => {
  const reads: string[] = [];
  const shifting = ALPHA_NOTICE_POINTS.map(entry => {
    const point = {};
    for (const key of ["number", "text", "status"] as const) {
      let served = false;
      Object.defineProperty(point, key, { enumerable: true, get: () => {
        reads.push(entry.number + "." + key);
        const value = served ? "swapped\tafter the check" : entry[key];
        served = true;
        return value;
      } });
    }
    return point as AlphaNoticePoint;
  });
  assert.equal(alphaNoticeVersion(shifting), ALPHA_NOTICE_VERSION);
  assert.equal(reads.length, ALPHA_NOTICE_POINTS.length * 3);
  assert.equal(new Set(reads).size, reads.length);
});

test("notice: only the published set of pending points is agreed", () => {
  const count = ALPHA_NOTICE_POINTS.length;
  const versions = new Set<string>();
  const agreedWith: number[][] = [];
  for (let mask = 0; mask < 2 ** count; mask += 1) {
    const points = ALPHA_NOTICE_POINTS.map((entry, i): AlphaNoticePoint =>
      ({ ...entry, status: (mask >> i) & 1 ? "pending-Q05" : "approved" }));
    const version = alphaNoticeVersion(points);
    versions.add(version);
    const check = checkNoticeAgreement({ noticeVersion: version }, ALPHA_NOTICE_VERSION);
    if (check.agreed) agreedWith.push(points.filter(entry => entry.status !== "approved").map(entry => entry.number));
    else assert.equal(check.reason, "other-version");
  }
  assert.equal(versions.size, 2 ** count);
  assert.deepEqual(agreedWith, [[6, 7]]);
  assert.deepEqual(agreedWith[0], [...ALPHA_NOTICE_PENDING_POINTS]);
});

test("notice: an agreement counts for its own version only", () => {
  // Each earlier notice is the current one cut short, so all are well-formed.
  const versions = ALPHA_NOTICE_POINTS.map((_entry, i) => alphaNoticeVersion(ALPHA_NOTICE_POINTS.slice(0, i + 1)));
  assert.equal(versions.at(-1), ALPHA_NOTICE_VERSION);
  versions.forEach((stored, s) => versions.forEach((current, c) => {
    const agreement = Object.freeze({ noticeVersion: stored });
    assert.equal(noticeAgreed(agreement, current), s === c, `${s} against ${c}`);
    assert.deepEqual(checkNoticeAgreement(agreement, current),
      s === c ? { agreed: true } : { agreed: false, reason: "other-version" });
  }));
});

test("notice: a missing or look-alike acknowledgement is refused", () => {
  const version = ALPHA_NOTICE_VERSION;
  const malformed = { agreed: false, reason: "malformed-agreement" };
  const lookalikes: unknown[] = [
    { acknowledged: true }, { agreed: true }, { version }, { NoticeVersion: version }, { "noticeVersion ": version },
    { [Symbol("noticeVersion")]: version }, { noticeVersion: true }, { noticeVersion: [version] },
    { noticeVersion: version + "\n" }, { noticeVersion: "0x" + version.slice(2) },
    { noticeVersion: { toString: () => version } }, Object.assign(() => true, { noticeVersion: version }),
  ];
  for (const agreement of lookalikes) {
    assert.deepEqual(checkNoticeAgreement(agreement, version), malformed);
    assert.equal(noticeAgreed(agreement, version), false);
  }
  assert.deepEqual(whilePolluted("noticeVersion", version, () => [
    checkNoticeAgreement({}, version), checkNoticeAgreement({ acknowledged: true }, version),
    checkNoticeAgreement([], version), noticeAgreed(undefined, version),
  ]), [malformed, malformed, malformed, false]);
  // A bad current version is reported before a missing agreement.
  assert.deepEqual(checkNoticeAgreement(undefined, version + "\n"), { agreed: false, reason: "malformed-current-version" });
  // Editing one returned refusal does not change the next answer.
  const refusal = checkNoticeAgreement(undefined, version);
  Reflect.set(refusal, "agreed", true);
  assert.deepEqual(checkNoticeAgreement(undefined, version), { agreed: false, reason: "no-agreement" });
});

// ---- Record, reference and matrix guards ----

test("exactRecord: only plain records with exactly the listed fields pass", () => {
  const keys = ["a", "b"];
  let reads = 0;
  class Shaped { a = 1; b = 2; }
  assert.equal(exactRecord({ a: 1, b: undefined }, keys), true);
  assert.equal(exactRecord({ b: 2, a: 1 }, keys), true);
  assert.equal(exactRecord(Object.assign(Object.create(null) as Fields, { a: 1, b: 2 }), keys), true);
  assert.equal(exactRecord({}, []), true);
  const refused: [string, unknown][] = [
    ["undefined", undefined], ["null", null], ["string", "ab"], ["function", Object.assign(() => 1, { a: 1, b: 2 })],
    ["empty", {}], ["missing", { a: 1 }], ["extra", { a: 1, b: 2, c: 3 }], ["renamed", { a: 1, B: 2 }],
    ["symbol extra", { a: 1, b: 2, [Symbol("c")]: 3 }],
    ["hidden extra", Object.defineProperty({ a: 1, b: 2 }, "c", { value: 3 })],
    ["hidden field", Object.defineProperty({ a: 1 }, "b", { value: 2 })],
    ["accessor", { a: 1, get b() { reads += 1; return 2; } }],
    ["inherited field", Object.assign(Object.create({ b: 2 }) as Fields, { a: 1 })],
    ["replaced prototype", { __proto__: { admin: true }, a: 1, b: 2 }],
    ["own __proto__ key", { ["__proto__"]: { admin: true }, a: 1, b: 2 }],
    ["class instance", new Shaped()], ["transparent proxy", new Proxy({ a: 1, b: 2 }, {})],
    ["array", Object.assign([], { a: 1, b: 2 })], ["map", new Map([["a", 1], ["b", 2]])],
  ];
  for (const [label, value] of refused) assert.equal(exactRecord(value, keys), false, label);
  assert.equal(reads, 0);
  assert.deepEqual(whilePolluted("b", 2, () => [
    exactRecord({ a: 1 }, keys), exactRecord({ a: 1, c: 3 }, keys), exactRecord({ a: 1, b: 2 }, keys),
  ]), [false, false, true]);
  // A repeated name in the key list counts once, so it cannot hide an unlisted field.
  assert.equal(exactRecord({ a: 1, c: 3 }, ["a", "a"]), false);
  assert.equal(exactRecord({ a: 1 }, ["a", "a"]), true);
});

test("syntheticRef: the accepted alphabet is exact at every position", () => {
  const accepted = (build: (char: string) => string) => {
    let found = "";
    for (let code = 0; code < 0x180; code += 1) {
      const char = String.fromCharCode(code);
      if (syntheticRef(build(char))) found += char;
    }
    return found;
  };
  const alphanumeric = "0123456789abcdefghijklmnopqrstuvwxyz";
  assert.equal(accepted(char => "synthetic-" + char), alphanumeric);
  assert.equal(accepted(char => "synthetic-a" + char), alphanumeric);
  assert.equal(accepted(char => "synthetic-a" + char + "b"), "-" + alphanumeric);
  assert.equal(accepted(char => char + "synthetic-a"), "");
  for (const value of [
    "", "synthetic", "synthetic-", "synthetic--a", "synthetic-a--b", "Synthetic-a", "SE", "US", "production",
    "real-synthetic-a", new String("synthetic-a"), ["synthetic-a"], { toString: () => "synthetic-a" }, 1, null, undefined,
  ]) assert.equal(syntheticRef(value), false);
});

test("isLoadedMatrix: only the very object returned by the loader counts", () => {
  const source = wire();
  const matrix = loadEligibilityMatrix(source);
  const twin = loadEligibilityMatrix(source);
  assert.notEqual(matrix, twin);
  assert.equal(isLoadedMatrix(matrix), true);
  assert.equal(isLoadedMatrix(twin), true);
  const others: unknown[] = [
    undefined, null, true, "synthetic-matrix-invariants", 7n, {}, source, { ...matrix }, structuredClone(matrix),
    Object.freeze({ ...matrix }), Object.create(matrix), Object.setPrototypeOf({}, matrix), new Proxy(matrix, {}),
    matrix.rows, matrix.rows[0], matrix.approval,
  ];
  for (const other of others) assert.equal(isLoadedMatrix(other), false);
  // A refused source is not remembered as loaded, whatever it claims about itself.
  const claimed = wire({ loaded: true });
  assert.throws(() => loadEligibilityMatrix(claimed), { message: "invalid synthetic matrix schema" });
  assert.equal(isLoadedMatrix(claimed), false);
});

test("eligibility matrix: one extra, missing or inherited field refuses it all", () => {
  const levels: [string, Fields, (part: Fields) => Fields, string][] = [
    ["matrix", wire(), part => part, "invalid synthetic matrix schema"],
    ["approval", approval(), part => wire({ approval: part }), "matrix-unapproved"],
    // The bad row comes second, so a good first row cannot carry it through.
    ["row", alphaRow({ country: "synthetic-territory-b" }), part => wire({ rows: [alphaRow(), part] }),
      "invalid synthetic matrix row"],
  ];
  let refusals = 0;
  for (const [level, part, place, message] of levels) {
    assert.equal(isLoadedMatrix(loadEligibilityMatrix(place(part))), true, level);
    const refuse = (bad: Fields, label: string) => {
      assert.throws(() => loadEligibilityMatrix(place(bad)), { message }, `${level}: ${label}`);
      refusals += 1;
    };
    refuse({ ...part, note: "extra" }, "extra");
    refuse({ ...part, [Symbol("note")]: "extra" }, "symbol");
    refuse({ ["__proto__"]: { synthetic: true }, ...part }, "own __proto__");
    for (const key of Object.keys(part)) {
      refuse(without(part, key), "missing " + key);
      const inherited = Object.assign(Object.create({ [key]: part[key] }) as Fields, without(part, key));
      refuse(inherited, "inherited " + key);
    }
  }
  assert.equal(refusals, 3 * 3 + 2 * (9 + 3 + 5));
  // A non-synthetic marker is refused at every level.
  for (const bad of [
    wire({ synthetic: false }), wire({ synthetic: "true" }), wire({ id: "matrix-invariants" }),
    wire({ approval: approval({ ownerApprovalRef: "owner-ref" }) }), wire({ rows: [alphaRow({ country: "SE" })] }),
  ]) assert.throws(() => loadEligibilityMatrix(bad), Error);
});

// ---- Privacy tombstones ----

test("tombstones: the index only grows, ignores repeats and offers no removal", () => {
  const index = new PrivacyTombstones();
  const order = [CAROL, ALICE, CAROL, "Synthetic-alice", BOB, ALICE, "synthetic-alice2"];
  const taken: (readonly string[])[] = [index.snapshot()];
  const expected = new Set<string>();
  for (const subject of order) {
    assert.equal(index.has(subject), expected.has(subject), subject);
    index.append(subject);
    expected.add(subject);
    const snapshot = index.snapshot();
    assert.ok(Object.isFrozen(snapshot));
    assert.ok(taken.at(-1)!.every(earlier => snapshot.includes(earlier)));
    assert.equal(snapshot.length, expected.size);
    for (const seen of expected) assert.equal(index.has(seen), true);
    taken.push(snapshot);
  }
  // Code-unit order, so upper case sorts first on every machine.
  assert.deepEqual(index.snapshot(), ["Synthetic-alice", ALICE, "synthetic-alice2", BOB, CAROL]);
  // Earlier snapshots are detached: later appends never reach them.
  assert.deepEqual(taken.map(snapshot => snapshot.length), [0, 1, 2, 2, 3, 4, 4, 5]);
  assert.deepEqual(Object.getOwnPropertyNames(PrivacyTombstones.prototype).sort(),
    ["append", "constructor", "has", "snapshot"]);
});

test("tombstones: replaying a snapshot in any order restores the same index", () => {
  const snapshot = new PrivacyTombstones([BOB, ALICE, CAROL]).snapshot();
  assert.deepEqual(snapshot, [ALICE, BOB, CAROL]);
  const seeds = [snapshot, [...snapshot].reverse(), [...snapshot, ...snapshot], [CAROL, ALICE, CAROL, BOB]];
  for (const seed of seeds) {
    const source = [...seed];
    const restored = new PrivacyTombstones(source);
    source.length = 0;
    assert.deepEqual(restored.snapshot(), snapshot);
    restored.append("synthetic-dave");
    assert.equal(restored.has("synthetic-dave"), true);
  }
  // The replayed copies grew on their own; the snapshot they came from did not.
  assert.deepEqual(snapshot, [ALICE, BOB, CAROL]);
  assert.equal(new PrivacyTombstones(snapshot).has("synthetic-dave"), false);
});

const BAD_SUBJECTS: readonly unknown[] = [
  "", " ", "synthetic alice", " synthetic-alice", "synthetic-alice\n", "synthetic\talice", "synthetic-\u007f",
  "synthetic-\u00e9", "s".repeat(257), undefined, null, 7, 7n, [ALICE], new String(ALICE), { subject: ALICE },
];

test("tombstones: an invalid subject is refused without any change", () => {
  const index = new PrivacyTombstones([ALICE]);
  for (const bad of BAD_SUBJECTS) {
    assert.throws(() => index.append(bad as string), { name: "TypeError", message: "invalid privacy subject" });
    assert.throws(() => new PrivacyTombstones([BOB, bad as string]), { message: "invalid privacy subject" });
    assert.equal(index.has(bad as string), false);
    assert.deepEqual(index.snapshot(), [ALICE]);
  }
  const longest = "s".repeat(256);
  index.append(longest);
  index.append("!~");
  assert.deepEqual(index.snapshot(), ["!~", longest, ALICE].sort());
});

// ---- Privacy requests ----

type Step = "exportRows" | "retentionFacts" | "tombstone" | "purge" | "pseudonymize";

/** An adapter that logs each call and throws on the steps named in `failing`. */
interface Probe extends PrivacyStorePort {
  id: PrivacyStoreId;
  facts: unknown;
  readonly calls: string[];
  /** The steps that returned, so an effect that threw is not in this list. */
  readonly finished: string[];
  readonly refs: string[];
  readonly failing: Set<Step>;
}

function probe(id: PrivacyStoreId): Probe {
  const enter = (step: Step, subject: string) => {
    made.calls.push(step + ":" + subject);
    if (made.failing.has(step)) throw new Error("synthetic adapter fault");
    made.finished.push(step + ":" + subject);
  };
  const made: Probe = {
    id, synthetic: true, facts: { triggerAt: 10n, hold: false }, calls: [], finished: [], refs: [],
    failing: new Set<Step>(),
    exportRows(subject): readonly PrivacyExportRow[] {
      enter("exportRows", subject);
      return [{ fields: [{ name: "id", subject, disclosure: "subject-only", value: "row-of-" + subject }] }];
    },
    retentionFacts(subject) { enter("retentionFacts", subject); return made.facts as PrivacyRetentionFacts; },
    tombstone(subject) { enter("tombstone", subject); },
    purge(subject) { enter("purge", subject); },
    pseudonymize(subject, receiptRef) { made.refs.push(receiptRef); enter("pseudonymize", subject); },
  };
  return made;
}

function probes(): Probe[] {
  return PRIVACY_STORES.filter(def => def.id !== "privacy-requests").map(def => probe(def.id));
}

function windows(seconds: bigint): Record<string, bigint | "unresolved"> {
  return Object.fromEntries(PRIVACY_STORES.map(def => [def.retentionKey, seconds]));
}

function service(adapters: readonly PrivacyStorePort[], retention: PrivacyRetentionConfig = windows(5n)): PrivacyRequests {
  return new PrivacyRequests({ synthetic: true, adapters, retention });
}

function outcomeOf(record: PrivacyRequestRecord | null, id: PrivacyStoreId): PrivacyStoreOutcome {
  const found = record?.stores.find(store => store.storeId === id);
  assert.ok(found, id);
  return found;
}

test("requests: an open request is returned again until its export finishes", () => {
  const search = probe("search");
  search.failing.add("exportRows");
  const jobs = service([...probes().filter(store => store.id !== "search"), search]);
  const first = jobs.create(ALICE, "export", 20n);
  assert.deepEqual(first, {
    synthetic: true, id: first.id, subject: ALICE, kind: "export", status: "pending",
    createdAt: 20n, updatedAt: 20n, stores: [],
  });
  assert.ok(Object.isFrozen(first) && Object.isFrozen(first.stores));
  assert.equal(jobs.create(ALICE, "export", 21n), first);
  const blocked = jobs.run(first.id, 22n)!;
  assert.equal(blocked.status, "review-required");
  assert.equal(jobs.create(ALICE, "export", 23n), blocked);
  search.failing.clear();
  const done = jobs.run(first.id, 24n)!;
  assert.deepEqual([done.id, done.status, done.createdAt, done.updatedAt], [first.id, "complete", 20n, 24n]);
  const second = jobs.create(ALICE, "export", 25n);
  assert.notEqual(second.id, first.id);
  assert.equal(jobs.get(ALICE, first.id), done);

  // Subjects that imitate the internal key stay separate.
  const tricky = [ALICE, ALICE + "\",\"delete", "[\"" + ALICE + "\"", ALICE + "," + "delete", ALICE + "\\"];
  const ids = tricky.flatMap(subject => (["export", "delete"] as const)
    .map(kind => jobs.create(subject, kind, 26n).id));
  assert.equal(new Set(ids).size, tricky.length * 2);
});

test("requests: a refused create leaves records and clock alone", () => {
  const jobs = service([]);
  const invalid = { name: "TypeError", message: "invalid privacy request" };
  for (const bad of BAD_SUBJECTS) {
    assert.throws(() => jobs.create(bad as string, "delete", 1000n), invalid);
  }
  for (const kind of ["", "Export", "purge", undefined, null, ["export"]]) {
    assert.throws(() => jobs.create(ALICE, kind as PrivacyRequestKind, 1000n), invalid);
  }
  // The clock still accepts an earlier instant, and a rollback then stores nothing.
  const kept = jobs.create(ALICE, "delete", 20n);
  assert.equal(kept.createdAt, 20n);
  for (const bad of [19n, -1n, 21, "21", undefined]) {
    assert.throws(() => jobs.create(BOB, "delete", bad as bigint), { name: "RangeError", message: "privacy clock unavailable" });
  }
  assert.equal(jobs.create(BOB, "delete", 20n).createdAt, 20n);
  // Reads with an unknown id answer null and leave the clock where it was.
  assert.equal(jobs.run("missing-request", 30n), null);
  assert.equal(jobs.bundle(ALICE, "missing-request", 40n), null);
  assert.equal(jobs.run(kept.id, 20n)?.updatedAt, 20n);
  // A known id does move it, even with no bundle to hand out.
  assert.equal(jobs.bundle(ALICE, kept.id, 40n), null);
  assert.throws(() => jobs.run(kept.id, 39n), RangeError);
  // A stale bundle read answers null and does not move the clock back.
  assert.equal(jobs.bundle(ALICE, kept.id, 5n), null);
  assert.throws(() => jobs.run(kept.id, 39n), RangeError);
});

test("requests: a finished export is final and never renewed", () => {
  const adapters = probes();
  const jobs = service(adapters, windows(9n));
  const request = jobs.create(ALICE, "export", 20n);
  const done = jobs.run(request.id, 20n)!;
  assert.equal(done.status, "complete");
  const bundle = jobs.bundle(ALICE, request.id, 20n)!;
  assert.equal(bundle.manifest.expiresAt, "29");
  assert.equal(jobs.run(request.id, 28n), done);
  assert.equal(jobs.bundle(ALICE, request.id, 28n), bundle);
  assert.equal(jobs.run(request.id, 29n), done);
  assert.equal(jobs.bundle(ALICE, request.id, 29n), null);
  for (const adapter of adapters) assert.deepEqual(adapter.calls, ["exportRows:" + ALICE], adapter.id);
});

test("requests: an erased store sees no second effect", () => {
  const adapters = probes();
  const jobs = service(adapters);
  const request = jobs.create(ALICE, "delete", 20n);
  const first = jobs.run(request.id, 20n)!;
  for (const def of PRIVACY_STORES) {
    const adapter = adapters.find(store => store.id === def.id);
    if (!adapter) continue;
    const effects = def.disposition === "review-required" ? []
      : ["retentionFacts", "tombstone", def.disposition === "purge" ? "purge" : "pseudonymize"];
    // The tombstone always comes before the destructive step.
    assert.deepEqual(adapter.calls, effects.map(step => step + ":" + ALICE), def.id);
  }
  // New facts cannot reopen a finished store either.
  for (const adapter of adapters) {
    adapter.calls.length = 0;
    adapter.facts = { triggerAt: 10n, hold: true };
  }
  const second = jobs.run(request.id, 21n)!;
  assert.deepEqual(second.stores, first.stores);
  assert.equal(second.updatedAt, 21n);
  assert.deepEqual(adapters.flatMap(adapter => adapter.calls), []);
  // Deletion never reports complete: the request queue always needs review.
  assert.equal(second.status, "review-required");
  assert.deepEqual(outcomeOf(second, "privacy-requests"),
    { storeId: "privacy-requests", status: "review-required", reason: "retention-unresolved" });
  assert.equal(jobs.create(ALICE, "delete", 22n), second);
});

test("requests: a failing step stops the deletion before the next one and a later run finishes it", () => {
  for (const [step, reached, status] of [
    ["retentionFacts", ["retentionFacts"], "unavailable"],
    ["tombstone", ["retentionFacts", "tombstone"], "unavailable"],
    ["purge", ["retentionFacts", "tombstone", "purge"], "tombstoned"],
  ] as const) {
    const search = probe("search");
    search.failing.add(step);
    const jobs = service([search]);
    const request = jobs.create(ALICE, "delete", 20n);
    assert.deepEqual(outcomeOf(jobs.run(request.id, 20n), "search"), { storeId: "search", status, reason: "adapter-failed" });
    assert.deepEqual(search.calls, reached.map(name => name + ":" + ALICE));
    search.failing.clear();
    // A later block keeps a stored tombstone and never invents one.
    const kept = status === "tombstoned" ? "tombstoned" : "review-required";
    for (const [facts, reason] of [
      [{ triggerAt: 10n, hold: true }, "legal-hold"], [{ triggerAt: 10n, hold: "unknown" }, "hold-unknown"],
      [{ triggerAt: null, hold: false }, "trigger-unknown"], [{ triggerAt: 18n, hold: false }, "retention-window"],
    ] as const) {
      search.facts = facts;
      assert.deepEqual(outcomeOf(jobs.run(request.id, 21n), "search"), { storeId: "search", status: kept, reason });
    }
    search.facts = { triggerAt: 10n, hold: false };
    assert.deepEqual(outcomeOf(jobs.run(request.id, 21n), "search"), { storeId: "search", status: "purged" });
  }
});

test("requests: a retried history receipt keeps its opaque reference", () => {
  const ledger = probe("ledger");
  const support = probe("support");
  ledger.failing.add("pseudonymize");
  const jobs = service([ledger, support]);
  const alice = jobs.create(ALICE, "delete", 20n);
  for (const now of [20n, 21n]) {
    assert.deepEqual(outcomeOf(jobs.run(alice.id, now), "ledger"),
      { storeId: "ledger", status: "tombstoned", reason: "adapter-failed" });
  }
  ledger.failing.clear();
  assert.equal(outcomeOf(jobs.run(alice.id, 22n), "ledger").status, "retained-pseudonymous");
  jobs.run(jobs.create(BOB, "delete", 23n).id, 23n);
  // Three attempts for the first subject share one reference; the second subject gets another.
  assert.equal(ledger.refs.length, 4);
  assert.equal(new Set(ledger.refs.slice(0, 3)).size, 1);
  assert.equal(support.refs.length, 2);
  const distinct = new Set([...ledger.refs, ...support.refs]);
  assert.equal(distinct.size, 4);
  for (const ref of distinct) {
    assert.match(ref, /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/);
    assert.ok(ref !== alice.id && ref !== digestOf(ALICE));
  }
});

test("requests: malformed retention facts block the deletion before any tombstone", () => {
  const ready = { triggerAt: 10n, hold: false };
  const cases: [unknown, string, string][] = [
    [{ ...ready, hold: undefined }, "review-required", "hold-unknown"],
    [{ ...ready, hold: null }, "review-required", "hold-unknown"],
    [{ ...ready, hold: 0 }, "review-required", "hold-unknown"],
    [{ ...ready, hold: "false" }, "review-required", "hold-unknown"],
    [{ triggerAt: 10n }, "review-required", "hold-unknown"],
    [{ ...ready, triggerAt: 10 }, "review-required", "trigger-unknown"],
    [{ ...ready, triggerAt: "10" }, "review-required", "trigger-unknown"],
    [{ ...ready, triggerAt: -1n }, "review-required", "trigger-unknown"],
    [{ hold: false }, "review-required", "trigger-unknown"],
    [undefined, "unavailable", "adapter-failed"],
    [null, "unavailable", "adapter-failed"],
  ];
  const search = probe("search");
  const jobs = service([search]);
  const request = jobs.create(ALICE, "delete", 20n);
  for (const [facts, status, reason] of cases) {
    search.facts = facts;
    assert.deepEqual(outcomeOf(jobs.run(request.id, 20n), "search"), { storeId: "search", status, reason });
  }
  assert.deepEqual(new Set(search.calls), new Set(["retentionFacts:" + ALICE]));
  search.facts = ready;
  assert.deepEqual(outcomeOf(jobs.run(request.id, 20n), "search"), { storeId: "search", status: "purged" });
});

test("requests: inherited windows and changed adapters are not trusted", () => {
  const search = probe("search");
  const inherited = Object.create({ "retention.search.seconds": 0n }) as PrivacyRetentionConfig;
  const unset = service([search], inherited);
  assert.deepEqual(outcomeOf(unset.run(unset.create(ALICE, "delete", 20n).id, 20n), "search"),
    { storeId: "search", status: "review-required", reason: "retention-unresolved" });
  const polluted = whilePolluted("retention.search.seconds", 0n, () => service([search], {}));
  assert.equal(outcomeOf(polluted.run(polluted.create(ALICE, "delete", 20n).id, 20n), "search").reason, "retention-unresolved");
  assert.deepEqual(search.calls, []);

  for (const change of [{ id: "alerts" }, { synthetic: false }]) {
    const swapped = probe("search");
    const jobs = service([swapped]);
    Object.assign(swapped, change);
    for (const kind of ["export", "delete"] as const) {
      const request = jobs.create(kind === "export" ? ALICE : BOB, kind, 20n);
      assert.deepEqual(outcomeOf(jobs.run(request.id, 20n), "search"),
        { storeId: "search", status: "unavailable", reason: "store-unavailable" });
    }
    assert.deepEqual(swapped.calls, []);
  }
});

test("requests: a requested deletion stops an export opened earlier", () => {
  const adapters = probes();
  const jobs = service(adapters);
  const opened = jobs.create(ALICE, "export", 20n);
  const deletion = jobs.create(ALICE, "delete", 20n);
  assert.equal(deletion.status, "pending");
  const refused = jobs.run(opened.id, 20n)!;
  assert.equal(refused.status, "review-required");
  assert.deepEqual(refused.stores, PRIVACY_STORES.map(def =>
    ({ storeId: def.id, status: "review-required", reason: "deletion-requested" })));
  assert.deepEqual(adapters.flatMap(adapter => adapter.calls), []);
  assert.equal(jobs.bundle(ALICE, opened.id, 20n), null);
  // Another subject is unaffected by the interlock.
  const other = jobs.create(BOB, "export", 20n);
  assert.equal(jobs.run(other.id, 20n)?.status, "complete");
});

test("requests: a long mixed history only ever moves forward", () => {
  // A fixed generator, so each run replays the same history.
  let seed = 20261222;
  const pick = (bound: number) => {
    seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff;
    return (seed >>> 12) % bound;
  };
  const adapters = probes();
  const jobs = service(adapters);
  const subjects = Array.from({ length: 12 }, (_unused, i) => "synthetic-subject-" + i);
  const latest = new Map<string, PrivacyRequestRecord>();
  const moves = new Set<string>();
  const rank = (outcome: PrivacyStoreOutcome | undefined) => outcome === undefined ? 0
    : outcome.status === "purged" || outcome.status === "retained-pseudonymous" ? 3
      : outcome.status === "tombstoned" ? 2 : 1;
  let now = 10n;
  for (let step = 0; step < 600; step += 1) {
    now += BigInt(pick(2));
    const adapter = adapters[pick(adapters.length)]!;
    if (pick(3) === 0) adapter.failing.add((["exportRows", "tombstone", "purge", "pseudonymize"] as const)[pick(4)]!);
    else for (const store of adapters) if (pick(4) === 0) store.failing.clear();
    adapter.facts = { triggerAt: 10n, hold: pick(6) === 0 };

    // Deletions start late, so exports get the chance to finish first.
    const kind = step > 150 && pick(4) === 0 ? "delete" : "export";
    const subject = subjects[pick(subjects.length)]!;
    const created = jobs.create(subject, kind, now);
    const before = latest.get(created.id);
    if (before) assert.equal(created, before);
    else assert.equal(created.status, "pending");
    const after = jobs.run(created.id, now)!;
    latest.set(after.id, after);
    moves.add(`${kind}: ${created.status} > ${after.status}`);

    assert.deepEqual([after.id, after.subject, after.kind, after.createdAt],
      [created.id, subject, kind, created.createdAt]);
    assert.ok(after.updatedAt >= created.updatedAt);
    assert.deepEqual(after.stores.map(store => store.storeId), PRIVACY_STORES.map(def => def.id));
    const deleting = [...latest.values()].some(record => record.subject === subject && record.kind === "delete");
    assert.equal(jobs.bundle(subject, after.id, now) !== null, kind === "export" && after.status === "complete");
    if (kind === "export" && deleting) assert.equal(after.status, "review-required");
    if (kind === "delete") {
      after.stores.forEach((store, i) => {
        const earlier = created.stores[i];
        assert.ok(rank(store) >= rank(earlier), store.storeId);
        if (rank(earlier) === 3) assert.equal(store, earlier);
      });
    }
  }
  // Every reachable move was seen, and no other move exists.
  assert.deepEqual([...moves].sort(), [
    "delete: pending > review-required",
    "delete: review-required > review-required",
    "export: pending > complete",
    "export: pending > review-required",
    "export: review-required > complete",
    "export: review-required > review-required",
  ]);
  // Across the whole history a store erased a subject once if its receipt says so, else never.
  let erased = 0;
  for (const adapter of adapters) {
    for (const subject of subjects) {
      const record = [...latest.values()].find(entry => entry.subject === subject && entry.kind === "delete");
      const final = record !== undefined && rank(outcomeOf(record, adapter.id)) === 3;
      const erasures = adapter.finished.filter(call => call === "purge:" + subject || call === "pseudonymize:" + subject);
      assert.equal(erasures.length, final ? 1 : 0, adapter.id);
      if (!final) continue;
      erased += 1;
      const tombstoneAt = adapter.finished.indexOf("tombstone:" + subject);
      assert.ok(tombstoneAt >= 0 && tombstoneAt < adapter.finished.indexOf(erasures[0]!), adapter.id);
    }
  }
  assert.ok(erased > 0);
});
