import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import {
  decodeGoPlusEvmTokenSecurity,
  goPlusEvmRows,
  readGoPlusEvmTokenSecurity,
  type GoPlusEvmBlock,
  type GoPlusEvmChain,
  type GoPlusEvmField,
  type GoPlusEvmFinality,
  type GoPlusEvmOwnerLine,
  type GoPlusEvmOwnRead,
  type GoPlusEvmOwnReads,
  type GoPlusEvmPoolsLine,
  type GoPlusEvmRate,
  type GoPlusEvmRead,
  type GoPlusEvmRows,
  type GoPlusEvmTaxHook,
  type GoPlusEvmTaxLine,
  type GoPlusEvmTaxValue,
} from "../src/goplus-evm.js";

// Recorded GoPlus answers from the TC (15 Dec) and OC (9 Dec) research runs. The fixture's provenance says how.
const FIXTURE = readFileSync(new URL("../../test/fixtures/goplus-evm.json", import.meta.url), "utf8");

interface FixtureRate {
  numerator: string;
  denominator: string;
}

interface ChainFacts {
  block: { number: string; hash: string; timestampSeconds: string; finalityAtRead: GoPlusEvmFinality } | null;
  taxHook: GoPlusEvmTaxHook;
  buyTax: FixtureRate | null;
  sellTax: FixtureRate | null;
  owner: string | null;
  ownPool: string | null;
}

interface Case {
  label: string;
  chain: GoPlusEvmChain;
  address: string;
  fetched: string;
  body: Record<string, unknown>;
  refetch?: { fetched: string; body: Record<string, unknown> };
  chainFacts: ChainFacts;
}

const NAMES = ["lootbank", "clankerBnb", "virtualsMyrad", "fourMemeGraduated", "fourMemeCurve", "zora", "rateLimited"] as const;
type CaseName = (typeof NAMES)[number];
const HOOKS: GoPlusEvmTaxHook[] = ["none", "clanker-v5", "other-v4-hook"];
const ZERO = "0x0000000000000000000000000000000000000000";
const NOT_INTEGRATED = { status: "unavailable", reason: "not-integrated" } as const;
const NOW = Date.UTC(2026, 11, 17, 15, 8, 13);

// Labels as the spec words them: RS §1.2 reasons, PT §3.1 for Clanker v5 and PT-5 for the pool listing.
const AMBIGUOUS = "GoPlus: Not known: the source's answer does not say either way.";
const MISSING = "GoPlus: Not known: the source did not report this.";
const NO_RECORD = "GoPlus: Not known: the source has no analysis for this token.";
const SOURCE_ERROR = "GoPlus: Unavailable: the source could not be reached. Try again later.";
const CLANKER = AMBIGUOUS + " GoPlus reads the token contract; Clanker v5 charges its tax in the pool hook.";
const LISTING = "Pools GoPlus lists for this token (third-party listing; not the venue pool Bark reads)";

/** The PT-3 line shape: "GoPlus reports <subject>, fetched <time>", then the cache note (PT-9). */
function reported(subject: string, fetched: string): string {
  return "GoPlus reports " + subject + ", fetched " + fetched + " (provider cache age not published)";
}

/** A fresh copy of a named case, so no test sees another's edits. */
function fixtureCase(name: CaseName): Case {
  const found = (JSON.parse(FIXTURE) as { cases: Record<string, Case> }).cases[name];
  assert.ok(found !== undefined, "fixture case " + name);
  return found;
}

function decodeCase(c: Case): GoPlusEvmRead {
  return decodeGoPlusEvmTokenSecurity(c.chain, c.address, c.body, Date.parse(c.fetched));
}

function blockOf(c: Case): GoPlusEvmBlock {
  const block = c.chainFacts.block;
  assert.ok(block !== null, "a recorded block for " + c.label);
  return {
    chain: c.chain,
    number: BigInt(block.number),
    hash: block.hash,
    timestampSeconds: BigInt(block.timestampSeconds),
    finalityAtRead: block.finalityAtRead,
  };
}

function rateOf(rate: FixtureRate): GoPlusEvmRate {
  return { numerator: BigInt(rate.numerator), denominator: BigInt(rate.denominator) };
}

/** Bark's reads as the research recorded them; a fact nobody read stays unavailable `not-integrated`. */
function chainReads(c: Case): GoPlusEvmOwnReads {
  const facts = c.chainFacts;
  const taxRead = (rate: FixtureRate | null): GoPlusEvmOwnRead<GoPlusEvmRate> =>
    rate === null ? NOT_INTEGRATED : { status: "observed", value: rateOf(rate), block: blockOf(c) };
  return {
    chain: c.chain,
    address: c.address,
    taxHook: facts.taxHook,
    buyTax: taxRead(facts.buyTax),
    sellTax: taxRead(facts.sellTax),
    transferTax: NOT_INTEGRATED,
    owner: facts.owner === null ? NOT_INTEGRATED : { status: "observed", value: facts.owner, block: blockOf(c) },
  };
}

function noOwnReads(chain: GoPlusEvmChain, address: string, taxHook: GoPlusEvmTaxHook = "none"): GoPlusEvmOwnReads {
  return { chain, address, taxHook, buyTax: NOT_INTEGRATED, sellTax: NOT_INTEGRATED, transferTax: NOT_INTEGRATED, owner: NOT_INTEGRATED };
}

type AnyLine = GoPlusEvmTaxLine | GoPlusEvmOwnerLine | GoPlusEvmPoolsLine;

function linesOf(rows: GoPlusEvmRows): AnyLine[] {
  return [rows.buyTax.provider, rows.sellTax.provider, rows.transferTax.provider, rows.owner.provider, rows.pools];
}

/** States such as "unknown ambiguous" or "observed listing", one per line, in field order. */
function statesOf(rows: GoPlusEvmRows): string[] {
  return linesOf(rows).map((line) =>
    line.status !== "observed" ? line.status + " " + line.reason : "observed " + ("agreement" in line ? line.agreement : "listing"));
}

