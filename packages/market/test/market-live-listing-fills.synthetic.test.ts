/** Live sell listings, end to end, with the real MarketService and SellListingService on a synthetic network.
 * Every address, signature and listing here is made up. Nothing is signed or sent. */
import assert from "node:assert/strict";
import test from "node:test";
import fc from "fast-check";
import { CompliancePendingError } from "@bark/compliance";
import { InMemoryRepository } from "@bark/project";
import { discover, FixtureReplaySource, projectEvents } from "@bark/projection";
import { PublicKey } from "@bark/solana";
import {
  ListingService, MarketService, MAX_HELD_LISTING_EVENTS, MAX_SELL_LISTINGS, SellListingService,
  type AvailableSellListing, type ListingRecord, type MarketProjectInputs, type SellerListing, type SellListing, type SellListingEvent,
  type SellListingNetwork, type SellListingNotice, type SellListingOptions, type SellListingSnapshot, type SellListingTerms,
} from "../src/index.js";
import { at, event as marketEvent, originReference, registry, tools } from "./fixtures/service.synthetic.js";

const NOW = 1_800_000_000;
const DAY = 86_400;
const LIMIT = 60;
const address = (fill: number): string => new PublicKey(new Uint8Array(32).fill(fill)).toBase58();
const ALICE = address(11), MALLORY = address(12);
const ALPHA = address(21), DELTA = address(22);
const SOL = address(31);

/** A signature-shaped text for each number. */
const signature = (n: number): string => String(n).replaceAll("0", "A").padStart(64, "z");
const fixed = (quantityUnits: bigint, priceUnits: bigint): SellListingTerms => ({ kind: "fixed-price", quantityUnits, priceUnits });
const lots = (quantityUnits: bigint, lotUnits: bigint, lotPriceUnits: bigint): SellListingTerms =>
  ({ kind: "partial-sale", quantityUnits, lotUnits, lotPriceUnits });
const listed = (changes: Partial<SellListing> = {}): SellListing => ({
  id: "listing-1", seller: ALICE, projectId: "alpha", tokenMint: ALPHA, quoteMint: SOL, terms: lots(100n, 10n, 7n), soldUnits: 0n,
  removed: false, expiresAt: NOW + DAY, barkFeeBps: 0, ...changes,
});

type Change = Partial<Record<"network" | "listingId" | "seller" | "signature" | "index" | "slot" | "commitment", unknown>>;
/** A confirmed event of slot `slot`. Its signature belongs to that slot unless `changes` names another. */
const change = (slot: number, body: object, changes: Change = {}): SellListingEvent => ({
  network: "devnet", listingId: "listing-1", seller: ALICE, signature: signature(slot), index: 0, slot, commitment: "confirmed", ...body, ...changes,
} as unknown as SellListingEvent);
const filled = (slot: number, units: bigint, changes?: Change) => change(slot, { kind: "filled", units }, changes);
const removed = (slot: number, changes?: Change) => change(slot, { kind: "removed" }, changes);
const updated = (slot: number, terms: SellListingTerms, expiresAt = NOW + DAY, changes?: Change) =>
  change(slot, { kind: "updated", terms, expiresAt }, changes);
const created = (slot: number, listing: SellListing) => {
  const { id, seller, projectId, tokenMint, quoteMint, terms, expiresAt, barkFeeBps } = listing;
  return change(slot, { kind: "listed", listing: { projectId, tokenMint, quoteMint, terms, expiresAt, barkFeeBps } }, { listingId: id, seller });
};
const caughtUp = (from: number, to: number, observedAt: number): SellListingNotice =>
  ({ kind: "caught-up", network: "devnet", from, to, observedAt });

/** alpha and delta are listed on devnet. */
function marketplace() {
  const token = (projectId: string, slot: number, mint: string) =>
    ({ ...marketEvent(projectId, slot, { type: "stage", stage: "published" }), mint, chain: "solana-devnet" });
  const projection = projectEvents(new FixtureReplaySource([token("alpha", 1, ALPHA), token("delta", 2, DELTA)]), registry);
  const inputs = new Map<string, MarketProjectInputs>(["alpha", "delta"].map(id =>
    [id, { origin: { status: "observed", value: "bark-launched", evidence: originReference } }]));
  const market = new MarketService({ projection, discover, commitment: "confirmed", tools, inputs,
    listings: new ListingService(new InMemoryRepository<ListingRecord>(() => at)) });
  for (const id of ["alpha", "delta"]) market.review(id, "synthetic-reviewer", at);
  return market;
}

