import assert from "node:assert/strict";
import { test } from "node:test";
import { Worker } from "node:worker_threads";
import { FrontierPendingError, isFrontierPending } from "@bark/frontier";
import { evaluate } from "../src/evaluate.js";
import { exactRecord, isLoadedMatrix, loadEligibilityMatrix, syntheticRef } from "../src/policy.js";
import { PRIVACY_STORES } from "../src/privacy-inventory.js";
import type { PrivacyStoreDefinition } from "../src/privacy-inventory.js";
import { SyntheticPrivacyStore } from "../src/privacy-reference.js";
import { PrivacyRequests } from "../src/privacy.js";
import { CompliancePendingError, reconCompliance, requireReconCompliance } from "../src/recon.js";
import type { ReconComplianceCategory } from "../src/recon.js";
import { reviewRetention } from "../src/retention.js";
import type { RetentionRule } from "../src/retention.js";
import type { DenialReason } from "../src/types.js";

// Every scope, approval, clock and retention window here is fictitious.
// The suite pins today's behavior and approves no policy.

type Fields = Record<string, unknown>;

const HASH = "ab".repeat(32);
const AXES = ["service", "country", "ageTier", "verificationLevel"] as const;
const DISPOSITIONS = ["permit", "deny", "review-required"] as const;
const SCHEMA = { message: "invalid synthetic matrix schema" };
const ROW_ARRAY = { message: "invalid matrix row array" };

/** One letter per axis, so "abaa" differs from "aaaa" in the country only. */
function scope(letters: string): Fields {
  return Object.fromEntries(AXES.map((axis, i) => [axis, `synthetic-${axis.toLowerCase()}-${letters[i]}`]));
}

function row(letters = "aaaa", disposition: string = "permit"): Fields {
  return { ...scope(letters), disposition };
}

function approval(overrides: Fields = {}): Fields {
  return { approvedBy: "counsel", documentHash: HASH, ownerApprovalRef: "synthetic-owner-ref", ...overrides };
}

function wire(overrides: Fields = {}): Fields {
  return {
    schemaVersion: 1, id: "synthetic-matrix-wave", synthetic: true, generation: "3",
    effectiveAt: "100", expiresAt: "200", sourceDocumentHash: HASH, approval: approval(),
    rows: [row()], ...overrides,
  };
}

function person(letters = "aaaa", overrides: Fields = {}): Fields {
  return { synthetic: true, deployment: "synthetic", ...scope(letters), ...overrides };
}

function denied(reason: DenialReason) {
  return { state: "deny", reason };
}

/** Every word of `length` letters over `alphabet`. */
function words(alphabet: string, length: number): string[] {
  return length === 0 ? [""] : words(alphabet, length - 1).flatMap(head => [...alphabet].map(tail => head + tail));
}

// ---- Matrix loading ----

test("matrix digest: only 64 lowercase hex digits that are not all zero load", () => {
  // Both hashes always match, so only the digest shape can refuse.
  const bound = (hash: unknown) => wire({ sourceDocumentHash: hash, approval: approval({ documentHash: hash }) });
  for (const hash of [HASH, "0".repeat(63) + "1", "f".repeat(64), "0123456789abcdef".repeat(4)]) {
    assert.equal(loadEligibilityMatrix(bound(hash)).sourceDocumentHash, hash);
  }
  for (const hash of [
    HASH.toUpperCase(), "A" + HASH.slice(1), HASH.slice(1), HASH + "a", "0x" + HASH.slice(2), "g" + HASH.slice(1),
    "0".repeat(64), " " + HASH.slice(1), "", [HASH], new String(HASH), 1n, null, undefined,
  ]) assert.throws(() => loadEligibilityMatrix(bound(hash)), SCHEMA);
  // A valid digest that is not the approved one is an approval failure instead.
  assert.throws(() => loadEligibilityMatrix(wire({ sourceDocumentHash: "cd".repeat(32) })), { message: "matrix-unapproved" });
});

