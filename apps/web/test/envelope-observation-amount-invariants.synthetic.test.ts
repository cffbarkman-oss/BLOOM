// Class C1 invariants (Wave 12); devnet/synthetic only; nothing here is cleared for mainnet or real funds.
// Pins the implemented behaviour of the web presenters and fixtures. A "Current behaviour" comment
// marks an edge that is recorded as it is today, not endorsed.
import { createHash } from "node:crypto";
import assert from "node:assert/strict";
import test from "node:test";
import fc from "fast-check";
import { amountText, type DisplayAmount } from "../src/amount.js";
import { fixtureEnvelope, fixtureId, unwrapFixture, type FixtureEnvelope } from "../src/fixture-envelope.synthetic.js";
import { listingHistory } from "../src/listing-history.synthetic.js";
import { observationAge, observationState, scenarioObservation, type ArchiveObservation } from "../src/observation.synthetic.js";
import { releaseTwoTitles } from "../src/release-two.js";
import { titles } from "../src/screen-titles.js";

const UNKNOWN_AMOUNT = "Unknown amount";
const REVIEW = Date.UTC(2026, 11, 3, 14) / 1000;
const WINDOW = 3600;
const DAY = 86400;
const QUALIFICATION = {name: "Error", message: "Source qualification missing"};
const INVALID = {name: "Error", message: "Invalid observation"};
const base = new URL("http://127.0.0.1:4173/market/search?q=fin&limit=2");

function shown(decimal: unknown, decimals: unknown = 9, asset = "fixture:ORC"): string {
  return amountText({status: "observed", decimal, decimals, asset} as DisplayAmount);
}
function reply(body: unknown, headers: Record<string, string> = {"x-bark-synthetic": "true"}, status = 200): Response {
  return Response.json(body, {status, headers});
}
function sha256(text: string): string { return createHash("sha256").update(text).digest("hex"); }
function seen(age: number, examined = 2, total: number | null = 2): ArchiveObservation {
  return {observedAt: REVIEW - age, examined, total};
}

test("amountText keeps zero, sub-unit and huge decimals digit for digit", () => {
  const huge = "340282366920938463463374607431768211455";
  assert.ok(BigInt(huge) > BigInt(Number.MAX_SAFE_INTEGER));
  for (const [decimal, decimals] of [
    ["0", 0], ["0.0", 1], ["0.000000000", 9], ["0.000000001", 9], ["1.10", 2], ["9007199254740993", 0],
    ["9007199254740993.000000001", 9], [huge, 0], [huge + ".000000000000000001", 18], ["0." + "0".repeat(254) + "1", 255],
  ] as const) assert.equal(shown(decimal, decimals), decimal + " fixture:ORC");
});

test("amountText never shows a negative, exponent, non-finite or loose decimal", () => {
  for (const decimal of ["-0", "-1", "-0.5", "+1", "1e9", "1E-9", "NaN", "Infinity", "-Infinity", "0x10", "00", "01.5",
    ".5", "5.", "1.2.3", "1,000", "1_000", " 1", "1 ", "1\n", "", ".", "\u0661", "1n"]) {
    assert.equal(shown(decimal), UNKNOWN_AMOUNT, JSON.stringify(decimal));
  }
  for (const decimal of [0, 1.5, Number.NaN, Number.POSITIVE_INFINITY, 1n, null, undefined, ["1"], {}]) {
    assert.equal(shown(decimal), UNKNOWN_AMOUNT, String(decimal));
  }
});

test("amountText accepts at most the declared decimals and only a whole count from 0 to 255", () => {
  for (const decimals of [0, 1, 6, 9, 18, 255]) {
    const exact = decimals ? "1." + "7".repeat(decimals) : "1";
    assert.equal(shown(exact, decimals), exact + " fixture:ORC");
    assert.equal(shown(decimals ? exact + "7" : "1.7", decimals), UNKNOWN_AMOUNT);
  }
  // Fewer digits than declared are shown as given, never padded.
  assert.equal(shown("1.5", 9), "1.5 fixture:ORC");
  for (const decimals of [-1, 256, 1.5, Number.NaN, Number.POSITIVE_INFINITY, "9", null, undefined]) {
    assert.equal(amountText({status: "observed", decimal: "1", decimals, asset: "fixture:ORC"} as DisplayAmount), UNKNOWN_AMOUNT, String(decimals));
  }
});