/** The reason of an unknown or unavailable line, or "observed". */
function reasonOf(line: AnyLine): string {
  return line.status === "observed" ? "observed" : line.reason;
}

function observedTax(line: GoPlusEvmTaxLine): Extract<GoPlusEvmTaxLine, { status: "observed" }> {
  assert.equal(line.status, "observed", line.label);
  return line as Extract<GoPlusEvmTaxLine, { status: "observed" }>;
}

function observedOwner(line: GoPlusEvmOwnerLine): Extract<GoPlusEvmOwnerLine, { status: "observed" }> {
  assert.equal(line.status, "observed", line.label);
  return line as Extract<GoPlusEvmOwnerLine, { status: "observed" }>;
}

function observedPools(line: GoPlusEvmPoolsLine): Extract<GoPlusEvmPoolsLine, { status: "observed" }> {
  assert.equal(line.status, "observed", line.label);
  return line as Extract<GoPlusEvmPoolsLine, { status: "observed" }>;
}

const TOKEN = "0x57131f90416439b347cce5143d98ca1de66affff";
const OTHER = "0x9cc6d13047544cfb535de1dd362072d43da4cccc";
const BLOCK: GoPlusEvmBlock = {
  chain: "eip155:56",
  number: 139_419_999n,
  hash: "0x2e5075e280672ce1346ea183781f6378d4a5b2790947c2efdcbe5bb31c0c43a3",
  timestampSeconds: 1_797_306_384n,
  finalityAtRead: "bsc:finalized",
};

/** A synthetic BNB record for TOKEN, decoded and then mapped next to the given own reads. */
function rowsFor(fields: Record<string, unknown>, own: Partial<GoPlusEvmOwnReads> = {}): GoPlusEvmRows {
  const read = decodeGoPlusEvmTokenSecurity("eip155:56", TOKEN, { code: 1, message: "OK", result: { [TOKEN]: fields } }, NOW);
  return goPlusEvmRows(read, { ...noOwnReads("eip155:56", TOKEN), ...own });
}

function observedRate(numerator: bigint, denominator: bigint): GoPlusEvmOwnRead<GoPlusEvmRate> {
  return { status: "observed", value: { numerator, denominator }, block: BLOCK };
}

/** The GoPlus sell tax line for one raw value on a token GoPlus sees on a DEX. */
function sellLine(raw: unknown, own: GoPlusEvmOwnRead<GoPlusEvmRate> = NOT_INTEGRATED): GoPlusEvmTaxLine {
  return rowsFor({ is_in_dex: "1", sell_tax: raw }, { sellTax: own }).sellTax.provider;
}

/** Words that would turn a provider row into false comfort (PT-2, PT-4, PT-5, PT-6). */
const FALSE_COMFORT = [/no tax/i, /tax[- ]free/i, /renounc/i, /no owner/i, /ownerless/i, /no pools?\b/i, /not trading/i,
  /not on a dex/i, /not tradable/i, /\bsafe\b/i, /\bnone\b/i, /\b0%/];

function assertNoFalseComfort(rows: GoPlusEvmRows, own: GoPlusEvmOwnReads, where: string): number {
  const ownZero = (read: GoPlusEvmOwnRead<GoPlusEvmRate>) => read.status === "observed" && read.value.numerator === 0n;
  let checked = 0;
  for (const line of linesOf(rows)) {
    for (const pattern of FALSE_COMFORT) assert.doesNotMatch(line.label, pattern, where + " " + line.field);
    checked += 1;
    if (line.status !== "observed") continue;
    if (line.field === "dex") {
      assert.ok(observedPools(line as GoPlusEvmPoolsLine).value.length > 0, where);
    } else if (line.field === "owner_address") {
      if (observedOwner(line as GoPlusEvmOwnerLine).value === ZERO) assert.equal(own.owner.status, "observed", where);
    } else {
      const tax = observedTax(line as GoPlusEvmTaxLine);
      const side = line.field === "buy_tax" ? own.buyTax : line.field === "sell_tax" ? own.sellTax : own.transferTax;
      if (tax.value.numerator === 0n) assert.ok(ownZero(side) && tax.agreement === "agrees", where);
    }
  }
  return checked;
}

test("no recorded fixture yields a zero tax, a renounced owner or an empty GoPlus pool list", () => {
  let checked = 0;
  for (const name of NAMES) {
    const c = fixtureCase(name);
    const owns = [...HOOKS.map((hook) => noOwnReads(c.chain, c.address, hook)), chainReads(c)];
    for (const own of owns) checked += assertNoFalseComfort(goPlusEvmRows(decodeCase(c), own), own, name + " " + own.taxHook);
  }
  assert.equal(checked, NAMES.length * 4 * 5);
});

test("with no own read every summary stays unavailable and never takes a GoPlus value", () => {
  for (const name of NAMES) {
    const c = fixtureCase(name);
    for (const hook of HOOKS) {
      const rows = goPlusEvmRows(decodeCase(c), noOwnReads(c.chain, c.address, hook));
      for (const summary of [rows.buyTax.summary, rows.sellTax.summary, rows.transferTax.summary, rows.owner.summary]) {
        assert.deepEqual(summary, NOT_INTEGRATED, name + " " + hook);
      }
      assert.equal("summary" in rows.pools, false);
      assert.equal(rows.display, "internal-research-only");
    }
  }
});

