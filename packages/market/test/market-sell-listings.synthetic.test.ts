/** Sell listings on the devnet marketplace. Every address, token and listing here is synthetic.
 * The marketplace is the real MarketService over fixture events. Nothing is signed or sent. */
import assert from "node:assert/strict";
import test from "node:test";
import { CompliancePendingError } from "@bark/compliance";
import { InMemoryRepository } from "@bark/project";
import { discover, FixtureReplaySource, projectEvents } from "@bark/projection";
import { PublicKey } from "@bark/solana";
import {
  ListingService, MarketService, MAX_SELL_LISTINGS, MAX_SELL_LISTING_SECONDS, MAX_SHOWN_OFFERS, SELL_LISTING_NOTICE, SellListingService,
  type ListingRecord, type MarketProjectInputs, type SellListing, type SellListingDraft, type SellListingOptions, type SellListingPreparation,
  type SellListingProblem, type SellListingRequest, type SellListingSnapshot, type SellListingTerms, type SellListingUnavailableReason,
} from "../src/index.js";
import { immutable } from "../src/data.js";
import { at, event, originReference, registry, tools } from "./fixtures/service.synthetic.js";

const NOW = 1_800_000_000;
const DAY = 86_400;
const LIMIT = 60;
const address = (fill: number): string => new PublicKey(new Uint8Array(32).fill(fill)).toBase58();
const ALICE = address(11), MALLORY = address(12);
const ALPHA = address(21), DELTA = address(22), HIDDEN = address(23), LOCAL = address(24);
const SOL = address(31), USD = address(32), JUNK = address(33);
const U64_MAX = 2n ** 64n - 1n;

const fixed = (quantityUnits: bigint, priceUnits: bigint): SellListingTerms => ({ kind: "fixed-price", quantityUnits, priceUnits });
const lots = (quantityUnits: bigint, lotUnits: bigint, lotPriceUnits: bigint): SellListingTerms =>
  ({ kind: "partial-sale", quantityUnits, lotUnits, lotPriceUnits });
const listed = (changes: Partial<SellListing> = {}): SellListing => ({
  id: "listing-1", seller: ALICE, projectId: "alpha", tokenMint: ALPHA, quoteMint: SOL, terms: lots(100n, 10n, 7n), soldUnits: 0n,
  removed: false, expiresAt: NOW + DAY, barkFeeBps: 0, ...changes,
});
const create = (changes: object = {}): SellListingRequest => ({
  action: "create", projectId: "alpha", tokenMint: ALPHA, quoteMint: SOL, terms: lots(100n, 10n, 7n), expiresAt: NOW + DAY, ...changes,
} as SellListingRequest);

/** alpha and delta are listed on devnet, local is listed on localnet, and hidden was never admitted. */
function marketplace() {
  const token = (projectId: string, slot: number, mint: string, chain = "solana-devnet") =>
    ({ ...event(projectId, slot, { type: "stage", stage: "published" }), mint, chain });
  const projection = projectEvents(new FixtureReplaySource([
    token("alpha", 1, ALPHA), token("delta", 2, DELTA), token("hidden", 3, HIDDEN), token("local", 4, LOCAL, "solana-localnet"),
  ]), registry);
  const listings = new ListingService(new InMemoryRepository<ListingRecord>(() => at));
  const inputs = new Map<string, MarketProjectInputs>(["alpha", "delta", "hidden", "local"].map(id =>
    [id, { origin: { status: "observed", value: "bark-launched", evidence: originReference } }]));
  const market = new MarketService({ projection, discover, commitment: "confirmed", tools, listings, inputs });
  for (const id of ["alpha", "delta", "local"]) market.review(id, "synthetic-reviewer", at);
  return market;
}

/** A service over a host whose clock and last read the test can change. */
function setup(changes: Partial<SellListingOptions> = {}) {
  const market = marketplace();
  const host = {
    now: NOW, reads: 0, searches: [] as string[],
    snapshot: { network: "devnet", slot: 500, observedAt: NOW - 5, listings: [] } as SellListingSnapshot | null,
  };
  const search: MarketService["search"] = (query, sort, limit) => {
    host.searches.push(query);
    return market.search(query, sort, limit);
  };
  const sales = new SellListingService({
    network: "devnet", market: { search }, snapshot: () => { host.reads++; return host.snapshot; }, quoteMints: [SOL, USD],
    clock: () => host.now, freshnessLimitSeconds: LIMIT, ...changes,
  });
  const show = (...listings: readonly unknown[]): void => {
    host.snapshot = { network: "devnet", slot: host.snapshot!.slot + 1, observedAt: host.now - 5, listings: listings as SellListing[] };
  };
  const saleOf = (projectId = "alpha") => sales.discovery().results.find(hit => hit.id === projectId)!.sale;
  return { market, host, sales, show, saleOf, alice: sales.forSeller(ALICE), mallory: sales.forSeller(MALLORY) };
}