test("amountText needs a named asset and keeps pending and unknown apart from zero", () => {
  for (const asset of ["", " ", "\t\n", "\u00a0"]) assert.equal(shown("1", 9, asset), UNKNOWN_AMOUNT);
  // Current behaviour: a non-blank asset is shown untrimmed.
  assert.equal(shown("1", 9, " ORC "), "1  ORC ");
  assert.equal(amountText({status: "frontier-pending", item: "F3"}), "Frontier pending · F3");
  // Current behaviour: an empty pending item still reads as pending, with nothing named.
  assert.equal(amountText({status: "frontier-pending", item: ""}), "Frontier pending · ");
  assert.equal(amountText({status: "unknown"}), UNKNOWN_AMOUNT);
  // Only an observed status may show its value.
  for (const status of ["unknown", "unavailable", "", undefined]) {
    assert.equal(amountText({status, decimal: "5", decimals: 0, asset: "fixture:ORC"} as unknown as DisplayAmount), UNKNOWN_AMOUNT);
  }
});

test("amountText output for arbitrary text is either the exact input or the unknown label", () => {
  const text = fc.oneof(fc.string(), fc.stringMatching(/^[-+]?[0-9]{0,4}[.e,]?[0-9]{0,4}$/), fc.double().map(String));
  fc.assert(fc.property(text, fc.integer({min: 0, max: 6}), (decimal, decimals) => {
    // Independent character-level oracle: no regular expression shared with the source.
    const [whole, fraction, ...rest] = decimal.split(".");
    const digits = (part: string) => part.length > 0 && [...part].every(c => c >= "0" && c <= "9");
    const valid = rest.length === 0 && digits(whole) && (whole === "0" || whole[0] !== "0") &&
      (fraction === undefined || digits(fraction) && fraction.length <= decimals);
    assert.equal(shown(decimal, decimals), valid ? decimal + " fixture:ORC" : UNKNOWN_AMOUNT);
  }), {seed: 20261223, numRuns: 2000});
});

test("fixtureId binds the ordered path and query, ignoring origin and hash", () => {
  assert.equal(fixtureId(base), "r2.synthetic/market/search?q=fin&limit=2");
  assert.equal(fixtureId(new URL("http://127.0.0.1")), "r2.synthetic/");
  for (const other of ["/market/search?limit=2&q=fin", "/market/search?q=fin", "/market/search/?q=fin&limit=2", "/market/Search?q=fin&limit=2"]) {
    assert.notEqual(fixtureId(new URL(other, base)), fixtureId(base), other);
  }
  // Current behaviour: the identifier names the route only, so it does not tell two hosts apart.
  assert.equal(fixtureId(new URL("https://other.invalid:8443/market/search?q=fin&limit=2#top")), fixtureId(base));
});

test("fixtureEnvelope hashes the exact JSON it carries and writes bigint as a decimal string", async () => {
  const value = {units: 9007199254740993n, nested: [{negative: -1n}, null, "Noël 🐕"], dropped: undefined};
  const before = structuredClone(value);
  const envelope = await fixtureEnvelope(base, "devnet", value);
  const data = {units: "9007199254740993", nested: [{negative: "-1"}, null, "Noël 🐕"]};
  assert.deepEqual(envelope, {synthetic: true, profile: "devnet", fixtureId: fixtureId(base),
    contentHash: sha256(JSON.stringify(data)), data});
  assert.deepEqual(value, before);
  value.nested.length = 0;
  assert.deepEqual(envelope.data, data, "the envelope holds a copy");
  // Pinned digest of the two bytes "{}", so the hash cannot change together with the helper above.
  assert.equal((await fixtureEnvelope(base, "test", {})).contentHash, "44136fa355b3678a1146ad16f7e8649e94fb4fc21fe77e8310c060f61caaff8a");
  // Current behaviour: JSON turns a non-finite number into null before hashing.
  assert.deepEqual((await fixtureEnvelope(base, "test", {price: Number.NaN})).data, {price: null});
  await assert.rejects(fixtureEnvelope(base, "test", undefined), {name: "SyntaxError"});
});

test("a wrapped payload unwraps to the same data for every profile and JSON value", async () => {
  await fc.assert(fc.asyncProperty(fc.jsonValue(), fc.constantFrom("test", "localnet", "devnet"), async (value, profile) => {
    // Taken before wrapping, so a wrapper that changes its input in place cannot pass.
    const expectedJson = JSON.stringify(value);
    const envelope = await fixtureEnvelope(base, profile, value);
    const observed: FixtureEnvelope[] = [];
    const response = await unwrapFixture(reply(envelope), base, body => { observed.push(body); });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("x-bark-synthetic"), "true");
    // Compared with the inputs, not with the envelope, so a wrapper that rewrites them cannot pass.
    assert.equal(envelope.profile, profile);
    assert.equal(await response.text(), expectedJson);
    assert.deepEqual(observed, [JSON.parse(JSON.stringify(envelope))]);
  }), {seed: 20261223, numRuns: 200});
});

