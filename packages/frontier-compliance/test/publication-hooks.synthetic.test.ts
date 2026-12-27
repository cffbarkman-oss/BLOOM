import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import test from "node:test";
import { CompliancePendingError, loadEligibilityMatrix, type DenialReason } from "@bark/compliance";
import { promotionalReuseStatus, type CommunityIdentity } from "@bark/community";
import { OwnerDecisionPending, requireDecision } from "@bark/frontier-gates/decisions";
import { requireHook, type MatrixSource } from "../src/hooks.js";
import { publicationHooks } from "../src/publication.js";
import { matrixFixture } from "../test-kit/index.js";

// Synthetic subjects and injected clocks only. Nothing here clears real use.
// Route forwarding and plain blanks are covered in privacy-publication-review-invariants.synthetic.test.ts.
const viewer = "synthetic-viewer", feed = "synthetic-feed", subject = "synthetic-subject";
const projectId = "synthetic-project", at = "2026-01-01T00:00:00.000Z";
const copyScope = { revision: "synthetic-copy", audience: viewer, channel: feed };
const unavailable = { state: "unavailable", reason: "frontier-pending" };
type Handlers = ReturnType<typeof publicationHooks>;
type Evidence = NonNullable<ReturnType<MatrixSource>>;
/** A value the types forbid, handed over as a careless or hostile caller would. */
const forced = <T>(value: unknown): T => value as T;
const exactly = (message: string) => ({ name: "Error", message });
const itemOf = (scope: unknown) => (scope as { item: string }).item;

// Plain JSON, so the child processes below load the same policy.
const documentHash = "d".repeat(64);
const row = (service: string, country: string, ageTier: string, verificationLevel: string, disposition: string) => ({
  service: "synthetic-" + service, country: "synthetic-" + country, ageTier: "synthetic-" + ageTier,
  verificationLevel: "synthetic-" + verificationLevel, disposition });
const policy = { synthetic: true, schemaVersion: 1, id: "synthetic-publication-policy", generation: "1",
  effectiveAt: "100", expiresAt: "200", sourceDocumentHash: documentHash,
  approval: { approvedBy: "counsel", ownerApprovalRef: "synthetic-test-only", documentHash },
  rows: [row("publication", "home", "tier-a", "basic", "permit"), row("publication", "away", "tier-b", "full", "permit"),
    row("publication", "home", "tier-a", "full", "deny"), row("publication", "away", "tier-a", "basic", "review-required"),
    row("promotion", "home", "tier-a", "basic", "permit")] };
const context = { synthetic: true, deployment: "synthetic", country: "synthetic-home", ageTier: "synthetic-tier-a",
  verificationLevel: "synthetic-basic" } as const;
const permitted: Evidence = { synthetic: true, profile: "test", matrix: loadEligibilityMatrix(policy), context, now: 101n };
/** Permitting evidence that throws when one of its fields is read. */
const breaking = (field: keyof Evidence, thrown: unknown): Evidence =>
  Object.defineProperty({ ...permitted }, field, { get() { throw thrown; } });
const evidenceFields = ["profile", "synthetic", "context", "matrix", "now"] as const;

// --- blank audience and channel ---