function draftOf(prepared: SellListingPreparation): SellListingDraft {
  assert.equal(prepared.state, "ready", JSON.stringify(prepared, (_key, value: unknown) => typeof value === "bigint" ? String(value) : value));
  return (prepared as Extract<SellListingPreparation, { state: "ready" }>).draft;
}
function problemsOf(prepared: SellListingPreparation): string[] {
  assert.equal(prepared.state, "refused");
  const { problems } = prepared as { readonly problems: readonly SellListingProblem[] };
  assert.ok(problems.length > 0 && problems.every(({ message }) => message.length > 0));
  assert.ok(!("draft" in prepared));
  return problems.map(({ code, field }) => code + ":" + field);
}
/** What the test network would show once the seller's own wallet had signed a "create" draft. */
function landed(draft: SellListingDraft, id = "listing-1"): SellListing {
  assert.equal(draft.action, "create");
  const { seller, projectId, tokenMint, quoteMint, offer } = draft;
  return { id, seller, projectId, tokenMint, quoteMint, terms: offer!.terms, expiresAt: offer!.expiresAt, soldUnits: 0n, removed: false, barkFeeBps: 0 };
}

test("a fixed-price listing goes from draft to discovery to sold", () => {
  const { alice, sales, show, saleOf, market } = setup();
  assert.deepEqual([saleOf().state, saleOf().available], ["none", 0]);
  const draft = draftOf(alice.prepare(create({ terms: fixed(9_007_199_254_740_993n, 1_000_000_007n) })));
  assert.deepEqual(draft, {
    kind: "unsigned-sell-listing-draft", signed: false, network: "devnet", action: "create", listingId: null, basis: null,
    seller: ALICE, projectId: "alpha", tokenMint: ALPHA, quoteMint: SOL, preparedAt: NOW,
    offer: { terms: fixed(9_007_199_254_740_993n, 1_000_000_007n), expiresAt: NOW + DAY, price: {
      units: 9_007_199_254_740_993n, lotUnits: 9_007_199_254_740_993n, lotPriceUnits: 1_000_000_007n, totalUnits: 1_000_000_007n,
      barkFeeBps: 0, barkFeeUnits: 0n, sellerReceivesUnits: 1_000_000_007n,
    } },
    notice: SELL_LISTING_NOTICE, notChecked: ["seller-balance", "network-fee", "token-transfer-fee"],
  });
  assert.ok(immutable(draft), "what was shown cannot change before it is signed");
  assert.equal(saleOf().state, "none", "a draft is not a listing");

  show(landed(draft));
  const sale = saleOf();
  assert.deepEqual([sale.state, sale.available, sale.reason, sale.unavailable], ["available", 1, null, {}]);
  assert.deepEqual(sale.offers, [sales.listing("listing-1")]);
  assert.deepEqual(sale.offers[0], {
    state: "available", id: "listing-1", network: "devnet", seller: ALICE, projectId: "alpha", tokenMint: ALPHA, quoteMint: SOL,
    kind: "fixed-price", minimumUnits: 9_007_199_254_740_993n, price: draft.offer!.price, expiresAt: NOW + DAY, slot: 501, observedAt: NOW - 5,
  });
  assert.equal(saleOf("delta").state, "none", "another project's sale is unchanged");
  const plug: Pick<MarketService, "search" | "discovery"> = sales;
  assert.deepEqual(plug.search(ALPHA).results.map(hit => hit.id), ["alpha"], "it fits where a host uses the marketplace reads");
  const { results, ...page } = sales.discovery();
  assert.deepEqual({ ...page, results: results.map(({ sale: _sale, ...hit }) => hit) }, market.discovery());

  show({ ...landed(draft), soldUnits: 9_007_199_254_740_993n });
  assert.deepEqual([saleOf().state, saleOf().offers, saleOf().unavailable], ["none", [], { sold: 1 }]);
  const page2 = alice.listings();
  assert.ok(page2.state === "observed");
  assert.deepEqual(page2.counts, { active: 0, expired: 0, sold: 1, removed: 0 });
  assert.deepEqual([page2.listings[0]!.status, page2.listings[0]!.price, page2.listings[0]!.buyers],
    ["sold", null, { available: false, reason: "sold", message: "This listing is sold out." }]);
});

