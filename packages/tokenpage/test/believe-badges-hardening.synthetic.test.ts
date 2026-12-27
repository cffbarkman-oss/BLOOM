import assert from "node:assert/strict";
import { test } from "node:test";
import { believeBadges, type BelieveBadge } from "../src/believe-badges.js";
import { renderBelievePage } from "../src/believe-page.js";
import { parseBelieveCoinRecord, type BelieveCoinRecord } from "../src/believe-record.js";

// Synthetic fixture: no captured coin, no network. Every field holds a well-formed value.
const valid: BelieveCoinRecord = {
  mint: "SyntheticMint",
  ticker: "SYNTH",
  name: "Synthetic coin",
  status: "IN_PRESALE",
  verificationStatus: "UNVERIFIED",
  tokenCategory: "BELIEF",
  vanityId: "BLV",
  blockCreatorFees: true,
  coinHealth: "TBD",
  source: "IOS",
  totalSupply: 1_000_000_000,
  marketSummary: null,
  mintedAt: null,
  version: 4,
};

const OPTIONAL_TEXT_FIELDS = ["coinHealth", "source", "vanityId"] as const;

/** Builds a record with one field set to a value the static type would refuse, as captured JSON can. */
function withField(field: string, value: unknown): BelieveCoinRecord {
  return { ...valid, [field]: value } as unknown as BelieveCoinRecord;
}

function ids(badges: readonly BelieveBadge[]): string[] {
  return badges.map((badge) => badge.id);
}

// Strings that carry no visible text: empty, whitespace, line breaks, control and format characters.
const BLANK_VALUES = [
  "",
  " ",
  "   ",
  "\t",
  "\n",
  "\r\n",
  "\u00a0",
  "\u2003",
  "\u3000",
  "\u200b",
  "\u2060",
  "\ufeff",
  "\u0000",
  "\u001f",
  " \t\u200b\n ",
];

test("a well-formed record keeps every badge, label, tone and source field", () => {
  assert.deepEqual(believeBadges(valid), [
    { id: "presale", label: "Pre-sale", tone: "info", field: "status" },
    { id: "unverified", label: "Unverified", tone: "warn", field: "verificationStatus" },
    { id: "creator-fees-blocked", label: "Creator fees blocked", tone: "warn", field: "blockCreatorFees" },
    { id: "health", label: "Health: TBD", tone: "neutral", field: "flags.coinHealth" },
    { id: "source", label: "Launched on IOS", tone: "neutral", field: "flags.source" },
    { id: "vanity", label: "Vanity BLV", tone: "neutral", field: "vanityId" },
  ]);
  const good = believeBadges({ ...valid, coinHealth: "GOOD" }).find((badge) => badge.id === "health");
  const bad = believeBadges({ ...valid, coinHealth: "BAD" }).find((badge) => badge.id === "health");
  assert.equal(good?.tone, "good");
  assert.equal(bad?.tone, "warn");
});

test("the reported malformed record now throws instead of emitting empty-suffix badges", () => {
  const malformed = { ...valid, coinHealth: "   ", source: "", vanityId: "\t", blockCreatorFees: "yes" } as unknown as BelieveCoinRecord;
  assert.throws(() => believeBadges(malformed), {
    name: "TypeError",
    message: "believeBadges: record.blockCreatorFees must be a boolean, got string",
  });
  // The same blank strings with a real boolean produce only the badges the other fields justify.
  const blank: BelieveCoinRecord = { ...valid, coinHealth: "   ", source: "", vanityId: "\t", blockCreatorFees: false };
  assert.deepEqual(ids(believeBadges(blank)), ["presale", "unverified"]);
});

test("blank optional strings add no health, source or vanity badge", () => {
  for (const blankValue of BLANK_VALUES) {
    const all: BelieveCoinRecord = { ...valid, coinHealth: blankValue, source: blankValue, vanityId: blankValue };
    assert.deepEqual(ids(believeBadges(all)), ["presale", "unverified", "creator-fees-blocked"], JSON.stringify(blankValue));
    for (const field of OPTIONAL_TEXT_FIELDS) {
      const badges = believeBadges(withField(field, blankValue));
      const expected = ["presale", "unverified", "creator-fees-blocked", "health", "source", "vanity"]
        .filter((id) => id !== { coinHealth: "health", source: "source", vanityId: "vanity" }[field]);
      assert.deepEqual(ids(badges), expected, field + " " + JSON.stringify(blankValue));
      for (const badge of badges) {
        assert.equal(badge.label, badge.label.trim(), badge.id);
        assert.doesNotMatch(badge.label, /(?:Health:|Launched on|Vanity)\s*$/u, badge.id);
      }
    }
  }
});