test("matrix integers: canonical decimals only, exact at any size, with a non-empty window", () => {
  const smallest = loadEligibilityMatrix(wire({ generation: "1", effectiveAt: "0", expiresAt: "1" }));
  assert.deepEqual([smallest.generation, smallest.effectiveAt, smallest.expiresAt], [1n, 0n, 1n]);
  assert.equal(evaluate(smallest, person(), 0n).state, "allow");
  assert.deepEqual(evaluate(smallest, person(), 1n), denied("matrix-expired"));

  const start = 1n << 256n;
  const large = loadEligibilityMatrix(wire({ effectiveAt: String(start), expiresAt: String(start + 1n) }));
  assert.deepEqual([large.effectiveAt, large.expiresAt], [start, start + 1n]);
  assert.deepEqual(evaluate(large, person(), start - 1n), denied("matrix-not-effective"));

  for (const field of ["generation", "effectiveAt", "expiresAt"]) {
    for (const bad of ["0x64", "1_00", "100n", "1,000", "00", "-0", "\u0661\u0660", "\uff11", true, ["100"], undefined]) {
      assert.throws(() => loadEligibilityMatrix(wire({ [field]: bad })), { message: "invalid canonical matrix integer" });
    }
  }
  for (const bad of [{ generation: "0" }, { effectiveAt: "200" }, { effectiveAt: "201" }, { expiresAt: "0" }]) {
    assert.throws(() => loadEligibilityMatrix(wire(bad)), { message: "invalid matrix interval or generation" });
  }
});

test("matrix rows: only a plain dense array of own data fields is read", () => {
  let reads = 0;
  class Rows extends Array<unknown> {}
  const readable = (enumerable: boolean, get?: () => unknown) =>
    Object.defineProperty([row()], 0, get ? { enumerable, get } : { enumerable, value: row() });
  const hole = Object.assign(new Array<unknown>(1), { note: "fills the key count" });
  const refused: [string, unknown][] = [
    ["subclass", Rows.from([row()])], ["bare prototype", Object.setPrototypeOf([row()], null)],
    ["symbol", Object.assign([row()], { [Symbol("note")]: 1 })], ["trailing hole", Object.assign([row()], { length: 2 })],
    ["accessor", readable(true, () => { reads += 1; return row(); })], ["hidden", readable(false)], ["hole", hole],
  ];
  for (const [label, rows] of refused) assert.throws(() => loadEligibilityMatrix(wire({ rows })), ROW_ARRAY, label);
  assert.equal(reads, 0);
  for (const rows of [{ 0: row(), length: 1 }, new Proxy([row()], {}), new Set([row()]), "", undefined]) {
    assert.throws(() => loadEligibilityMatrix(wire({ rows })), SCHEMA);
  }
  // Even an index planted on Array.prototype cannot fill the hole.
  Object.defineProperty(Array.prototype, 0, { configurable: true, enumerable: true, writable: true, value: row() });
  try {
    assert.deepEqual(hole[0], row());
    assert.throws(() => loadEligibilityMatrix(wire({ rows: hole })), ROW_ARRAY);
  } finally {
    delete (Array.prototype as unknown[])[0];
  }
  assert.equal(isLoadedMatrix(loadEligibilityMatrix(wire({ rows: [row()] }))), true);
});

test("matrix JSON: a prototype-named key is refused at every level", () => {
  const levels: [string, (part: unknown) => Fields, Fields, string][] = [
    ["matrix", part => part as Fields, wire(), SCHEMA.message],
    ["approval", part => wire({ approval: part }), approval(), "matrix-unapproved"],
    ["row", part => wire({ rows: [part] }), row(), "invalid synthetic matrix row"],
  ];
  for (const [level, place, part, message] of levels) {
    const names = Object.keys(part);
    const last = names[names.length - 1]!;
    assert.equal(exactRecord(JSON.parse(JSON.stringify(part)), names), true);
    for (const key of ["__proto__", "constructor", "prototype", "toString", "hasOwnProperty"]) {
      // Parsed JSON makes "__proto__" an own field, unlike an object literal.
      const text = JSON.stringify(part);
      const added = JSON.parse(`{${JSON.stringify(key)}:${text},${text.slice(1)}`) as Fields;
      const swapped = JSON.parse(text.replace(JSON.stringify(last), JSON.stringify(key))) as Fields;
      for (const bad of [added, swapped]) {
        assert.equal(Object.hasOwn(bad, key), true);
        assert.equal(exactRecord(bad, names), false);
        assert.throws(() => loadEligibilityMatrix(place(bad)), { message }, `${level}: ${key}`);
      }
    }
  }
  for (const ref of ["__proto__", "constructor", "synthetic-__proto__", "synthetic-toString", "synthetic-\u212a", "synthetic-\uff11"]) {
    assert.equal(syntheticRef(ref), false);
  }
  // A lowercase built-in name is an ordinary reference and matches only its own row.
  const named = loadEligibilityMatrix(wire({ rows: [{ ...row(), country: "synthetic-constructor" }] }));
  assert.equal(evaluate(named, { ...person(), country: "synthetic-constructor" }, 150n).state, "allow");
  assert.deepEqual(evaluate(named, person(), 150n), denied("unknown-country"));
});

