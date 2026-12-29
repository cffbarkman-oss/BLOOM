import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { describe, test } from "node:test";
import { renderBelievePage } from "../src/believe-page.js";
import type { BelieveCoinRecord } from "../src/believe-record.js";
import { renderDemoPage } from "../src/demo.js";
import { composeDeveloperSection, type DeveloperSectionInput } from "../src/developer-section.js";
import { escapeHtml, renderHtmlPage, type PageHtmlView, type VenueRow } from "../src/html.js";
import { buildRiskSlots, isPlainLine, readsAs, type RiskSlots } from "../src/risk-slots.js";

// Synthetic fixtures only: no captured data, no network, no environment reads, no file writes.

const CAPTURED = "2026-12-28T12:00:00.000Z";
const spread = { low: 0.5, high: 0.75, lowVenue: "synthetic venue A", highVenue: "synthetic venue B", ratio: 1.5 };
const venue: VenueRow = { venue: "synthetic venue A", pairs: 3, liquidityUsd: 500, volume24hUsd: 0 };
const view: PageHtmlView = {
  mint: "SyntheticMint111",
  venues: [venue],
  spread,
  facts: [{ label: "synthetic trades", value: "3" }],
  risks: [{ id: "synthetic-risk", severity: "high", sentence: "synthetic risk sentence" }],
  authenticity: { verified: false, warnings: ["synthetic caution"] },
  missing: ["synthetic gap"],
  svg: null,
  store: "synthetic store",
  generatedAt: CAPTURED,
};
const record: BelieveCoinRecord = {
  mint: "SyntheticMint222",
  ticker: "SYNTHETIC",
  name: "Synthetic coin",
  status: "LIVE",
  verificationStatus: "VERIFIED",
  tokenCategory: null,
  vanityId: null,
  blockCreatorFees: false,
  coinHealth: "synthetic health",
  source: "synthetic source",
  totalSupply: 1_000_000,
  marketSummary: null,
  mintedAt: "2026-12-01T00:00:00.000Z",
  version: 4,
};

/** Every line inside the Venues section, without its opening tag, heading and closing tag. */
function venuesBody(candidate: PageHtmlView): string[] {
  const lines = renderHtmlPage(candidate).split("\n");
  const heading = lines.indexOf("    <h2>Venues</h2>");
  assert.notEqual(heading, -1, "the page has a Venues section");
  return lines.slice(heading + 1, lines.indexOf("  </section>", heading));
}

/** The text of the only venue row. */
function cell(row: Partial<VenueRow>): string | undefined {
  return /<td>(.*?)<\/td>/.exec(venuesBody({ ...view, venues: [{ ...venue, ...row }] }).join("\n"))?.[1];
}

function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === "object") {
    for (const held of Object.values(value)) deepFreeze(held);
    Object.freeze(value);
  }
  return value;
}