test("visible values are shown without surrounding blank characters", () => {
  const cases: ReadonlyArray<readonly [string, string, Partial<BelieveBadge>]> = [
    ["coinHealth", " GOOD\n", { id: "health", label: "Health: GOOD", tone: "good" }],
    ["coinHealth", "\u200bBAD\u00a0", { id: "health", label: "Health: BAD", tone: "warn" }],
    ["coinHealth", "good", { id: "health", label: "Health: good", tone: "neutral" }],
    ["source", "\tWEB ", { id: "source", label: "Launched on WEB", tone: "neutral" }],
    ["source", "IOS  app", { id: "source", label: "Launched on IOS  app", tone: "neutral" }],
    ["vanityId", "\ufeffBLV\u0000", { id: "vanity", label: "Vanity BLV", tone: "neutral" }],
  ];
  for (const [field, value, expected] of cases) {
    const badge = believeBadges(withField(field, value)).find((candidate) => candidate.id === expected.id);
    assert.ok(badge !== undefined, field + " " + JSON.stringify(value));
    assert.equal(badge.label, expected.label);
    assert.equal(badge.tone, expected.tone);
  }
  // A long inner blank run stays in the label; trimming it is linear.
  const blankRun = " ".repeat(200_000);
  const started = performance.now();
  const long = believeBadges(withField("source", "a" + blankRun + "a" + blankRun)).find((candidate) => candidate.id === "source");
  const elapsedMs = performance.now() - started;
  assert.equal(long?.label, "Launched on a" + blankRun + "a");
  assert.ok(elapsedMs < 1000, "trim took " + elapsedMs.toFixed(0) + " ms");
});

test("null, array and primitive records throw a TypeError naming the record", () => {
  const cases: ReadonlyArray<readonly [unknown, string]> = [
    [null, "null"],
    [undefined, "undefined"],
    ["record", "string"],
    [0, "number"],
    [1n, "bigint"],
    [true, "boolean"],
    [Symbol("record"), "symbol"],
    [[], "array"],
    [[valid], "array"],
    [() => valid, "function"],
  ];
  for (const [input, type] of cases) {
    assert.throws(() => believeBadges(input as BelieveCoinRecord), {
      name: "TypeError",
      message: "believeBadges: record must be an object, got " + type,
    });
  }
});

test("blockCreatorFees must be a real boolean", () => {
  const cases: ReadonlyArray<readonly [unknown, string]> = [
    ["yes", "string"],
    ["true", "string"],
    ["false", "string"],
    ["", "string"],
    [1, "number"],
    [0, "number"],
    [1n, "bigint"],
    [null, "null"],
    [undefined, "undefined"],
    [{}, "object"],
    [[], "array"],
    [Object(true), "object"],
  ];
  for (const [value, type] of cases) {
    assert.throws(() => believeBadges(withField("blockCreatorFees", value)), {
      name: "TypeError",
      message: "believeBadges: record.blockCreatorFees must be a boolean, got " + type,
    });
  }
});

test("only blockCreatorFees === true adds the creator fees badge", () => {
  const blocked = believeBadges({ ...valid, blockCreatorFees: true }).filter((badge) => badge.id === "creator-fees-blocked");
  assert.deepEqual(blocked, [{ id: "creator-fees-blocked", label: "Creator fees blocked", tone: "warn", field: "blockCreatorFees" }]);
  assert.equal(believeBadges({ ...valid, blockCreatorFees: false }).some((badge) => badge.id === "creator-fees-blocked"), false);
});

test("optional text fields reject values that are neither string nor null", () => {
  const cases: ReadonlyArray<readonly [unknown, string]> = [
    [undefined, "undefined"],
    [0, "number"],
    [1, "number"],
    [true, "boolean"],
    [false, "boolean"],
    [{}, "object"],
    [Object("GOOD"), "object"],
    [[], "array"],
    [["GOOD"], "array"],
  ];
  for (const field of OPTIONAL_TEXT_FIELDS) {
    for (const [value, type] of cases) {
      assert.throws(() => believeBadges(withField(field, value)), {
        name: "TypeError",
        message: "believeBadges: record." + field + " must be a string or null, got " + type,
      });
    }
  }
});

test("error messages name the field and type, never the value", () => {
  const marker = "synthetic-marker-7f3a";
  const records = [
    withField("blockCreatorFees", marker),
    withField("coinHealth", { label: marker }),
    withField("source", [marker]),
    withField("vanityId", Object(marker)),
  ];
  for (const record of records) {
    assert.throws(() => believeBadges(record), (error: unknown) => {
      assert.ok(error instanceof TypeError);
      assert.equal(error.message.includes(marker), false, error.message);
      return true;
    });
  }
});

test("a frozen record is read without mutation", () => {
  const frozen = Object.freeze({ ...valid, coinHealth: "  GOOD  ", source: "", vanityId: null });
  const before = JSON.stringify(frozen);
  const first = believeBadges(frozen);
  const second = believeBadges(frozen);
  assert.equal(JSON.stringify(frozen), before);
  assert.deepEqual(first, second);
  assert.notEqual(first, second);
  assert.deepEqual(ids(first), ["presale", "unverified", "creator-fees-blocked", "health"]);
});

test("a parsed record with blank flags renders no dangling badge labels", () => {
  // The parser keeps any non-empty string, so whitespace-only flags reach the badges on this path.
  const record = parseBelieveCoinRecord({
    mintAddress: "SyntheticMint",
    ticker: "SYNTH",
    name: "Synthetic coin",
    status: "LIVE",
    verificationStatus: "VERIFIED",
    vanityId: "\u00a0",
    blockCreatorFees: true,
    flags: { coinHealth: "   ", source: "\t" },
  });
  assert.equal(record.coinHealth, "   ");
  const html = renderBelievePage(record);
  assert.match(html, /<ul class=badges><li class=badge data-tone="warn">Creator fees blocked<\/li><\/ul>/u);
  assert.doesNotMatch(html, /Health:|Launched on|Vanity/u);
});
