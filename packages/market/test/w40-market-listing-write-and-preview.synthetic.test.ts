/** Listing checks after a write, and raw value checks in the route preview.
 * All records, venues and addresses here are synthetic. Nothing is sent anywhere. */
import assert from "node:assert/strict";
import test from "node:test";
import { inspect } from "node:util";
import { InMemoryRepository, type Repository, type VersionedRecord } from "@bark/project";
import { discover } from "@bark/projection";
import {
  ListingService, ListingWorkflow, MarketSearchStore, MarketService, RouteQuoteService, type ListingRecord, type ListingRequest,
  type ListingWorkflowOptions, type RouteQuotePreview, type SearchIndexSnapshot, type VenueQuoteObservation,
} from "../src/index.js";
import { synthetic as preview, tools } from "./fixtures/domain.synthetic.js";
import { at as serviceTime, fixture as marketFixture } from "./fixtures/service.synthetic.js";

// ---- Listing workflow ----

type Row = VersionedRecord<ListingRequest>;
const at = (second: number) => `2026-12-05T00:00:${String(second).padStart(2, "0")}.000Z`;
const project = (n: number) => `project-${n}`;
const id = (n: number) => `request-${n}`;
const asset = (n: number) => ({ chain: "solana-localnet", address: `mint-${n}` });
const evidence = { id: "origin-alpha", source: "synthetic-origin", observedAt: at(0) };
const unavailable = (action: () => unknown, name: string) =>
  assert.throws(action, { name: "ListingWorkflowError", code: "unavailable" }, name);

const host: ListingWorkflowOptions = {
  synthetic: true,
  assetOf: projectId => ({ asset: asset(Number(projectId.split("-")[1])), origin: { status: "observed", value: "bark-launched", evidence } }),
  independentReviewer: (_id, principal) => principal === "independent",
  materialErrorCorrector: (_id, principal) => principal === "corrector",
  legacyListing: () => null,
};

/** A host port over `inner` that notes whose history is read. `changes` replaces members. */
function port<T extends { readonly id: string }>(inner: InMemoryRepository<T>, changes: Partial<Repository<T>> = {}) {
  const reads: string[] = [];
  const repository: Repository<T> = {
    append: (value, version) => inner.append(value, version),
    get: recordId => inner.get(recordId),
    history: recordId => { reads.push(recordId); return inner.history(recordId); },
    all: () => inner.all(),
    stored: recordId => inner.stored(recordId),
    get revision() { return inner.revision; },
  };
  Object.defineProperties(repository, Object.getOwnPropertyDescriptors(changes));
  /** The ids read since the last call, each once. */
  const taken = () => [...new Set(reads.splice(0))].sort();
  return { repository, taken };
}

function submit(workflow: ListingWorkflow, n: number): ListingRequest {
  return workflow.submit({ id: id(n), projectId: project(n), asset: asset(n), evidenceRefs: [`evidence-${n}`] }, "requester", at(1));
}
function admit(workflow: ListingWorkflow, n: number): void {
  submit(workflow, n);
  workflow.startReview(id(n), "reviewer", at(2));
  workflow.decide(id(n), "decider", at(3));
}
const remove = (workflow: ListingWorkflow, n: number) => workflow.remove(id(n), "listing-policy", "remover", at(4));
const visible = (workflow: ListingWorkflow, n: number) => workflow.lookup(project(n), asset(n)).visible;
function listings(count: number): InMemoryRepository<ListingRequest> {
  const inner = new InMemoryRepository<ListingRequest>(() => at(0));
  const workflow = new ListingWorkflow(inner, host);
  for (let n = 0; n < count; n++) admit(workflow, n);
  return inner;
}
const ids = (count: number) => Array.from({ length: count }, (_, n) => id(n));
/** The reference: a workflow that can keep nothing, so it checks every revision. */
const reference = (inner: InMemoryRepository<ListingRequest>) =>
  new ListingWorkflow(port(inner, { stored: undefined, get revision() { return undefined; } }).repository, host);