test("each recorded fixture maps field by field when Bark has no own read", () => {
  const expected: Record<CaseName, string[]> = {
    lootbank: ["unknown field-missing", "unknown ambiguous", "unknown field-missing", "unknown ambiguous", "unknown field-missing"],
    clankerBnb: ["unknown ambiguous", "unknown ambiguous", "unknown field-missing", "unknown ambiguous", "unknown field-missing"],
    virtualsMyrad: ["unknown ambiguous", "unknown ambiguous", "unknown ambiguous", "unknown ambiguous", "observed listing"],
    fourMemeGraduated: ["observed no-own-read", "observed no-own-read", "unknown ambiguous", "unknown ambiguous", "observed listing"],
    fourMemeCurve: ["unknown ambiguous", "unknown ambiguous", "unknown field-missing", "unknown ambiguous", "unknown field-missing"],
    zora: ["unknown field-missing", "unknown field-missing", "unknown field-missing", "unknown field-missing", "unknown field-missing"],
    rateLimited: ["unavailable source-error", "unavailable source-error", "unavailable source-error", "unavailable source-error",
      "unavailable source-error"],
  };
  for (const name of NAMES) {
    const c = fixtureCase(name);
    assert.deepEqual(statesOf(goPlusEvmRows(decodeCase(c), noOwnReads(c.chain, c.address))), expected[name], name);
  }
  // The raw value stays on an unknown line as evidence (PT-9); an absent field has none.
  const loot = fixtureCase("lootbank");
  const rows = goPlusEvmRows(decodeCase(loot), noOwnReads(loot.chain, loot.address));
  assert.deepEqual(rows.sellTax.provider, {
    source: "goplus", field: "sell_tax", fetchedAt: Date.parse("2026-12-09T18:43:13Z"),
    status: "unknown", reason: "ambiguous", label: AMBIGUOUS, raw: "0",
  });
  assert.deepEqual(rows.buyTax.provider, {
    source: "goplus", field: "buy_tax", fetchedAt: Date.parse("2026-12-09T18:43:13Z"),
    status: "unknown", reason: "field-missing", label: MISSING, raw: "",
  });
  assert.equal("raw" in rows.pools, false);
  const graduated = fixtureCase("fourMemeGraduated");
  const listed = goPlusEvmRows(decodeCase(graduated), noOwnReads(graduated.chain, graduated.address));
  assert.equal(listed.sellTax.provider.label,
    reported("sell tax 3%", "2026-12-15T03:59:00.000Z"));
  assert.deepEqual(observedTax(listed.sellTax.provider).value, { numerator: 3n, denominator: 100n, percent: "3" });
});

test("recorded fixtures next to the chain reads the research recorded", () => {
  const expected: Record<CaseName, string[]> = {
    lootbank: ["unknown field-missing", "unknown ambiguous", "unknown field-missing", "unknown ambiguous", "unknown field-missing"],
    clankerBnb: ["unknown ambiguous", "unknown ambiguous", "unknown field-missing", "unknown ambiguous", "unknown field-missing"],
    virtualsMyrad: ["unknown ambiguous", "unknown ambiguous", "unknown ambiguous", "observed disagrees", "observed listing"],
    fourMemeGraduated: ["observed agrees", "observed agrees", "unknown ambiguous", "observed agrees", "observed listing"],
    fourMemeCurve: ["unknown ambiguous", "unknown ambiguous", "unknown field-missing", "observed disagrees", "unknown field-missing"],
    zora: ["unknown field-missing", "unknown field-missing", "unknown field-missing", "unknown field-missing", "unknown field-missing"],
    rateLimited: ["unavailable source-error", "unavailable source-error", "unavailable source-error", "unavailable source-error",
      "unavailable source-error"],
  };
  for (const name of NAMES) {
    const c = fixtureCase(name);
    const own = chainReads(c);
    const rows = goPlusEvmRows(decodeCase(c), own);
    assert.deepEqual(statesOf(rows), expected[name], name);
    // PT-1: the summary is Bark's read, unchanged, whatever GoPlus said.
    assert.deepEqual([rows.buyTax.summary, rows.sellTax.summary, rows.transferTax.summary, rows.owner.summary],
      [own.buyTax, own.sellTax, own.transferTax, own.owner], name);
  }
  // Clanker v5 charges its tax in the hook: even GoPlus's "0" beside a 1% hook read gets the §3.1 line.
  const bnb = goPlusEvmRows(decodeCase(fixtureCase("clankerBnb")), chainReads(fixtureCase("clankerBnb")));
  assert.deepEqual([bnb.buyTax.provider.label, bnb.sellTax.provider.label], [CLANKER, CLANKER]);
  assert.deepEqual(bnb.sellTax.summary, {
    status: "observed", value: { numerator: 10n ** 22n, denominator: 10n ** 24n }, block: blockOf(fixtureCase("clankerBnb")),
  });
  // Virtuals: GoPlus says "0" and a zero owner, while the chain says 100 bps and K2 (TC G1, G2).
  const myrad = fixtureCase("virtualsMyrad");
  const virtuals = goPlusEvmRows(decodeCase(myrad), chainReads(myrad));
  assert.equal(virtuals.sellTax.provider.label, AMBIGUOUS);
  assert.deepEqual(observedOwner(virtuals.owner.provider).value, ZERO);
  assert.equal(virtuals.owner.provider.label,
    reported("owner address 0x0000…0000", "2026-12-15T04:04:22.000Z"));
  assert.deepEqual(virtuals.owner.summary, { status: "observed", value: myrad.chainFacts.owner, block: blockOf(myrad) });
  // Four.meme graduated is the one case where GoPlus matched the getters (TC G5).
  const grad = fixtureCase("fourMemeGraduated");
  const graduated = goPlusEvmRows(decodeCase(grad), chainReads(grad));
  assert.equal(observedTax(graduated.buyTax.provider).agreement, "agrees");
  assert.deepEqual(graduated.buyTax.summary, { status: "observed", value: { numerator: 3n, denominator: 100n }, block: blockOf(grad) });
  // Four.meme curve: "0" against 2%, and a zero owner against TokenManager2 (TC G2, G4).
  const curve = fixtureCase("fourMemeCurve");
  const curveRows = goPlusEvmRows(decodeCase(curve), chainReads(curve));
  assert.equal(observedOwner(curveRows.owner.provider).agreement, "disagrees");
  assert.deepEqual(curveRows.owner.summary, { status: "observed", value: curve.chainFacts.owner, block: blockOf(curve) });
});