test("a partial sale stays exact until the last unit", () => {
  const { alice, sales, show } = setup();
  const terms = lots(3_000_000_000_000_000_003n, 1_000_000_000_000_000_001n, 9_007_199_254_740_993n);
  const listing = landed(draftOf(alice.prepare(create({ terms }))));
  const total = 27_021_597_764_222_979n; // three lots, beyond what a double can hold
  for (let sold = 0n; sold < 3n; sold++) {
    show({ ...listing, soldUnits: sold * 1_000_000_000_000_000_001n });
    const view = sales.listing("listing-1");
    assert.ok(view.state === "available");
    assert.equal(view.minimumUnits, 1_000_000_000_000_000_001n);
    assert.equal(view.price.units, (3n - sold) * 1_000_000_000_000_000_001n);
    assert.equal(view.price.totalUnits, total - sold * 9_007_199_254_740_993n);
    assert.equal(view.price.sellerReceivesUnits, view.price.totalUnits);
    assert.deepEqual([view.price.barkFeeBps, view.price.barkFeeUnits], [0, 0n]);
  }
  show({ ...listing, soldUnits: terms.quantityUnits });
  assert.equal((sales.listing("listing-1") as { reason?: string }).reason, "sold");
  show({ ...listing, soldUnits: 1n });
  assert.equal((sales.listing("listing-1") as { reason?: string }).reason, "unreadable", "a part of a lot cannot be priced exactly");
  show(listed({ terms: fixed(10n, 5n), soldUnits: 4n }));
  assert.equal((sales.listing("listing-1") as { reason?: string }).reason, "unreadable", "a fixed-price lot is never split");
});

test("only the bound seller can prepare a change", () => {
  const { alice, mallory, sales, show } = setup();
  show(listed());
  const change = { action: "update", listingId: "listing-1", terms: lots(100n, 10n, 1n), expiresAt: NOW + DAY } as const;
  for (const request of [change, { action: "remove", listingId: "listing-1" }] as const) {
    const foreign = mallory.prepare(request);
    assert.deepEqual(problemsOf(foreign), ["not-your-listing:listing"]);
    assert.deepEqual(foreign, mallory.prepare({ ...request, listingId: "no-such-listing" }), "a stranger learns nothing about the listing");
    assert.equal(draftOf(alice.prepare(request)).seller, ALICE);
    assert.deepEqual(problemsOf(mallory.prepare({ ...request, seller: ALICE } as unknown as SellListingRequest)), ["invalid-request:request"]);
  }
  assert.deepEqual(problemsOf(mallory.prepare(create({ seller: ALICE }))), ["invalid-request:request"]);
  assert.equal(draftOf(mallory.prepare(create())).seller, MALLORY);
  const page = mallory.listings();
  assert.ok(page.state === "observed" && page.listings.length === 0 && page.counts.active === 0);
  for (const identity of ["", "alice", ALICE + " ", ALICE.slice(1), null, new PublicKey(ALICE)])
    assert.throws(() => sales.forSeller(identity as string), { name: "TypeError", message: "Invalid seller identity" });
  assert.ok(Object.isFrozen(alice), "the bound identity cannot be swapped");
});