test("after a write only the changed listing has its revisions checked", () => {
  const inner = listings(6), { repository, taken } = port(inner);
  const workflow = new ListingWorkflow(repository, host), other = new ListingWorkflow(inner, host);
  assert.equal(visible(workflow, 0), true);
  assert.deepEqual(taken(), ids(6), "the first read checks every listing");

  const removed = remove(workflow, 2);
  assert.deepEqual([removed.state, removed.synthetic], ["removed", true]);
  assert.deepEqual(taken(), [id(2)], "its own write");
  assert.equal(visible(workflow, 2), false);
  assert.equal(visible(workflow, 3), true);
  assert.deepEqual(taken(), [], "a lookup after the write checks nothing again");

  remove(other, 4);
  assert.equal(visible(workflow, 4), false);
  assert.deepEqual(taken(), [id(4)], "a write by another workflow");
  admit(other, 6);
  remove(other, 0);
  assert.deepEqual([visible(workflow, 6), visible(workflow, 0), visible(workflow, 5)], [true, false, true]);
  assert.deepEqual(taken(), [id(0), id(6)], "several writes at once, one of them a new listing");
  submit(workflow, 7);
  assert.deepEqual(taken(), [id(7)], "a new listing of its own");
  assert.deepEqual(workflow.list(), reference(inner).list());
});

test("a stored object that proves nothing makes the next read check every listing", () => {
  const frozen = <T>(value: T): T => {
    if (typeof value === "object" && value !== null) Object.values(Object.freeze(value)).forEach(frozen);
    return value;
  };
  type Stored = (inner: InMemoryRepository<ListingRequest>, recordId: string, before: Row) => Row | undefined;
  const answers: Readonly<Record<string, Stored>> = {
    "nothing": () => undefined,
    "null": () => null as unknown as undefined,
    "an error": () => { throw new Error("synthetic read failure"); },
    "another listing": inner => inner.stored(id(0)),
    "a copy that can still change": (inner, recordId) => inner.get(recordId),
    "a copy that can change in depth": (inner, recordId) => Object.freeze(inner.get(recordId)),
    "a revision that is no longer the latest": (_inner, _recordId, before) => before,
    "a frozen object with an accessor": (inner, recordId) => {
      const { value, ...rest } = inner.get(recordId)!;
      return Object.freeze(Object.defineProperty(rest, "value", { enumerable: true, get: () => frozen(value) })) as Row;
    },
  };
  for (const [name, answer] of Object.entries(answers)) {
    const inner = listings(4), before = inner.stored(id(1))!;
    let broken = false;
    const { repository, taken } = port(inner, {
      stored: recordId => broken && recordId === id(1) ? answer(inner, recordId, before) : inner.stored(recordId),
    });
    const workflow = new ListingWorkflow(repository, host), other = new ListingWorkflow(inner, host);
    assert.equal(visible(workflow, 1), true, name);
    taken();
    broken = true;
    remove(other, 1);
    assert.equal(visible(workflow, 1), false, name);
    assert.deepEqual(taken(), ids(4), `${name}: every listing is checked`);
    remove(workflow, 2);
    assert.deepEqual(taken(), ids(4), `${name}: also after its own write`);
    assert.deepEqual(workflow.list(), reference(inner).list(), name);
    // Once the object can be trusted again, one full pass is behind it.
    broken = false;
    remove(workflow, 3);
    assert.ok(taken().includes(id(3)), name);
    remove(other, 0);
    assert.equal(visible(workflow, 0), false, name);
    assert.deepEqual(taken(), [id(0)], name);
  }
});