describe("venue 24h volume", () => {
  test("a venue where no pair published a volume says unknown and prints no figure", () => {
    for (const volume24hUsd of [0, 0.4, 987_654]) {
      assert.equal(cell({ volume24hUsd, volume24hUnknownPairs: 3 }), "3 pair(s), 500 USD liquidity, 24h volume unknown");
    }
    const huge = Number.MAX_SAFE_INTEGER;
    assert.equal(cell({ pairs: huge, volume24hUnknownPairs: huge }), huge + " pair(s), 500 USD liquidity, 24h volume unknown");
  });

  test("a partly published volume is a lower bound, rounded down, with the unknown count", () => {
    const cases: Array<[number, string]> = [
      [0, "0"], [-0, "0"], [0.49, "0"], [0.99, "0"], [1, "1"], [1234.5, "1,234"], [1234.999, "1,234"], [2_000_000, "2,000,000"],
    ];
    for (const [volume24hUsd, floor] of cases) {
      for (const volume24hUnknownPairs of [1, 2]) {
        assert.equal(cell({ volume24hUsd, volume24hUnknownPairs }),
          "3 pair(s), 500 USD liquidity, at least " + floor + " USD 24h (" + volume24hUnknownPairs + " pair(s) unknown)");
      }
    }
  });

  test("a caller that sends no count, or a zero count, gets the same bytes as before", () => {
    for (const [volume24hUsd, text] of [[0, "0"], [0.3, "less than 1"], [1234.5, "1,235"]] as const) {
      const expected = "3 pair(s), 500 USD liquidity, " + text + " USD 24h";
      for (const row of [{}, { volume24hUnknownPairs: undefined }, { volume24hUnknownPairs: 0 }, { volume24hUnknownPairs: -0 }]) {
        assert.equal(cell({ volume24hUsd, ...row }), expected);
      }
    }
    // With no pair there is nothing to be unknown, so this zero is plain.
    assert.equal(cell({ pairs: 0, liquidityUsd: 0, volume24hUnknownPairs: 0 }), "0 pair(s), 0 USD liquidity, 0 USD 24h");
  });

  test("a plain zero is printed only when every pair is known, over every count", () => {
    for (let pairs = 1; pairs <= 4; pairs += 1) {
      for (let unknown = 0; unknown <= pairs; unknown += 1) {
        const text = cell({ pairs, volume24hUsd: 0, volume24hUnknownPairs: unknown }) ?? "";
        const label = unknown + " of " + pairs;
        assert.equal(text.endsWith(", 0 USD 24h"), unknown === 0, label);
        assert.equal(text.endsWith(", 24h volume unknown"), unknown === pairs, label);
        assert.equal(text.includes(", at least 0 USD 24h ("), unknown > 0 && unknown < pairs, label);
      }
    }
  });

  test("liquidity and volume keep their own unknown counts", () => {
    const row = { liquidityUsd: 40.9, volume24hUsd: 70.9 };
    assert.equal(cell({ ...row, liquidityUnknownPairs: 1 }), "3 pair(s), at least 40 USD liquidity (1 pair(s) unknown), 71 USD 24h");
    assert.equal(cell({ ...row, volume24hUnknownPairs: 1 }), "3 pair(s), 41 USD liquidity, at least 70 USD 24h (1 pair(s) unknown)");
    assert.equal(cell({ ...row, liquidityUnknownPairs: 3, volume24hUnknownPairs: 2 }), "3 pair(s), liquidity unknown, at least 70 USD 24h (2 pair(s) unknown)");
    assert.equal(cell({ ...row, liquidityUnknownPairs: 3, volume24hUnknownPairs: 3 }), "3 pair(s), liquidity unknown, 24h volume unknown");
  });

  test("a count that cannot be right refuses the page and names only the field", () => {
    const refuses = (count: unknown, error: { name: string; message: string }) =>
      assert.throws(() => cell({ volume24hUnknownPairs: count as number }), error);
    for (const count of [-1, 4, 1.5, Number.NaN, Number.POSITIVE_INFINITY, 2 ** 53]) {
      refuses(count, { name: "RangeError", message: "venues[0].volume24hUnknownPairs must be a safe integer from 0 to pairs" });
    }
    for (const [count, kind] of [[null, "null"], ["1", "string"], [1n, "bigint"], [true, "boolean"], [[1], "array"], [{}, "object"]] as const) {
      refuses(count, { name: "TypeError", message: "venues[0].volume24hUnknownPairs must be a number, got " + kind });
    }
    // The stored total is still checked when every pair is unknown.
    assert.throws(() => cell({ volume24hUsd: Number.NaN, volume24hUnknownPairs: 3 }), RangeError);
  });
});

const STALE = "    <p><strong>Stale</strong>: this snapshot is more than 60 s old, so it may be outdated.</p>";
const muted = (text: string) => '    <p class="muted">' + text + "</p>";
/** `CAPTURED` plus some milliseconds, as the page prints a time. */
const later = (ms: number) => new Date(Date.parse(CAPTURED) + ms).toISOString();

/** The label and the age line of a dated snapshot. */
function age(times: Partial<Pick<PageHtmlView, "venuesCapturedAt" | "observedAt" | "generatedAt">>): { stale: boolean; text: string } {
  const body = venuesBody({ ...view, venuesCapturedAt: CAPTURED, ...times });
  assert.equal(body.filter((line) => line.includes("<strong>")).length, body[0] === STALE ? 1 : 0, "one label, above the table");
  const text = /^    <p class="muted">(Snapshot age .*)<\/p>$/.exec(body.at(-1) ?? "")?.[1];
  assert.ok(text !== undefined, "a dated snapshot ends with its age");
  return { stale: body[0] === STALE, text };
}