/** A host with one snapshot at slot 500, a clock and a service over the real marketplace. */
function setup(listings: readonly unknown[] = [listed()], market: SellListingOptions["market"] = marketplace()) {
  const host = { now: NOW, snapshot: null as SellListingSnapshot | null };
  const options: SellListingOptions = { network: "devnet", market, snapshot: () => host.snapshot, quoteMints: [SOL],
    clock: () => host.now, freshnessLimitSeconds: LIMIT };
  const sales = new SellListingService(options);
  const read = (slot: number, ...rows: readonly unknown[]): void => {
    host.snapshot = { network: "devnet", slot, observedAt: host.now, listings: rows as SellListing[] };
  };
  read(500, ...listings);
  const observe = (...notices: readonly SellListingNotice[]) => notices.map(notice => sales.observe(notice));
  const offer = (id = "listing-1"): AvailableSellListing => {
    const view = sales.listing(id);
    assert.ok(view.state === "available", id + " is " + (view.state === "available" ? "" : view.reason));
    return view;
  };
  const refusal = (id = "listing-1"): string => {
    const view = sales.listing(id);
    assert.ok(view.state === "unavailable", id + " is offered");
    assert.ok(!("price" in view));
    return view.reason;
  };
  const saleOf = (projectId = "alpha") => sales.discovery().results.find(hit => hit.id === projectId)!.sale;
  const own = (id = "listing-1", seller = ALICE): SellerListing => {
    const page = sales.forSeller(seller).listings({ limit: 100 });
    assert.ok(page.state === "observed");
    return page.listings.find(listing => listing.id === id)!;
  };
  return { options, host, sales, read, observe, offer, refusal, saleOf, own };
}

test("after each partial purchase, buyers and the seller see exactly what is left", () => {
  const lot = 1_000_000_000_000_000_001n, price = 9_007_199_254_740_993n; // a double holds neither
  const market = marketplace();
  const { options, sales, observe, offer, refusal, saleOf, own } = setup([listed({ terms: lots(3n * lot, lot, price) })], market);
  const order = market.discovery().results.map(hit => hit.id);
  for (const [slot, left] of [[501, 2n], [502, 1n]] as const) {
    assert.deepEqual(observe(filled(slot, lot)), ["applied"]);
    const view = offer();
    assert.deepEqual(view, { state: "available", id: "listing-1", network: "devnet", seller: ALICE, projectId: "alpha", tokenMint: ALPHA,
      quoteMint: SOL, kind: "partial-sale", minimumUnits: lot, expiresAt: NOW + DAY, slot, observedAt: NOW,
      price: { units: left * lot, lotUnits: lot, lotPriceUnits: price, totalUnits: left * price, barkFeeBps: 0, barkFeeUnits: 0n,
        sellerReceivesUnits: left * price } });
    assert.deepEqual([saleOf().state, saleOf().available, saleOf().offers], ["available", 1, [view]]);
    assert.deepEqual(sales.search(ALPHA).results.map(hit => hit.sale.offers), [[view]]);
    const mine = own();
    assert.deepEqual([mine.status, mine.soldUnits, mine.price, mine.slot, mine.buyers],
      ["active", (3n - left) * lot, view.price, slot, { available: true }]);
    assert.deepEqual(new SellListingService(options).listing("listing-1"), view, "each service over this marketplace agrees");
  }
  assert.deepEqual(observe(filled(503, lot)), ["applied"]);
  assert.equal(refusal(), "sold");
  assert.deepEqual([saleOf().state, saleOf().offers, saleOf().unavailable], ["none", [], { sold: 1 }]);
  assert.deepEqual([own().status, own().soldUnits, own().price], ["sold", 3n * lot, null]);
  assert.deepEqual(sales.discovery().results.map(hit => hit.id), order, "a sale moves no project");
});

test("one purchase counts once, however often it is delivered", () => {
  const { read, observe, offer } = setup([listed(), listed({ id: "listing-2" })]);
  const fill = filled(501, 10n);
  assert.deepEqual(observe(fill, fill, { ...fill, commitment: "finalized" }), ["applied", "already-counted", "already-counted"]);
  assert.equal(offer().price.units, 90n);
  // One transaction can fill a listing twice. It can also fill two listings at the same position.
  assert.deepEqual(observe(filled(502, 10n), filled(502, 10n, { index: 1 }), filled(502, 10n, { listingId: "listing-2" })),
    ["applied", "applied", "applied"]);
  assert.deepEqual([offer().price.units, offer("listing-2").price.units], [70n, 90n]);
  // A later report moves the purchase to slot 504. A snapshot of slot 503 may lack it.
  assert.deepEqual(observe(filled(504, 10n, { signature: signature(502) })), ["already-counted"]);
  assert.equal(offer().price.units, 70n);
  read(503, listed({ soldUnits: 20n }), listed({ id: "listing-2", soldUnits: 10n }));
  assert.equal(offer().price.units, 70n);
  read(504, listed({ soldUnits: 30n }), listed({ id: "listing-2", soldUnits: 10n }));
  assert.deepEqual(observe(fill, filled(504, 10n)), ["already-counted", "already-counted"], "the snapshot includes both");
  assert.deepEqual([offer().price.units, offer().slot], [70n, 504]);
});