test("the GoPlus pool listing never stands in for the venue pool", () => {
  const myrad = fixtureCase("virtualsMyrad");
  const virtuals = observedPools(goPlusEvmRows(decodeCase(myrad), chainReads(myrad)).pools);
  assert.equal(virtuals.value.length, 9);
  assert.equal(virtuals.value.some((pool) => pool.pair === myrad.chainFacts.ownPool), false);
  assert.equal(virtuals.label, LISTING + ", fetched 2026-12-15T04:04:22.000Z (provider cache age not published)");
  const grad = fixtureCase("fourMemeGraduated");
  const graduated = observedPools(goPlusEvmRows(decodeCase(grad), chainReads(grad)).pools);
  assert.deepEqual(graduated.value.map((pool) => pool.name), ["PancakeV2", "UniswapV4", "UniswapV4"]);
  assert.equal(graduated.value[0]!.pair, grad.chainFacts.ownPool);
  // Liquidity and pool_fee are kept as evidence only, never as a value (PT-5).
  for (const pool of [...virtuals.value, ...graduated.value]) assert.deepEqual(Object.keys(pool).sort(), ["name", "pair"]);
  assert.equal(virtuals.raw.length, 9);
  assert.equal((virtuals.raw[0] as Record<string, unknown>).liquidity, "5.49239671");
});

test("a 4029 body, other codes and a missing result are unavailable on every line", () => {
  const unavailableBodies: [unknown, string, number | null][] = [
    [fixtureCase("rateLimited").body, "rate-limited", 4029],
    [{ code: 4012, message: "synthetic" }, "provider-refused", 4012],
    [{ code: 2, message: "synthetic", result: {} }, "provider-refused", 2],
    [{ code: 0, result: { [TOKEN]: { sell_tax: "0.03" } } }, "provider-refused", 0],
    [{ code: 1, message: "OK" }, "malformed-response", null],
    [{ code: 1, result: null }, "malformed-response", null],
    [{ code: 1, result: [] }, "malformed-response", null],
    [{ code: 1, result: "none" }, "malformed-response", null],
    [{ code: "1", result: {} }, "malformed-response", null],
    [{ code: 1.5, result: {} }, "malformed-response", null],
    [{ result: {} }, "malformed-response", null],
    [{ code: 1, result: { [TOKEN]: "0.03" } }, "malformed-response", null],
    [{ code: 1, result: { [TOKEN]: [] } }, "malformed-response", null],
    [null, "malformed-response", null],
    [undefined, "malformed-response", null],
    [[], "malformed-response", null],
    ["OK", "malformed-response", null],
    [{ code: 1, result: { [TOKEN]: { sell_tax: "0.03" }, [OTHER]: {} } }, "batch-response", null],
    [{ code: 1, result: { [TOKEN]: { sell_tax: "0.03" }, [TOKEN.toUpperCase().replace("0X", "0x")]: {} } }, "batch-response", null],
  ];
  for (const [payload, reason, providerCode] of unavailableBodies) {
    const read = decodeGoPlusEvmTokenSecurity("eip155:56", TOKEN, payload, NOW);
    assert.deepEqual(read.status === "unavailable" ? [read.reason, read.providerCode, read.httpStatus] : read,
      [reason, providerCode, null], JSON.stringify(payload));
    const rows = goPlusEvmRows(read, { ...noOwnReads("eip155:56", TOKEN), sellTax: observedRate(3n, 100n) });
    for (const line of linesOf(rows)) {
      assert.deepEqual(line, { source: "goplus", field: line.field, fetchedAt: NOW, status: "unavailable", reason: "source-error", label: SOURCE_ERROR });
    }
    assert.deepEqual(rows.sellTax.summary, observedRate(3n, 100n));
  }
});

test("no entry for the requested address is no-provider-record on every line", () => {
  for (const result of [{}, { [OTHER]: { sell_tax: "0.03", is_in_dex: "1" } }, { [TOKEN]: null }]) {
    const read = decodeGoPlusEvmTokenSecurity("eip155:56", TOKEN, { code: 1, message: "OK", result }, NOW);
    assert.equal(read.status, "no-provider-record", JSON.stringify(result));
    for (const line of linesOf(goPlusEvmRows(read, noOwnReads("eip155:56", TOKEN)))) {
      assert.deepEqual(line, { source: "goplus", field: line.field, fetchedAt: NOW, status: "unknown", reason: "no-provider-record", label: NO_RECORD });
    }
  }
});

test("tax strings convert to exact fractions and percentages by decimal shift", () => {
  const table: [string, bigint, bigint, string][] = [
    ["0.03", 3n, 100n, "3"],
    ["0.0300", 300n, 10000n, "3"],
    ["0.1", 1n, 10n, "10"],
    ["0.5", 5n, 10n, "50"],
    ["0.05", 5n, 100n, "5"],
    ["0.015", 15n, 1000n, "1.5"],
    ["0.000001", 1n, 1_000_000n, "0.0001"],
    ["1", 1n, 1n, "100"],
    ["1.0", 10n, 10n, "100"],
    ["1." + "0".repeat(36), 10n ** 36n, 10n ** 36n, "100"],
    ["0.123456789012345678901234567890123456", 123456789012345678901234567890123456n, 10n ** 36n,
      "12.3456789012345678901234567890123456"],
    ["0." + "0".repeat(35) + "1", 1n, 10n ** 36n, "0." + "0".repeat(33) + "1"],
  ];
  for (const [raw, numerator, denominator, percent] of table) {
    const line = observedTax(sellLine(raw));
    assert.deepEqual(line.value, { numerator, denominator, percent }, raw);
    assert.equal(line.raw, raw);
    assert.equal(line.label, reported("sell tax " + percent + "%", "2026-12-17T15:08:13.000Z"));
  }
});