test("an unusable or lower revision makes the next read check all listings again", () => {
  const revisions: readonly unknown[] = [undefined, null, Number.NaN, Number.POSITIVE_INFINITY, 1.5, "99", 99n, 2 ** 53, 11, 0, -1];
  for (const revision of revisions) {
    const inner = listings(4), name = inspect(revision);
    let reported: unknown = inner.revision;
    assert.equal(reported, 12);
    const { repository, taken } = port(inner, { get revision() { return reported as number; } });
    const workflow = new ListingWorkflow(repository, host);
    assert.equal(visible(workflow, 1), true, name);
    taken();
    remove(new ListingWorkflow(inner, host), 1);
    reported = revision;
    assert.equal(visible(workflow, 1), false, name);
    assert.deepEqual(taken(), ids(4), name);
  }
});

test("corruption that arrives with a write is still detected", () => {
  type Live = { on: boolean };
  type Setup = (inner: InMemoryRepository<ListingRequest>, live: Live) => Partial<Repository<ListingRequest>>;
  const edit = (row: Row, value: Partial<ListingRequest>): Row => ({ ...row, value: { ...row.value, ...value } });
  // Listing 1 is the one that is written. Listing 2 is not touched.
  const setups: Readonly<Record<string, Setup>> = {
    "history of the changed listing lost a revision": (inner, live) => ({
      history: recordId => inner.history(recordId).filter((_, i) => !(live.on && recordId === id(1) && i === 1)) }),
    "history of the changed listing was rewritten": (inner, live) => ({
      history: recordId => inner.history(recordId).map((row, i) => live.on && recordId === id(1) && i === 1 ? edit(row, { requesterId: "someone" }) : row) }),
    "history of the changed listing belongs to another": (inner, live) => ({
      history: recordId => inner.history(live.on && recordId === id(1) ? id(2) : recordId) }),
    "a direct read of the changed listing disagrees": (inner, live) => ({
      get: recordId => live.on && recordId === id(1) ? inner.history(recordId)[0] : inner.get(recordId) }),
    "the latest row of an unchanged listing differs": (inner, live) => ({
      all: () => inner.all().map(row => live.on && row.id === id(2) ? edit(row, { state: "submitted" }) : row) }),
    "an unchanged listing is reported twice": (inner, live) => ({
      all: () => live.on ? [...inner.all(), inner.get(id(2))!] : inner.all() }),
  };
  for (const [name, setup] of Object.entries(setups)) {
    for (const own of [true, false]) {
      const inner = listings(4), live: Live = { on: false };
      const { repository } = port(inner, setup(inner, live));
      const workflow = new ListingWorkflow(repository, host);
      assert.equal(visible(workflow, 1), true, name);
      // Armed by the write, so the checks before it still pass.
      const append = repository.append;
      repository.append = (value, version) => { const row = append(value, version); live.on = true; return row; };
      if (own) unavailable(() => remove(workflow, 1), name);
      else { remove(new ListingWorkflow(inner, host), 1); live.on = true; }
      unavailable(() => workflow.lookup(project(0), asset(0)), name);
      unavailable(() => workflow.list(), name);
      live.on = false;
      // A failed write stays closed until reopening. A failed read recovers with its data.
      if (own) unavailable(() => workflow.list(), name);
      else assert.equal(visible(workflow, 1), false, name);
      assert.equal(visible(new ListingWorkflow(repository, host), 2), true, name);
    }
  }
});