test("only confirmed events of the same network, listing and owner count", () => {
  const market = marketplace();
  const s = setup([listed(), listed({ id: "listing-2", seller: MALLORY })], market);
  const before = [s.sales.discovery(), s.own(), s.own("listing-2", MALLORY)];
  const cases: readonly (readonly [string, unknown, string])[] = [
    ["processed", filled(501, 10n, { commitment: "processed" }), "unconfirmed"],
    ["no commitment", filled(501, 10n, { commitment: undefined }), "unconfirmed"],
    ["mainnet", filled(501, 10n, { network: "mainnet-beta" }), "other-network"],
    ["the other test network", filled(501, 10n, { network: "localnet" }), "other-network"],
    ["caught up elsewhere", { ...caughtUp(501, 501, NOW), network: "localnet" }, "other-network"],
    ["purchase for another owner", filled(501, 10n, { seller: MALLORY }), "other-seller"],
    ["removal by another owner", removed(501, { seller: MALLORY }), "other-seller"],
    ["update by another owner", updated(501, lots(100n, 10n, 1n), NOW + DAY, { seller: MALLORY }), "other-seller"],
    ["broken purchase for another owner", filled(501, 0n, { seller: MALLORY }), "other-seller"],
    ["same id listed again", created(501, listed({ terms: lots(500n, 10n, 1n) })), "already-listed"],
    ["unknown listing", filled(501, 10n, { listingId: "listing-9" }), "waiting"],
    ["no listing", filled(501, 10n, { listingId: "" }), "unreadable"],
    ["no owner", filled(501, 10n, { seller: null }), "unreadable"],
    ["nothing", null, "other-network"], ["a list", [], "other-network"], ["a class instance", new Map([["network", "devnet"]]), "other-network"],
  ];
  for (const [name, notice, expected] of cases) {
    assert.equal(s.sales.observe(notice as SellListingNotice), expected, name);
    assert.deepEqual([s.sales.discovery(), s.own(), s.own("listing-2", MALLORY)], before, name);
  }
  assert.deepEqual(s.observe(filled(501, 10n)), ["applied"], "an ignored copy does not use up the event");
  assert.equal(s.offer().price.units, 90n);
  assert.equal(s.offer("listing-2").price.units, 100n);
  // Without a snapshot the owner is not known yet, so the check comes later.
  const late = setup();
  late.host.snapshot = null;
  assert.deepEqual(late.observe(filled(501, 10n), filled(502, 20n, { seller: MALLORY })), ["waiting", "waiting"]);
  late.read(500, listed());
  assert.equal(late.offer().price.units, 90n);

  const local = new SellListingService({ ...s.options, network: "localnet",
    snapshot: () => ({ ...s.host.snapshot!, network: "localnet" }) });
  assert.equal(local.observe(filled(501, 100n, { network: "localnet" })), "applied");
  assert.equal(s.offer().price.units, 90n, "the networks of one marketplace stay apart");
  assert.throws(() => market.liveListings("mainnet-beta" as SellListingNetwork), { name: "TypeError", message: "Only a test network has live listings" });
});

test("a sold or removed listing is not offered again by a late event", () => {
  const endings = [["sold", filled(510, 60n)], ["removed", removed(510)]] as const;
  for (const [reason, end] of endings) {
    const { observe, refusal, offer, saleOf, own, read } = setup([listed({ soldUnits: 40n })]);
    assert.deepEqual(observe(end), ["applied"]);
    const late = [updated(505, lots(200n, 10n, 1n)), updated(515, lots(200n, 10n, 1n)), created(506, listed()), created(516, listed()),
      { ...end, commitment: "finalized" } as SellListingEvent, removed(517), caughtUp(501, 520, NOW)];
    for (const notice of late) {
      assert.notEqual(observe(notice)[0], notice.kind === "caught-up" ? "ended" : "applied", reason + " then " + notice.kind);
      assert.equal(refusal(), reason, reason + " then " + notice.kind);
      assert.deepEqual([saleOf().offers, saleOf().unavailable], [[], { [reason]: 1 }]);
    }
    if (reason === "removed") {
      assert.deepEqual(observe(filled(507, 10n)), ["ended"]);
      assert.deepEqual([own().status, own().soldUnits, own().price], ["removed", 50n, null], "the record still gets the late purchase");
    }
    read(520, listed({ soldUnits: 100n, terms: lots(200n, 10n, 1n) }));
    assert.equal(offer().price.units, 100n, "a newer snapshot decides");
  }
  // The network takes no update after the last purchase. If one is reported, it does not count.
  const s = setup();
  assert.deepEqual(s.observe(updated(512, lots(200n, 10n, 1n)), filled(511, 100n)), ["applied", "applied"]);
  assert.equal(s.refusal(), "sold");
  // In one slot the update came first. The network would have refused it after the last purchase.
  const both = setup();
  both.observe(updated(505, lots(200n, 10n, 1n), NOW + DAY, { signature: signature(1) }), filled(505, 100n));
  assert.equal(both.offer().price.units, 100n);
});

