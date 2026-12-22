import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import test from "node:test";
import { inspect } from "node:util";
import { CompliancePendingError, PRIVACY_STORES, loadEligibilityMatrix, type DenialReason, type EligibilityRow,
  type PrivacyRequestsOptions, type PrivacyStorePort } from "@bark/compliance";
import type { CommunityIdentity } from "@bark/community";
import { OwnerDecisionPending } from "@bark/frontier-gates/decisions";
import { requireHook, type Hook, type MatrixSource } from "../src/hooks.js";
import { privacyWorker } from "../src/privacy.js";
import { publicationHooks } from "../src/publication.js";
import { summarizeComplianceRetentionMatrix, type AcceptanceCheck, type ComplianceHookProfile,
  type ComplianceRetentionMatrixInput, type PublicationProbe, type RetentionCheck } from "../src/retention-matrix.js";
import type { Acceptance, Terms } from "../src/review.js";
import { matrixFixture } from "../test-kit/index.js";

// Class C4 invariants: synthetic subjects, injected clocks, no keys, no network. Nothing here clears real use.
// requireHook is called directly here; its two compositions are covered for repeatability and untouched inputs only.
const subject = "synthetic-subject", projectId = "synthetic-project", at = "2026-01-01T00:00:00.000Z";
const invalid = "compliance-matrix-input-invalid";
type Evidence = NonNullable<ReturnType<MatrixSource>>;
/** A value the types forbid, handed over as a careless or hostile host would. */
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

/** The evidence with one field that throws when it is read. */
const breaking = <T extends object>(value: T, field: string, thrown: unknown): T =>
  Object.defineProperty({ ...value }, field, { enumerable: true, get() { throw thrown; } });

// --- requireHook, called directly ---

// A full Record: a new non-privacy hook fails typecheck until it is listed here.
const plainHooks: Record<Exclude<Hook, `privacy-${string}`>, true> = {
  quote: true, consent: true, "wallet-handoff": true, "wallet-verified": true, "wallet-simulation": true,
  "wallet-dispatch": true, "claim-reserve": true, "claim-handoff": true, "expense-reserve": true,
  "listing-admit": true, "listing-remove": true, "community-post": true, publication: true, promotion: true,
};
const everyHook: readonly Hook[] = [...Object.keys(plainHooks) as (keyof typeof plainHooks)[],
  ...PRIVACY_STORES.flatMap(def => [`privacy-export-${def.id}`, `privacy-delete-${def.id}`] as const)];

test("each of the named hooks opens for its own grant and stays shut when every other hook is granted", () => {
  assert.equal(new Set(everyHook).size, 14 + 2 * PRIVACY_STORES.length);
  for (const hook of everyHook) {
    assert.equal(requireHook(hook, {}, matrixFixture(hook)), undefined, hook);
    const others = matrixFixture(...everyHook.filter(other => other !== hook));
    assert.throws(() => requireHook(hook, {}, others), exactly("unknown-service"), hook);
  }
});

test("a hook call asks its source once, never opens the scope and remembers no earlier answer", () => {
  const refuseTrap = () => assert.fail("scope inspected");
  const scope = new Proxy({}, { get: refuseTrap, has: refuseTrap, ownKeys: refuseTrap, set: refuseTrap,
    getOwnPropertyDescriptor: refuseTrap, getPrototypeOf: refuseTrap });
  const grant = matrixFixture("quote"), asked: [Hook, boolean, number][] = [];
  let live = true;
  const source: MatrixSource = (...args) => {
    asked.push([args[0], Object.is(args[1], scope), args.length]);
    return live ? grant(...args) : undefined;
  };
  const outcomes: string[] = [];
  for (live of [true, false, true, true, false]) {
    try {
      requireHook("quote", scope, source);
      outcomes.push("open");
    } catch (error) {
      outcomes.push((error as Error).message);
    }
  }
  assert.deepEqual(outcomes, ["open", "matrix-unapproved", "open", "open", "matrix-unapproved"]);
  assert.deepEqual(asked, Array(5).fill(["quote", true, 2]));
});