test("records that break a listing rule are refused beside checked listings", () => {
  const admitted = listings(1).get(id(0))!.value;
  const fresh: ListingRequest = { ...admitted, id: id(7), projectId: project(7), asset: asset(7), state: "submitted", review: null, decision: null };
  const cases: readonly (readonly [string, ListingRequest, number])[] = [
    ["a forbidden transition", { ...admitted, state: "submitted" }, 3],
    ["a changed immutable field", { ...admitted, requesterId: "someone-else" }, 3],
    ["a first revision that starts admitted", { ...admitted, id: id(7), projectId: project(7), asset: asset(7) }, 0],
    ["a second request for one project", { ...fresh, projectId: project(1) }, 0],
    ["a second request for one asset", { ...fresh, asset: asset(1) }, 0],
    ["a record without its synthetic label", { ...fresh, synthetic: false } as unknown as ListingRequest, 0],
  ];
  for (const [name, record, version] of cases) {
    const inner = listings(3), { repository, taken } = port(inner);
    const workflow = new ListingWorkflow(repository, host);
    assert.equal(visible(workflow, 1), true, name);
    inner.append(record, version);
    for (let i = 0; i < 2; i++) unavailable(() => workflow.lookup(project(1), asset(1)), name);
    unavailable(() => remove(workflow, 1), name);
    // Nothing carries over from a failed pass.
    taken();
    unavailable(() => workflow.list(), name);
    assert.ok(taken().includes(id(0)), name);
  }
  const inner = listings(3), { repository, taken } = port(inner), workflow = new ListingWorkflow(repository, host);
  assert.equal(visible(workflow, 1), true);
  taken();
  inner.append(fresh, 0);
  assert.equal(workflow.get(id(7))?.state, "submitted", "the same record is accepted when nothing conflicts");
  assert.deepEqual(taken(), [id(7)]);
});

test("seeded: answers after mixed writes equal a full check and read only changed listings", () => {
  let state = 400_214;
  const pick = (below: number) => { state = (Math.imul(state, 1_103_515_245) + 12_345) >>> 0; return (state >>> 8) % below; };
  const count = 6, inner = new InMemoryRepository<ListingRequest>(() => at(0));
  const { repository, taken } = port(inner);
  const workflow = new ListingWorkflow(repository, host), other = new ListingWorkflow(inner, host);
  workflow.list();
  const next: Readonly<Record<string, (by: ListingWorkflow, n: number, second: number) => unknown>> = {
    none: (by, n) => submit(by, n),
    submitted: (by, n, second) => by.startReview(id(n), "reviewer", at(second)),
    "in-review": (by, n, second) => by.decide(id(n), "decider", at(second)),
    admitted: (by, n, second) => by.remove(id(n), "administrative", "remover", at(second)),
    appealed: (by, n, second) => by.decideAppeal(id(n), "upheld", "independent", at(second)),
  };
  const reached = new Set<string>();
  for (let step = 1; step <= 50; step++) {
    const changed = new Set<string>();
    // One write of its own, or up to three from outside, before each read.
    const own = pick(2) === 0;
    for (let i = own ? 0 : pick(3); i >= 0; i--) {
      const n = pick(count), current = inner.get(id(n))?.value, by = own ? workflow : other;
      if (current?.state === "removed") {
        if (current.appeal !== null) continue;
        by.appeal(id(n), { evidenceRefs: [`appeal-${n}`] }, "requester", at(step));
      } else next[current?.state ?? "none"]!(by, n, step);
      changed.add(id(n)); reached.add(inner.get(id(n))!.value.state);
    }
    const full = reference(inner), name = `step ${step}`;
    assert.deepEqual(workflow.list(), full.list(), name);
    for (let n = 0; n <= count; n++) {
      assert.deepEqual(workflow.lookup(project(n), asset(n)), full.lookup(project(n), asset(n)), name);
      assert.deepEqual(workflow.publicNotice(project(n)), full.publicNotice(project(n)), name);
    }
    assert.deepEqual(taken(), [...changed].sort(), name);
  }
  assert.deepEqual([...reached].sort(), ["admitted", "appealed", "in-review", "removed", "submitted"]);
});

test("the same address on another chain is not the listed asset", () => {
  const inner = listings(2), workflow = new ListingWorkflow(inner, host);
  assert.equal(visible(workflow, 0), true);
  const elsewhere = { chain: "solana-devnet", address: asset(0).address };
  assert.deepEqual(workflow.lookup(project(0), elsewhere), { managed: true, listing: null, visible: false });
  assert.deepEqual(workflow.lookup(project(9), elsewhere), { managed: false, listing: null, visible: false });
});

// ---- Market service with a search store ----