test("a reconnect continues from a fresh snapshot", () => {
  const { host, read, observe, offer, refusal, saleOf, own } = setup();
  host.snapshot = null;
  assert.deepEqual(observe(filled(503, 10n), filled(501, 10n)), ["waiting", "waiting"], "the stream starts before the first snapshot");
  assert.deepEqual([refusal(), saleOf().state, saleOf().available], ["source-unavailable", "unknown", null]);
  read(501, listed({ soldUnits: 10n }));
  assert.deepEqual([offer().price.units, offer().slot], [80n, 503], "the snapshot includes slot 501 and lacks slot 503");
  assert.deepEqual(observe(caughtUp(501, 510, NOW)), ["applied"]);

  // The connection drops. Purchases of 20 and 10 units follow, and only the second one arrives.
  host.now += LIMIT;
  assert.equal(offer().price.units, 80n, "exactly at the freshness limit");
  host.now += 1;
  assert.deepEqual([refusal(), saleOf().state, saleOf().reason], ["stale", "unknown", "stale"]);
  assert.deepEqual(observe(filled(530, 10n), caughtUp(529, 531, host.now)), ["applied", "gap"]);
  assert.deepEqual([refusal(), own().buyers.available], ["stale", false], "a new stream does not vouch for the missed slots");

  read(529, listed({ soldUnits: 40n }));
  assert.deepEqual([offer().price.units, offer().slot, offer().observedAt], [50n, 531, host.now]);
  read(531, listed({ soldUnits: 50n }));
  assert.deepEqual([offer().price.units, observe(filled(530, 10n))], [50n, ["already-counted"]]);
  assert.deepEqual(observe(filled(532, 10n)), ["applied"]);
  assert.deepEqual([offer().price.units, own().soldUnits, own().slot], [40n, 60n, 532]);
});

test("a snapshot that steps back does not offer units again that an earlier one showed as sold", () => {
  const { read, observe, refusal, saleOf } = setup();
  read(505, listed({ soldUnits: 100n }));
  assert.deepEqual(observe(filled(503, 100n), caughtUp(501, 506, NOW)), ["already-counted", "applied"]);
  assert.equal(refusal(), "sold");
  read(502, listed());
  assert.deepEqual([refusal(), saleOf().state, saleOf().available], ["source-unavailable", "unknown", null], "slot 502 lacks the purchase");
  read(503, listed({ soldUnits: 100n }));
  assert.equal(refusal(), "sold", "slot 503 includes it");

  // Two services share one marketplace, and the host of the second one reads from a slower node.
  const market = marketplace();
  const ahead = setup([], market), behind = setup([], market);
  ahead.read(505, listed({ soldUnits: 40n }));
  behind.read(502, listed());
  assert.deepEqual(ahead.observe(filled(503, 40n)), ["already-counted"]);
  assert.deepEqual([ahead.offer().price.units, behind.refusal()], [60n, "source-unavailable"]);
  assert.deepEqual(behind.observe(filled(506, 10n)), ["waiting"]);
  behind.read(503, listed({ soldUnits: 40n }));
  assert.deepEqual([ahead.offer().price.units, behind.offer().price.units], [50n, 50n]);
});

test("caught-up notices keep listings fresh, and only over unbroken slots", () => {
  const { host, read, observe, offer, refusal } = setup([listed(), listed({ id: "listing-2" })]);
  for (let n = 1; n <= 5; n++) {
    host.now += LIMIT;
    assert.deepEqual(observe(caughtUp(491 + 10 * n, 500 + 10 * n, host.now)), ["applied"]);
    assert.deepEqual([offer().slot, offer().observedAt], [500 + 10 * n, host.now]);
  }
  assert.deepEqual(observe(caughtUp(541, 549, host.now + 5)), ["applied"]);
  assert.deepEqual([offer().slot, offer().observedAt], [550, host.now], "an older notice changes nothing");
  const broken = [{ from: 552.5 }, { from: 600, to: 599 }, { to: Number.NaN }, { to: "560" }, { observedAt: -1 }, { observedAt: Infinity }];
  for (const part of broken) assert.deepEqual(observe({ ...caughtUp(551, 560, host.now), ...part } as SellListingNotice), ["unreadable"]);

  host.now += LIMIT + 1;
  assert.deepEqual(observe(filled(560, 10n)), ["applied"]);
  assert.equal(refusal(), "stale", "one purchase does not prove that no other is missing");
  assert.deepEqual(observe(caughtUp(552, 560, host.now)), ["gap"], "slot 551 is missing");
  assert.equal(refusal(), "stale");
  assert.deepEqual(observe(caughtUp(501, 551, host.now)), ["applied"], "a backfill closes the gap");
  assert.deepEqual([offer().price.units, offer().slot], [90n, 560]);
  read(565, listed({ soldUnits: 10n }), listed({ id: "listing-2" }));
  assert.deepEqual([offer("listing-2").slot, observe(caughtUp(561, 562, host.now))], [565, ["already-counted"]], "the snapshot is ahead of the notices");
  assert.deepEqual(observe(caughtUp(563, 570, host.now + 100)), ["applied"]);
  assert.equal(refusal(), "freshness-unknown", "a time in the future proves nothing");
});