test("matrix parts: a disguised record is refused at every level without being read", () => {
  let reads = 0;
  class Shaped {}
  const levels: [(part: unknown) => Fields, Fields, string][] = [
    [part => part as Fields, wire(), SCHEMA.message],
    [part => wire({ approval: part }), approval(), "matrix-unapproved"],
    [part => wire({ rows: [row("bbbb"), part] }), row(), "invalid synthetic matrix row"],
  ];
  for (const [place, part, message] of levels) {
    const bare = Object.assign(Object.create(null) as Fields, part);
    assert.equal(isLoadedMatrix(loadEligibilityMatrix(place(bare))), true);
    const disguised: [string, unknown][] = [
      ["class instance", Object.assign(new Shaped(), part)], ["proxy", new Proxy({ ...part }, {})], ["array", Object.assign([], part)],
    ];
    for (const [key, value] of Object.entries(part)) {
      disguised.push(["hidden " + key, Object.defineProperty({ ...part }, key, { enumerable: false })]);
      const get = () => { reads += 1; return value; };
      disguised.push(["accessor " + key, Object.defineProperty({ ...part }, key, { enumerable: true, get })]);
    }
    for (const [label, bad] of disguised) assert.throws(() => loadEligibilityMatrix(place(bad)), { message }, label);
  }
  assert.equal(reads, 0);
});

test("matrix scopes: all four axes separate rows and repeats are refused", () => {
  const all = words("ab", 4);
  const rows = all.map((letters, i) => row(letters, DISPOSITIONS[i % 3]));
  const matrix = loadEligibilityMatrix(wire({ rows }));
  assert.equal(matrix.rows.length, 16);
  assert.deepEqual(matrix.rows, rows);
  all.forEach((letters, i) => {
    const decision = evaluate(matrix, person(letters), 150n);
    assert.equal(decision.reason, ["synthetic-match", "row-refused", "review-required"][i % 3], letters);
    for (const disposition of DISPOSITIONS) {
      const repeated = wire({ rows: [...rows, row(letters, disposition)] });
      assert.throws(() => loadEligibilityMatrix(repeated), { message: "duplicate matrix scope" });
      assert.equal(isLoadedMatrix(repeated), false);
    }
  });
});

// ---- Evaluation ----

test("evaluate: with several faults at once the first check in the fixed order answers", () => {
  const rows = [row("aaaa"), row("bbbb"), row("abaa", "deny")];
  const matrix = loadEligibilityMatrix(wire({ rows }));
  // Each step repairs one fault and keeps the later ones.
  const broken = { ...person("zzzz"), deployment: "devnet", country: "SE", note: "extra" };
  const { note: _note, ...listed } = broken;
  const steps: [unknown, unknown, unknown, DenialReason][] = [
    [wire({ rows }), broken, "150", "matrix-unapproved"],
    [matrix, broken, "150", "context-invalid"],
    [matrix, listed, "150", "non-synthetic-context"],
    [matrix, { ...listed, deployment: "synthetic" }, "150", "context-invalid"],
    [matrix, person("zzzz"), "150", "clock-unavailable"],
    [matrix, person("zzzz"), 99n, "matrix-not-effective"],
    [matrix, person("zzzz"), 200n, "matrix-expired"],
    [matrix, person("zzzz"), 150n, "unknown-service"],
    [matrix, person("azzz"), 150n, "unknown-country"],
    [matrix, person("abzz"), 150n, "unknown-age"],
    [matrix, person("abaz"), 150n, "unknown-verification"],
    [matrix, person("abab"), 150n, "scope-unlisted"],
    [matrix, person("abaa"), 150n, "row-refused"],
  ];
  for (const [policy, context, now, reason] of steps) assert.deepEqual(evaluate(policy, context, now), denied(reason));
  assert.equal(evaluate(matrix, person("aaaa"), 150n).state, "allow");
});