function market(changes: (inner: InMemoryRepository<ListingRecord>) => Partial<Repository<ListingRecord>> = () => ({})) {
  const { projection, inputs } = marketFixture();
  const inner = new InMemoryRepository<ListingRecord>(() => serviceTime);
  const { repository, taken } = port(inner, changes(inner));
  const searchStore = new MarketSearchStore(new InMemoryRepository<SearchIndexSnapshot>(() => serviceTime), "synthetic-listing-writes");
  const service = new MarketService({ projection, discover, commitment: "confirmed", tools, inputs, searchStore,
    listings: new ListingService(repository) });
  const found = () => service.search("").results.map(row => row.id).sort();
  const saved = () => searchStore.get()!.search("").results.map(row => row.id).sort();
  return { inner, service, taken, found, saved };
}

test("a market review or delisting fully reads only the changed listing", () => {
  const { service, taken, found, saved } = market();
  for (const name of ["alpha", "beta", "gamma", "delta"]) service.review(name, "synthetic-admin", serviceTime);
  assert.deepEqual([found(), saved()], [["alpha", "delta"], ["alpha", "delta"]]);
  taken();
  service.review("gamma", "synthetic-admin", serviceTime);
  assert.deepEqual(taken(), ["gamma"]);
  service.delist("delta", "administrative", "synthetic-admin", serviceTime);
  assert.deepEqual(taken(), ["delta"]);
  assert.deepEqual([found(), saved()], [["alpha"], ["alpha"]]);
});

test("a market write still refuses a broken listing and never shows one delisted elsewhere", () => {
  const broken = market();
  for (const name of ["alpha", "delta"]) broken.service.review(name, "synthetic-admin", serviceTime);
  const { value, version } = broken.inner.get("delta")!;
  broken.inner.append({ ...value, delistReason: "administrative" }, version);
  assert.throws(() => broken.service.review("alpha", "synthetic-admin", serviceTime), /Invalid listing admission history/);
  assert.throws(() => broken.service.search(""), /snapshot unavailable/);

  // Without stored objects each write reads every listing in full.
  const plain = market(() => ({ stored: undefined }));
  for (const name of ["alpha", "delta"]) plain.service.review(name, "synthetic-admin", serviceTime);
  plain.taken();
  plain.service.review("alpha", "synthetic-admin", serviceTime);
  assert.deepEqual(plain.taken(), ["alpha", "delta"]);

  // This port breaks its promise: it keeps the object from before the delisting.
  let before: VersionedRecord<ListingRecord> | undefined;
  const stale = market(inner => ({ stored: name => name === "delta" && before ? before : inner.stored(name) }));
  for (const name of ["alpha", "delta"]) stale.service.review(name, "synthetic-admin", serviceTime);
  before = stale.inner.stored("delta");
  new ListingService(stale.inner).delist("delta", "listing-policy", "synthetic-admin", serviceTime);
  stale.service.review("alpha", "synthetic-admin", serviceTime);
  assert.deepEqual(stale.found(), ["alpha"]);
});