test("unwrapFixture rejects each tampered field and never reports it as observed", async () => {
  const good = await fixtureEnvelope(base, "test", {amount: "10", items: [1, 2]});
  const {data: _data, ...withoutData} = good;
  let observed = 0;
  const unwrap = (response: Response, url = base) => unwrapFixture(response, url, () => { observed++; });
  const tampered: Record<string, unknown> = {
    "not synthetic": {...good, synthetic: false},
    "synthetic as text": {...good, synthetic: "true"},
    "mainnet profile": {...good, profile: "mainnet"},
    "missing profile": {...good, profile: undefined},
    "other fixture": {...good, fixtureId: good.fixtureId + "0"},
    "changed amount": {...good, data: {amount: "11", items: [1, 2]}},
    "changed order": {...good, data: {items: [1, 2], amount: "10"}},
    "added field": {...good, data: {amount: "10", items: [1, 2], extra: null}},
    "upper-case hash": {...good, contentHash: good.contentHash.toUpperCase()},
    "short hash": {...good, contentHash: good.contentHash.slice(0, -1)},
    "missing hash": {...good, contentHash: undefined},
    "missing data": withoutData,
    "null body": null,
    "bare data": good.data,
  };
  for (const [name, body] of Object.entries(tampered)) await assert.rejects(unwrap(reply(body)), QUALIFICATION, name);
  for (const flag of ["false", "TRUE", "1", ""]) {
    await assert.rejects(unwrap(reply(good, {"x-bark-synthetic": flag})), QUALIFICATION, flag);
  }
  await assert.rejects(unwrap(reply(good, {})), QUALIFICATION);
  for (const other of ["/market/search?q=fin", "/market/search?limit=2&q=fin", "/market/discovery"]) {
    await assert.rejects(unwrap(reply(good), new URL(other, base)), QUALIFICATION, other);
  }
  await assert.rejects(unwrap(new Response("{", {headers: {"x-bark-synthetic": "true"}})), {name: "SyntaxError"});
  assert.equal(observed, 0);
  await unwrap(reply(good));
  assert.equal(observed, 1);
});

test("the content hash detects changes but does not authenticate the sender", async () => {
  const good = await fixtureEnvelope(base, "test", {amount: "10"});
  const data = {amount: "11"};
  await assert.rejects(unwrapFixture(reply({...good, data}), base), QUALIFICATION);
  // Current behaviour: the digest has no key, so data replaced together with its hash is accepted.
  const rehashed = {...good, data, contentHash: sha256(JSON.stringify(data))};
  assert.deepEqual(await (await unwrapFixture(reply(rehashed), base)).json(), data);
});

test("unwrapFixture returns a failed response untouched and keeps other success codes", async () => {
  for (const status of [400, 404, 500, 503]) {
    const failed = reply({error: "synthetic"}, {}, status);
    const result = await unwrapFixture(failed, base, () => assert.fail("a failed read is not an observation"));
    assert.equal(result, failed);
    assert.equal(result.bodyUsed, false);
  }
  const created = await unwrapFixture(reply(await fixtureEnvelope(base, "test", [1]), {"x-bark-synthetic": "true", "x-trace": "fixture"}, 201), base);
  assert.equal(created.status, 201);
  assert.equal(created.headers.get("x-trace"), "fixture");
  assert.deepEqual(await created.json(), [1]);
});

test("observationAge counts whole seconds back from the frozen review clock", () => {
  for (const age of [0, 1, WINDOW - 1, WINDOW, WINDOW + 1, DAY, REVIEW]) assert.equal(observationAge(seen(age)), age);
  // Current behaviour: age alone does not validate; observationState refuses these.
  assert.equal(observationAge(seen(-1)), -1);
  assert.ok(Number.isNaN(observationAge({...seen(0), observedAt: Number.NaN})));
});

test("observationState turns stale one second past the window and stays stale", () => {
  for (const [age, state] of [[0, "archive"], [1, "archive"], [WINDOW - 1, "archive"], [WINDOW, "archive"],
    [WINDOW + 1, "stale"], [DAY, "stale"], [REVIEW, "stale"]] as const) {
    assert.equal(observationState(seen(age)), state, String(age));
  }
  for (let age = 0; age <= 2 * WINDOW; age++) {
    assert.equal(observationState(seen(age)), age <= WINDOW ? "archive" : "stale", String(age));
  }
});