test("a missing or null source, answer, evidence part or name never opens a hook", () => {
  const full = matrixFixture(...everyHook)("quote", {})!;
  const without = (field: keyof Evidence) => {
    const partial: Partial<Evidence> = { ...full };
    delete partial[field];
    return partial;
  };
  const answers: [unknown, DenialReason][] = [
    [undefined, "matrix-unapproved"], [null, "matrix-unapproved"], [true, "matrix-unapproved"],
    ["permit", "matrix-unapproved"], [[], "matrix-unapproved"], [{}, "matrix-unapproved"],
    [without("matrix"), "matrix-unapproved"], [{ ...full, matrix: null }, "matrix-unapproved"],
    [without("synthetic"), "context-invalid"], [{ ...full, synthetic: null }, "context-invalid"],
    [without("profile"), "context-invalid"], [{ ...full, profile: null }, "context-invalid"],
    [without("context"), "context-invalid"], [{ ...full, context: null }, "context-invalid"],
    [without("now"), "clock-unavailable"], [{ ...full, now: null }, "clock-unavailable"],
  ];
  requireHook("quote", {}, () => full);
  for (const [answer, reason] of answers)
    assert.throws(() => requireHook("quote", {}, forced(() => answer)), exactly(reason), text(answer));
  for (const absent of [undefined, null])
    assert.throws(() => requireHook("quote", {}, forced(absent)), exactly("matrix-unapproved"));
  // Every real hook is granted here, so only the malformed name can refuse.
  const names: [unknown, DenialReason][] = [[undefined, "unknown-service"], [null, "unknown-service"],
    ["constructor", "unknown-service"], ["listing", "unknown-service"], ["", "context-invalid"], [" quote", "context-invalid"],
    ["quote ", "context-invalid"], ["Quote", "context-invalid"], ["__proto__", "context-invalid"]];
  for (const [name, reason] of names)
    assert.throws(() => requireHook(forced(name), {}, () => full), exactly(reason), String(name));
});

test("whatever a source throws becomes one plain error without the detail", () => {
  const detail = "synthetic-host-detail";
  const thrown = [new Error(detail), new TypeError("synthetic-match"), new OwnerDecisionPending(detail),
    new CompliancePendingError("listing"), detail, "", 0, null, undefined, Symbol(detail), { message: detail }];
  for (const value of thrown) {
    assert.throws(() => requireHook("consent", {}, () => { throw value; }), (error: unknown) => {
      assert.ok(error instanceof Error);
      assert.deepEqual([error.constructor, error.message], [Error, "eligibility-unavailable"]);
      // Neither a cause nor an added field may carry the host's text onward.
      assert.deepEqual([Object.hasOwn(error, "cause"), Object.keys(error)], [false, []]);
      assert.equal(inspect(error).includes(detail), false);
      return true;
    });
  }
  // Current behaviour: only the source call is wrapped. A later failing evidence field escapes as thrown.
  const failure = new RangeError(detail), full = matrixFixture("consent")("consent", {})!;
  for (const field of ["profile", "synthetic", "context", "matrix", "now"])
    assert.throws(() => requireHook("consent", {}, () => breaking(full, field, failure)), error => error === failure, field);
});

test("evidence is read once per field and never written, so an answer cannot change under the check", () => {
  const grant = deepFreeze(matrixFixture("quote")("quote", {})!), before = text(grant);
  const reads: Record<string, number> = {};
  const changing = new Proxy(grant, { get(target, field, receiver) {
    reads[String(field)] = (reads[String(field)] ?? 0) + 1;
    return Reflect.get(target, field, receiver) as unknown;
  } });
  requireHook("quote", {}, () => changing);
  assert.deepEqual(reads, { profile: 1, synthetic: 1, context: 1, matrix: 1, now: 1 });
  assert.equal(text(grant), before);
  // The hook name goes onto a copy, never onto the host's own context.
  assert.equal(Object.hasOwn(grant.context, "service"), false);
});

test("outside the test profile every surface stops at the owner fence and asks nothing", async () => {
  const file = (name: string) => JSON.stringify(new URL(`../src/${name}.js`, import.meta.url).href);
  // The source holds a complete grant, so any surface without its fence would open.
  const body = `
    const seen = { asked: 0 };
    try {
      const { loadEligibilityMatrix } = await import("@bark/compliance");
      const { requireHook } = await import(${file("hooks")});
      const { privacyWorker } = await import(${file("privacy")});
      const { publicationHooks } = await import(${file("publication")});
      const axes = { country: "synthetic-c", ageTier: "synthetic-a", verificationLevel: "synthetic-v" }, documentHash = "a".repeat(64);
      const source = hook => { seen.asked++; return { synthetic: true, profile: "test", now: 1n,
        context: { synthetic: true, deployment: "synthetic", ...axes },
        matrix: loadEligibilityMatrix({ synthetic: true, schemaVersion: 1, id: "synthetic-m", generation: "1",
          effectiveAt: "0", expiresAt: "9", sourceDocumentHash: documentHash,
          approval: { approvedBy: "counsel", ownerApprovalRef: "synthetic-o", documentHash },
          rows: [{ ...axes, service: "synthetic-" + hook, disposition: "permit" }] }) }; };
      const handlers = publicationHooks(source);
      const surfaces = { hook: () => requireHook("quote", {}, source),
        privacy: () => privacyWorker({ synthetic: true, retention: {}, adapters: [] }, source).create("synthetic-subject", "export", 1n),
        post: () => handlers.post({ post() {} }), visible: () => handlers.visible(["synthetic-item"], "a", "c"),
        reuse: () => handlers.reuse({}) };
      for (const [name, run] of Object.entries(surfaces))
        try { run(); seen[name] = "open"; } catch (error) { seen[name] = error.constructor.name; }
    } catch (error) { seen.load = error.constructor.name; }
    console.log(JSON.stringify(seen));`;
  const child = (environment: Record<string, string>) => new Promise<unknown>((resolve, reject) => {
    execFile(process.execPath, ["--input-type=module", "-e", body], { env: environment, encoding: "utf8" }, (error, stdout) => {
      if (error) reject(error);
      else resolve(JSON.parse(stdout));
    });
  });
  const pending = "OwnerDecisionPending";
  const fenced = { asked: 0, hook: pending, privacy: pending, post: pending, visible: pending, reuse: pending };
  const opened = { asked: 4 + PRIVACY_STORES.length, hook: "open", privacy: "open", post: "open", visible: "open", reuse: "open" };
  assert.deepEqual(await Promise.all([
    child({ BARK_FRONTIER_PROFILE: "test" }),
    child({ BARK_FRONTIER_PROFILE: "test", BARK_FRONTIER_F14: "test" }),
    child({ BARK_FRONTIER_PROFILE: "localnet" }),
    child({ BARK_FRONTIER_PROFILE: "devnet" }),
    // Unset is not the test profile, so the modules never load.
    child({}),
  ]), [opened, fenced, fenced, fenced, { asked: 0, load: pending }]);
});