test("a market write succeeds when a stored object cannot be read, and checks that listing in full", () => {
  type Stored = VersionedRecord<ListingRecord> | undefined;
  const failure = (): never => { throw new Error("synthetic read failure"); };
  const answers: Readonly<Record<string, () => Stored>> = {
    "an error": failure,
    "null": () => null as unknown as Stored,
    "an object that fails when read": () => Object.freeze(Object.defineProperty({}, "value", { enumerable: true, get: failure })) as Stored,
  };
  for (const [answer, unusable] of Object.entries(answers)) for (const target of ["alpha", "delta"]) for (const times of [1, Infinity]) {
    const name = `${answer}, ${target}, ${times}`;
    let left = 0;
    const { inner, service, taken, found, saved } = market(kept => ({
      stored: id => id === target && left > 0 ? (left--, unusable()) : kept.stored(id) }));
    /** One write of delta while the object of `target` is unusable. */
    const during = <T>(write: () => T): T => {
      taken();
      left = times;
      const result = write();
      assert.equal(left, times - 1, `${name}: the write asked for it`);
      assert.deepEqual(taken(), target === "delta" ? ["delta"] : ["alpha", "delta"], name);
      return result;
    };
    const latest = () => { const row = inner.get("delta")!; return [row.version, row.value.status]; };
    for (const id of ["alpha", "beta"]) service.review(id, "synthetic-admin", serviceTime);

    const reviewed = during(() => service.review("delta", "synthetic-admin", serviceTime));
    assert.deepEqual([reviewed?.state, reviewed?.record.status, latest()], ["observed", "listed", [1, "listed"]], name);
    assert.deepEqual([found(), saved()], [["alpha", "delta"], ["alpha", "delta"]], name);

    const delisted = during(() => service.delist("delta", "administrative", "synthetic-admin", serviceTime));
    assert.deepEqual([delisted?.state, delisted?.record.status, latest()], ["observed", "delisted", [2, "delisted"]], name);
    assert.deepEqual([found(), saved()], [["alpha"], ["alpha"]], name);

    // The full check is a real one: a broken history is still refused.
    const { value, version } = inner.get(target)!;
    inner.append({ ...value, delistReason: "owner-request" }, version);
    left = times;
    assert.throws(() => service.review("beta", "synthetic-admin", serviceTime), /Invalid listing (admission )?history/, name);
  }
});

// ---- Route preview ----

const asked = preview.request;
const step = {
  ammKey: "SyntheticPool", label: "Synthetic Venue", inputMint: asked.inputMint, outputMint: asked.outputMint,
  inAmount: asked.amount, outAmount: 5n, percent: 100, updateContextSlot: null,
};
/** One valid value for each venue field, by the group it is reported in. */
const VALID = {
  quote: { inAmount: asked.amount, outAmount: 5n, otherAmountThreshold: 4n, slippageBps: 50, priceImpactPct: -0.01,
    swapUsdValue: 1.5, contextSlot: 7, timeTaken: 0.2, routePlan: [step] },
  fees: { feeBps: 0, feeMint: "SyntheticFeeMint", signatureFeeLamports: 0n, prioritizationFeeLamports: 1n, rentFeeLamports: 2n },
  expiry: { expiresAt: preview.context.observedAt, lastValidBlockHeight: 9n },
} as const;
type Group = keyof typeof VALID;
const FIELDS = (Object.keys(VALID) as Group[]).flatMap(group => Object.keys(VALID[group]).map(name => [group, name] as const));

const observation = (value: object = {}): VenueQuoteObservation => ({
  state: "observed", context: preview.context, value: { request: { ...asked }, ...structuredClone(VALID), ...value },
}) as VenueQuoteObservation;
const withField = (group: Group, name: string, value: unknown) => observation({ [group]: { ...VALID[group], [name]: value } });
const previewOf = (report: VenueQuoteObservation): Promise<RouteQuotePreview> =>
  new RouteQuoteService({ quote: async () => report }, tools).preview(asked);
const entries = (result: RouteQuotePreview) => (["quote", "fees", "expiry"] as const).flatMap(group =>
  Object.entries(result[group]).map(([name, { state, value }]) => ({ field: `${group}.${name}`, state, value: value as unknown })));

function assertWithdrawn(result: RouteQuotePreview, name: string): void {
  assert.equal(result.state, "unavailable", name);
  assert.deepEqual(result.request, asked, name);
  for (const { field, state, value } of entries(result)) assert.deepEqual([state, value], ["unavailable", null], `${name}: ${field}`);
}
/** Only `field` is missing. Every other field still shows the reported value. */
function assertOnlyMissing(result: RouteQuotePreview, field: string | null, name: string): void {
  assert.equal(result.state, "observed", name);
  for (const entry of entries(result)) {
    const [group, key] = entry.field.split(".") as [Group, string];
    assert.deepEqual([entry.state, entry.value], entry.field === field ? ["unavailable", null]
      : ["observed", (VALID[group] as Record<string, unknown>)[key]], `${name}: ${entry.field}`);
  }
}
const MARKS: Readonly<Record<string, string>> = {
  "null": "\u0000", "C1 control": "\u009b", "next line": "\u0085", "line separator": "\u2028", "paragraph separator": "\u2029",
  "Arabic letter mark": "\u061c", "right-to-left override": "\u202e", "pop isolate": "\u2069",
  "zero-width space": "\u200b", "soft hyphen": "\u00ad", "blank Braille cell": "\u2800",
};