describe("venue snapshot age", () => {
  test("the age is printed in its two largest units, with the time it was measured at", () => {
    const cases: Array<[number, string]> = [
      [0, "0 s"], [1, "1 s"], [59, "59 s"], [60, "1 min 0 s"], [61, "1 min 1 s"], [3_599, "59 min 59 s"], [3_600, "1 h 0 min"],
      [86_399, "23 h 59 min"], [86_400, "1 d 0 h"], [97_200, "1 d 3 h"], [400 * 86_400, "400 d 0 h"],
    ];
    for (const [seconds, text] of cases) {
      const generatedAt = later(seconds * 1000);
      assert.deepEqual(age({ generatedAt }), { stale: seconds > 60, text: "Snapshot age " + text + " at " + generatedAt + "." });
    }
  });

  test("the stale label starts just past 60 seconds and the printed age agrees", () => {
    for (const [ms, text, stale] of [
      [59_001, "1 min 0 s", false], [60_000, "1 min 0 s", false], [60_001, "1 min 1 s", true], [61_000, "1 min 1 s", true],
    ] as const) {
      const generatedAt = later(ms);
      assert.deepEqual(age({ generatedAt }), { stale, text: "Snapshot age " + text + " at " + generatedAt + "." });
    }
  });

  test("a stale label stands above the figures, also when the snapshot held no rows", () => {
    const dated = { ...view, venuesCapturedAt: CAPTURED, generatedAt: later(7_200_000) };
    const times = [muted("Snapshot captured " + CAPTURED + "."), muted("Snapshot age 2 h 0 min at " + later(7_200_000) + ".")];
    assert.deepEqual(venuesBody(dated), [
      STALE,
      "    <table>",
      "    <tr><th>synthetic venue A</th><td>3 pair(s), 500 USD liquidity, 0 USD 24h</td></tr>",
      "    </table>",
      "    <p>Spread 50.00% between synthetic venue A (low 0.5) and synthetic venue B (high 0.75). Reported, not averaged.</p>",
      ...times,
    ]);
    assert.deepEqual(venuesBody({ ...dated, venues: [] }), [STALE, muted("The supplied snapshot held no venue rows."), ...times]);
  });

  test("the age is measured at the observation time when the page is read after it was generated", () => {
    assert.deepEqual(age({ generatedAt: later(5_000), observedAt: later(300_000) }),
      { stale: true, text: "Snapshot age 5 min 0 s at " + later(300_000) + "." });
    // The control: the same page read at once.
    assert.equal(age({ generatedAt: later(5_000) }).stale, false);
  });

  test("an observation time before the page was generated never makes the snapshot look younger", () => {
    const generatedAt = later(300_000);
    const alone = age({ generatedAt });
    assert.equal(alone.stale, true);
    // The last value is a caller that takes the field for the time of the source.
    for (const observedAt of [later(299_999), later(1_000), CAPTURED]) assert.deepEqual(age({ generatedAt, observedAt }), alone);
  });

  test("an unreadable generation time leaves the observation time to measure at", () => {
    assert.deepEqual(age({ generatedAt: "synthetic run", observedAt: later(30_000) }),
      { stale: false, text: "Snapshot age 30 s at " + later(30_000) + "." });
  });

  test("a time with an offset is the same instant as its UTC form", () => {
    for (const venuesCapturedAt of ["2026-12-28T14:00:00+02:00", "2026-12-28T06:30:00.000-05:30", "2026-12-28T12:00:00Z", "2026-12-28T12:00:00.000000Z"]) {
      assert.deepEqual(age({ venuesCapturedAt, generatedAt: later(45_000) }), { stale: false, text: "Snapshot age 45 s at " + later(45_000) + "." });
    }
  });

  test("a capture time that is no exact instant has an unknown age and is still printed", () => {
    const unreadable = [
      "", " ", "yesterday", "2026", "2026-12-28", "2026-12-28T12:00:00", "2026-12-28 12:00:00Z", "2026-12-28T12:00Z",
      "2026-02-30T12:00:00Z", "2026-13-01T12:00:00Z", "2026-12-28T25:00:00Z", "2026-12-28T12:00:60Z", "2026-12-28T12:00:00+99:00",
      "Mon, 28 Dec 2026 12:00:00 GMT", "1798459200000", " " + CAPTURED, CAPTURED + "\n", "<b>" + CAPTURED + "</b>",
    ];
    for (const venuesCapturedAt of unreadable) {
      assert.deepEqual(age({ venuesCapturedAt, generatedAt: later(3_600_000) }),
        { stale: false, text: "Snapshot age unknown: the capture time is not a full ISO 8601 time with a zone." }, JSON.stringify(venuesCapturedAt));
      assert.ok(renderHtmlPage({ ...view, venuesCapturedAt }).includes("Snapshot captured " + escapeHtml(venuesCapturedAt) + ".</p>"));
    }
  });

  test("a page without a readable time of its own reports an unknown age", () => {
    const text = "Snapshot age unknown: the page has no readable time to measure it at.";
    assert.deepEqual(age({ generatedAt: "synthetic run" }), { stale: false, text });
    // A supplied observation time that cannot be read is not replaced by another time.
    for (const observedAt of ["", "now", "2026-12-28", null, 0, {}]) {
      assert.deepEqual(age({ generatedAt: later(3_600_000), observedAt: observedAt as string }), { stale: false, text });
    }
  });

  test("a capture after the page's time is unknown, except for a clock that counts whole seconds", () => {
    for (const ms of [1, 999]) {
      assert.deepEqual(age({ venuesCapturedAt: later(ms) }), { stale: false, text: "Snapshot age 0 s at " + CAPTURED + "." });
    }
    for (const ms of [1_000, 86_400_000]) {
      assert.deepEqual(age({ venuesCapturedAt: later(ms) }),
        { stale: false, text: "Snapshot age unknown: the capture time is later than the page&#39;s time, " + CAPTURED + "." });
    }
  });

  test("a caller that sends no capture time, or no snapshot, gets the same bytes as before", () => {
    const undated = renderHtmlPage(view);
    assert.deepEqual(venuesBody(view).at(-1), muted("Snapshot time not supplied."));
    assert.equal(/Stale|Snapshot age/.test(undated), false);
    assert.equal(renderHtmlPage({ ...view, observedAt: later(3_600_000) }), undated);
    const bare = { ...view, venues: undefined };
    assert.equal(renderHtmlPage({ ...bare, venuesCapturedAt: CAPTURED, observedAt: later(3_600_000) }), renderHtmlPage(bare));
  });

  test("a stale page keeps the style block that the server allows by its hash", () => {
    const style = (candidate: PageHtmlView) => /<style>([\s\S]*?)<\/style>/.exec(renderHtmlPage(candidate))?.[1];
    assert.ok(style(view));
    assert.equal(style({ ...view, venuesCapturedAt: CAPTURED, generatedAt: later(3_600_000) }), style(view));
  });
});