test("a listing that is newer than the snapshot is offered, whatever order its events come in", () => {
  const { sales, host, read, observe, offer, saleOf, own, refusal } = setup([]);
  assert.equal(saleOf().state, "none");
  assert.deepEqual(observe(updated(503, lots(120n, 20n, 9n), NOW + 2 * DAY), filled(502, 20n, { index: 1 }), filled(504, 40n)), ["waiting", "waiting", "waiting"]);
  assert.equal(refusal(), "not-found");
  assert.deepEqual(observe(created(502, listed()), created(505, listed({ id: "listing-2", projectId: "delta", tokenMint: DELTA, terms: fixed(5n, 3n) }))),
    ["applied", "applied"]);
  const view = offer();
  assert.deepEqual([view.price.units, view.price.totalUnits, view.minimumUnits, view.expiresAt, view.slot], [60n, 27n, 20n, NOW + 2 * DAY, 504]);
  assert.deepEqual([saleOf().available, saleOf("delta").available, own().soldUnits], [1, 1, 60n]);

  const alice = sales.forSeller(ALICE);
  const removal = alice.prepare({ action: "remove", listingId: "listing-1" });
  assert.ok(removal.state === "ready" && removal.draft.action === "remove");
  assert.deepEqual([removal.draft.returnedUnits, removal.draft.basis], [60n, { slot: 504, observedAt: host.now, soldUnits: 60n }]);
  const terms = lots(60n, 20n, 9n);
  const refused = alice.prepare({ action: "update", listingId: "listing-1", terms, expiresAt: NOW + DAY });
  assert.ok(refused.state === "refused" && refused.problems[0]!.code === "below-sold", "a draft counts the live purchases");
  assert.deepEqual(observe(filled(506, 60n), filled(506, 5n, { listingId: "listing-2" })), ["applied", "applied"]);
  assert.deepEqual([refusal(), refusal("listing-2")], ["sold", "sold"]);

  read(510);
  assert.deepEqual([refusal(), saleOf().state], ["not-found", "none"], "a complete snapshot without the listing decides");

  const early = setup();
  early.host.snapshot = null;
  assert.deepEqual(early.observe(created(505, listed())), ["waiting"]);
  early.read(504, listed());
  assert.equal(early.offer().price.units, 100n, "a listing that the snapshot shows already is not listed twice");
  early.read(504, listed(), listed());
  assert.deepEqual([early.observe(filled(506, 10n)), early.refusal(), early.saleOf().unavailable], [["waiting"], "unreadable", { unreadable: 2 }]);
});