// --- the two compositions: repeatable, independent, and never writing to their inputs ---

test("privacy workers repeat the same run for equal frozen inputs, in any adapter order and interleaved", () => {
  const grant = matrixFixture(...everyHook);
  const external = PRIVACY_STORES.filter(def => def.id !== "privacy-requests");
  function start(order: readonly (typeof external)[number][]) {
    const trace: string[] = [], outputs: string[] = [];
    const adapter = (id: string): PrivacyStorePort => {
      const note = (step: string, who: string) => { trace.push(`${id} ${step} ${who}`); };
      return { id, synthetic: true,
        exportRows(who) {
          note("exportRows", who);
          return deepFreeze([{ fields: [{ name: "store", subject: who, disclosure: "subject-only", value: id }] },
            { fields: [{ name: "shared", subject: who, disclosure: "withhold", value: 1n }] }]);
        },
        retentionFacts(who) { note("retentionFacts", who); return Object.freeze({ hold: false, triggerAt: 91n }); },
        tombstone(who) { note("tombstone", who); }, purge(who) { note("purge", who); },
        pseudonymize(who) { note("pseudonymize", who); } };
    };
    const options: PrivacyRequestsOptions = deepFreeze({ synthetic: true, adapters: order.map(def => adapter(def.id)),
      retention: Object.fromEntries(PRIVACY_STORES.map(def => [def.retentionKey, 10n])) });
    const before = text(options);
    const worker = privacyWorker(options, (hook, scope) => {
      trace.push(`ask ${hook} ${text(scope)}`);
      return deepFreeze(grant(hook, scope));
    });
    let id = "";
    // Request ids are random by design, so they are the one thing masked out.
    const steps = [() => worker.create(subject, "export", 101n), () => worker.run(id, 101n),
      () => { const { manifest, stores } = worker.bundle(subject, id, 101n)!; return { ...manifest, rows: stores.slice(0, -1) }; },
      () => worker.create(subject, "delete", 101n), () => worker.create(subject, "delete", 102n), () => worker.run(id, 102n)]
      .map(step => () => {
        const result = step();
        if ("id" in result!) id = result.id;
        const own = "requestId" in result! ? { ...result, stores: result.stores.slice(0, -1) } : result;
        outputs.push(text(own).replaceAll(id, "request"));
      });
    return { steps, trace, outputs, unchanged: () => text(options) === before };
  }
  const alone = start(external);
  for (const step of alone.steps) step();
  const twin = start(external), reversed = start([...external].reverse());
  alone.steps.forEach((_, position) => { reversed.steps[position]!(); twin.steps[position]!(); });
  for (const other of [twin, reversed]) {
    assert.deepEqual(other.trace, alone.trace);
    assert.deepEqual(other.outputs, alone.outputs);
  }
  for (const run of [alone, twin, reversed]) assert.ok(run.unchanged());
  // The runs did real work: every store answered the export, and each disposable store finished its deletion.
  const count = (part: string) => alone.trace.filter(line => line.includes(part)).length;
  const disposition = (kind: string) => external.filter(def => def.disposition === kind).length;
  assert.deepEqual([" exportRows " + subject, " tombstone " + subject, " purge " + subject, " pseudonymize " + subject].map(count),
    [external.length, disposition("purge") + disposition("retain-history"), disposition("purge"), disposition("retain-history")]);
  assert.match(alone.outputs[1]!, /status: 'complete'/);
  assert.equal(alone.outputs[4], alone.outputs[3]);
});