test("every four-place GoPlus tax matches an independent integer conversion", () => {
  // Differential check against plain integer arithmetic: k / 10,000 is k / 100 percent.
  for (let k = 1; k < 10_000; k++) {
    const raw = "0." + String(k).padStart(4, "0");
    const rest = String(k % 100).padStart(2, "0").replace(/0+$/u, "");
    const percent = String(Math.floor(k / 100)) + (rest === "" ? "" : "." + rest);
    const value: GoPlusEvmTaxValue = observedTax(sellLine(raw)).value;
    assert.deepEqual(value, { numerator: BigInt(k), denominator: 10_000n, percent }, raw);
  }
});

test("a malformed or out-of-range GoPlus tax is ambiguous and keeps its raw value", () => {
  const malformed: unknown[] = [
    "1.01", "1.5", "2", "10", "-0.03", "+0.03", ".03", "0.", "03", "00.03", "0.03 ", " 0.03", "0,03", "3%", "0x1", "1e-2",
    "0.03e0", "Infinity", "NaN", "0." + "0".repeat(36) + "1", "1." + "0".repeat(37), "0." + "3".repeat(37),
    "０.０３", "0.٣", "0.03\n", 0.03, 0, 1, true, [], {}, ["0.03"], { value: "0.03" },
  ];
  for (const raw of malformed) {
    assert.deepEqual(sellLine(raw), {
      source: "goplus", field: "sell_tax", fetchedAt: NOW, status: "unknown", reason: "ambiguous", label: AMBIGUOUS, raw,
    }, JSON.stringify(raw));
  }
  // Null and "" are "did not report this", not a malformed value (PT-6).
  assert.deepEqual([reasonOf(sellLine(null)), reasonOf(sellLine(""))], ["field-missing", "field-missing"]);
});

test("any is_in_dex other than \"1\" keeps every GoPlus tax unknown", () => {
  for (const isInDex of ["0", "", "true", "01", 1, true, null, undefined]) {
    const fields: Record<string, unknown> = { buy_tax: "0.03", sell_tax: "0.1", transfer_tax: "0.02" };
    if (isInDex !== undefined) fields.is_in_dex = isInDex;
    const rows = rowsFor(fields, { buyTax: observedRate(3n, 100n) });
    assert.deepEqual(statesOf(rows).slice(0, 3), ["unknown ambiguous", "unknown ambiguous", "unknown ambiguous"], String(isInDex));
  }
  const seen = rowsFor({ is_in_dex: "1", buy_tax: "0.03", sell_tax: "0.1", transfer_tax: "0.02" }, { buyTax: observedRate(3n, 100n) });
  assert.deepEqual(statesOf(seen).slice(0, 3), ["observed agrees", "observed no-own-read", "observed no-own-read"]);
});

test("a GoPlus zero tax is listed only beside an own read of zero", () => {
  const agreed = observedTax(sellLine("0", observedRate(0n, 10_000n)));
  assert.deepEqual([agreed.agreement, agreed.value, agreed.raw], ["agrees", { numerator: 0n, denominator: 1n, percent: "0" }, "0"]);
  assert.equal(agreed.label, reported("sell tax 0%", "2026-12-17T15:08:13.000Z"));
  assert.equal(observedTax(sellLine("0.000", observedRate(0n, 100n))).value.denominator, 1000n);
  for (const own of [observedRate(1n, 100n), NOT_INTEGRATED, { status: "unknown", reason: "field-missing" } as const,
    { status: "unknown", reason: "no-baseline" } as const, { status: "unavailable", reason: "mainnet-read-off" } as const]) {
    assert.deepEqual(sellLine("0", own), {
      source: "goplus", field: "sell_tax", fetchedAt: NOW, status: "unknown", reason: "ambiguous", label: AMBIGUOUS, raw: "0",
    }, JSON.stringify(own.status));
  }
  // A zero for one side never confirms another side's GoPlus zero.
  assert.equal(rowsFor({ is_in_dex: "1", buy_tax: "0" }, { sellTax: observedRate(0n, 1n) }).buyTax.provider.status, "unknown");
});

test("a non-zero GoPlus tax is compared exactly with Bark's read in any scale", () => {
  assert.equal(observedTax(sellLine("0.03", observedRate(300n, 10_000n))).agreement, "agrees");
  assert.equal(observedTax(sellLine("0.03", observedRate(3n * 10n ** 22n, 10n ** 24n))).agreement, "agrees");
  assert.equal(observedTax(sellLine("0.0301", observedRate(3n, 100n))).agreement, "disagrees");
  assert.equal(observedTax(sellLine("0.01", observedRate(100n, 10_000n))).agreement, "agrees");
  assert.equal(observedTax(sellLine("0.03", observedRate(0n, 100n))).agreement, "disagrees");
  // Bark's read stays the summary even when the two disagree (PT-3).
  const rows = rowsFor({ is_in_dex: "1", sell_tax: "0.05" }, { sellTax: observedRate(2n, 100n) });
  assert.equal(observedTax(rows.sellTax.provider).agreement, "disagrees");
  assert.deepEqual(rows.sellTax.summary, observedRate(2n, 100n));
});