test("an event that may hide a purchase withdraws its listing", () => {
  let ran = 0;
  const accessor = Object.defineProperty({ ...filled(505, 10n) }, "units", { get: () => { ran++; return 10n; }, enumerable: true });
  const cases: readonly (readonly [string, readonly unknown[], string])[] = [
    ["units as a number", [filled(505, 10 as unknown as bigint)], "unreadable"],
    ["no units", [filled(505, 0n)], "unreadable"], ["negative units", [filled(505, -10n)], "unreadable"], ["an accessor", [accessor], "unreadable"],
    ["part of a lot", [filled(505, 5n)], "unreadable"], ["more than was left", [filled(505, 110n)], "unreadable"],
    ["unknown kind", [change(505, { kind: "paused" })], "unreadable"],
    ["bad signature", [filled(505, 10n, { signature: "0".repeat(64) })], "unreadable"], ["bad position", [filled(505, 10n, { index: -1 })], "unreadable"],
    ["bad slot", [filled(505, 10n, { slot: "505" })], "unreadable"],
    ["update without terms", [change(505, { kind: "updated", expiresAt: NOW + DAY })], "unreadable"],
    ["update with an extra term", [updated(505, { ...lots(100n, 10n, 7n), feeBps: 30 } as unknown as SellListingTerms)], "unreadable"],
    ["free update", [updated(505, lots(100n, 10n, 0n))], "unreadable"], ["update without an expiry", [updated(505, lots(100n, 10n, 7n), Number.NaN)], "unreadable"],
    ["two versions of one purchase", [filled(504, 10n), filled(505, 20n, { signature: signature(504) })], "unreadable"],
    ["two different updates in one slot", [updated(505, lots(100n, 10n, 7n)), updated(505, lots(100n, 10n, 1n), NOW + DAY, { signature: signature(1) })], "unreadable"],
  ];
  for (const [name, notices, answer] of cases) {
    const s = setup([listed(), listed({ id: "listing-2" })]);
    assert.equal(s.observe(...notices as SellListingNotice[]).at(-1), answer, name);
    assert.equal(s.refusal(), "unreadable", name);
    assert.deepEqual([s.saleOf().available, s.saleOf().unavailable], [1, { unreadable: 1 }], name + ": the other listing stays");
    assert.equal(s.own(), undefined, name);
    s.read(name === "bad slot" ? 500 : 504, listed(), listed({ id: "listing-2" }));
    s.observe(filled(506, 10n));
    assert.equal(s.refusal(), "unreadable", name + ": neither an older snapshot nor a later purchase repairs it");
    s.read(505, listed({ soldUnits: 20n }), listed({ id: "listing-2" }));
    assert.equal(s.offer().price.units, 70n, name);
  }
  assert.equal(ran, 0);

  const s = setup([]);
  const bad = [["bark-fee", { barkFeeBps: 1 }], ["no-fee-stated", { barkFeeBps: undefined }], ["no-terms", { terms: undefined }]] as const;
  for (const [id, part] of bad) assert.deepEqual(s.observe(created(505, listed({ id, ...part } as Partial<SellListing>))), ["unreadable"], id);
  assert.deepEqual([s.saleOf().state, s.saleOf().unavailable], ["none", { unreadable: 3 }]);
  // The same update from two transactions of one slot, and two different ones from one transaction, leave no doubt.
  const terms = lots(100n, 10n, 5n);
  const clear = setup();
  clear.observe(updated(505, terms), updated(505, terms, NOW + DAY, { signature: signature(1) }));
  assert.equal(clear.offer().price.totalUnits, 50n);
  clear.observe(updated(506, lots(100n, 10n, 4n), NOW + DAY, { index: 1 }), updated(506, terms));
  assert.equal(clear.offer().price.totalUnits, 40n);
});

test("a live listing or update with an expiry in milliseconds is not offered", () => {
  const late = (NOW + DAY) * 1000, terms = lots(100n, 10n, 5n);
  const s = setup([listed()]);
  assert.equal(s.offer().price.totalUnits, 70n);
  // Both events are read and counted. No buyer is offered the listings they lead to.
  assert.deepEqual(s.observe(created(501, listed({ id: "listing-2", expiresAt: late })), updated(502, terms, late)), ["applied", "applied"]);
  for (const id of ["listing-1", "listing-2"]) {
    assert.equal(s.refusal(id), "unreadable", id);
    const { status, expiresAt, buyers } = s.own(id);
    assert.deepEqual([status, expiresAt, buyers.available], ["active", late, false], id);
    const removal = s.sales.forSeller(ALICE).prepare({ action: "remove", listingId: id });
    assert.ok(removal.state === "ready" && removal.draft.action === "remove" && removal.draft.returnedUnits === 100n, id);
  }
  assert.deepEqual([s.saleOf().state, s.saleOf().offers, s.saleOf().unavailable], ["none", [], { unreadable: 2 }]);

  // Neither a repeat, an older update, a purchase nor a caught-up notice brings the offer back.
  assert.deepEqual(s.observe(updated(502, terms, late), updated(501, terms), filled(503, 10n), caughtUp(501, 503, NOW)),
    ["already-counted", "applied", "applied", "applied"]);
  assert.equal(s.refusal(), "unreadable");
  s.read(503, listed({ terms, soldUnits: 10n, expiresAt: late }));
  assert.equal(s.refusal(), "unreadable", "a snapshot with the same expiry changes nothing");

  // Only a later update with an allowed expiry brings it back. Once sold, it says sold and not unreadable.
  assert.deepEqual(s.observe(updated(504, terms)), ["applied"]);
  assert.deepEqual([s.offer().price.units, s.offer().price.totalUnits, s.offer().expiresAt], [90n, 45n, NOW + DAY]);
  assert.deepEqual(s.observe(updated(505, terms, late), filled(506, 90n)), ["applied", "applied"]);
  assert.equal(s.refusal(), "sold");
});

