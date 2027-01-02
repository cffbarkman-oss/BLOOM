import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, test } from "node:test";
import {
  buildIntelligence, buildMarketplace, buildR2Community, buildR2Moderation, buildR2Profile, buildTerminal, conditionalEvidence,
  marketObservation, observedSocialFact, screenedMarketText, selectPaperSnapshot, socialTimestamp,
  type MarketObservation, type MarketProjectSource, type PaperViewSnapshotSource, type PreviewRequest, type PreviewSource,
  type R2Announcement, type R2CommunityEvent, type R2Discussion, type R2ModerationCases, type ResearchSource,
} from "../src/index.js";

/** Every value in this file is synthetic. */
const time = 1798453230.123;
const whole = "1798453230";

/** Each usable time with the whole second that a string field shows for it. */
const usable: readonly (readonly [number, string])[] = [
  [Date.parse("2026-12-28T10:20:30.123Z") / 1000, whole], [Date.parse("2026-12-28T10:20:30.999Z") / 1000, whole], [1798453230, whole],
  [0, "0"], [-0, "0"], [Number.MIN_VALUE, "0"], [0.999, "0"], [1.5, "1"],
  [2 ** 52 - 0.5, "4503599627370495"], [Number.MAX_SAFE_INTEGER, "9007199254740991"],
];
const unusable: readonly unknown[] = [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, -1, -1.5, -0.999, -0.001,
  -Number.MIN_VALUE, 2 ** 53, Number.MAX_VALUE, undefined, "", "1.5", whole, true, 1n, [1.5], { valueOf: () => 1.5 }, new Date(1500)];

function frozen<T>(value: T): T {
  if (typeof value === "object" && value !== null && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const item of Object.values(value)) frozen(item);
  }
  return value;
}
const known = <T>(value: T, method = "synthetic.measurement"): MarketObservation<T> => ({ kind: "fact", state: "observed", value,
  source: "synthetic-fixture", observedAt: time, method, coverage: { examined: 1, total: null }, confidence: null, modelCard: null });
const conditional = (observedAt: unknown) => conditionalEvidence({ state: "observed" as const, value: "synthetic", source: "synthetic-fixture",
  observedAt: observedAt as number, confidence: null, coverage: { examined: 1, total: 1 }, method: "synthetic.time", kind: "fact" },
  "synthetic.fallback", value => value);