test("hook venues turn every GoPlus tax value into an unknown line", () => {
  for (const raw of ["0", "0.03", "1", "0.1"]) {
    const fields = { is_in_dex: "1", buy_tax: raw, sell_tax: raw, transfer_tax: raw };
    const clanker = rowsFor(fields, { taxHook: "clanker-v5", sellTax: observedRate(1n, 100n) });
    const hooked = rowsFor(fields, { taxHook: "other-v4-hook", sellTax: observedRate(0n, 100n) });
    for (const line of [clanker.buyTax.provider, clanker.sellTax.provider, clanker.transferTax.provider]) {
      assert.deepEqual([line.status, line.label, "raw" in line && line.raw], ["unknown", CLANKER, raw]);
    }
    for (const line of [hooked.buyTax.provider, hooked.sellTax.provider, hooked.transferTax.provider]) {
      assert.deepEqual([line.status, line.label, "raw" in line && line.raw], ["unknown", AMBIGUOUS, raw]);
    }
  }
  // An absent or empty tax is still "did not report this" on a hook venue (PT-6, PT-7).
  assert.deepEqual(statesOf(rowsFor({ is_in_dex: "1", buy_tax: "" }, { taxHook: "clanker-v5" })).slice(0, 2),
    ["unknown field-missing", "unknown field-missing"]);
});

test("owner lines never read as renounced and compare lowercased", () => {
  const ownZero = { status: "observed", value: ZERO, block: BLOCK } as const;
  const k2 = "0xe220329659d41b2a9f26e83816b424bdacf62567";
  const checksummed = "0xE220329659D41B2A9F26E83816B424BDACF62567";
  const owner = (raw: unknown, own: GoPlusEvmOwnRead<string> = NOT_INTEGRATED) => rowsFor({ owner_address: raw }, { owner: own }).owner.provider;
  assert.deepEqual(owner(ZERO), { source: "goplus", field: "owner_address", fetchedAt: NOW, status: "unknown", reason: "ambiguous", label: AMBIGUOUS, raw: ZERO });
  assert.equal(owner(ZERO, { status: "unknown", reason: "field-missing" }).status, "unknown");
  assert.equal(observedOwner(owner(ZERO, ownZero)).agreement, "agrees");
  assert.equal(observedOwner(owner(ZERO, { status: "observed", value: k2, block: BLOCK })).agreement, "disagrees");
  const named = observedOwner(owner(checksummed));
  assert.deepEqual([named.value, named.raw, named.agreement], [k2, checksummed, "no-own-read"]);
  assert.equal(named.label, reported("owner " + k2, "2026-12-17T15:08:13.000Z"));
  assert.equal(observedOwner(owner(k2, { status: "observed", value: checksummed, block: BLOCK })).agreement, "agrees");
  assert.equal(observedOwner(owner(k2, ownZero)).agreement, "disagrees");
  for (const raw of ["0x123", "0X" + k2.slice(2), " " + k2, k2 + " ", "0x" + "g".repeat(40), k2 + "00", 0, [], { address: k2 }]) {
    assert.deepEqual([owner(raw).status, reasonOf(owner(raw))], ["unknown", "ambiguous"], JSON.stringify(raw));
  }
  for (const raw of ["", null]) assert.deepEqual(statesOf(rowsFor({ owner_address: raw })).slice(3, 4), ["unknown field-missing"]);
});

test("an empty or absent pool listing is unknown and a bad entry voids it", () => {
  const pool = { liquidity_type: "UniV2", name: "PancakeV2", liquidity: "1.0", pool_fee: "0.0025", pair: "0x4E497E4F4E67B6B01B5E4DB490D9442BDD1B785C" };
  const v4 = { name: "UniswapV4", pool_manager: "0x28e2ea090877bf75740558f6bfb36a5ffee9e9df", pair: "0x" + "ab".repeat(32) };
  const pools = (dex: unknown) => rowsFor(dex === undefined ? {} : { dex }).pools;
  const listed = observedPools(pools([pool, v4]));
  assert.deepEqual(listed.value, [{ name: "PancakeV2", pair: pool.pair.toLowerCase() }, { name: "UniswapV4", pair: v4.pair }]);
  assert.deepEqual([pools([]).status, reasonOf(pools([])), "raw" in pools([])], ["unknown", "field-missing", true]);
  assert.deepEqual(pools(undefined), { source: "goplus", field: "dex", fetchedAt: NOW, status: "unknown", reason: "field-missing", label: MISSING });
  assert.equal(reasonOf(pools(null)), "field-missing");
  const broken: unknown[] = [
    { ...pool, pair: "0x" + "1".repeat(39) }, { ...pool, pair: "0x" + "1".repeat(63) }, { ...pool, pair: undefined },
    { ...pool, name: "" }, { ...pool, name: " PancakeV2" }, { ...pool, name: "Pancake\u0000V2" }, { ...pool, name: "Pancake " },
    { ...pool, name: "P".repeat(65) }, { ...pool, name: 7 }, "PancakeV2", null, [pool],
  ];
  for (const entry of broken) {
    const line = pools([pool, entry]);
    assert.deepEqual([line.status, reasonOf(line)], ["unknown", "ambiguous"], JSON.stringify(entry));
  }
  for (const dex of ["PancakeV2", { pair: pool.pair }, 1]) assert.equal(reasonOf(pools(dex)), "ambiguous");
  assert.equal(observedPools(pools([{ ...pool, name: "P".repeat(64) }])).value[0]!.name.length, 64);
});

test("addresses are matched lowercased in requests, records and own reads", async () => {
  const myrad = fixtureCase("virtualsMyrad");
  assert.notEqual(myrad.address, myrad.address.toLowerCase());
  const lower = myrad.address.toLowerCase();
  const record = (myrad.body.result as Record<string, unknown>)[lower];
  for (const key of [lower, myrad.address, lower.toUpperCase().replace("0X", "0x")]) {
    const read = decodeGoPlusEvmTokenSecurity(myrad.chain, myrad.address, { code: 1, result: { [key]: record } }, NOW);
    assert.deepEqual([read.status, read.address], ["answered", lower], key);
  }
  const run = harness(() => Response.json(myrad.body));
  const read = await readGoPlusEvmTokenSecurity("eip155:8453", myrad.address, run.options);
  assert.equal(run.calls[0]!.url, "https://goplus.invalid/api/v1/token_security/8453?contract_addresses=" + lower);
  assert.deepEqual([read.status, read.address], ["answered", lower]);
  assert.equal(goPlusEvmRows(read, { ...chainReads(myrad), address: lower.toUpperCase().replace("0X", "0x") }).address, lower);
});