/** A small model of the network: the truth about one listing after each slot, and the events that led there. */
const history = fc.array(fc.record({
  act: fc.constantFrom("fill", "fill", "fill", "fill", "update", "remove"), lots: fc.integer({ min: 1, max: 4 }), price: fc.bigInt(1n, 9n), twice: fc.boolean(),
}), { minLength: 1, maxLength: 12 }).map(steps => {
  let truth = listed();
  const states = [truth], events: SellListingEvent[] = [];
  steps.forEach(({ act, lots: count, price, twice }, n) => {
    const slot = 501 + n, left = truth.terms.quantityUnits - truth.soldUnits, units = 10n * BigInt(count);
    if (!truth.removed && left > 0n) {
      if (act === "fill" && units <= left) {
        // Some purchases arrive as two fills of one transaction.
        const parts = twice && count > 1 ? [10n, units - 10n] : [units];
        parts.forEach((part, index) => events.push(filled(slot, part, { index })));
        truth = { ...truth, soldUnits: truth.soldUnits + units };
      } else if (act === "update") {
        truth = { ...truth, terms: lots(truth.soldUnits + units, 10n, price), expiresAt: NOW + DAY + n };
        events.push(updated(slot, truth.terms, truth.expiresAt));
      } else if (act === "remove" && twice) {
        truth = { ...truth, removed: true };
        events.push(removed(slot));
      }
    }
    states.push(truth);
  });
  return { states, events };
});
/** Building a marketplace is slow. Each run searches the same one, and holds its events in an empty one of its own. */
function withFreshEvents(market: MarketService): SellListingOptions["market"] {
  const empty = new MarketService({ projection: projectEvents(new FixtureReplaySource([]), registry), discover, commitment: "confirmed", tools,
    listings: new ListingService(new InMemoryRepository<ListingRecord>(() => at)) });
  return { search: (...query) => market.search(...query), liveListings: network => empty.liveListings(network) };
}
/** Every event at least once, and some of them again, in any order. */
const arrival = <T>(items: readonly T[]) => fc.shuffledSubarray([...items]).chain(again =>
  fc.shuffledSubarray([...items, ...again], { minLength: items.length + again.length }));

test("any order, repeat and snapshot lead to the network's own state", () => {
  const market = marketplace();
  const reached = { available: 0, sold: 0, removed: 0 };
  fc.assert(fc.property(history.chain(model => fc.record({
    model: fc.constant(model), order: arrival(model.events),
    snapshotAt: fc.integer({ min: 0, max: model.states.length - 1 }),
  })), ({ model: { states }, order, snapshotAt }) => {
    const truth = states.at(-1)!;
    const expected = setup([truth], market).sales.listing("listing-1");
    const same = (view: ReturnType<SellListingService["listing"]>): void => {
      if (view.state === "available") assert.deepEqual({ ...view, slot: 500, observedAt: NOW }, expected);
      else assert.deepEqual(view, expected);
    };
    // The stream comes first, then a snapshot of any slot: always the exact state.
    const first = setup([], withFreshEvents(market));
    first.host.snapshot = null;
    first.observe(...order);
    first.read(500 + snapshotAt, states[snapshotAt]);
    same(first.sales.listing("listing-1"));
    first.read(500 + states.length - 1, truth);
    same(first.sales.listing("listing-1"));
    reached[expected.state === "available" ? "available" : expected.reason as "sold" | "removed"]++;
  }), { numRuns: 300, seed: 20261230 });
  assert.ok(Object.values(reached).every(count => count > 20), JSON.stringify(reached));
});

test("on one snapshot an ended listing stays ended, and what is offered at the end is exact", () => {
  const market = marketplace();
  let exact = 0;
  fc.assert(fc.property(history.chain(model => fc.record({ model: fc.constant(model),
    order: arrival(model.events) })), ({ model: { states }, order }) => {
    const s = setup([listed()], withFreshEvents(market));
    let ended = false;
    for (const notice of order) {
      s.observe(notice);
      const view = s.sales.listing("listing-1");
      if (ended) assert.equal(view.state, "unavailable");
      ended ||= view.state === "unavailable" && (view.reason === "sold" || view.reason === "removed");
    }
    const view = s.sales.listing("listing-1"), expected = setup([states.at(-1)!], market).sales.listing("listing-1");
    if (view.state !== "available") return;
    exact++;
    assert.deepEqual({ ...view, slot: 500 }, expected);
  }), { numRuns: 300, seed: 20261230 });
  assert.ok(exact > 60, String(exact));
});

test("while the snapshot moves back and forth, each offer at the end is exact", () => {
  const market = marketplace();
  const seen = { exact: 0, ended: 0, refused: 0 };
  fc.assert(fc.property(history.chain(model => arrival(model.events).chain(order => fc.record({
    model: fc.constant(model), order: fc.constant(order),
    snapshots: fc.array(fc.integer({ min: 0, max: model.states.length - 1 }), { minLength: order.length + 1, maxLength: order.length + 1 }),
  }))), ({ model: { states }, order, snapshots }) => {
    const s = setup([], withFreshEvents(market));
    const expected = setup([states.at(-1)!], market).sales.listing("listing-1");
    const goTo = (n: number): void => s.read(500 + n, states[n]);
    goTo(snapshots[0]!);
    order.forEach((notice, n) => { s.observe(notice); goTo(snapshots[n + 1]!); });
    const newest = Math.max(...snapshots);
    states.forEach((_, n) => {
      goTo(n);
      const view = s.sales.listing("listing-1");
      if (view.state === "available") { assert.deepEqual({ ...view, slot: 500 }, expected); seen.exact++; }
      else if (view.reason === "source-unavailable") { assert.ok(n < newest, "a snapshot as new as the newest one always counts"); seen.refused++; }
      else seen.ended++;
    });
  }), { numRuns: 300, seed: 20261230 });
  assert.ok(Object.values(seen).every(count => count > 100), JSON.stringify(seen));
});