describe("observation times in the R2 views", () => {
  test("every view accepts the same times, and a whole-second field shows the floor", () => {
    for (const [at, seconds] of usable) {
      const label = String(at);
      assert.equal(socialTimestamp(at), seconds, label);
      assert.deepEqual(observedSocialFact("synthetic", "community.synthetic-query", at), { state: "observed", value: "synthetic",
        source: "community.synthetic-query", observedAt: seconds, coverage: "observed", confidence: null }, label);
      const fact = conditional(at);
      assert.deepEqual([fact.state, fact.value, fact.observedAt], ["observed", "synthetic", seconds], label);
      // A number field keeps the fraction, and its floor is the second that the other views show.
      const shown = marketObservation({ ...known("synthetic"), observedAt: at }, value => value).observedAt;
      assert.ok(Object.is(shown, at), label);
      assert.equal(BigInt(Math.floor(shown!)).toString(), seconds, label);
    }
  });

  test("every view refuses the same unusable times and publishes no value with them", () => {
    for (const value of unusable) {
      const label = typeof value + " " + String(value), at = value as number;
      assert.throws(() => socialTimestamp(at), { message: "Invalid synthetic social observation time" }, label);
      assert.throws(() => observedSocialFact("synthetic", "community.synthetic-query", at), Error, label);
      const fact = conditional(at);
      assert.deepEqual([fact.state, fact.value, fact.observedAt], ["unavailable", null, null], label);
      assert.throws(() => marketObservation({ ...known("synthetic"), observedAt: at }, x => x), TypeError, label);
    }
  });

  test("social views keep facts observed at a fractional time and stay labelled synthetic", () => {
    const attribution = { origin: "bark", verification: { state: "unknown" }, statement: "user-statement", endorsement: "not-implied" } as const;
    const post = { projectId: "synthetic-project", content: [{ kind: "text", text: "Synthetic" }], createdAt: socialTimestamp(time), attribution } as const;
    const announcements: readonly R2Announcement[] = [{ ...post, id: "synthetic-a", kind: "announcement", authorRole: "creator" }];
    const discussion: readonly R2Discussion[] = [{ ...post, id: "synthetic-b", kind: "chat" }];
    const feed: readonly R2CommunityEvent[] = [{ id: "synthetic-c", projectId: "synthetic-project", sequence: "1",
      recordedAt: socialTimestamp(time), kind: "community-post" }];
    const cases: R2ModerationCases = { actions: [], appeals: [] };
    frozen([announcements, discussion, feed, cases]);

    const community = buildR2Community("demo", "synthetic-project",
      observedSocialFact(announcements, "community.synthetic-query", time),
      observedSocialFact(discussion, "community.synthetic-query", time, true),
      observedSocialFact(feed, "community.synthetic-query", time));
    const profile = buildR2Profile("demo", false, {
      identity: observedSocialFact({ handle: "synthetic", displayName: "Synthetic", bio: [] }, "social.synthetic-profile", time) });
    const moderation = buildR2Moderation("demo", null, undefined, observedSocialFact(cases, "social.synthetic-moderation", time));

    const facts = [community.data?.announcements, community.data?.discussion, community.data?.feed, profile.data?.identity, moderation.data?.social];
    assert.deepEqual(facts.map(fact => [fact?.state, fact?.observedAt]), facts.map(() => ["observed", whole]));
    assert.deepEqual(facts.map(fact => fact?.coverage), ["observed", "truncated", "observed", "observed", "observed"]);
    assert.deepEqual(community.data?.announcements.value, announcements);
    assert.equal(moderation.state, "empty");
    for (const view of [community, profile, moderation]) {
      assert.deepEqual([view.synthetic, view.action], [true, "blocked"]);
      // Still a whole-second string, so older clients can read it.
      const wire = JSON.stringify(view);
      for (const [, value] of wire.matchAll(/"(?:observedAt|createdAt|recordedAt)":("[^"]*"|[^,}]*)/g)) assert.match(value!, /^(null|"(0|[1-9][0-9]*)")$/);
      assert.ok(wire.includes(whole) && !wire.includes(".123"));
    }
  });
});

const age = { observedAt: time, asOf: time + 0.5, ageSeconds: 0.5, limitSeconds: null, freshness: "unknown" as const };
const fieldAges = { name: age, symbol: age, address: age, stage: age, rankingInputs: { recency: age, volume: age, holders: age, graduationProgress: age } };
const reference = { id: "synthetic-origin", source: "synthetic-fixture", observedAt: "2026-12-28T10:20:30.123Z" };
const listing = known({ status: "listed", admission: { state: "admitted", reason: "bark-origin-observed", evidenceReferences: [reference] },
  originState: "observed", delistReason: null,
  history: [{ action: "admission", at: reference.observedAt, reason: "bark-origin-observed", status: "listed" }] } as const);
const candle = { time, open: 1, high: 1, low: 1, close: 1, trades: 1 };
const marker = { time, kind: "launch" as const, label: "Synthetic launch" };
const trade = { id: "synthetic-trade", blockTime: time, price: known(1), side: known("buy" as const), pool: known("synthetic-pool") };
const project: MarketProjectSource = {
  id: "synthetic-project", name: known("Synthetic Token"), symbol: known("SYN"), address: known({ chain: "solana-localnet", address: "synthetic-mint" }),
  rankingInputs: { recency: known(time), volume: known(0), holders: known(0), graduationProgress: known(0) }, listing, commitment: "confirmed",
  stage: known("published"), group: "new", projectionAge: age, fieldAges: { ...fieldAges, priceUsd: age, liquidityUsd: age, chart: age, history: age },
  streamCoverage: known({ chain: "solana-localnet", commitment: "confirmed", window: { from: 1, to: 2 }, coverage: "partial", missingSlots: 0, gaps: [] } as const),
  priceUsd: known(0.2), liquidityUsd: known(1), chart: known({ interval: "1m", candles: [candle], markers: [marker] }), history: known([known(trade)]),
};
const metrics: MarketObservation<unknown> = { ...known({ mint: "synthetic-mint", trades: 1, buys: 1, sells: 0, reportedAttributed: 0, reportedUnattributed: 1,
  amountIncomplete: 0, uniqueTraders: 1, firstTradeAt: time, lastTradeAt: time + 0.25, orderUnknown: false }, "market-intel.deriveTokenMetrics"),
  kind: "interpretation", modelCard: { detector: "market-intel.deriveTokenMetrics", labels: { total: 1, rug: 0, unclear: 1, survivor: 0 },
    heldOutValidated: false, calibrationReference: null, caveats: ["Synthetic caveat"] } };
const research: ResearchSource = { projectId: project.id, state: "observed", coverage: { examined: 1, total: null }, projectionAge: age, bundle: {
  subject: { kind: "token", mint: "synthetic-mint" }, asOf: time + 0.5, entries: [metrics], grade: { freshness: [{ index: 0, observedAt: time, ageSeconds: 0.5 }] } } };

describe("the market view under the shared time rule", () => {
  test("a fraction stays exact in every time field and no input is changed", () => {
    const before = structuredClone([project, research]);
    frozen([project, research]);
    const terminal = buildTerminal("demo", project).data;
    assert.equal(terminal?.project.rankingInputs.recency.value, time);
    assert.deepEqual(terminal?.project.projectionAge, age);
    assert.deepEqual([terminal?.chart.value?.candles[0]?.time, terminal?.chart.value?.markers[0]?.time], [time, time]);
    assert.equal(terminal?.history.value?.[0]?.value?.blockTime, time);
    const intelligence = buildIntelligence("demo", project, research).data?.research;
    assert.equal(intelligence?.asOf, time + 0.5);
    assert.deepEqual([intelligence?.interpretations[0]?.observation.observedAt, intelligence?.interpretations[0]?.ageSeconds], [time, 0.5]);
    const value = intelligence?.interpretations[0]?.observation.value;
    assert.ok(value && "firstTradeAt" in value);
    assert.deepEqual([value.firstTradeAt, value.lastTradeAt], [time, time + 0.25]);
    assert.deepEqual([project, research], before);
  });

  test("a time past the safe range is refused in every time field", () => {
    const late = 2 ** 53, lateAge = { ...age, asOf: late };
    const changes: readonly Partial<MarketProjectSource>[] = [
      { projectionAge: lateAge }, { projectionAge: { ...age, observedAt: late } }, { fieldAges: { ...project.fieldAges, chart: lateAge } },
      { rankingInputs: { ...project.rankingInputs, recency: known(late) } },
      { chart: known({ interval: "1m", candles: [{ ...candle, time: late }], markers: [] }) },
      { chart: known({ interval: "1m", candles: [], markers: [{ ...marker, time: late }] }) },
      { history: known([known({ ...trade, blockTime: late })]) },
    ];
    for (const change of changes) assert.throws(() => buildTerminal("demo", { ...project, ...change }), TypeError, Object.keys(change)[0]);
    const bundle = research.bundle!;
    const entry = (fields: object) => [{ ...metrics, value: { ...metrics.value as object, ...fields } }];
    for (const change of [{ asOf: late }, { entries: entry({ firstTradeAt: late }) }, { entries: entry({ lastTradeAt: late }) }])
      assert.throws(() => buildIntelligence("demo", project, { ...research, bundle: { ...bundle, ...change } }), TypeError, Object.keys(change)[0]);
  });

  test("an age or an age limit is a duration, so the time range does not bind it", () => {
    const long = { ...age, ageSeconds: 2 ** 53, limitSeconds: 2 ** 60 };
    assert.deepEqual(buildTerminal("demo", { ...project, projectionAge: long }).data?.project.projectionAge, long);
    for (const ageSeconds of [-0.5, Number.NaN, Number.POSITIVE_INFINITY])
      assert.throws(() => buildTerminal("demo", { ...project, projectionAge: { ...age, ageSeconds } }), TypeError);
  });
});

test("paper records keep whole milliseconds, which already hold the fraction of a second", () => {
  const atMs = 1798453230123;
  const result = { mode: "paper" as const, disclosure: { simulated: true, verification: "not-verified", model: "reference-naive",
    latencyModel: { kind: "seeded-fixed", delayMs: 107 }, impactModel: "quote-only-no-additional-impact", seed: 7,
    statement: "Simulated results only; not live or verified performance." } as const };
  const snapshot = (openedAtMs: number): PaperViewSnapshotSource => {
    const account = { ...result, id: "paper:account:synthetic", creatorId: "synthetic-creator", openedAtMs, resetFrom: null, quoteAsset: "paper-usd-cent" as const };
    return { ...result, account, status: "active", orders: [], fills: [],
      balance: { ...result, accountId: account.id, quoteAsset: account.quoteAsset, quoteUnits: 1n, baseBalances: [] },
      receipts: [{ ...result, id: "paper:receipt:synthetic", accountId: account.id, atMs: openedAtMs, kind: "founding-allocation", account, quoteUnits: 1n }] };
  };
  const binding = { accountId: "paper:account:synthetic", creatorId: "synthetic-creator" };
  const selected = selectPaperSnapshot(snapshot(atMs), binding);
  assert.deepEqual([selected.account.openedAtMs, selected.recordedThroughMs, selected.receipts.rows[0]?.atMs], [atMs, atMs, atMs]);
  assert.equal(socialTimestamp(atMs / 1000), whole);
  for (const bad of [atMs + 0.5, -1, Number.NaN]) assert.throws(() => selectPaperSnapshot(snapshot(bad), binding), TypeError);
});

/** Each draws nothing where it stands. */
const invisibleMarks = ["\u00ad", "\u034f", "\u180e", "\u200b", "\u200c", "\u200d", "\u2060", "\u2800", "\u3164", "\ufe0f", "\ufeff", "\u{e0061}"];
/** Each breaks or reorders the text around it. */
const disruptiveMarks = ["\u0000", "\n", "\u007f", "\u0085", "\u009b", "\u061c", "\u200e", "\u200f", "\u2028", "\u2029", "\u202e", "\u2066", "\u2069"];
const accepted = (value: string): boolean => {
  try { return screenedMarketText(value) === value; } catch { return false; }
};
const codes = (value: string): string => [...value].map(c => c.codePointAt(0)!.toString(16)).join(" ");

describe("the wording screen and hidden characters", () => {
  test("a listed word is read through every invisible mark at every split", () => {
    for (const word of ["safe", "clean", "trusted", "scam"]) {
      for (const mark of invisibleMarks) {
        const wide = [...word].map(c => String.fromCharCode(c.charCodeAt(0) + 0xfee0)).join(mark);
        const split = Array.from({ length: word.length - 1 }, (_, i) => word.slice(0, i + 1) + mark + word.slice(i + 1));
        for (const value of [...split, [...word.toUpperCase()].join(mark.repeat(3)), wide, mark + "un" + mark + word + mark])
          assert.equal(accepted(value), false, codes(value));
      }
      assert.equal(accepted([...word].join(invisibleMarks.join(""))), false, word);
    }
  });

  test("invisible marks alone are blank text, and a break or a direction control is refused anywhere", () => {
    for (const mark of invisibleMarks) for (const value of [mark, mark.repeat(40), " " + mark + "\u3000" + mark]) assert.equal(accepted(value), false, codes(value));
    for (const mark of disruptiveMarks) for (const value of [mark, mark + "one two", "one" + mark + "two", "one two" + mark])
      assert.equal(accepted(value), false, codes(value));
  });

  test("other wording is served exactly as supplied", () => {
    for (const value of ["synthetic.measurement", "Synthetic caveat", "\u2764\ufe0f", "\u{1f9d1}\u200d\u{1f4bb}", "\u0645\u06cc\u200c\u062e\u0648\u0627\u0647\u0645",
      "Mead\u200bow", "cafe\u0301", "\uff4d\uff45\uff41\uff44", " padded "]) assert.equal(screenedMarketText(value), value);
    for (const value of ["", " ", "\u3000", 7, null, undefined, ["safe"]]) assert.throws(() => screenedMarketText(value as string), TypeError);
  });

  test("the screen covers every wording field, and the message never repeats the text", () => {
    const hidden = "sa\u200bfe", fact = known("synthetic");
    const card = metrics.modelCard!;
    const fields: Readonly<Record<string, () => unknown>> = {
      source: () => marketObservation({ ...fact, source: hidden }, x => x),
      method: () => marketObservation({ ...fact, method: hidden }, x => x),
      detector: () => marketObservation({ ...fact, modelCard: { ...card, detector: hidden } }, x => x),
      caveat: () => marketObservation({ ...fact, modelCard: { ...card, caveats: ["Synthetic caveat", hidden] } }, x => x),
      stage: () => buildTerminal("demo", { ...project, stage: known(hidden) }),
      marker: () => buildTerminal("demo", { ...project, chart: known({ interval: "1m", candles: [], markers: [{ ...marker, label: hidden }] }) }),
    };
    for (const [name, build] of Object.entries(fields))
      assert.throws(build, { name: "TypeError", message: "Invalid captured market observation" }, name);
  });

  test("a hidden route label discards the preview, and a hidden stage withholds one catalogue row", () => {
    const request: PreviewRequest = { inputMint: "synthetic-other", outputMint: "synthetic-mint", amount: 5n, network: "simulation" };
    const preview = (label: string): PreviewSource => ({ projectId: project.id, listing, state: "observed", coverage: { examined: 1, total: 1 }, preview: {
      kind: "route-quote-preview", request, state: "observed", coverage: { examined: 1, total: 1 }, quote: {
        inAmount: known(5n), outAmount: known(4n), otherAmountThreshold: known(4n), slippageBps: known(0), priceImpactPct: known(0), swapUsdValue: known(0),
        contextSlot: known(1), timeTaken: known(0), routePlan: known([{ ammKey: "synthetic-pool", label, inputMint: request.inputMint, outputMint: request.outputMint,
          inAmount: 5n, outAmount: 4n, percent: 100, updateContextSlot: null }]) },
      fees: { feeBps: known(0), feeMint: known("synthetic-mint"), signatureFeeLamports: known(0n), prioritizationFeeLamports: known(0n), rentFeeLamports: known(0n) },
      expiry: { expiresAt: known(time), lastValidBlockHeight: known(1n) } } });
    assert.equal(buildTerminal("demo", project, request, preview("Synthetic venue")).data?.preview.state, "observed");
    for (const label of ["cl\u2060ean", "venue\u202e", "\u3164"]) {
      const shown = buildTerminal("demo", project, request, preview(label)).data?.preview;
      assert.deepEqual([shown?.state, shown?.data], ["unavailable", null], codes(label));
    }
    const view = buildMarketplace("demo", { query: "", sort: "recency", ordering: [], rankingInputs: [], state: "observed", total: 2, coverage: { examined: 2, total: 2 },
      results: [{ ...project, match: "browse" }, { ...project, id: "synthetic-hidden", stage: known("s\u00adcam"), match: "browse" }] }, 50);
    assert.deepEqual([view.state, view.data?.matchingCount, view.data?.results.map(row => row.id)], ["partial", 2, [project.id]]);
  });

  test("a creator-chosen name is not wording, so it cannot hide its own project's view", () => {
    for (const name of ["Safe Dog", "Sa\u200bfe Dog", "\u0645\u06cc\u200c\u062e"]) {
      const view = buildTerminal("demo", { ...project, name: known(name), symbol: known(name) }).data;
      assert.deepEqual([view?.project.name.value, view?.project.symbol.value], [name, name]);
      assert.equal(view?.project.name.source, "synthetic-fixture");
    }
  });

  test("the screen sees and refuses exactly the characters that the evidence package does", () => {
    // Code points from the Unicode tables, so the property names in the source have an independent check.
    const within = (ranges: readonly (readonly [number, number])[], code: number): boolean => ranges.some(([from, to]) => code >= from && code <= to);
    const disruptive = [[0x00, 0x1f], [0x7f, 0x9f], [0x61c, 0x61c], [0x200e, 0x200f], [0x2028, 0x202e], [0x2066, 0x2069]] as const;
    const invisible = [
      [0xad, 0xad], [0x34f, 0x34f], [0x115f, 0x1160], [0x17b4, 0x17b5], [0x180b, 0x180f], [0x200b, 0x200d], [0x2060, 0x2065],
      [0x206a, 0x206f], [0x2800, 0x2800], [0x3164, 0x3164], [0xfe00, 0xfe0f], [0xfeff, 0xfeff], [0xffa0, 0xffa0],
      [0xfff0, 0xfff8], [0x1bca0, 0x1bca3], [0x1d173, 0x1d17a], [0xe0000, 0xe0fff],
    ] as const;
    const wrong: string[] = [];
    for (const [from, to] of [[0, 0xffff], [0x1b000, 0x1dfff], [0xe0000, 0xe1fff]] as const) {
      for (let code = from; code <= to; code++) {
        const mark = String.fromCodePoint(code), refused = within(disruptive, code), hidden = within(invisible, code);
        if (accepted("one" + mark + "two") === refused || accepted(mark) === (refused || hidden || mark.trim() === "") ||
            hidden && accepted("s" + mark + "afe")) wrong.push(code.toString(16));
      }
    }
    assert.deepEqual(wrong.slice(0, 20), []);
  });

  test("both screens are written with the same hidden-character patterns", () => {
    // @bark/api has no dependency on @bark/evidence, so this test compares the two source files.
    const patterns = (path: string) => {
      const source = readFileSync(new URL("../../../" + path, import.meta.url), "utf8");
      return ["INVISIBLE", "DISRUPTIVE"].map(name => new RegExp("^const " + name + " = (/.*/[a-z]*);$", "m").exec(source)?.[1]);
    };
    const evidence = patterns("evidence/src/evidence.ts");
    assert.ok(!evidence.includes(undefined), "the evidence patterns moved: compare both screens again");
    assert.deepEqual(patterns("api/src/views/r2/market.ts"), evidence);
  });
});