const identity: CommunityIdentity = { principalId: subject, roles: [], chatProjects: [projectId],
  credential: { id: "synthetic-credential", scopes: ["read"] } };
const draft = { projectId, kind: "chat", text: "synthetic text", source: { origin: "bark" }, idempotencyKey: "synthetic-retry" } as const;

test("publication hooks repeat the same answers for frozen inputs and share nothing between instances", () => {
  const admission = deepFreeze({ projectId, origin: { status: "unknown" } } as const);
  const post = deepFreeze({ ...draft }), author = deepFreeze(structuredClone(identity));
  const repeated = Object.freeze({ id: "repeated" });
  const items = deepFreeze([repeated, { id: "hidden" }, repeated, { id: "last" }]);
  const copy = deepFreeze({ revision: "synthetic-copy", audience: "synthetic-viewer", channel: "synthetic-feed" });
  const inputs = { admission, post, author, items, copy }, before = text(inputs);
  const grant = matrixFixture("listing-admit", "community-post", "publication", "promotion");
  const start = (granted: boolean) => {
    const trace: string[] = [];
    const handlers = publicationHooks((hook, scope) => {
      trace.push(`${hook} ${text(scope)}`);
      return granted && !text(scope).includes("hidden") ? deepFreeze(grant(hook, scope)) : undefined;
    });
    const echo = (...args: unknown[]): never => text(args) as never;
    const answer = (call: () => unknown) => { try { return text(call()); } catch (error) { return (error as Error).message; } };
    const round = () => [answer(() => handlers.review({ review: echo }, admission, subject, at)),
      answer(() => handlers.post({ post: echo }, author, post)),
      answer(() => handlers.visible(items, copy.audience, copy.channel)), answer(() => handlers.reuse(copy))];
    return { trace, handlers, round };
  };
  const open = start(true), twin = start(true), closed = start(false);
  const expected = [text(text([admission, subject, at])), text(text([author, post])),
    text([repeated, repeated, { id: "last" }]), text({ state: "unavailable", reason: "frontier-pending" })];
  for (let pass = 0; pass < 3; pass++) {
    assert.deepEqual(open.round(), expected);
    // A refusing instance used in between neither borrows the grant nor spoils it.
    assert.deepEqual(closed.round(), ["matrix-unapproved", "matrix-unapproved", "[]", "matrix-unapproved"]);
    assert.deepEqual(twin.round(), expected);
  }
  assert.equal(open.trace.length, 3 * (3 + items.length));
  assert.deepEqual(open.trace, [0, 1, 2].flatMap(() => open.trace.slice(0, 3 + items.length)));
  assert.deepEqual([twin.trace, closed.trace], [open.trace, open.trace]);
  assert.equal(text(inputs), before);
  // The returned list is always new. A second pass removes nothing.
  const permitted = Object.freeze([repeated, repeated]), shown = open.handlers.visible(permitted, copy.audience, copy.channel);
  assert.notEqual(shown, permitted);
  assert.deepEqual(open.handlers.visible(shown, copy.audience, copy.channel), shown);
  assert.equal(shown.length, 2);
});

// --- summarizeComplianceRetentionMatrix ---

const terms: Terms = Object.freeze({ scope: "synthetic-publication", version: "V1", hash: "c".repeat(64) });
const accepted: Acceptance = Object.freeze({ synthetic: true, lane: "synthetic", profile: "test", subject, ...terms, acceptedAt: 100n });
const schedule = Object.freeze({ matrixVersion: "M1", recordClass: "class-A", purpose: "purpose-A", duration: 30n });
const permitAll = matrixFixture("listing-admit", "listing-remove", "community-post", "publication");
const term = (id: string, change: Partial<AcceptanceCheck> = {}): AcceptanceCheck => ({ id, subject, current: terms, record: accepted, ...change });
/** Due at 130n unless changed. */
const kept = (id: string, change: Partial<RetentionCheck> = {}): RetentionCheck =>
  ({ id, rule: schedule, record: { ...schedule, trigger: 100n }, held: false, unresolved: false, ...change });
const profile = (id: string, change: Partial<ComplianceHookProfile> = {}): ComplianceHookProfile =>
  ({ id, source: permitAll, acceptance: [term("terms")], retention: [kept("record", { held: true })], ...change });
const admit = (id: string): PublicationProbe => ({ id, route: "admit", args: ["synthetic-listing", subject, at] });
const posting = (id: string): PublicationProbe => ({ id, route: "post", args: [identity, draft] });
const summarize = (profiles: readonly ComplianceHookProfile[], probes: readonly PublicationProbe[] = [admit("admit")], now = 130n) =>
  summarizeComplianceRetentionMatrix({ now, probes, profiles });