test("each invalid input is named with its field", () => {
  const { alice, host } = setup();
  const cases: readonly (readonly [string, object, readonly string[]])[] = [
    ["zero quantity", { terms: lots(0n, 10n, 7n) }, ["not-positive-units:quantity"]],
    ["negative price", { terms: fixed(5n, -1n) }, ["not-positive-units:price"]],
    ["zero price", { terms: fixed(5n, 0n) }, ["not-positive-units:price"]],
    ["number amounts", { terms: { kind: "fixed-price", quantityUnits: 5, priceUnits: "7" } }, ["not-positive-units:quantity", "not-positive-units:price"]],
    ["zero lot", { terms: lots(100n, 0n, 7n) }, ["not-positive-units:lot"]],
    ["lot above quantity", { terms: lots(100n, 101n, 7n) }, ["lot-above-quantity:lot"]],
    ["broken lot", { terms: lots(100n, 7n, 7n) }, ["quantity-not-in-lots:quantity"]],
    ["quantity over u64", { terms: fixed(U64_MAX + 1n, 1n) }, ["too-large:quantity"]],
    ["price over u64", { terms: fixed(1n, U64_MAX + 1n) }, ["too-large:price"]],
    ["total over u64", { terms: lots(4n, 2n, U64_MAX / 2n + 1n) }, ["too-large:total"]],
    ["unknown kind", { terms: { ...fixed(5n, 5n), kind: "auction" } }, ["invalid-request:terms"]],
    ["extra term", { terms: { ...fixed(5n, 5n), feeBps: 30 } }, ["invalid-request:terms"]],
    ["missing terms", { terms: null }, ["invalid-request:terms"]],
    ["expiry now", { expiresAt: NOW }, ["invalid-expiry:expiry"]],
    ["expiry in milliseconds", { expiresAt: (NOW + DAY) * 1000 }, ["invalid-expiry:expiry"]],
    ["fractional expiry", { expiresAt: NOW + 0.5 }, ["invalid-expiry:expiry"]],
    ["expiry over a year", { expiresAt: NOW + MAX_SELL_LISTING_SECONDS + 1 }, ["invalid-expiry:expiry"]],
    ["unaccepted payment asset", { quoteMint: JUNK }, ["quote-not-accepted:quote"]],
    ["project never admitted", { projectId: "hidden", tokenMint: HIDDEN }, ["not-in-marketplace:project"]],
    ["token of another project", { tokenMint: DELTA }, ["not-in-marketplace:project"]],
    ["token on another network", { projectId: "local", tokenMint: LOCAL }, ["not-in-marketplace:project"]],
    ["malformed token", { tokenMint: "alpha" }, ["not-in-marketplace:project"]],
    ["several at once", { projectId: "none", quoteMint: JUNK, terms: fixed(0n, 0n), expiresAt: 0 },
      ["not-in-marketplace:project", "not-positive-units:quantity", "not-positive-units:price", "quote-not-accepted:quote", "invalid-expiry:expiry"]],
  ];
  for (const [name, changes, expected] of cases) assert.deepEqual(problemsOf(alice.prepare(create(changes))), expected, name);
  assert.equal(host.reads, 0, "a new listing does not depend on the listing reader");

  draftOf(alice.prepare(create({ terms: fixed(U64_MAX, U64_MAX), expiresAt: NOW + MAX_SELL_LISTING_SECONDS })));
  draftOf(alice.prepare(create({ terms: lots(1n, 1n, 1n), expiresAt: NOW + 1, quoteMint: USD })));
  assert.deepEqual(problemsOf(setup({ quoteMints: [ALPHA] }).alice.prepare(create({ quoteMint: ALPHA }))), ["quote-not-accepted:quote"],
    "a token cannot be paid for with itself");
});

test("a request that is not plain data is refused unread", () => {
  const { alice } = setup();
  let ran = 0;
  const trap = { get: () => { ran++; return "remove"; }, enumerable: true };
  const hostile: readonly unknown[] = [null, undefined, 7, "remove", [], new Map([["action", "remove"]]), { action: "sell" }, {},
    Object.defineProperty({ listingId: "listing-1" }, "action", trap), Object.create({ action: "remove", listingId: "listing-1" }),
    Object.defineProperty({ ...create() }, "projectId", trap), { ...create(), [Symbol("extra")]: 1 }, { action: "remove", listingId: 1 }];
  for (const request of hostile) assert.equal(alice.prepare(request as SellListingRequest).state, "refused");
  assert.equal(ran, 0);
});

test("an address of any length is refused before it is decoded", () => {
  const { alice, sales, show } = setup();
  const long = "z".repeat(262_144); // decoding this takes most of a minute of CPU time
  const refusedQuickly = (name: string, refusal: () => void): void => {
    const start = process.cpuUsage();
    refusal();
    const { user, system } = process.cpuUsage(start);
    assert.ok(user + system < 2_000_000, `${name} used ${(user + system) / 1000} ms of CPU time`);
  };
  refusedQuickly("tokenMint", () =>
    assert.deepEqual(problemsOf(alice.prepare(create({ tokenMint: long }))), ["not-in-marketplace:project"]));
  refusedQuickly("seller", () => assert.throws(() => sales.forSeller(long), { name: "TypeError", message: "Invalid seller identity" }));
  refusedQuickly("quoteMints", () => assert.throws(() => setup({ quoteMints: [long] }), TypeError));
  for (const field of ["seller", "tokenMint", "quoteMint"]) {
    show(listed({ [field]: long }));
    refusedQuickly("observed " + field, () =>
      assert.equal((sales.listing("listing-1") as { reason?: string }).reason, "unreadable"));
  }

  const shortest = "1".repeat(32), longest = address(255);
  assert.deepEqual([shortest.length, longest.length], [32, 44]);
  for (const seller of [shortest, longest]) assert.equal(sales.forSeller(seller).seller, seller, "both ends of the range still pass");
});