test("a name without one readable character shows nothing and never reaches the host", () => {
  let asked = 0;
  const handlers = publicationHooks(() => { asked++; return permitted; });
  const items = Object.freeze(["first", "second"]);
  // Listed by code point, independent of the pattern under test.
  const trimmed = [0x9, 0xa, 0xb, 0xc, 0xd, 0x20, 0xa0, 0x1680, 0x2000, 0x2001, 0x2002, 0x2003, 0x2004, 0x2005, 0x2006,
    0x2007, 0x2008, 0x2009, 0x200a, 0x2028, 0x2029, 0x202f, 0x205f, 0x3000, 0xfeff];
  const untrimmed = [0x0, 0x7, 0x1b, 0x7f, 0x85, 0x9f, 0xad, 0x34f, 0x61c, 0x115f, 0x1160, 0x17b4, 0x180b, 0x180e, 0x200b,
    0x200c, 0x200d, 0x200e, 0x200f, 0x202a, 0x202e, 0x2060, 0x2064, 0x2066, 0x2069, 0x2800, 0x3164, 0xfe00, 0xfe0f, 0xffa0,
    0xe0001, 0xe0020, 0xe007f, 0xe0100];
  const text = (codes: readonly number[]) => codes.map(code => String.fromCodePoint(code));
  // The second table is the part trim() would let through as a name.
  for (const character of text(trimmed)) assert.equal(character.trim(), "");
  for (const character of text(untrimmed)) assert.equal(character.trim(), character);
  const all = text([...trimmed, ...untrimmed]);
  const blanks = ["", ...all, ...all.map(character => ` ${character}\t${character}`), all.join(""), "\u200b".repeat(100_000)];
  for (const blank of blanks) for (const [audience, channel] of [[blank, feed], [viewer, blank], [blank, blank]] as const) {
    const label = [...(audience + "/" + channel).slice(0, 40)].map(part => part.codePointAt(0)!.toString(16)).join(" ");
    assert.deepEqual(handlers.visible(items, audience, channel), [], label);
  }
  assert.equal(asked, 0);
  // Same handlers, same host: only the names were at fault.
  assert.deepEqual(handlers.visible(items, viewer, feed), items);
  assert.equal(asked, items.length);
});

test("a name with any readable character goes to the host exactly as given", () => {
  const scopes: unknown[] = [];
  const handlers = publicationHooks((_hook, scope) => { scopes.push(scope); return permitted; });
  const names = ["0", "-", ".", "false", "null", "undefined", " " + viewer + " ", "\u200b" + viewer, "a\u0000", "\u2800b",
    "\u0434", "\u{1f469}\u200d\u{1f680}", "\u200b".repeat(1000) + "z"];
  for (const name of names) for (const [audience, channel] of [[name, feed], [viewer, name]] as const) {
    assert.deepEqual(handlers.visible(["item"], audience, channel), ["item"]);
    // Neither trimmed nor cleaned before the host judges it.
    assert.deepEqual(scopes.splice(0), [{ item: "item", audience, channel }]);
  }
});

test("a name that is not text stops the call before the host is asked at all", () => {
  const handlers = publicationHooks(() => assert.fail("host asked"));
  const wrong = [undefined, null, 0, 1n, true, [], ["synthetic-viewer"], {}, { trim: () => viewer }, new String(viewer), Symbol("x")];
  for (const value of wrong) {
    assert.throws(() => handlers.visible(["item"], forced(value), feed), TypeError);
    assert.throws(() => handlers.visible(["item"], viewer, forced(value)), TypeError);
  }
});

// --- pending owner decisions ---

const unreached = () => assert.fail("domain reached");
const identity: CommunityIdentity = { principalId: subject, roles: [], chatProjects: [projectId],
  credential: { id: "synthetic-credential", scopes: ["read"] } };
// A full Record: a new handler fails typecheck until it is listed here.
const surfaces: Record<keyof Handlers, (handlers: Handlers) => unknown> = {
  review: handlers => handlers.review({ review: unreached }, { projectId, origin: { status: "unknown" } }, subject, at),
  delist: handlers => handlers.delist({ delist: unreached }, projectId, "listing-policy", subject, at),
  admit: handlers => handlers.admit({ decide: unreached }, "synthetic-listing", subject, at),
  remove: handlers => handlers.remove({ remove: unreached }, "synthetic-listing", "listing-policy", subject, at),
  post: handlers => handlers.post({ post: unreached }, identity, { projectId, kind: "chat", text: "synthetic text",
    source: { origin: "bark" }, idempotencyKey: "synthetic-retry" }),
  publish: handlers => handlers.publish({ publish: unreached }, subject, projectId, "synthetic-post", "synthetic-retry", {}),
  visible: handlers => handlers.visible(["item"], viewer, feed),
  reuse: handlers => handlers.reuse(copyScope),
};
/** The owner gate's own error for the open eligibility question. */
function pendingDecision(): OwnerDecisionPending {
  try {
    return requireDecision("Q05");
  } catch (error) {
    assert.ok(error instanceof OwnerDecisionPending);
    return error;
  }
}