function harness(respond: (url: string) => Response | Promise<Response>) {
  const calls: { url: string; init: RequestInit | undefined }[] = [];
  const sleeps: number[] = [];
  const options = {
    baseUrl: "https://goplus.invalid",
    fetch: async (url: string, init?: RequestInit) => {
      calls.push({ url, init });
      return respond(url);
    },
    sleep: async (ms: number) => {
      sleeps.push(ms);
    },
    now: () => NOW,
  };
  return { options, calls, sleeps };
}

test("the reader asks for one address per GET and maps HTTP failures to unavailable", async () => {
  const grad = fixtureCase("fourMemeGraduated");
  const ok = harness(() => Response.json(grad.body));
  const read = await readGoPlusEvmTokenSecurity("eip155:56", grad.address, ok.options);
  assert.deepEqual([read.status, read.host, read.fetchedAt, read.cacheAge], ["answered", "goplus.invalid", NOW, "not-published"]);
  assert.equal(ok.calls.length, 1);
  assert.equal(ok.calls[0]!.url, "https://goplus.invalid/api/v1/token_security/56?contract_addresses=" + grad.address);
  assert.equal(new URL(ok.calls[0]!.url).searchParams.getAll("contract_addresses").length, 1);
  assert.equal(ok.calls[0]!.init?.method, "GET");
  assert.equal(new Headers(ok.calls[0]!.init?.headers).get("authorization"), null);

  const unavailable = async (respond: () => Response | Promise<Response>, reason: string, httpStatus: number | null, calls: number) => {
    const run = harness(respond);
    const failed = await readGoPlusEvmTokenSecurity("eip155:8453", OTHER, run.options);
    assert.deepEqual(failed.status === "unavailable" ? [failed.reason, failed.httpStatus, failed.fetchedAt, failed.host] : failed,
      [reason, httpStatus, NOW, "goplus.invalid"]);
    assert.equal(run.calls.length, calls, reason);
    assert.ok(linesOf(goPlusEvmRows(failed, noOwnReads("eip155:8453", OTHER))).every((line) => line.status === "unavailable"));
    return run;
  };
  // HTTP 429 and 5xx are retried by the shared read client, then stay unavailable.
  const limited = await unavailable(() => Response.json({ code: 429 }, { status: 429 }), "rate-limited", 429, 4);
  assert.deepEqual(limited.sleeps, [200, 400, 800]);
  await unavailable(() => new Response("synthetic", { status: 503 }), "provider-error", 503, 4);
  await unavailable(() => Response.json({ synthetic: true }, { status: 403 }), "provider-error", 403, 1);
  await unavailable(() => Promise.reject(new TypeError("synthetic network failure")), "transport-failure", null, 4);
  await unavailable(() => new Response("<html>synthetic</html>", { status: 200 }), "transport-failure", null, 4);
  await unavailable(() => new Response("", { status: 200 }), "malformed-response", null, 1);
  // The recorded 4029 arrives with HTTP 200: not retried, and GoPlus's code is kept.
  const refused = await unavailable(() => Response.json(fixtureCase("rateLimited").body), "rate-limited", null, 1);
  assert.deepEqual(refused.sleeps, []);
});

test("unsupported chains and malformed addresses are refused before any request", async () => {
  for (const chain of ["eip155:1", "eip155:97", "eip155:84532", "56", "8453", "solana", "eip155:56 ", ""]) {
    const run = harness(() => Response.json({ code: 1, result: {} }));
    await assert.rejects(readGoPlusEvmTokenSecurity(chain as GoPlusEvmChain, TOKEN, run.options), RangeError, chain);
    assert.equal(run.calls.length, 0);
    assert.throws(() => decodeGoPlusEvmTokenSecurity(chain as GoPlusEvmChain, TOKEN, { code: 1, result: {} }, NOW), RangeError);
  }
  for (const address of ["", "0x", TOKEN.slice(2), TOKEN + "f", TOKEN.slice(0, -1), " " + TOKEN, "0X" + TOKEN.slice(2), TOKEN.replace("a", "g")]) {
    const run = harness(() => Response.json({ code: 1, result: {} }));
    await assert.rejects(readGoPlusEvmTokenSecurity("eip155:56", address, run.options), RangeError, address);
    assert.equal(run.calls.length, 0);
  }
  const run = harness(() => Response.json({ code: 1, result: {} }));
  await assert.rejects(readGoPlusEvmTokenSecurity("eip155:56", TOKEN, { ...run.options, baseUrl: "file:///tmp/goplus" }), RangeError);
  assert.equal(run.calls.length, 0);
  for (const fetchedAt of [-1, 1.5, Number.NaN, 8_640_000_000_000_001]) {
    assert.throws(() => decodeGoPlusEvmTokenSecurity("eip155:56", TOKEN, { code: 1, result: {} }, fetchedAt), RangeError);
  }
  for (const host of ["", "api.gopluslabs.io/api/v1", "api.gopluslabs.io?key=x", "user@api.gopluslabs.io", "https://api.gopluslabs.io"]) {
    assert.throws(() => decodeGoPlusEvmTokenSecurity("eip155:56", TOKEN, { code: 1, result: {} }, NOW, host), RangeError, host);
  }
});