test("a listing that cannot be bought is unavailable everywhere, for the same reason", () => {
  const cases: readonly (readonly [string, SellListingUnavailableReason, object, ((s: ReturnType<typeof setup>) => void)?])[] = [
    ["sold", "sold", { soldUnits: 100n, removed: true }],
    ["removed after a part was sold", "removed", { soldUnits: 40n, removed: true }],
    ["expires this second", "expired", { expiresAt: NOW }],
    ["old reading", "stale", {}, s => { s.host.now += LIMIT - 5 + 1; }],
    ["reading from the future", "freshness-unknown", {}, s => { s.host.now -= 6; }],
    ["unaccepted payment asset", "quote-not-accepted", { quoteMint: JUNK }],
    ["project delisted later", "not-in-marketplace", {}, s => { s.market.delist("alpha", "listing-policy", "synthetic-reviewer", at); }],
    ["another token under a listed project", "not-in-marketplace", { tokenMint: HIDDEN }],
    ["Bark fee", "unreadable", { barkFeeBps: 1 }],
    ["Bark fee not stated", "unreadable", { barkFeeBps: undefined }],
    ["zero price", "unreadable", { terms: fixed(5n, 0n) }],
    ["oversold", "unreadable", { soldUnits: 110n }],
    ["negative sold amount", "unreadable", { soldUnits: -10n }],
    ["paid in the token itself", "unreadable", { quoteMint: ALPHA }],
    ["removal not stated", "unreadable", { removed: 0 }],
    ["fractional expiry", "unreadable", { expiresAt: NOW + 0.5 }],
  ];
  for (const [name, reason, changes, act] of cases) {
    const s = setup();
    s.show(listed(changes as Partial<SellListing>));
    act?.(s);
    const view = s.sales.listing("listing-1");
    assert.ok(view.state === "unavailable", name);
    assert.equal(view.reason, reason, name);
    assert.deepEqual(Object.keys(view), ["state", "id", "reason", "message"], name + ": no price to act on");
    const hit = s.sales.discovery().results.find(({ id }) => id === "alpha");
    if (name === "project delisted later") assert.equal(hit, undefined, "discovery drops the project itself");
    else assert.deepEqual([hit!.sale.offers, hit!.sale.unavailable], [[], { [reason]: 1 }], name);
    const page = s.alice.listings();
    assert.ok(page.state === "observed", name);
    if (reason === "unreadable") assert.deepEqual([page.listings, page.unreadable], [[], 1], name);
    else assert.deepEqual([page.listings[0]!.buyers, page.unreadable], [{ available: false, reason, message: view.message }, 0], name);
  }

  const { sales, show, host, saleOf } = setup();
  show(listed({ expiresAt: NOW + 1 }));
  assert.equal(sales.listing("listing-1").state, "available", "the last second still sells");
  host.now = NOW + LIMIT - 5;
  show(listed());
  host.snapshot = { ...host.snapshot!, observedAt: NOW - 5 };
  assert.equal(sales.listing("listing-1").state, "available", "exactly at the freshness limit");
  assert.deepEqual(sales.listing("nothing"), { state: "unavailable", id: "nothing", reason: "not-found", message: "There is no such listing." });
  show(listed(), listed({ seller: MALLORY, terms: fixed(1n, 1n) }));
  assert.equal((sales.listing("listing-1") as { reason?: string }).reason, "unreadable", "two listings with one id are both refused");
  assert.deepEqual(saleOf().unavailable, { unreadable: 2 });
});

test("an observed listing that expires beyond the maximum is not offered", () => {
  const message = "Bark cannot read this listing, so it is not offered.";
  const latest = NOW + MAX_SELL_LISTING_SECONDS, skew = 60;
  const { sales, alice, host, show, saleOf } = setup();
  const impossible = [["milliseconds", (NOW + DAY) * 1000], ["one second beyond the allowance", latest + skew + 1], ["the largest integer", Number.MAX_SAFE_INTEGER]] as const;
  for (const [name, expiresAt] of impossible) {
    show(listed({ expiresAt }));
    assert.deepEqual(sales.listing("listing-1"), { state: "unavailable", id: "listing-1", reason: "unreadable", message }, name + ": no price to act on");
    assert.deepEqual(saleOf(), { state: "none", reason: null, message: null, available: 0, offers: [], unavailable: { unreadable: 1 } }, name);
    const page = alice.listings();
    assert.ok(page.state === "observed", name);
    // On the network it has not ended, and its units are still there to take back. So the seller sees it, with the reason.
    assert.deepEqual([page.counts.active, page.unreadable], [1, 0], name);
    assert.deepEqual(page.listings.map(({ id, status, expiresAt: shown, buyers }) => [id, status, shown, buyers]),
      [["listing-1", "active", expiresAt, { available: false, reason: "unreadable", message }]], name);
  }

  // What a seller may choose is offered, also where the clock is a little behind the one that allowed it.
  const longest = landed(draftOf(alice.prepare(create({ expiresAt: latest }))));
  show(longest);
  assert.equal(sales.listing("listing-1").state, "available", "exactly at the maximum");
  assert.deepEqual([saleOf().state, saleOf().available, saleOf().unavailable], ["available", 1, {}]);
  host.now -= skew;
  show(longest);
  assert.equal(sales.listing("listing-1").state, "available", "the whole allowance");
  host.now -= 1;
  show(longest);
  assert.equal((sales.listing("listing-1") as { reason?: string }).reason, "unreadable", "one second more");

  // One bad listing hides no other. An ended one keeps its own status, and an old reading still offers nothing.
  host.now = NOW;
  const late = (id: string, changes: Partial<SellListing> = {}) => listed({ id, expiresAt: (NOW + DAY) * 1000, ...changes });
  show(late("late"), listed({ id: "good" }), late("sold", { soldUnits: 100n }), late("removed", { removed: true }));
  assert.deepEqual([saleOf().offers.map(({ id }) => id), saleOf().available, saleOf().unavailable],
    [["good"], 1, { unreadable: 1, sold: 1, removed: 1 }]);
  host.now += LIMIT;
  assert.deepEqual([saleOf().state, saleOf().reason, saleOf().available, saleOf().offers, saleOf().unavailable],
    ["unknown", "stale", null, [], { unreadable: 1, stale: 1, sold: 1, removed: 1 }]);
});