test("a pending owner decision leaves every handler as the same error", () => {
  class NarrowerPending extends OwnerDecisionPending {}
  for (const pending of [pendingDecision(), new NarrowerPending("synthetic narrower question")]) {
    for (const [name, call] of Object.entries(surfaces)) for (const field of evidenceFields)
      assert.throws(() => call(publicationHooks(() => breaking(field, pending))), error => error === pending, `${name} ${field}`);
    // One level down, in the context the host resolved.
    const nested = { ...permitted, context: Object.defineProperty({ ...context }, "country",
      { enumerable: true, get() { throw pending; } }) };
    for (const [name, call] of Object.entries(surfaces))
      assert.throws(() => call(publicationHooks(() => nested)), error => error === pending, name);
  }
});

test("one pending item ends the whole listing at once", () => {
  const pending = pendingDecision(), asked: string[] = [];
  let resolved = false;
  const handlers = publicationHooks((_hook, scope) => {
    const item = itemOf(scope);
    asked.push(item);
    if (item === "refused") return undefined;
    if (item === "outage") throw new Error("synthetic host outage");
    return item === "pending" && !resolved ? breaking("matrix", pending) : permitted;
  });
  const others = ["shown", "refused", "outage", "also-shown"];
  for (let position = 0; position <= others.length; position++) {
    const items = Object.freeze([...others.slice(0, position), "pending", ...others.slice(position)]);
    assert.throws(() => handlers.visible(items, viewer, feed), error => error === pending);
    assert.deepEqual(asked.splice(0), items.slice(0, position + 1));
  }
  // Nothing is remembered: once the question stops pending, the same handlers list the item.
  resolved = true;
  assert.deepEqual(handlers.visible([...others, "pending"], viewer, feed), ["shown", "also-shown", "pending"]);
});

// --- every other refusal hides the item ---

test("each denial reason hides its own item and no other", () => {
  const elsewhere = (change: object): Partial<Evidence> => ({ context: { ...context, ...change } });
  // A full Record, so a new reason fails typecheck here.
  const cases: Record<DenialReason, Partial<Evidence>> = {
    "matrix-unapproved": { matrix: { ...permitted.matrix } },
    "context-invalid": elsewhere({ country: "" }),
    "non-synthetic-context": elsewhere({ deployment: "production" }),
    "clock-unavailable": { now: -1n },
    "matrix-not-effective": { now: 99n },
    "matrix-expired": { now: 200n },
    "unknown-service": { matrix: matrixFixture("listing-admit")("listing-admit", {})!.matrix },
    "unknown-country": elsewhere({ country: "synthetic-elsewhere" }),
    "unknown-age": elsewhere({ ageTier: "synthetic-elsewhere" }),
    "unknown-verification": elsewhere({ verificationLevel: "synthetic-elsewhere" }),
    "scope-unlisted": elsewhere({ ageTier: "synthetic-tier-b" }),
    "row-refused": elsewhere({ verificationLevel: "synthetic-full" }),
    "review-required": elsewhere({ country: "synthetic-away" }),
  };
  const evidence = new Map<string, Evidence>();
  for (const [reason, change] of Object.entries(cases)) {
    const answer = { ...permitted, ...change };
    evidence.set(reason, answer);
    // The case is refused for the reason it is named after, and not for some other fault.
    assert.throws(() => requireHook("publication", {}, () => answer), exactly(reason));
  }
  const handlers = publicationHooks((_hook, scope) => evidence.get(itemOf(scope)) ?? permitted);
  for (const reason of evidence.keys()) {
    assert.deepEqual(handlers.visible([reason], viewer, feed), [], reason);
    assert.deepEqual(handlers.visible(["before", reason, "after"], viewer, feed), ["before", "after"], reason);
  }
  assert.deepEqual(handlers.visible(["before", ...evidence.keys(), "after"], viewer, feed), ["before", "after"]);
  // No host at all is the same refusal for every item.
  assert.deepEqual(publicationHooks().visible(["before", "after"], viewer, feed), []);
});