test("evaluate: every scope and time agrees with an independent table lookup", () => {
  const table: Record<string, typeof DISPOSITIONS[number]> = {
    aaaa: "permit", abaa: "deny", baba: "review-required", bbbb: "permit", aabb: "permit",
  };
  const matrix = loadEligibilityMatrix(wire({ rows: Object.entries(table).map(([letters, d]) => row(letters, d)) }));
  const unknown: DenialReason[] = ["unknown-service", "unknown-country", "unknown-age", "unknown-verification"];
  const answers = { permit: "synthetic-match", deny: "row-refused", "review-required": "review-required" } as const;
  const expected = (letters: string, now: bigint): string => {
    if (now < 100n) return "matrix-not-effective";
    if (now > 199n) return "matrix-expired";
    // Letters a and b are listed on every axis, and z on none.
    const axis = letters.indexOf("z");
    if (axis >= 0) return unknown[axis]!;
    const listed = Object.hasOwn(table, letters) ? table[letters] : undefined;
    return listed === undefined ? "scope-unlisted" : answers[listed];
  };
  const seen = new Map<string, number>();
  for (const letters of words("abz", 4)) {
    for (const now of [0n, 99n, 100n, 199n, 200n, 1n << 70n]) {
      const decision = evaluate(matrix, person(letters), now);
      assert.equal(decision.reason, expected(letters, now), `${letters} at ${now}`);
      assert.equal(decision.state, decision.reason === "synthetic-match" ? "allow" : "deny");
      seen.set(decision.reason, (seen.get(decision.reason) ?? 0) + 1);
    }
  }
  // 81 scopes at six times: two early, two late, two inside the window.
  assert.deepEqual(Object.fromEntries(seen), {
    "matrix-not-effective": 162, "matrix-expired": 162, "synthetic-match": 6, "row-refused": 2, "review-required": 2,
    "scope-unlisted": 22, "unknown-service": 54, "unknown-country": 36, "unknown-age": 24, "unknown-verification": 16,
  });
});

test("evaluate: equal inputs give equal answers that carry no scope and share no state", () => {
  const matrix = loadEligibilityMatrix(wire());
  const context = Object.freeze(person());
  const reversed = Object.fromEntries(Object.entries(context).reverse());
  const allow = {
    state: "allow", reason: "synthetic-match", synthetic: true,
    matrixId: "synthetic-matrix-wave", generation: 3n, validUntil: 200n,
  };
  for (const input of [context, reversed, context]) {
    const decision = evaluate(matrix, input, 150n);
    assert.deepEqual(decision, allow);
    assert.equal(Object.isFrozen(decision), true);
  }
  // Current behavior: a refusal is a fresh, unfrozen object.
  // Editing one must not reach the next caller.
  const refusal = evaluate(matrix, person("abaa"), 150n);
  assert.equal(Object.isFrozen(refusal), false);
  Reflect.set(refusal, "state", "allow");
  assert.deepEqual(evaluate(matrix, person("abaa"), 150n), denied("unknown-country"));
});

test("evaluate: a newer generation does not revoke an older loaded one", () => {
  // Current behavior, noted as missing in the F14 comment on evaluate:
  // only its own expiry ends a loaded matrix, so callers must drop old ones.
  const older = loadEligibilityMatrix(wire());
  const newer = loadEligibilityMatrix(wire({ generation: "4", expiresAt: "300", rows: [row("aaaa", "deny")] }));
  assert.equal(older.id, newer.id);
  assert.deepEqual(evaluate(newer, person(), 199n), denied("row-refused"));
  assert.equal(evaluate(older, person(), 199n).state, "allow");
  assert.deepEqual(evaluate(older, person(), 200n), denied("matrix-expired"));
  assert.deepEqual(evaluate(newer, person(), 200n), denied("row-refused"));
});