test("a seller can still remove or correct a listing with an impossible expiry", () => {
  const { alice, mallory, sales, show, host } = setup();
  const observed = listed({ soldUnits: 30n, expiresAt: (NOW + DAY) * 1000 });
  const remove = { action: "remove", listingId: "listing-1" } as const;
  show(observed);
  assert.equal((sales.listing("listing-1") as { reason?: string }).reason, "unreadable");
  const removal = draftOf(alice.prepare(remove));
  assert.ok(removal.action === "remove" && removal.offer === null);
  assert.deepEqual([removal.listingId, removal.returnedUnits, removal.basis], ["listing-1", 70n, { slot: 501, observedAt: NOW - 5, soldUnits: 30n }]);
  assert.deepEqual(problemsOf(mallory.prepare(remove)), ["not-your-listing:listing"]);

  const update = (expiresAt: number) => alice.prepare({ action: "update", listingId: "listing-1", terms: observed.terms, expiresAt });
  assert.deepEqual(problemsOf(update(observed.expiresAt)), ["invalid-expiry:expiry"], "the same mistake is not drafted again");
  const { offer } = draftOf(update(NOW + DAY));
  show({ ...observed, expiresAt: offer!.expiresAt });
  assert.equal(sales.listing("listing-1").state, "available", "corrected");

  show(observed);
  host.now += LIMIT;
  assert.equal(draftOf(alice.prepare(remove)).action, "remove", "also from an old reading");
});

test("without a usable reading discovery says unknown, never nothing for sale", () => {
  const good = { network: "devnet", slot: 1, observedAt: NOW, listings: [listed()] };
  const broken: readonly (readonly [string, () => unknown])[] = [
    ["none yet", () => null],
    ["reader failure", () => { throw new Error("private endpoint detail"); }],
    ["mainnet", () => ({ ...good, network: "mainnet-beta" })],
    ["other test network", () => ({ ...good, network: "localnet" })],
    ["bad slot", () => ({ ...good, slot: -1 })],
    ["bad time", () => ({ ...good, observedAt: Number.NaN })],
    ["no list", () => ({ ...good, listings: { length: 1 } })],
    ["over the limit", () => ({ ...good, listings: new Array(MAX_SELL_LISTINGS + 1).fill(listed()) })],
  ];
  for (const [name, snapshot] of broken) {
    const { sales, alice, market } = setup({ snapshot: snapshot as SellListingOptions["snapshot"] });
    const results = sales.discovery().results;
    assert.deepEqual(results.map(hit => hit.id), market.discovery().results.map(hit => hit.id), name + ": discovery itself still works");
    for (const { sale } of results) assert.deepEqual(sale, { state: "unknown", reason: "source-unavailable",
      message: "Bark cannot read the listings right now.", available: null, offers: [], unavailable: {} }, name);
    assert.equal((sales.listing("listing-1") as { reason?: string }).reason, "source-unavailable", name);
    assert.deepEqual(alice.listings(), { state: "unavailable", reason: "source-unavailable", message: "Bark cannot read the listings right now." }, name);
    assert.deepEqual(problemsOf(alice.prepare({ action: "remove", listingId: "listing-1" })), ["source-unavailable:listing"], name);
    draftOf(alice.prepare(create()));
  }
  const { show, host, saleOf } = setup();
  show(listed(), listed({ id: "listing-2", soldUnits: 100n }));
  host.now += LIMIT;
  assert.deepEqual([saleOf().state, saleOf().reason, saleOf().available, saleOf().unavailable], ["unknown", "stale", null, { stale: 1, sold: 1 }]);
  assert.deepEqual([saleOf("delta").state, saleOf("delta").reason], ["unknown", "stale"], "also for a project without listings");
});