describe("a missing spread", () => {
  test("is explained in words beside unknown figures, never left blank", () => {
    const unknown = { ...venue, liquidityUnknownPairs: 3, volume24hUnknownPairs: 3 };
    for (const [value, reason] of [[undefined, "no spread result was supplied"], [null, "fewer than two venues quoted a price"]] as const) {
      const body = venuesBody({ ...view, venues: [unknown], spread: value, venuesCapturedAt: CAPTURED });
      assert.equal(body[3], muted("No spread measured: " + reason + "."));
      assert.equal(/undefined|null|NaN|Infinity|<p[^>]*>\s*<\/p>|<td>\s*<\/td>/.test(body.join("\n")), false);
    }
  });

  test("a spread with a missing number refuses the page", () => {
    for (const field of ["low", "high", "ratio"] as const) {
      assert.throws(() => renderHtmlPage({ ...view, spread: { ...spread, [field]: undefined as unknown as number } }),
        { name: "TypeError", message: "spread." + field + " must be a number, got undefined" });
    }
  });
});

// Each of these draws nothing where it stands.
const ZERO_WIDTH = [
  "\u00ad", "\u034f", "\u180e", "\u200b", "\u200c", "\u200d", "\u2060", "\u2064", "\ufe0f", "\ufeff", "\u{e0061}",
];
// These draw nothing either, but leave a gap.
const BLANK_CELLS = ["\u115f", "\u1160", "\u2800", "\u3164", "\uffa0"];
const INVISIBLE = [...ZERO_WIDTH, ...BLANK_CELLS];
// Each of these breaks or reorders the text around it.
const DISRUPTIVE = [
  "\u0000", "\n", "\u007f", "\u0085", "\u009b", "\u2028", "\u2029", "\u061c", "\u200e", "\u200f", "\u202a", "\u202e", "\u2066", "\u2069",
];
const codeOf = (mark: string) => "U+" + (mark.codePointAt(0) as number).toString(16);