test("rows refuse own reads that cannot vouch for the same token at a block", () => {
  const read = decodeGoPlusEvmTokenSecurity("eip155:56", TOKEN, { code: 1, result: { [TOKEN]: { is_in_dex: "1", sell_tax: "0" } } }, NOW);
  const base = noOwnReads("eip155:56", TOKEN);
  const zeroAt = (block: unknown) => ({ ...base, sellTax: { status: "observed", value: { numerator: 0n, denominator: 1n }, block } });
  const refused: unknown[] = [
    { ...base, chain: "eip155:8453" },
    { ...base, address: OTHER },
    { ...base, taxHook: true },
    { ...base, taxHook: undefined },
    { ...base, owner: { status: "observed", value: "0x123", block: BLOCK } },
    { ...base, owner: { status: "unknown", reason: "renounced" } },
    { ...base, buyTax: { status: "unavailable", reason: "ambiguous" } },
    { ...base, buyTax: { status: "observed", value: { numerator: 101n, denominator: 100n }, block: BLOCK } },
    { ...base, buyTax: { status: "observed", value: { numerator: -1n, denominator: 100n }, block: BLOCK } },
    { ...base, buyTax: { status: "observed", value: { numerator: 0n, denominator: 0n }, block: BLOCK } },
    { ...base, buyTax: { status: "observed", value: { numerator: 3, denominator: 100 }, block: BLOCK } },
    { ...base, transferTax: undefined },
    zeroAt(undefined),
    zeroAt({ ...BLOCK, chain: "eip155:8453" }),
    zeroAt({ ...BLOCK, finalityAtRead: "base:finalized" }),
    zeroAt({ ...BLOCK, finalityAtRead: "finalized" }),
    zeroAt({ ...BLOCK, hash: BLOCK.hash.slice(0, 65) }),
    zeroAt({ ...BLOCK, number: -1n }),
    zeroAt({ ...BLOCK, number: 139_419_999 }),
    zeroAt({ ...BLOCK, timestampSeconds: 1_797_306_384 }),
    zeroAt({ ...BLOCK, timestampMs: 1_797_306_385_000n }),
    zeroAt({ ...BLOCK, timestampMs: -1n }),
    null,
  ];
  for (const own of refused) {
    assert.throws(() => goPlusEvmRows(read, own as GoPlusEvmOwnReads), (error: unknown) => error instanceof RangeError || error instanceof TypeError,
      JSON.stringify(own, (_key, value: unknown) => typeof value === "bigint" ? String(value) : value));
  }
  // The well-formed variants pass, a BSC milliTimestamp included.
  assert.equal(observedTax(goPlusEvmRows(read, zeroAt({ ...BLOCK, timestampMs: 1_797_306_384_450n }) as GoPlusEvmOwnReads).sellTax.provider).agreement, "agrees");
  for (const bad of [{ ...read, status: "observed" }, { ...read, address: TOKEN.toUpperCase().replace("0X", "0x") }, { ...read, host: "x/y" }]) {
    assert.throws(() => goPlusEvmRows(bad as GoPlusEvmRead, base), RangeError);
  }
});

test("each fetch stays its own observation when GoPlus changes its answer", () => {
  // ES-21: the 17 Dec re-fetch of the same Clanker token changed buy_tax from "0" to "" with no chain change.
  const c = fixtureCase("clankerBnb");
  assert.ok(c.refetch !== undefined);
  const own = chainReads(c);
  const first = goPlusEvmRows(decodeCase(c), own);
  const later = goPlusEvmRows(decodeGoPlusEvmTokenSecurity(c.chain, c.address, c.refetch.body, Date.parse(c.refetch.fetched)), own);
  assert.deepEqual([reasonOf(first.buyTax.provider), "raw" in first.buyTax.provider && first.buyTax.provider.raw], ["ambiguous", "0"]);
  assert.deepEqual([reasonOf(later.buyTax.provider), "raw" in later.buyTax.provider && later.buyTax.provider.raw], ["field-missing", ""]);
  assert.deepEqual([first.fetchedAt, later.fetchedAt], [Date.parse("2026-12-15T03:59:11Z"), Date.parse("2026-12-17T15:08:22Z")]);
  assert.deepEqual(first.buyTax.summary, later.buyTax.summary);
});

test("an answered read keeps only the mapped fields, next to its evidence header", () => {
  const loot = fixtureCase("lootbank");
  const read = decodeCase(loot);
  assert.equal(read.status, "answered");
  assert.deepEqual(read.status === "answered" ? read.raw : null, {
    buy_tax: "", sell_tax: "0", transfer_tax: "", is_in_dex: "0", owner_address: ZERO,
  });
  const { raw: _raw, ...head } = read as Extract<GoPlusEvmRead, { status: "answered" }>;
  assert.deepEqual(head, {
    source: "goplus", chain: "eip155:8453", address: loot.address.toLowerCase(), host: "api.gopluslabs.io",
    fetchedAt: Date.parse("2026-12-09T18:43:13Z"), cacheAge: "not-published", display: "internal-research-only", status: "answered",
  });
  // launchpad_token and every other field stay out (PT-11): venue identity comes from Bark's reads.
  const graduated = decodeCase(fixtureCase("fourMemeGraduated"));
  assert.deepEqual(graduated.status === "answered" ? Object.keys(graduated.raw).sort() : null,
    ["buy_tax", "dex", "is_in_dex", "owner_address", "sell_tax", "transfer_tax"]);
  const fields: GoPlusEvmField[] = ["buy_tax", "sell_tax", "transfer_tax", "owner_address", "dex"];
  assert.deepEqual(linesOf(goPlusEvmRows(graduated, noOwnReads("eip155:56", TOKEN))).map((line) => line.field), fields);
  // A hand-built read cannot lift the PT-0 mark, because rows rebuild the header.
  const relabelled = { ...graduated, source: "other", cacheAge: "0 s", display: "public" } as unknown as GoPlusEvmRead;
  const rebuilt = goPlusEvmRows(relabelled, noOwnReads("eip155:56", TOKEN));
  assert.deepEqual([rebuilt.source, rebuilt.cacheAge, rebuilt.display], ["goplus", "not-published", "internal-research-only"]);
});