test("offers are ordered by exact price and never move a project", () => {
  const { sales, show, market } = setup();
  // As doubles, both prices per unit are equal. The second is lower by one unit in 2^60.
  const near = 2n ** 60n;
  show(
    listed({ id: "b-tie", terms: fixed(10n, 5n) }), listed({ id: "a-tie", terms: lots(8n, 4n, 2n) }),
    listed({ id: "dear", terms: fixed(near, near * 3n) }), listed({ id: "less-dear", terms: fixed(near, near * 3n - 1n) }),
    listed({ id: "dollar", quoteMint: USD, terms: fixed(1_000n, 1n) }),
    ...Array.from({ length: MAX_SHOWN_OFFERS + 5 }, (_, n) =>
      listed({ id: "delta-" + String(n).padStart(2, "0"), projectId: "delta", tokenMint: DELTA, terms: fixed(1n, BigInt(100 - n)) })),
  );
  const results = sales.discovery("volume").results;
  assert.deepEqual(results.map(hit => hit.id), market.discovery("volume").results.map(hit => hit.id));
  const saleOf = (projectId: string) => results.find(hit => hit.id === projectId)!.sale;
  assert.equal(Number(near * 3n), Number(near * 3n - 1n));
  assert.deepEqual(saleOf("alpha").offers.map(offer => offer.id), ["a-tie", "b-tie", "less-dear", "dear", "dollar"]);
  const { offers, available } = saleOf("delta");
  assert.deepEqual([available, offers.length, offers[0]!.price.totalUnits, offers.at(-1)!.price.totalUnits], [25, 20, 76n, 95n]);
});

test("a seller changes, renews and removes a listing", () => {
  const { alice, host, show, market } = setup();
  const update = (terms: SellListingTerms, expiresAt = NOW + 2 * DAY) => alice.prepare({ action: "update", listingId: "listing-1", terms, expiresAt });
  const remove = () => draftOf(alice.prepare({ action: "remove", listingId: "listing-1" }));

  show(listed({ soldUnits: 30n }));
  const draft = draftOf(update(lots(110n, 20n, 15n)));
  assert.deepEqual([draft.action, draft.listingId, draft.basis], ["update", "listing-1", { slot: 501, observedAt: NOW - 5, soldUnits: 30n }]);
  assert.deepEqual([draft.offer!.price.units, draft.offer!.price.totalUnits], [80n, 60n], "only what is unsold gets the new price");
  assert.ok(immutable(draft));
  assert.deepEqual(problemsOf(update(lots(100n, 20n, 15n))), ["quantity-not-in-lots:quantity"]);
  assert.deepEqual(problemsOf(update(lots(30n, 10n, 7n))), ["below-sold:quantity"]);
  assert.deepEqual(problemsOf(update(lots(20n, 10n, 7n))), ["below-sold:quantity"]);
  assert.deepEqual(problemsOf(update(fixed(100n, 7n))), ["kind-changed:terms"], "also after a part was sold");
  assert.deepEqual(problemsOf(update(lots(100n, 10n, 7n), NOW + DAY)), ["nothing-changed:terms"]);
  assert.equal(draftOf(update(lots(100n, 10n, 7n))).offer!.expiresAt, NOW + 2 * DAY, "a new expiry alone is a change");
  const removal = remove();
  assert.ok(removal.action === "remove" && removal.offer === null && removal.returnedUnits === 70n);

  show(listed());
  assert.deepEqual(problemsOf(update(fixed(100n, 7n))), ["kind-changed:terms"]);
  show(listed({ expiresAt: NOW - 1 }));
  assert.equal(draftOf(update(lots(100n, 10n, 7n))).action, "update", "an expired listing can be renewed");
  assert.equal(remove().action, "remove");
  for (const [changes, code] of [[{ soldUnits: 100n }, "sold:listing"], [{ removed: true }, "removed:listing"], [{ barkFeeBps: 5 }, "unreadable:listing"]] as const) {
    show(listed(changes as Partial<SellListing>));
    assert.deepEqual(problemsOf(update(lots(100n, 10n, 8n))), [code]);
    assert.deepEqual(problemsOf(alice.prepare({ action: "remove", listingId: "listing-1" })), [code]);
  }

  show(listed());
  market.delist("alpha", "listing-policy", "synthetic-reviewer", at);
  host.now += LIMIT;
  assert.deepEqual(problemsOf(update(lots(100n, 10n, 8n))), ["not-in-marketplace:project", "stale:listing"]);
  assert.equal(remove().action, "remove", "a seller can leave with old data and after a delisting");
});