const NOW = 1_800_000_000;
const AT = NOW - 1_000;
const observed = { state: "observed", present: false, source: "mint-account", observedAt: AT, slot: 9, commitment: "finalized" };
const disagree = (value: string, source = "synthetic source A") => ({
  state: "unknown", reason: "sources-disagree", source: "synthetic-read", observedAt: AT,
  values: [{ source, value }, { source: "synthetic source B", value: "synthetic value" }],
});
const simulation = (detail: string) => ({ state: "unknown", reason: "simulation-test-failure", source: "sell-sim", observedAt: AT, detail });

/** Calls through `unknown`, so the fixtures reach the runtime checks. */
function slots(supplied: unknown): RiskSlots {
  return (buildRiskSlots as (raw: unknown) => RiskSlots)({ now: NOW, slots: supplied });
}

function refuses(run: () => unknown, rule: RegExp, text: string, label: string): void {
  assert.throws(run, (error: unknown) => {
    assert.ok(error instanceof TypeError, label);
    assert.match(error.message, rule, label);
    assert.equal(error.message.includes(text), false, label + ": the message must not echo the text");
    return true;
  }, label);
}

const developerInput = (reason: string, source = "synthetic-reader"): DeveloperSectionInput => ({
  mint: "SyntheticMint333",
  deployer: { state: "unknown", reason, source, observedAt: AT },
  priorTokens: { state: "unavailable", reason: "synthetic index not integrated" },
  attribution: { state: "unavailable", reason: "synthetic index not integrated" },
  now: NOW,
});