test("an error that only resembles a pending decision hides the item and admits nothing", () => {
  const message = "Owner decision and independent review required for Q05";
  const thrown = [Object.assign(new Error(message), { name: "OwnerDecisionPending" }), new CompliancePendingError("publication"),
    { name: "OwnerDecisionPending", message }, Object.create(null), message, "", 0, false, null, undefined, Symbol(message)];
  for (const value of thrown) for (const field of evidenceFields) {
    const broken = breaking(field, value);
    // The value really arrives unchanged, so the listing itself has to judge it.
    assert.throws(() => requireHook("publication", {}, () => broken), error => error === value);
    const handlers = publicationHooks((_hook, scope) => itemOf(scope) === "broken" ? broken : permitted);
    assert.deepEqual(handlers.visible(["before", "broken", "after"], viewer, feed), ["before", "after"]);
  }
});

// --- promotional reuse ---

test("a permitted reuse returns the community status and never anything more", () => {
  const handlers = publicationHooks(() => permitted), status = promotionalReuseStatus();
  assert.deepEqual(status, unavailable);
  for (const scope of [copyScope, Object.freeze({ ...copyScope }), { revision: "", audience: "", channel: "" }])
    assert.deepEqual(handlers.reuse(scope), status);
  // An edited answer stays with the caller who edited it.
  const edited = Object.assign(handlers.reuse(copyScope), { state: "available" });
  assert.equal(edited.state, "available");
  assert.deepEqual([handlers.reuse(copyScope), promotionalReuseStatus()], [status, status]);
});

test("a refused reuse throws its reason although the community status can be read", () => {
  const refused: [MatrixSource | undefined, string][] = [[undefined, "matrix-unapproved"], [() => undefined, "matrix-unapproved"],
    [matrixFixture("publication", "community-post", "listing-admit", "listing-remove"), "unknown-service"],
    [() => ({ ...permitted, now: 200n }), "matrix-expired"],
    [() => { throw new Error("synthetic host outage"); }, "eligibility-unavailable"]];
  for (const [source, reason] of refused) {
    assert.throws(() => publicationHooks(source).reuse(copyScope), exactly(reason));
    assert.deepEqual(promotionalReuseStatus(), unavailable);
  }
});

test("no profile makes reuse available or lists a blank audience, and the owner fence is never hidden", async () => {
  const [compliance, community] = ["@bark/compliance", "@bark/community"].map(name => JSON.stringify(import.meta.resolve(name)));
  const publication = JSON.stringify(new URL("../src/publication.js", import.meta.url).href);
  // The host grants everything asked here, so a missing fence would show as an open answer.
  const body = `
    const { loadEligibilityMatrix } = await import(${compliance});
    const { promotionalReuseStatus } = await import(${community});
    const { publicationHooks } = await import(${publication});
    const matrix = loadEligibilityMatrix(${JSON.stringify(policy)});
    const seen = { asked: 0 };
    const handlers = publicationHooks(() => {
      seen.asked++;
      return { synthetic: true, profile: "test", matrix, context: ${JSON.stringify(context)}, now: 101n };
    });
    const calls = { visible: () => handlers.visible(["item"], "synthetic-viewer", "synthetic-feed"),
      blank: () => handlers.visible(["item"], "\\u200b", "synthetic-feed"),
      reuse: () => handlers.reuse(${JSON.stringify(copyScope)}), status: () => promotionalReuseStatus() };
    for (const [name, call] of Object.entries(calls))
      try { seen[name] = call(); } catch (error) { seen[name] = error.constructor.name; }
    console.log(JSON.stringify(seen));`;
  const child = (environment: Record<string, string>) => new Promise<unknown>((resolve, reject) => {
    execFile(process.execPath, ["--input-type=module", "-e", body], { env: environment, encoding: "utf8" }, (error, stdout) => {
      if (error) reject(error);
      else resolve(JSON.parse(stdout));
    });
  });
  const pending = "OwnerDecisionPending";
  const fenced = { asked: 0, visible: pending, blank: [], reuse: pending, status: "CompliancePendingError" };
  assert.deepEqual(await Promise.all([
    child({ BARK_FRONTIER_PROFILE: "test" }),
    child({ BARK_FRONTIER_PROFILE: "test", BARK_FRONTIER_F14: "test" }),
    child({ BARK_FRONTIER_PROFILE: "localnet" }),
    child({ BARK_FRONTIER_PROFILE: "devnet" }),
  ]), [{ asked: 2, visible: ["item"], blank: [], reuse: unavailable, status: unavailable },
    { ...fenced, status: unavailable }, fenced, fenced]);
});