test("every combination of empty, complete and conflicting entries is counted exactly", () => {
  const terminology = [term("accepted"), term("missing", { record: undefined }), term("refused", { current: { ...terms, version: "V2" } })];
  const records = [kept("due"), kept("held", { held: true }),
    kept("later", { record: { ...schedule, trigger: 101n } }), kept("unknown", { rule: undefined })];
  const grants = { all: permitAll, half: matrixFixture("listing-admit"), none: undefined };
  const asked = { all: 0, half: 0, none: 0 }, names = Object.keys(grants) as (keyof typeof grants)[];
  const pick = <T>(list: readonly T[], mask: number) => list.filter((_, bit) => mask & (1 << bit));
  const cases = names.flatMap(grant => [0, 1, 2, 3, 4, 5, 6, 7].flatMap(a => Array.from({ length: 16 }, (_, r) => ({ grant, a, r }))));
  const summary = summarize(cases.map(({ grant, a, r }) => ({
    id: `${grant}/${pick(terminology, a).map(check => check.id)}/${pick(records, r).map(check => check.id)}`,
    acceptance: pick(terminology, a), retention: pick(records, r),
    source: (hook, scope) => { asked[grant]++; return grants[grant]?.(hook, scope); },
  })), [posting("post"), admit("admit")]);

  // 3 grants, 8 acceptance subsets and 16 retention subsets. Each check is in half of its subsets.
  assert.deepEqual(summary.totals, {
    profiles: 384, verdicts: { clean: 3, "review-due": 4, blocked: 377 },
    acceptance: { accepted: 192, missing: 192, refused: 192 },
    retention: { "not-due": 192, held: 192, "disposal-review": 192, "policy-unavailable": 192 },
    publication: { permitted: 384, refused: 384, unavailable: 0 },
  });
  assert.deepEqual(asked, { all: 256, half: 256, none: 256 });
  const listed = (verdict: string) => summary.rows.filter(row => row.verdict === verdict).map(row => row.profile);
  assert.deepEqual(listed("clean"), ["all/accepted/held", "all/accepted/held,later", "all/accepted/later"]);
  assert.deepEqual(listed("review-due"),
    ["all/accepted/due", "all/accepted/due,held", "all/accepted/due,held,later", "all/accepted/due,later"]);
  assert.equal(summary.verdict, "blocked");

  const blockers: Record<string, number> = {};
  for (const { kind, id, reason } of summary.blockers) {
    const key = `${kind} ${id} ${reason}`;
    blockers[key] = (blockers[key] ?? 0) + 1;
  }
  assert.deepEqual(blockers, {
    "coverage acceptance no-checks": 48, "coverage retention no-checks": 24,
    "acceptance missing missing": 192, "acceptance refused refused": 192, "retention unknown policy-unavailable": 192,
    "publication admit matrix-unapproved": 128, "publication post matrix-unapproved": 128, "publication post unknown-service": 128,
  });
  // Every row repeats exactly the checks it was given. The top-level list joins the rows' lists.
  assert.deepEqual(summary.blockers, summary.rows.flatMap(row => row.blockers));
  for (const row of summary.rows) {
    assert.equal(row.profile, `${row.profile.split("/")[0]}/${row.acceptance.map(entry => entry.id)}/${row.retention.map(entry => entry.id)}`);
    assert.deepEqual(row.publication.map(result => result.id), ["admit", "post"]);
    assert.deepEqual(row.expired, row.retention.some(entry => entry.id === "due") ? ["due"] : [], row.profile);
    assert.ok(row.blockers.every(blocker => blocker.profile === row.profile));
  }
});

test("a profile with nothing to check is blocked three times and counts zero checks", () => {
  const source: MatrixSource = () => assert.fail("source consulted");
  const summary = summarize(["b", "a"].map(id => ({ id, source, acceptance: [], retention: [] })), []);
  const gaps = (owner: string) => ["acceptance", "retention", "publication"]
    .map(id => ({ profile: owner, kind: "coverage", id, reason: "no-checks" }));
  const row = (owner: string) => ({ profile: owner, verdict: "blocked", acceptance: [], retention: [], publication: [],
    expired: [], blockers: gaps(owner) });
  assert.deepEqual(summary, { synthetic: true, profile: "test", now: 130n, verdict: "blocked", rows: [row("a"), row("b")],
    blockers: [...gaps("a"), ...gaps("b")],
    totals: { profiles: 2, verdicts: { clean: 0, "review-due": 0, blocked: 2 }, acceptance: { accepted: 0, missing: 0, refused: 0 },
      retention: { "not-due": 0, held: 0, "disposal-review": 0, "policy-unavailable": 0 },
      publication: { permitted: 0, refused: 0, unavailable: 0 } } });
  // Without any profile there is no row to block, so the call itself refuses.
  assert.throws(() => summarize([]), exactly(invalid));
});