test("a hidden character in any venue field withdraws the whole preview", async () => {
  assert.equal(FIELDS.length, 16);
  assertOnlyMissing(await previewOf(observation()), null, "control");
  for (const [group, name] of FIELDS) {
    for (const [mark, character] of Object.entries(MARKS)) {
      for (const text of [`${character}25`, `2${character}5`, `25${character}`]) {
        // The mark counts as text itself, inside a list and inside a record.
        for (const value of [text, [text], { amount: text }])
          assertWithdrawn(await previewOf(withField(group, name, value)), `${group}.${name} ${mark} ${inspect(value)}`);
      }
    }
  }
});

test("a listed word in a field that is not wording withdraws it like any other wrong text", async () => {
  for (const [group, name] of FIELDS) {
    if (name === "feeMint") continue;
    for (const value of ["Safe 25", "twenty-five", ["Safe 25"]])
      assertWithdrawn(await previewOf(withField(group, name, value)), `${group}.${name} ${inspect(value)}`);
  }
  // A well-formed address that evidence policy omits is still only one missing field.
  assertOnlyMissing(await previewOf(withField("fees", "feeMint", "SafeMint")), "fees.feeMint", "listed word in a fee mint");
});

test("a field without any value stays the only unavailable one", async () => {
  const empty: readonly unknown[] = ["", " \t", "\u2028", Number.NaN, Number.POSITIVE_INFINITY, new Date(0), () => 1, Symbol("synthetic")];
  for (const [group, name] of FIELDS) {
    // The asked amount and the plan have stricter rules of their own.
    if (name === "inAmount" || name === "routePlan") continue;
    for (const value of empty) {
      const label = `${group}.${name} ${inspect(value)}`;
      if (name !== "outAmount" && name !== "otherAmountThreshold") {
        assertOnlyMissing(await previewOf(withField(group, name, value)), `${group}.${name}`, label);
        continue;
      }
      // These two are also compared with each other, so each is reported alone here.
      const { state, quote, fees } = await previewOf(observation({ quote: { [name]: value } }));
      assert.deepEqual([state, quote[name].state, quote[name].value, fees.feeBps.value], ["observed", "unavailable", null, 0], label);
    }
  }
});

test("a venue label keeps joined emoji but a disruptive mark withdraws the preview", async () => {
  const labelled = (label: string) => previewOf(withField("quote", "routePlan", [step, { ...step, label }]));
  for (const label of ["Synthetic \u{1f469}\u200d\u{1f33e}", "Synthetic \u2764\ufe0f", "\u0645\u06cc\u200c\u062e\u0648\u0627\u0647\u0645"]) {
    const result = await labelled(label);
    assert.equal(result.state, "observed", label);
    assert.equal(result.quote.routePlan.value?.[1]?.label, label);
  }
  // Refused wording omits the plan alone, with or without a mark that draws nothing.
  for (const label of ["Safe Venue", "Sa\u200bfe Venue"]) assertOnlyMissing(await labelled(label), "quote.routePlan", label);

  // Label screen and evidence screen must refuse the same characters.
  const candidates: string[] = [];
  for (let point = 0; point <= 0x10ffff; point++) {
    const character = String.fromCodePoint(point);
    if (/[\p{Cc}\p{Cf}\p{Z}\p{Default_Ignorable_Code_Point}\p{Bidi_Control}]/u.test(character)) candidates.push(character);
  }
  let refused = 0;
  for (const character of candidates) {
    const label = `Synthetic${character}Venue`, name = `U+${character.codePointAt(0)!.toString(16)}`;
    const admitted = tools.evidence("fact", "synthetic.label", { state: "observed", value: label }).state === "observed";
    const result = await new RouteQuoteService({ quote: async () => ({ state: "observed", context: preview.context,
      value: { request: { ...asked }, quote: { outAmount: 5n, routePlan: [{ ...step, label }] } } }) }, tools).preview(asked);
    assert.deepEqual([result.state, result.quote.outAmount.value, result.quote.routePlan.value?.[0]?.label],
      admitted ? ["observed", 5n, label] : ["unavailable", null, undefined], name);
    if (!admitted) refused++;
  }
  assert.ok(refused >= 65 + 2 + 12, "controls, separators and bidirectional marks");
  assert.ok(candidates.length > refused);
});