// ---- Recon gate ----

const CATEGORIES: readonly ReconComplianceCategory[] = [
  "listing", "publication", "promotion", "eligibility-restricted", "privacy", "unrestricted",
];
const PENDING = { state: "deny", reason: "compliance-pending", question: "Q05" };

test("recon: an unlisted category stays pending even under the test runner", () => {
  const lookalikes: unknown[] = [
    "Listing", " listing", "listing\n", "UNRESTRICTED", "unrestricted ", "", "synthetic-test", "__proto__", "constructor",
    ["unrestricted"], ["listing"], new String("unrestricted"), { toString: () => "unrestricted" }, undefined, null, true, 0,
  ];
  for (const value of lookalikes) {
    const category = value as ReconComplianceCategory;
    assert.deepEqual(reconCompliance(category), PENDING);
    assert.throws(() => requireReconCompliance(category), (error: unknown) => {
      assert.ok(error instanceof CompliancePendingError);
      assert.equal(error.category, value);
      return true;
    });
  }
  // Current behavior: a category that has no string form is still refused,
  // but by a TypeError while the error text is built.
  for (const value of [Symbol("listing"), Object.create(null)]) {
    assert.deepEqual(reconCompliance(value as ReconComplianceCategory), PENDING);
    assert.throws(() => requireReconCompliance(value as ReconComplianceCategory), TypeError);
  }
});

test("recon: the pending error names its site and question only", () => {
  for (const category of CATEGORIES) {
    const error = new CompliancePendingError(category);
    assert.ok(error instanceof FrontierPendingError);
    assert.equal(isFrontierPending(error), true);
    assert.deepEqual(
      [error.code, error.category, error.site, error.question, error.item, error.name, error.message],
      ["compliance-pending", category, "recon compliance: " + category, "Q05", undefined, "NotImplementedError",
        "Owner decision Q05 pending: approved scope and independent review required"],
    );
  }
  assert.equal(isFrontierPending({ ...new CompliancePendingError("privacy") }), false);
});

test("recon: editing one answer never changes the next", () => {
  const unlisted = "unlisted" as ReconComplianceCategory;
  const refusal = reconCompliance(unlisted);
  Object.assign(refusal, { state: "allow", reason: "unrestricted-read" });
  assert.deepEqual(reconCompliance(unlisted), PENDING);
  assert.throws(() => requireReconCompliance(unlisted), CompliancePendingError);
  Object.assign(reconCompliance("unrestricted"), { state: "deny" });
  assert.deepEqual(reconCompliance("unrestricted"), { state: "allow", reason: "unrestricted-read" });
  assert.equal(requireReconCompliance("unrestricted"), undefined);
});

/** Asks a fresh worker, which sees only the given profile and runner marker. */
function askRecon(profile: string | undefined, runner: string | undefined): Promise<unknown> {
  const script = `
    import { parentPort, workerData } from "node:worker_threads";
    const { evaluate } = await import(workerData.src + "evaluate.js");
    const { loadEligibilityMatrix } = await import(workerData.src + "policy.js");
    const { reconCompliance, requireReconCompliance } = await import(workerData.src + "recon.js");
    const permit = evaluate(loadEligibilityMatrix(workerData.wire), workerData.person, 150n).state;
    const answers = workerData.categories.map(category => {
      try { requireReconCompliance(category); return reconCompliance(category).reason; }
      catch (error) { return [reconCompliance(category).reason, error.code, error.category]; }
    });
    parentPort.postMessage({ permit, answers });`;
  const settings = [["BARK_FRONTIER_PROFILE", profile], ["NODE_TEST_CONTEXT", runner]].filter(([, value]) => value !== undefined);
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL("data:text/javascript," + encodeURIComponent(script)), {
      workerData: { src: new URL("../src/", import.meta.url).href, wire: wire(), person: person(), categories: CATEGORIES },
      execArgv: [], env: Object.fromEntries(settings) as Record<string, string>,
    });
    let reply: unknown;
    worker.once("error", reject);
    worker.once("message", value => { reply = value; });
    worker.once("exit", code => {
      if (code === 0 && reply !== undefined) resolve(reply);
      else reject(new Error("Recon worker failed, exit " + code));
    });
  });
}