test("every input ordering gives the same bytes in code-unit order", () => {
  // Locale order would put a before Z, numeric order 9 before 10, and code-point order the emoji last.
  const ids = ["Z10", "Z9", "a", "\u{1f600}", "\uff5e"];
  const permute = <T>(list: readonly T[]): T[][] => list.length < 2 ? [[...list]]
    : list.flatMap((first, position) => permute(list.filter((_, other) => other !== position)).map(rest => [first, ...rest]));
  // Entries behave differently, so a swapped pair shows in the results and not only in the ids.
  const checks = [term(ids[0]!), term(ids[1]!, { record: undefined }), term(ids[2]!, { subject: "synthetic-other" }),
    term(ids[3]!), term(ids[4]!, { record: undefined })];
  const records = [kept(ids[0]!), kept(ids[1]!, { held: true }), kept(ids[2]!, { rule: undefined }),
    kept(ids[3]!, { unresolved: true }), kept(ids[4]!)];
  const probes = [admit(ids[0]!), posting(ids[1]!), admit(ids[2]!), posting(ids[3]!), admit(ids[4]!)];
  const sources = [permitAll, undefined, matrixFixture("listing-admit"), matrixFixture("community-post"), matrixFixture()];
  const orders = permute([0, 1, 2, 3, 4]);
  const summaries = orders.map((order, turn) => {
    const reorder = <T>(list: readonly T[], shift: number) => orders[(turn * shift + shift) % orders.length]!.map(index => list[index]!);
    return summarize(deepFreeze(order.map(index => ({ id: ids[index]!, source: sources[index],
      acceptance: reorder(checks, 7), retention: reorder(records, 11) }))), deepFreeze(reorder(probes, 13)));
  });
  assert.equal(summaries.length, 120);
  assert.equal(new Set(summaries.map(text)).size, 1);
  const [summary] = summaries;
  assert.deepEqual(summary!.rows.map(row => row.profile), ids);
  for (const row of summary!.rows) {
    for (const list of [row.acceptance, row.retention, row.publication]) assert.deepEqual(list.map(entry => entry.id), ids);
    assert.deepEqual(row.expired, [ids[0], ids[4]]);
  }
  assert.deepEqual(summary!.rows.map(row => row.publication.map(result => result.status === "permitted" ? 1 : 0).join("")),
    ["11111", "00000", "10101", "01010", "00000"]);
  // Inside one row the blockers follow acceptance, then retention, then publication.
  assert.deepEqual(summary!.rows[2]!.blockers.map(blocker => `${blocker.kind} ${blocker.id}`), ["acceptance Z9", "acceptance a",
    "acceptance \uff5e", "retention a", "publication Z9", "publication \u{1f600}"]);
});

test("entries that share an id but disagree are refused before any source or record is read", () => {
  // Counted, because a thrown error would be swallowed as a refusal.
  let reads = 0;
  const source: MatrixSource = (hook, scope) => { reads++; return permitAll(hook, scope); };
  const record = new Proxy({ ...accepted }, { get(target, field) { reads++; return Reflect.get(target, field) as unknown; } });
  const good = { source, acceptance: [term("first", { record })], retention: [kept("first")] };
  const summary = (last: object, probes: readonly unknown[] = [admit("admit")]) => () =>
    summarize([{ id: "a", ...good }, forced({ id: "z", ...good, ...last })], forced(probes));
  // The disagreeing pair is never adjacent, and the valid profile always comes first.
  const conflicts: [string, () => unknown][] = [
    ["profile", () => summarize([{ id: "a", ...good }, { id: "b", ...good }, profile("a")])],
    ["acceptance", summary({ acceptance: [term("same"), term("other"), term("same", { record: undefined })] })],
    ["retention", summary({ retention: [kept("same", { held: true }), kept("other"), kept("same", { held: false })] })],
    ["probe", summary({}, [admit("same"), posting("other"), posting("same")])],
    ["blank acceptance id", summary({ acceptance: [term("\t")] })], ["blank retention id", summary({ retention: [kept("\u00a0")] })],
    ["blank probe id", summary({}, [admit(" ")])],
    ["sparse list", summary({ retention: Array(2) })],
    ["list-like object", summary({ acceptance: { length: 1, 0: term("same") } })],
    ["list-like arguments", summary({}, [{ ...admit("admit"), args: { length: 0 } }])],
    ...["toString", "constructor", "__proto__", "hasOwnProperty", "Admit", "", null, undefined].map((route): [string, () => unknown] =>
      [`route ${route}`, summary({}, [admit("admit"), { id: "route", route, args: [] }])]),
  ];
  for (const [label, run] of conflicts) assert.throws(run, exactly(invalid), label);
  assert.equal(reads, 0);
  assert.deepEqual([summary({})().verdict, reads > 0], ["review-due", true]);
  // Ids that only look alike stay separate entries, so neither side of the disagreement is lost.
  const near = summarize([profile("only", { acceptance: [term("same"), term("same ", { record: undefined })] })]);
  assert.deepEqual([near.verdict, near.rows[0]?.acceptance],
    ["blocked", [{ id: "same", status: "accepted" }, { id: "same ", status: "missing" }]]);
});