test("the events held are bounded, and an overflow stops every offer until a snapshot covers it", () => {
  const many = Array.from({ length: 100 }, (_, n) => listed({ id: "listing-" + n, terms: lots(10_000n, 1n, 7n) }));
  const { sales, observe, offer, refusal, saleOf, read } = setup(many);
  const fill = (n: number) => filled(501 + Math.floor(n / 100), 1n, { listingId: "listing-" + n % 100, signature: signature(n + 1) });
  for (let n = 0; n < MAX_HELD_LISTING_EVENTS; n++) assert.equal(sales.observe(fill(n)), "applied");
  assert.equal(offer("listing-7").price.units, 9_900n);

  // Slot 600 is the last one held. A snapshot of slot 550 makes room and is the oldest one that counts from now on.
  read(550, ...many.map(row => ({ ...row, soldUnits: 50n })));
  assert.deepEqual(observe(filled(601, 1n)), ["applied"]);
  assert.deepEqual([offer("listing-7").price.units, offer("listing-1").price.units], [9_900n, 9_899n]);
  read(549, ...many.map(row => ({ ...row, soldUnits: 49n })));
  assert.deepEqual([refusal("listing-7"), saleOf().state], ["source-unavailable", "unknown"], "it lacks events that were dropped");
  assert.deepEqual(observe(filled(601, 1n, { index: 1 })), ["waiting"]);

  read(550, ...many.map(row => ({ ...row, soldUnits: 50n })));
  assert.equal(offer().price.units, 9_898n);
  // The snapshot of slot 550 made room for 5,000 events. Two of slot 601 are held already.
  for (let n = 10_100; n < 15_098; n++) assert.equal(sales.observe(fill(n)), "applied");
  assert.deepEqual(observe(filled(900, 1n, { listingId: "listing-9", seller: MALLORY })), ["other-seller"], "an event that does not count takes no room");
  assert.deepEqual(observe(filled(900, 1n)), ["too-many"]);
  assert.deepEqual([refusal("listing-7"), saleOf().state, saleOf().available], ["source-unavailable", "unknown", null]);
  read(899, ...many.map(row => ({ ...row, soldUnits: 151n })));
  assert.equal(refusal("listing-7"), "source-unavailable", "it lacks the event that did not fit");
  read(900, ...many.map(row => ({ ...row, soldUnits: 152n })));
  assert.deepEqual([offer("listing-7").price.units, observe(filled(901, 1n))], [9_848n, ["applied"]]);
  assert.equal(offer().price.units, 9_847n);
});

test("more listings than Bark takes are refused as a whole", () => {
  const { observe, saleOf, offer } = setup(Array.from({ length: MAX_SELL_LISTINGS - 1 }, (_, n) => listed({ id: "listing-" + n, projectId: "delta", tokenMint: DELTA })));
  assert.deepEqual(observe(created(501, listed({ id: "last" }))), ["applied"]);
  assert.deepEqual([offer("last").price.units, saleOf().available], [100n, 1]);
  assert.deepEqual(observe(created(501, listed({ id: "one-more" }))), ["too-many"]);
  assert.deepEqual([saleOf().state, saleOf().reason], ["unknown", "source-unavailable"]);
});

test("live events need the marketplace that holds them and never pass its compliance gate", () => {
  const market = marketplace();
  const s = setup([listed()], market);
  const closed = new SellListingService({ ...s.options, market: { search() { throw new CompliancePendingError("promotion"); },
    liveListings: network => market.liveListings(network) } });
  assert.equal(closed.observe(filled(501, 10n)), "applied");
  assert.throws(() => closed.listing("listing-1"), { code: "compliance-pending" });
  assert.equal(s.offer().price.units, 90n);
  market.delist("alpha", "listing-policy", "synthetic-reviewer", at);
  assert.deepEqual([s.observe(filled(502, 10n)), s.refusal()], [["applied"], "not-in-marketplace"]);

  const searchOnly = new SellListingService({ ...s.options, market: { search: (...query) => market.search(...query) } });
  assert.throws(() => searchOnly.observe(filled(501, 10n)), { name: "TypeError", message: "This marketplace does not take live listing events" });
  const plain = marketplace();
  const other = setup([listed({ id: "constructor" })], { search: (...query) => plain.search(...query) });
  assert.equal(other.offer("constructor").slot, 500, "without live events the reads work as before");
});