describe("the private wording screen", () => {
  test("uses the same patterns as the evidence package", () => {
    const patterns = (path: string, names: string[]) => {
      const source = readFileSync(new URL(path, import.meta.url), "utf8");
      return names.map((name) => new RegExp("^const " + name + " = (/.*/[a-z]*);$", "m").exec(source)?.[1]);
    };
    const evidence = patterns("../../../evidence/src/evidence.ts", ["FORBIDDEN", "INVISIBLE", "DISRUPTIVE"]);
    assert.equal(evidence.includes(undefined), false, "the evidence patterns were renamed or split: compare both screens again");
    assert.deepEqual(patterns("../../src/risk-slots.ts", ["FORBIDDEN_WORDING", "INVISIBLE", "DISRUPTIVE"]), evidence,
      "packages/tokenpage/src/risk-slots.ts must follow the wording screen in packages/evidence/src/evidence.ts");
  });

  test("refuses every disruptive character, sees through every invisible one, and touches no other", () => {
    // Code points written out from the Unicode tables, as an independent check of the property names.
    const within = (ranges: ReadonlyArray<readonly [number, number]>, code: number) => ranges.some(([from, to]) => code >= from && code <= to);
    const disruptive = [[0x00, 0x1f], [0x7f, 0x9f], [0x61c, 0x61c], [0x200e, 0x200f], [0x2028, 0x202e], [0x2066, 0x2069]] as const;
    const invisible = [
      [0xad, 0xad], [0x34f, 0x34f], [0x115f, 0x1160], [0x17b4, 0x17b5], [0x180b, 0x180f], [0x200b, 0x200d], [0x2060, 0x2065],
      [0x206a, 0x206f], [0x2800, 0x2800], [0x3164, 0x3164], [0xfe00, 0xfe0f], [0xfeff, 0xfeff], [0xffa0, 0xffa0], [0xfff0, 0xfff8],
      [0x1bca0, 0x1bca3], [0x1d173, 0x1d17a], [0xe0000, 0xe0fff],
    ] as const;
    const wrong: string[] = [];
    for (const [from, to] of [[0, 0xffff], [0x1b000, 0x1dfff], [0xe0000, 0xe1fff]] as const) {
      for (let code = from; code <= to; code += 1) {
        const mark = String.fromCodePoint(code);
        const breaks = within(disruptive, code);
        const hidden = within(invisible, code);
        if (isPlainLine("one" + mark + "two") === breaks || isPlainLine(mark) === (breaks || hidden || mark.trim() === "")
          || !breaks && readsAs(/safe/i, "sa" + mark + "fe") !== hidden) wrong.push(codeOf(mark));
      }
    }
    assert.deepEqual(wrong.slice(0, 20), []);
  });

  test("a listed word split by any invisible character is refused in every wording field", () => {
    for (const word of ["safe", "clean", "trusted", "scam"]) {
      for (const mark of INVISIBLE) {
        const wide = [...word].map((letter) => String.fromCharCode(letter.charCodeAt(0) + 0xfee0)).join(mark);
        for (const text of [word.slice(0, 2) + mark + word.slice(2), [...word.toUpperCase()].join(mark), "looks un" + mark + word, wide]) {
          const label = codeOf(mark) + " in " + word;
          refuses(() => slots({ "mint-authority": { ...observed, sentence: text } }), /sentence uses wording RS S-6 forbids$/, text, label);
          refuses(() => slots({ honeypot: simulation(text) }), /detail uses wording RS S-6 forbids$/, text, label);
          refuses(() => slots({ "mint-authority": disagree(text) }), /a disagreement value uses wording RS S-6 forbids$/, text, label);
          refuses(() => slots({ "mint-authority": disagree("synthetic value", text) }), /a disagreement value uses wording RS S-6 forbids$/, text, label);
        }
      }
    }
  });

  test("a retired status label is refused through joining marks, blank cells and a mix of both", () => {
    const rule = /deployer\.(reason|source): uses a retired status label$/;
    for (const mark of INVISIBLE) {
      for (const text of ["aban" + mark + "doned", "in" + mark + "active", "act" + mark + "ive", "is" + mark + "active"]) {
        refuses(() => composeDeveloperSection(developerInput(text)), rule, text, codeOf(mark) + " in a reason");
        refuses(() => composeDeveloperSection(developerInput("synthetic reason", text)), rule, text, codeOf(mark) + " in a source");
      }
    }
    for (const cellMark of BLANK_CELLS) {
      for (const joiner of ZERO_WIDTH) {
        const text = "is" + cellMark + "act" + joiner + "ive";
        refuses(() => composeDeveloperSection(developerInput(text)), rule, text, codeOf(cellMark) + " then " + codeOf(joiner));
      }
    }
  });

  test("a sentence that contradicts its finding is caught through invisible characters", () => {
    const text = "mint authority re\u200bvoked";
    refuses(() => slots({ "mint-authority": { ...observed, present: true, severity: "high", sentence: text } }), /contradicts a present finding$/, text, "present");
    const held = "authority is\u2800s\u200bet";
    refuses(() => slots({ "mint-authority": { ...observed, sentence: held } }), /contradicts an absent finding$/, held, "absent");
  });

  test("a disagreeing lock value cannot hide that it reads unlocked", () => {
    for (const text of ["un\u200blocked", "not\u2800locked", "not\u2800lo\u200dcked", "0\u200b% locked"]) {
      refuses(() => slots({ "lp-lock": disagree(text) }), /reads unlocked \(RS L-3\)$/, text, JSON.stringify(text));
    }
  });

  test("a control, a separator or a bidirectional mark is refused in every text field", () => {
    for (const mark of DISRUPTIVE) {
      const text = "one" + mark + "two";
      const line = /must be a non-empty single-line string$/;
      for (const field of ["sentence", "source", "evidence"]) {
        refuses(() => slots({ "mint-authority": { ...observed, [field]: text } }), line, text, codeOf(mark) + " in " + field);
      }
      refuses(() => slots({ "mint-authority": disagree(text) }), line, text, codeOf(mark) + " in a value");
      for (const input of [developerInput(text), developerInput("synthetic reason", text), { ...developerInput("synthetic reason"), mint: text }]) {
        refuses(() => composeDeveloperSection(input), /must be a non-empty string without control characters$/, text, codeOf(mark));
      }
    }
  });

  test("text that draws nothing counts as empty", () => {
    for (const mark of INVISIBLE) {
      for (const text of [mark, mark.repeat(40), " " + mark + "\u3000" + mark]) {
        refuses(() => slots({ "mint-authority": { ...observed, source: text } }), /source must be a non-empty single-line string$/, text, codeOf(mark));
        refuses(() => composeDeveloperSection(developerInput(text)), /reason: must be a non-empty string/, text, codeOf(mark));
      }
    }
  });

  test("wording that needs an invisible mark is shown exactly as supplied", () => {
    const kept = [
      "synthetic \u2764\ufe0f", "\u{1f9d1}\u200d\u{1f4bb} synthetic", "synthetic \u0645\u06cc\u200c\u062e\u0648\u0627\u0647\u0645",
      "syn\u00adthetic caf\u00e9", "hyper\u00adlink, interactive",
    ];
    for (const text of kept) {
      const row = slots({ "mint-authority": disagree(text, text + " A") }).rows.find((item) => item.id === "mint-authority");
      assert.deepEqual(row?.values[0], { source: text + " A", value: text });
      assert.equal(composeDeveloperSection(developerInput(text)).deployer.state, "unknown");
      assert.ok(JSON.stringify(composeDeveloperSection(developerInput(text))).includes(text));
    }
  });
});