test("observationState calls incomplete coverage partial, and stale takes precedence", () => {
  assert.equal(observationState(seen(0, 0, 0)), "archive");
  assert.equal(observationState(seen(0, 2, 3)), "partial");
  assert.equal(observationState(seen(0, 0, null)), "partial");
  assert.equal(observationState(seen(WINDOW, 2, null)), "partial");
  assert.equal(observationState(seen(WINDOW + 1, 2, 3)), "stale");
  assert.equal(observationState(seen(WINDOW + 1, 2, null)), "stale");
});

test("observationState refuses future, negative, fractional and impossible readings", () => {
  const bad: Record<string, unknown> = {
    "one second ahead": seen(-1),
    "before the epoch": {...seen(0), observedAt: -1},
    "fractional time": seen(0.5),
    "milliseconds": {...seen(0), observedAt: REVIEW * 1000},
    "time as text": {...seen(0), observedAt: String(REVIEW)},
    "missing time": {...seen(0), observedAt: undefined},
    "negative examined": seen(0, -1),
    "fractional examined": seen(0, 1.5),
    "unsafe examined": seen(0, Number.MAX_SAFE_INTEGER + 1, null),
    "total below examined": seen(0, 3, 2),
    "fractional total": seen(0, 2, 2.5),
    "missing total": {...seen(0), total: undefined},
    "stale with bad coverage": seen(DAY, 3, 2),
  };
  for (const time of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) bad["time " + time] = {...seen(0), observedAt: time};
  for (const [name, value] of Object.entries(bad)) assert.throws(() => observationState(value as ArchiveObservation), INVALID, name);
});

test("scenarioObservation returns a frozen copy that changes only the named condition", () => {
  const fresh = seen(10, 2, 5);
  const stale = scenarioObservation(fresh, "stale"), partial = scenarioObservation(fresh, "partial");
  assert.equal(observationAge(stale), DAY + 10);
  assert.deepEqual(stale, seen(DAY + 10, 2, 5));
  assert.deepEqual(partial, seen(10, 2, null));
  for (const copy of [stale, partial]) {
    assert.notEqual(copy, fresh);
    assert.ok(Object.isFrozen(copy));
    assert.throws(() => { (copy as ArchiveObservation).examined = 9; }, TypeError);
  }
  assert.deepEqual(fresh, seen(10, 2, 5));
  assert.equal(Object.isFrozen(fresh), false);
});

test("listingHistory returns the whole synthetic appeal record with ordered times", () => {
  const history = listingHistory();
  assert.deepEqual(history, {
    synthetic: true, profile: "test", project: "fixture-oriole",
    asset: {chain: "solana-localnet", address: "fixture-ORI"},
    decision: "refused", decidedAt: "2026-12-03T14:02:00.000Z", appealedAt: "2026-12-03T14:03:00.000Z",
    outcome: "reconsideration-requested", reviewedAt: "2026-12-03T14:04:00.000Z", state: "rejected",
  });
  for (const [key, value] of Object.entries(history)) assert.ok(value !== undefined && value !== "", key);
  const times = [history.decidedAt, history.appealedAt, history.reviewedAt].map(Date.parse);
  assert.ok(times[0] < times[1] && times[1] < times[2]);
});

test("listingHistory rebuilds its record, so a changed copy cannot reach the next reader", () => {
  const first = listingHistory(), expected = structuredClone(first);
  assert.notEqual(first, listingHistory());
  first.project = "changed";
  // Current behaviour: the outer record is a plain object, isolated by rebuilding and not by freezing.
  assert.equal(first.project, "changed");
  Reflect.set(first.asset, "address", "changed");
  assert.deepEqual(listingHistory(), expected);
});

test("titles name every release page once, with trimmed and distinct text", () => {
  const entries = Object.entries(titles);
  assert.equal(entries.length, 22);
  for (const [page, title] of entries) {
    assert.match(page, /^[a-z]+$/);
    assert.ok(typeof title === "string" && title.length > 0 && title === title.trim(), page);
  }
  assert.equal(new Set(entries.map(([, title]) => title)).size, entries.length);
  // No first-release page overrides a second-release title.
  for (const [page, title] of Object.entries(releaseTwoTitles)) assert.equal(titles[page as keyof typeof titles], title);
  assert.equal(entries.length - Object.keys(releaseTwoTitles).length, 11);
  assert.equal(titles.review, "Quote review");
  assert.equal(titles.listing, "Listing review");
});