test("recon: only the exact test profile or a bare test runner opens the gate", async () => {
  const cases: [string | undefined, string | undefined, "open" | "pending"][] = [
    ["test", undefined, "open"], ["test", "other", "open"], [undefined, "child", "open"], [undefined, "child-v8", "open"],
    [undefined, undefined, "pending"], [undefined, "", "pending"], [undefined, "true", "pending"], [undefined, "Child", "pending"],
    ["devnet", "child-v8", "pending"], ["", "child-v8", "pending"], ["TEST", "child", "pending"], ["test ", "child", "pending"],
  ];
  const replies = await Promise.all(cases.map(([profile, runner]) => askRecon(profile, runner)));
  cases.forEach(([profile, runner, gate], i) => {
    const answers = CATEGORIES.map(category => {
      if (category === "unrestricted") return "unrestricted-read";
      return gate === "open" ? "synthetic-test" : ["compliance-pending", "compliance-pending", category];
    });
    // The loaded matrix permits its scope every time, yet never opens the gate.
    assert.deepEqual(replies[i], { permit: "allow", answers }, `${profile} / ${runner}`);
  });
});

// ---- Retention and store inventory ----

test("retention: a long overdue rule still only asks for review", () => {
  // Current behavior: the review has no clock input and always answers the same.
  // Overdue records are told apart by the privacy job, checked in the next test.
  const rule: RetentionRule = {
    dataClass: "access-log", purposeRef: "synthetic-purpose", jurisdictionPolicyRef: "synthetic-policy",
    lawfulBasisRef: "synthetic-basis", clockStart: "collected", durationSeconds: 1n,
    holdPolicyRef: "synthetic-hold", deletionMethodRef: "synthetic-method",
  };
  const review = reviewRetention as (...args: unknown[]) => unknown;
  assert.equal(reviewRetention.length, 1);
  for (const facts of [
    { triggerAt: 0n, hold: false }, { triggerAt: 0n, hold: true }, { triggerAt: 0n, dueAt: 1n, overdue: true },
  ]) {
    for (const now of [0n, 1n, 2n, 1n << 70n]) {
      assert.equal(review({ ...rule, ...facts, now }), "review-required");
      assert.equal(review(rule, facts, now), "review-required");
    }
  }
});

test("retention: each store becomes overdue exactly when its own window ends", () => {
  const subject = "synthetic-subject";
  const adapters = new Map(PRIVACY_STORES.filter(store => store.id !== "privacy-requests")
    .map(store => [store.id as string, new SyntheticPrivacyStore(store.id)]));
  for (const adapter of adapters.values()) adapter.setFacts(subject, { triggerAt: 1_000n, hold: false });
  // Every store gets a different window, longest first.
  const windows = new Map(PRIVACY_STORES.map((store, i) => [store.id as string, BigInt(PRIVACY_STORES.length - i) * 10n]));
  const jobs = new PrivacyRequests({
    synthetic: true, adapters: [...adapters.values()],
    retention: Object.fromEntries(PRIVACY_STORES.map(store => [store.retentionKey, windows.get(store.id)!])),
  });
  const request = jobs.create(subject, "delete", 1_000n);
  const expected = (store: PrivacyStoreDefinition, now: bigint): Fields => {
    const storeId = store.id;
    if (store.disposition === "review-required") {
      const reason = storeId.startsWith("auth-") ? "protected-store" : "retention-unresolved";
      return { storeId, status: "review-required", reason };
    }
    if (now - 1_000n < windows.get(storeId)!) return { storeId, status: "review-required", reason: "retention-window" };
    return store.disposition === "purge" ? { storeId, status: "purged" }
      : { storeId, status: "retained-pseudonymous", reason: "history-required" };
  };
  const times = [...windows.values()].sort((a, b) => (a < b ? -1 : 1)).flatMap(length => [999n + length, 1_000n + length]);
  for (const now of times) {
    const result = jobs.run(request.id, now)!;
    assert.deepEqual(result.stores, PRIVACY_STORES.map(store => expected(store, now)), `at ${now}`);
    assert.equal(result.status, "review-required");
    for (const store of PRIVACY_STORES) {
      const status = expected(store, now).status;
      const handled = status !== "review-required";
      assert.deepEqual(adapters.get(store.id)?.tombstoneSnapshot() ?? [], handled ? [subject] : [], store.id);
    }
  }
});