describe("one escaping implementation", () => {
  test("only the shared module writes HTML entities for markup characters", () => {
    const root = new URL("../../src/", import.meta.url);
    const files = readdirSync(root).filter((name) => name.endsWith(".ts"));
    assert.ok(files.length > 10, "the package source is readable");
    const writers = files.filter((name) => /&(amp|lt|gt|quot|#39);/.test(readFileSync(new URL(name, root), "utf8")));
    assert.deepEqual(writers, ["html.ts"]);
  });

  test("every renderer prints the same escaped text", () => {
    const text = `Synthetic <b>"&'</b> &amp; \u{1f436}`;
    const escaped = escapeHtml(text);
    assert.ok(renderHtmlPage({ ...view, store: text }).includes('<p class="muted">store ' + escaped + "</p>"));
    assert.ok(renderBelievePage({ ...record, name: text }).includes("<h1>" + escaped + "</h1>"));
    const demo = renderDemoPage({ apiBase: "https://example.invalid", believe: { ...record, name: text }, alerts: [{ title: text, delivery: 1 }] });
    assert.ok(demo.includes("&middot; " + escaped + " <code>"));
    assert.ok(demo.includes("<h3>" + escaped + "</h3>"));
  });

  test("every renderer refuses text that no HTML document can hold, without echoing it", () => {
    for (const [bad, message] of [
      ["synthetic\u0000name", "escapeHtml refuses a NUL character"],
      ["synthetic\ud800name", "escapeHtml refuses a lone UTF-16 surrogate"],
      ["synthetic\udc00name", "escapeHtml refuses a lone UTF-16 surrogate"],
    ] as const) {
      const error = { name: "RangeError", message };
      assert.throws(() => renderHtmlPage({ ...view, store: bad }), error);
      for (const field of ["mint", "ticker", "name", "status", "verificationStatus", "coinHealth", "source", "vanityId", "mintedAt"] as const) {
        assert.throws(() => renderBelievePage({ ...record, [field]: bad }), error, field);
      }
      for (const field of ["mint", "ticker", "name", "coinHealth", "source", "vanityId"] as const) {
        assert.throws(() => renderDemoPage({ apiBase: "https://example.invalid", believe: { ...record, [field]: bad } }), error, field);
      }
      assert.throws(() => renderDemoPage({ apiBase: "https://example.invalid", alerts: [{ title: bad, delivery: 1 }] }), error);
    }
  });

  test("a title cut from the mint never splits a character", () => {
    const title = (mint: string) => /<title>(.*?)<\/title>/.exec(renderBelievePage({ ...record, name: " ", ticker: "", mint }))?.[1];
    assert.equal(title("abcdefg\u{1f436}tail"), "abcdefg\u{1f436}");
    assert.equal(title("SyntheticMint222"), "Syntheti");
    assert.equal(title("short"), "short");
  });
});

describe("synthetic labels and money actions", () => {
  const stale: PageHtmlView = {
    ...view,
    venues: [{ ...venue, liquidityUnknownPairs: 1, volume24hUnknownPairs: 2 }, { ...venue, venue: "synthetic venue B", volume24hUnknownPairs: 3 }],
    venuesCapturedAt: CAPTURED,
    observedAt: later(3_600_000),
  };
  const demo = { apiBase: "https://example.invalid/api", believe: record, alerts: [{ title: "synthetic alert", delivery: { synthetic: true } }] };

  test("every synthetic label the caller supplied is still on the page", () => {
    const html = renderHtmlPage(stale);
    const labels = JSON.stringify(stale).match(/"[^"]*synthetic[^"]*"/gi) ?? [];
    assert.equal(labels.length, 11);
    for (const label of labels) assert.ok(html.includes(label.slice(1, -1)), label);
    // Each uncertain figure stays in the row of the venue that is labelled synthetic.
    assert.match(html, /<th>synthetic venue A<\/th><td>3 pair\(s\), at least 500 USD liquidity \(1 pair\(s\) unknown\), at least 0 USD 24h \(2 pair\(s\) unknown\)<\/td>/);
    assert.match(html, /<th>synthetic venue B<\/th><td>3 pair\(s\), 500 USD liquidity, 24h volume unknown<\/td>/);
    for (const page of [renderBelievePage(record), renderDemoPage(demo)]) {
      for (const label of ["Synthetic coin", "SYNTHETIC", "Health: synthetic health", "Launched on synthetic source"]) assert.ok(page.includes(label), label);
    }
    assert.ok(renderDemoPage(demo).includes("&quot;synthetic&quot;: true"));
  });

  test("no page offers a control, a script or a wallet link", () => {
    const pages = [renderHtmlPage(stale), renderHtmlPage({ ...stale, venues: [] }), renderBelievePage(record), renderDemoPage(demo)];
    for (const html of pages) {
      assert.doesNotMatch(html, /<(form|button|input|select|textarea|dialog|script|iframe|object|embed|link|base)\b/i);
      assert.doesNotMatch(html, /\son[a-z]+\s*=|\s(action|formaction|contenteditable)\s*=|javascript:|solana:|ethereum:|wc:/i);
    }
    const links = pages.map((html) => [...html.matchAll(/<a href='([^']*)'/g)].map((match) => match[1] ?? ""));
    assert.deepEqual(links.map((found) => found.length), [0, 0, 0, 6]);
    // The demo page only reads from the server it was given.
    assert.deepEqual(links[3], ["launches", "tokens/", "tokens/", "wallets/", "health", "metrics"].map((path) => demo.apiBase + "/" + path));
  });

  test("a frozen view renders the same bytes and an open one is left unchanged", () => {
    const open = structuredClone(stale);
    const html = renderHtmlPage(open);
    assert.deepEqual(open, stale);
    assert.equal(renderHtmlPage(deepFreeze(structuredClone(stale))), html);
    const supplied = { "mint-authority": disagree("synthetic \u2764\ufe0f value") };
    const rows = slots(supplied);
    assert.deepEqual(slots(deepFreeze(structuredClone(supplied))), rows);
    assert.deepEqual(supplied, { "mint-authority": disagree("synthetic \u2764\ufe0f value") });
    const facts = developerInput("synthetic reason");
    const section = composeDeveloperSection(facts);
    assert.deepEqual(facts, developerInput("synthetic reason"));
    assert.deepEqual(composeDeveloperSection(deepFreeze(facts)), section);
  });
});