test("every known refusal keeps its own reason in the summary, and a source refuses the hook the same way", () => {
  const axes = { country: "synthetic-territory", ageTier: "synthetic-tier", verificationLevel: "synthetic-level" };
  const documentHash = "d".repeat(64), service = "synthetic-listing-admit";
  const row = (change: Partial<EligibilityRow> = {}): EligibilityRow => ({ ...axes, service, disposition: "permit", ...change });
  const answer = (rows: EligibilityRow[], context: object = {}, now: unknown = 101n): MatrixSource => {
    const matrix = loadEligibilityMatrix({ synthetic: true, schemaVersion: 1, id: "synthetic-reasons", generation: "1",
      effectiveAt: "100", expiresAt: "200", sourceDocumentHash: documentHash,
      approval: { approvedBy: "counsel", ownerApprovalRef: "synthetic-test-only", documentHash }, rows });
    return () => forced({ synthetic: true, profile: "test", matrix, now, context: { synthetic: true, deployment: "synthetic", ...axes, ...context } });
  };
  const elsewhere = row({ service: "synthetic-publication", country: "synthetic-elsewhere" });
  // A full Record: new denial reasons fail typecheck until listed here.
  const reasons: Record<DenialReason | "eligibility-unavailable", MatrixSource> = {
    "matrix-unapproved": () => undefined, "eligibility-unavailable": () => { throw Error("row-refused"); },
    "context-invalid": answer([row()], { country: "elsewhere" }), "non-synthetic-context": answer([row()], { deployment: "devnet" }),
    "clock-unavailable": answer([row()], {}, 101), "matrix-not-effective": answer([row()], {}, 99n), "matrix-expired": answer([row()], {}, 200n),
    "unknown-service": answer([elsewhere]), "unknown-country": answer([row()], { country: "synthetic-elsewhere" }),
    "unknown-age": answer([row()], { ageTier: "synthetic-other" }), "unknown-verification": answer([row()], { verificationLevel: "synthetic-other" }),
    // Each axis value is listed, but no row holds them together.
    "scope-unlisted": answer([row(), elsewhere], { country: "synthetic-elsewhere" }),
    "row-refused": answer([row({ disposition: "deny" })]), "review-required": answer([row({ disposition: "review-required" })]),
  };
  const names = Object.keys(reasons).sort() as (keyof typeof reasons)[];
  assert.equal(names.length, 14);
  requireHook("listing-admit", {}, answer([row(), elsewhere]));
  for (const reason of names) assert.throws(() => requireHook("listing-admit", {}, reasons[reason]), exactly(reason));
  const summary = summarize(names.map(reason => profile(reason, { source: reasons[reason] })));
  assert.deepEqual(summary.rows.map(entry => entry.publication),
    names.map(reason => [{ id: "admit", route: "admit", hook: "listing-admit", status: "refused", reason }]));
  assert.deepEqual(summary.blockers, names.map(reason => ({ profile: reason, kind: "publication", id: "admit", reason })));
  assert.deepEqual(summary.totals.publication, { permitted: 0, refused: 14, unavailable: 0 });
  // Other text is replaced, even where it names a permit or an inherited property.
  const evidence = permitAll("listing-admit", {})!;
  const odd = ["synthetic-match", "toString", "constructor", "__proto__", "frontier-pending", "no-checks", ""];
  for (const message of odd) {
    const [entry] = summarize([profile("only", { source: () => breaking(evidence, "context", new Error(message)) })]).rows;
    assert.deepEqual(entry?.publication.map(result => [result.status, result.reason]), [["refused", "refusal-unrecognized"]], message);
  }
});