test("a report for another amount is refused with or without its own input amount", async () => {
  const others: readonly unknown[] = [asked.amount - 1n, asked.amount + 1n, 0n, -asked.amount, 1n, 2n ** 64n - 1n,
    Number(asked.amount), String(asked.amount), null, undefined];
  const { inAmount: _omitted, ...withoutAmount } = VALID.quote;
  const quotes: readonly { readonly outAmount: bigint; readonly inAmount?: bigint | null | undefined }[] =
    [withoutAmount, { ...withoutAmount, inAmount: null }, { ...withoutAmount, inAmount: undefined }, VALID.quote];
  for (const quote of quotes) {
    for (const amount of others)
      assertWithdrawn(await previewOf(observation({ request: { ...asked, amount }, quote })), `echoed ${inspect(amount)}`);
    const exact = await previewOf(observation({ quote }));
    assert.equal(exact.state, "observed");
    assert.equal(exact.quote.outAmount.value, 5n);
    // An input amount that the venue leaves out stays unknown. The asked amount never fills it in.
    assert.deepEqual([exact.quote.inAmount.state, exact.quote.inAmount.value],
      quote.inAmount == null ? ["unknown", null] : ["observed", asked.amount]);
  }
  for (const inAmount of [...others.filter(amount => amount != null), Number.NaN, "", " "])
    assertWithdrawn(await previewOf(withField("quote", "inAmount", inAmount)), `own amount ${inspect(inAmount)}`);
  for (const amount of [1n, 2n ** 53n + 1n, 2n ** 64n - 1n]) {
    const service = new RouteQuoteService({ quote: async request => ({ state: "observed", context: preview.context,
      value: { request, quote: { inAmount: amount } } }) }, tools);
    assert.equal((await service.preview({ ...asked, amount })).quote.inAmount.value, amount, "exact match");
  }
});

test("an input amount that changes between reads is never shown", async () => {
  for (const first of [null, undefined, asked.amount]) {
    let reads = 0;
    const quote = Object.defineProperty({ outAmount: 5n }, "inAmount", {
      enumerable: true, get: () => reads++ < (first === asked.amount ? 2 : 1) ? first : asked.amount - 1n,
    });
    assertWithdrawn(await previewOf({ ...observation(), value: { request: { ...asked }, quote } } as VenueQuoteObservation), inspect(first));
    assert.ok(reads > 1, "the amount was read again");
  }
});

test("a refused or partial preview leaves the venue report untouched", async () => {
  const freeze = <T>(value: T): T => {
    if (typeof value === "object" && value !== null) Object.values(Object.freeze(value)).forEach(freeze);
    return value;
  };
  for (const report of [observation(), withField("fees", "feeBps", "2\u202e5"), withField("fees", "feeBps", Number.NaN),
    withField("quote", "routePlan", [{ ...step, label: "a\u0085b" }]), observation({ request: { ...asked, amount: 1n } })]) {
    const before = structuredClone(report);
    const first = await previewOf(freeze(report));
    assert.deepEqual(await previewOf(report), first);
    assert.deepEqual(report, before);
  }
});