test("a seller pages through active, expired, sold and removed listings", () => {
  const { alice, host, show } = setup();
  const own = Array.from({ length: 7 }, (_, n) => listed({ id: "listing-" + n, ...(n === 1 ? { expiresAt: NOW } : n === 2 ? { soldUnits: 100n }
    : n === 3 ? { removed: true } : n === 4 ? { projectId: "delta", tokenMint: DELTA } : {}) }));
  show(...[...own].reverse(), listed({ id: "foreign", seller: MALLORY }), listed({ id: "bad", expiresAt: -1 }), null, "text");
  const page = (query?: Parameters<typeof alice.listings>[0]) => {
    const result = alice.listings(query);
    assert.ok(result.state === "observed");
    return result;
  };
  host.searches.length = 0;
  const all = page();
  assert.deepEqual(all.listings.map(({ id, status, buyers }) => [id, status, buyers.available]), [["listing-0", "active", true],
    ["listing-1", "expired", false], ["listing-2", "sold", false], ["listing-3", "removed", false], ["listing-4", "active", true],
    ["listing-5", "active", true], ["listing-6", "active", true]]);
  assert.deepEqual([all.counts, all.unreadable, all.nextAfter, all.age.freshness], [{ active: 4, expired: 1, sold: 1, removed: 1 }, 1, null, "fresh"]);
  assert.deepEqual(host.searches, [ALPHA, DELTA], "each token is looked up once");
  assert.deepEqual([all.listings[1]!.price!.totalUnits, all.listings[2]!.price, all.listings[3]!.price], [70n, null, null]);
  const seen: string[] = [];
  let after: string | undefined;
  do {
    const next = page({ status: "active", limit: 3, ...(after === undefined ? {} : { after }) });
    assert.deepEqual(next.counts, all.counts, "counts cover every page and status");
    seen.push(...next.listings.map(({ id }) => id));
    after = next.nextAfter ?? undefined;
  } while (after !== undefined);
  assert.deepEqual(seen, ["listing-0", "listing-4", "listing-5", "listing-6"]);
  for (const query of [{ limit: 0 }, { limit: 101 }, { limit: 1.5 }, { status: "hidden" }, { after: 1 }])
    assert.throws(() => alice.listings(query as object), { name: "TypeError", message: "Invalid listing query" });
});

test("the marketplace's compliance gate covers every buyer answer and every offer", () => {
  const { sales, alice, show, host } = setup({ market: { search() { throw new CompliancePendingError("promotion"); } } });
  show(listed(), listed({ id: "listing-2", removed: true }), listed({ id: "listing-3", soldUnits: 100n }));
  const closed = { code: "compliance-pending", category: "promotion" };
  for (const read of [() => sales.search("alpha"), () => sales.discovery(), () => alice.prepare(create()),
    ...["listing-1", "listing-2", "listing-3", "nothing"].map(id => () => sales.listing(id)),
    () => alice.prepare({ action: "update", listingId: "listing-1", terms: lots(100n, 10n, 8n), expiresAt: NOW + DAY })]) assert.throws(read, closed);
  assert.equal(draftOf(alice.prepare({ action: "remove", listingId: "listing-1" })).action, "remove", "leaving publishes nothing");
  host.snapshot = null;
  assert.throws(() => sales.listing("listing-1"), closed);
});

test("invalid host settings and clocks fail closed", () => {
  for (const changes of [{ network: "mainnet-beta" }, { quoteMints: [] }, { quoteMints: [SOL, SOL] }, { quoteMints: ["sol"] }, { quoteMints: undefined },
    { quoteMints: Array.from({ length: 9 }, (_, n) => address(40 + n)) }, { freshnessLimitSeconds: undefined }, { freshnessLimitSeconds: -1 },
    { snapshot: null }, { clock: null }, { market: {} }])
    assert.throws(() => setup(changes as unknown as Partial<SellListingOptions>), { name: "TypeError", message: "Invalid sell listing options" });
  for (const now of [Number.NaN, -1, null, undefined, Infinity]) {
    const { sales, alice } = setup({ clock: () => now as number });
    for (const act of [() => sales.discovery(), () => alice.prepare(create()), () => alice.listings()])
      assert.throws(act, { name: "TypeError", message: "Invalid marketplace clock" });
  }
  const quoteMints = [SOL];
  const { saleOf, show } = setup({ quoteMints });
  quoteMints.push(JUNK);
  show(listed({ quoteMint: JUNK }));
  assert.deepEqual(saleOf().unavailable, { "quote-not-accepted": 1 }, "the accepted assets are fixed at start");
});