test("a pending owner decision aborts the summary, while an ordinary failure blocks one row", () => {
  const evidence = permitAll("listing-admit", {})!, failure = new Error("synthetic failure");
  const dimensions: [string, (thrown: unknown) => Partial<ComplianceHookProfile>, string][] = [
    ["acceptance", thrown => ({ acceptance: [term("check", { record: breaking(accepted, "synthetic", thrown) })] }), "refused"],
    ["retention", thrown => ({ retention: [kept("check", { record: breaking({ ...schedule, trigger: 100n }, "matrixVersion", thrown) })] }),
      "policy-unavailable"],
    ["publication", thrown => ({ source: () => breaking(evidence, "context", thrown) }), "refusal-unrecognized"],
  ];
  for (const [kind, change, reason] of dimensions) {
    for (const pending of [new OwnerDecisionPending("synthetic pending decision"), new CompliancePendingError("listing")]) {
      assert.throws(() => summarize([profile("a"), profile("b", change(pending)), profile("c")]), error => error === pending, kind);
    }
    const summary = summarize([profile("a"), profile("b", change(failure)), profile("c")]);
    // Two clean rows never outvote the blocked one.
    assert.deepEqual([summary.verdict, summary.rows.map(row => row.verdict)], ["blocked", ["clean", "blocked", "clean"]], kind);
    assert.deepEqual(summary.blockers.map(blocker => [blocker.profile, blocker.kind, blocker.reason]), [["b", kind, reason]]);
  }
  // Current behaviour: requireHook flattens a pending decision thrown by the source call itself to an outage.
  const outage = summarize([profile("only", { source: () => { throw new OwnerDecisionPending("synthetic pending decision"); } })]);
  assert.deepEqual(outage.blockers, [{ profile: "only", kind: "publication", id: "admit", reason: "eligibility-unavailable" }]);
});

test("a grant withdrawn between two probes is reported as it stood at each probe", () => {
  let left = 2;
  const source: MatrixSource = (hook, scope) => left-- > 0 ? permitAll(hook, scope) : undefined;
  // Both routes consult listing-admit, so an answer cached by hook would hide the withdrawal.
  const probes: PublicationProbe[] = [admit("p1"), admit("p2"),
    { id: "p3", route: "review", args: [{ projectId, origin: { status: "unknown" } }, subject, at] }];
  const summary = summarize([profile("later", { source }), profile("early", { source })], probes);
  assert.deepEqual(summary.rows.map(row => [row.profile, row.verdict, row.publication.map(result => [result.hook, result.reason])]), [
    ["early", "blocked", [["listing-admit", "synthetic-match"], ["listing-admit", "synthetic-match"], ["listing-admit", "matrix-unapproved"]]],
    ["later", "blocked", Array(3).fill(["listing-admit", "matrix-unapproved"])],
  ]);
  assert.deepEqual(summary.totals.publication, { permitted: 2, refused: 4, unavailable: 0 });
  assert.equal(left, -4);
});

test("a summary is frozen throughout and carries ids and verdicts but none of the caller's data", () => {
  const input: ComplianceRetentionMatrixInput = { now: 130n, probes: [admit("admit"), posting("post")], profiles: [
    profile("mixed", { acceptance: [term("terms"), term("unsigned", { record: undefined })], retention: [kept("due"), kept("unknown", { rule: undefined })] }),
    profile("quiet", { source: matrixFixture("listing-admit") })] };
  const nested = (value: unknown, found = new Set<object>()): Set<object> => {
    if ((typeof value === "object" && value !== null) || typeof value === "function") {
      if (!found.has(value)) {
        found.add(value);
        for (const key of Reflect.ownKeys(value)) if (typeof value === "object") nested(Reflect.get(value, key), found);
      }
    }
    return found;
  };
  const summary = summarizeComplianceRetentionMatrix(input), parts = [...nested(summary)], owned = nested(input);
  assert.ok(parts.length > 30);
  for (const part of parts) {
    assert.ok(Object.isFrozen(part) && typeof part === "object", text(part));
    assert.equal(owned.has(part), false, text(part));
  }
  const shown = text(summary);
  for (const secret of [subject, projectId, terms.hash, terms.scope, schedule.purpose, draft.text, identity.credential!.id, at])
    assert.equal(shown.includes(secret), false, secret);
  assert.deepEqual([summary.rows[0]?.expired, summary.verdict], [["due"], "blocked"]);
});

test("second zero is a valid clock and the evidence clock stays separate from it", () => {
  const start = { ...schedule, trigger: 0n };
  const atZero = (duration: bigint, acceptedAt = 0n) => summarize([profile("only", { acceptance: [term("terms", { record: { ...accepted, acceptedAt } })],
    retention: [kept("record", { rule: { ...schedule, duration }, record: start })] })], undefined, 0n);
  assert.deepEqual([atZero(1n).verdict, atZero(0n).verdict, atZero(1n, 1n).verdict], ["clean", "review-due", "blocked"]);
  // Hook evidence carries its own clock, 101n, which the summary clock never replaces.
  for (const now of [0n, 101n, 200n, 2n ** 64n]) assert.equal(summarize([profile("only")], undefined, now).totals.publication.permitted, 1);
  assert.throws(() => summarize([profile("only")], undefined, -1n), exactly(invalid));
});