test("inventory: store ids are unique and every required field is complete", () => {
  assert.ok(PRIVACY_STORES.length > 0);
  const ids: string[] = PRIVACY_STORES.map(store => store.id);
  assert.equal(new Set(ids).size, ids.length);
  assert.equal(new Set(PRIVACY_STORES.map(store => store.retentionKey)).size, ids.length);
  for (const store of PRIVACY_STORES) {
    assert.equal(exactRecord(store, ["id", "retentionKey", "disposition"]), true, store.id);
    assert.match(store.id, /^[a-z]+(?:-[a-z]+)*$/);
    assert.equal(store.retentionKey, `retention.${store.id}.seconds`);
    assert.ok(["purge", "retain-history", "review-required"].includes(store.disposition), store.id);
  }
  // Nothing can be added, dropped or relabelled at run time.
  const before = structuredClone(PRIVACY_STORES);
  const open = PRIVACY_STORES as unknown as Fields[];
  assert.throws(() => open.push({ id: "extra" }), TypeError);
  assert.throws(() => open.pop(), TypeError);
  assert.throws(() => { open[0] = {}; }, TypeError);
  for (const store of open) {
    assert.throws(() => { store.disposition = "purge"; }, TypeError);
    assert.throws(() => { store.note = "extra"; }, TypeError);
  }
  assert.deepEqual(PRIVACY_STORES, before);
});

test("inventory: money and audit history is never purgeable, and unresolved stores wait for review", () => {
  const having = (disposition: string) => PRIVACY_STORES.filter(store => store.disposition === disposition).map(store => store.id as string);
  // Only sensitive stores are named, so a new store needs no edit here.
  const history = having("retain-history");
  for (const id of [
    "execution", "launch-claims", "ledger", "lifecycle", "server-idempotency", "support", "telemetry", "runner-events",
    "social-moderation", "social-consent", "moderation-workspace", "messaging-moderation",
  ]) assert.ok(history.includes(id), id);
  const review = having("review-required");
  for (const id of ["auth-keys", "auth-bindings", "alpha-access", "evidence", "product-analytics", "privacy-requests"]) {
    assert.ok(review.includes(id), id);
  }
});

test("inventory: the disposition alone decides which effects a store accepts", () => {
  const subject = "synthetic-subject";
  const effects = (store: PrivacyStoreDefinition) => {
    const adapter = new SyntheticPrivacyStore(store.id);
    const attempt = (body: () => void) => {
      try { body(); return "done"; } catch (error) { return (error as Error).message; }
    };
    return [
      attempt(() => adapter.tombstone(subject)), attempt(() => adapter.purge(subject)),
      attempt(() => adapter.pseudonymize(subject, "synthetic-receipt")),
    ];
  };
  const expected = {
    purge: ["done", "done", "store cannot retain history"],
    "retain-history": ["done", "store cannot be purged", "done"],
    "review-required": ["store requires review", "store cannot be purged", "store cannot retain history"],
  };
  let checked = 0;
  for (const store of PRIVACY_STORES) {
    if (store.id === "privacy-requests") {
      // The request queue itself never gets an outside adapter.
      assert.throws(() => new SyntheticPrivacyStore(store.id), { message: "invalid synthetic privacy store" });
      continue;
    }
    assert.deepEqual(effects(store), expected[store.disposition], store.id);
    checked += 1;
  }
  assert.equal(checked, PRIVACY_STORES.length - 1);
});
