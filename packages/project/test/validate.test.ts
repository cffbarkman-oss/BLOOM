import assert from "node:assert/strict";
import test from "node:test";
import { quickPreset, validateProjectConfig, walletVisibility } from "../src/validate.js";
import type { CurvePath, ProjectConfiguration } from "../src/types.js";
import { fixture } from "./fixtures/project.synthetic.js";

function quick(): ProjectConfiguration {
  return quickPreset({ identity: fixture.identity, fixedSupply: fixture.fixedSupply });
}

function curve(): CurvePath {
  const path = quick().path;
  assert.equal(path.kind, "curve");
  return path;
}

function assertInvalid(input: unknown): void {
  const issues = validateProjectConfig(input);
  assert.ok(issues.length > 0, "configuration must be rejected");
  for (const issue of issues) {
    assert.equal(typeof issue.path, "string");
    assert.ok(issue.message.length > 0);
  }
}

test("quick preset is a structurally valid curve with explicit zero allocations and creator buy off", () => {
  const config = quick();
  assert.equal(fixture.synthetic, true);
  assert.equal(config.path.kind, "curve");
  assert.deepEqual(config.supply.fixedSupply, fixture.fixedSupply);
  assert.deepEqual(config.supply.team, { kind: "none", allocationBps: 0 });
  assert.equal(config.supply.ecosystemBps, 0);
  assert.equal(config.creatorBuy, false);
  assert.deepEqual(config.requiredDisclosures, { identity: true, warnings: true, authority: true, fees: true });
  assert.equal(config.authority.creatorMintAuthority, "none");
  assert.equal(config.authority.creatorFreezeAuthority, "none");
  assert.equal(config.fees.referralSource, "barkServiceContribution");
  assert.deepEqual(validateProjectConfig(config), []);
});

test("quick preset does not infer observations about risks, authorities, fees, curve or pool", () => {
  const config = quick();
  for (const observation of [config.warnings, config.authority.observedMintAuthority,
    config.authority.observedFreezeAuthority, config.fees.sheetReference, config.fees.description,
    config.path.quoteReference, config.path.poolId, config.path.lpControl,
    curve().curveStateReference, curve().migrationTime]) {
    assert.deepEqual(observation, { status: "unknown" });
  }
});

test("wallet associations default to private and require explicit public visibility", () => {
  const association = { chain: "synthetic-localnet", address: "synthetic-wallet" };
  assert.equal(walletVisibility(association), "private");
  assert.equal(walletVisibility({ ...association, visibility: "private" }), "private");
  assert.equal(walletVisibility({ ...association, visibility: "public" }), "public");
});

test("direct pool can be configured before pool facts are observed", () => {
  const config = quick();
  assert.deepEqual(validateProjectConfig({ ...config, path: {
    kind: "directPool", quoteReference: { status: "unknown" }, poolId: { status: "unknown" },
    lpControl: { status: "unknown" },
  } }), []);
});

test("curve accepts an explicitly observed reference and an unavailable migration time", () => {
  assert.deepEqual(validateProjectConfig({ ...quick(), path: {
    ...curve(),
    curveStateReference: { status: "observed", value: "synthetic-curve", evidence: fixture.evidence },
    migrationTime: { status: "unavailable", reason: "not yet recorded" },
  } }), []);
});

test("layout may hide only optional sections", () => {
  assert.deepEqual(validateProjectConfig({ ...quick(), layout: {
    sectionOrder: ["warnings", "identity", "fees", "authority", "content", "links"], hiddenSections: ["content", "links"],
  } }), []);
});

test("configuration rejects non-object input", () => {
  assertInvalid(null);
  assertInvalid([]);
  assertInvalid("curve");
});

test("configuration rejects an unrecognized launch path", () => {
  assertInvalid({ ...quick(), path: { ...curve(), kind: "other" } });
});

test("curve path requires a curve-state reference", () => {
  const { curveStateReference: omitted, ...path } = curve();
  assertInvalid({ ...quick(), path });
});

test("curve path requires a migration-time evidence field", () => {
  const { migrationTime: omitted, ...path } = curve();
  assertInvalid({ ...quick(), path });
});

test("direct pool path requires a pool-id evidence field", () => {
  assertInvalid({ ...quick(), path: { kind: "directPool", quoteReference: { status: "unknown" }, lpControl: { status: "unknown" } } });
});

test("direct pool path requires a quote-reference evidence field", () => {
  assertInvalid({ ...quick(), path: { kind: "directPool", poolId: { status: "unknown" }, lpControl: { status: "unknown" } } });
});

test("direct pool path requires an LP-control evidence field", () => {
  assertInvalid({ ...quick(), path: { kind: "directPool", quoteReference: { status: "unknown" }, poolId: { status: "unknown" } } });
});

test("direct pool path rejects curve-only fields", () => {
  assertInvalid({ ...quick(), path: { ...curve(), kind: "directPool" } });
});

test("observed evidence requires a value and its evidence reference", () => {
  assertInvalid({ ...quick(), path: { ...curve(), curveStateReference: { status: "observed", value: "synthetic-curve" } } });
  assertInvalid({ ...quick(), path: { ...curve(), curveStateReference: { status: "observed", evidence: fixture.evidence } } });
});

test("configuration rejects arbitrary creator mint authority", () => {
  const config = quick();
  assertInvalid({ ...config, authority: { ...config.authority, creatorMintAuthority: "synthetic-wallet" } });
});

test("configuration rejects arbitrary creator freeze authority", () => {
  const config = quick();
  assertInvalid({ ...config, authority: { ...config.authority, creatorFreezeAuthority: "synthetic-wallet" } });
});

test("each required disclosure is non-removable", () => {
  const config = quick();
  for (const section of ["identity", "warnings", "authority", "fees"] as const) {
    assertInvalid({ ...config, requiredDisclosures: { ...config.requiredDisclosures, [section]: false } });
    const { [section]: omitted, ...requiredDisclosures } = config.requiredDisclosures;
    assertInvalid({ ...config, requiredDisclosures });
  }
});

test("layout cannot hide any mandatory disclosure", () => {
  const config = quick();
  for (const section of ["identity", "warnings", "authority", "fees"]) {
    assertInvalid({ ...config, layout: { ...config.layout, hiddenSections: [section] } });
  }
});

test("layout cannot omit any mandatory disclosure from the section order", () => {
  const config = quick();
  for (const section of ["identity", "warnings", "authority", "fees"]) {
    assertInvalid({ ...config, layout: { ...config.layout, sectionOrder: config.layout.sectionOrder.filter((entry) => entry !== section) } });
  }
});

test("layout rejects unknown sections or custom script instructions", () => {
  const config = quick();
  assertInvalid({ ...config, layout: { ...config.layout, sectionOrder: [...config.layout.sectionOrder, "custom"] } });
  assertInvalid({ ...config, layout: { ...config.layout, hiddenSections: ["custom"] } });
  assertInvalid({ ...config, layout: { ...config.layout, script: "alert(1)" } });
});

test("content rejects script markup", () => {
  assertInvalid({ ...quick(), content: ["<script>alert(1)</script>"] });
  assertInvalid({ ...quick(), content: ["<ScRiPt>alert(1)</ScRiPt>"] });
});

test("content rejects markup containing active event handlers", () => {
  assertInvalid({ ...quick(), content: ["<img src=x onerror=alert(1)>"] });
});

test("content rejects an active script URI", () => {
  assertInvalid({ ...quick(), content: ["javascript:alert(1)"] });
});

test("identity description cannot bypass the content restriction", () => {
  const config = quick();
  assertInvalid({ ...config, identity: { ...config.identity, description: "<script>alert(1)</script>" } });
  // A name or symbol that renders as another token's text is a different string, not that token.
  for (const name of [
    "BONK\u200d", "Bon\u200bk\u202e", "Synthetic\u061cProject", "Synthetic\u180e",
    "Synthetic\u2060Project", "Synthetic\u2066Project", "Synthetic\ufeff", "Synthetic\ufe0f",
  ]) {
    assertIssue({ ...config, identity: { ...config.identity, name } }, "identity.name");
  }
  for (const symbol of ["BO\u200bNK", "SYN\u202e", "SYN\u200f", "SYN\u2069", "SYN\u{e0100}"]) {
    assertIssue({ ...config, identity: { ...config.identity, symbol } }, "identity.symbol");
  }
  for (const [name, symbol] of [
    ["Synthetic Project", "TEST"], ["Проект", "ПР"], ["مشروع", "م"], ["प्रोजेक्ट", "प्र"],
    ["プロジェクト", "プロ"], ["โครงการ", "ก"], ["Synthetic 😀", "SYN"],
    // Visible neighbours of the refused fillers stay allowed.
    ["비트코인", "비트"], ["\u1112\u1161\u11ab", "\u115e\u1161"], ["ﾋﾞｯﾄ", "\uffa1"], ["⠃⠁⠗⠅", "\u2801"],
    ["គម្រោង", "គម"], ["ᠮᠣᠩᠭᠣᠯ", "ᠮᠣ"], ["柴犬 币", "柴犬"], ["Cafe\u0301 Ünï", "CAFÉ"], ["O'Bark & Co. 100% v2.0", "$B-1_x"],
  ]) {
    assert.deepEqual(validateProjectConfig({ ...config, identity: { ...config.identity, name, symbol } }), []);
  }

  const refusal = "invisible and bidirectional control characters are not allowed";
  // Soft hyphen, grapheme joiner, Hangul fillers, Khmer vowels, Mongolian separator, blank Braille cell, tags.
  for (const hidden of [
    "\u00ad", "\u034f", "\u115f", "\u1160", "\u17b4", "\u180e", "\u2800", "\u3164", "\uffa0",
    "\u{e0001}", "\u{e0020}", "\u{e0041}", "\u{e007f}",
  ]) {
    // A lone filler is a blank name that still has a nonzero length.
    for (const text of [hidden, hidden + "BONK", "BO" + hidden + "NK", "BONK" + hidden]) {
      for (const field of ["name", "symbol"] as const) {
        assert.deepEqual(validateProjectConfig({ ...config, identity: { ...config.identity, [field]: text } }),
          [{ path: "identity." + field, message: refusal }], JSON.stringify(text));
      }
    }
  }

  // The complete refused set, written out so a pattern or engine change fails here.
  // Source: Unicode Default_Ignorable_Code_Point, plus control characters and U+2800.
  const refused: readonly (readonly [number, number])[] = [
    [0x0, 0x1f], [0x7f, 0x9f], [0xad, 0xad], [0x34f, 0x34f], [0x61c, 0x61c], [0x115f, 0x1160], [0x17b4, 0x17b5],
    [0x180b, 0x180f], [0x200b, 0x200f], [0x202a, 0x202e], [0x2060, 0x206f], [0x2800, 0x2800], [0x3164, 0x3164],
    [0xfe00, 0xfe0f], [0xfeff, 0xfeff], [0xffa0, 0xffa0], [0xfff0, 0xfff8], [0x1bca0, 0x1bca3], [0x1d173, 0x1d17a],
    [0xe0000, 0xe0fff],
  ];
  let next = 0;
  for (const [first, last] of [...refused, [0x110000, 0x110000]] as const) {
    // Everything between two refused ranges is accepted, apart from markup brackets and lone surrogates.
    while (next < first) {
      let shown = "x";
      for (const end = Math.min(next + 4096, first); next < end; next++) {
        if (next !== 0x3c && next !== 0x3e && (next < 0xd800 || next > 0xdfff)) shown += String.fromCodePoint(next);
      }
      assert.deepEqual(validateProjectConfig({ ...config, identity: { ...config.identity, name: shown, symbol: shown } }), [],
        "refused before U+" + next.toString(16));
    }
    for (; next <= last && next < 0x110000; next++) {
      const text = "BO" + String.fromCodePoint(next) + "NK";
      const paths = validateProjectConfig({ ...config, identity: { ...config.identity, name: text, symbol: text } })
        .filter(issue => issue.message === refusal).map(issue => issue.path);
      assert.deepEqual(paths, ["identity.name", "identity.symbol"], "accepted U+" + next.toString(16));
    }
  }
  assert.equal(next, 0x110000);
});

test("fixed supply must be positive and bigint in base units", () => {
  const config = quick();
  for (const units of [0n, -1n, 1, 1.25, "1000"]) {
    assertInvalid({ ...config, supply: { ...config.supply, fixedSupply: { ...config.supply.fixedSupply, units } } });
  }
});

test("asset decimals must be nonnegative integers", () => {
  const config = quick();
  for (const decimals of [-1, 0.5, Infinity, NaN, "6"]) {
    assertInvalid({ ...config, supply: { ...config.supply, fixedSupply: {
      ...config.supply.fixedSupply, asset: { ...config.supply.fixedSupply.asset, decimals },
    } } });
  }
});

test("team schedule rejects out-of-range and non-integer basis points", () => {
  const config = quick();
  for (const allocationBps of [-1, 0.5, 10001, NaN]) {
    assertInvalid({ ...config, supply: { ...config.supply, team: { kind: "linear", allocationBps, cliffMonths: 3, linearMonths: 12 } } });
  }
});

test("zero-team schedule cannot carry a positive allocation", () => {
  const config = quick();
  assertInvalid({ ...config, supply: { ...config.supply, team: { kind: "none", allocationBps: 1 } } });
});

test("linear team schedule requires integer month durations", () => {
  const config = quick();
  assertInvalid({ ...config, supply: { ...config.supply, team: { kind: "linear", allocationBps: 500, cliffMonths: -1, linearMonths: 12 } } });
  assertInvalid({ ...config, supply: { ...config.supply, team: { kind: "linear", allocationBps: 500, cliffMonths: 3, linearMonths: 1.5 } } });
});

test("ecosystem allocation rejects out-of-range and non-integer basis points", () => {
  const config = quick();
  for (const ecosystemBps of [-1, 0.5, 10001, NaN]) {
    assertInvalid({ ...config, supply: { ...config.supply, ecosystemBps } });
  }
});

test("team plus ecosystem inventory cannot exceed fixed supply", () => {
  const config = quick();
  assertInvalid({ ...config, supply: { ...config.supply,
    team: { kind: "linear", allocationBps: 500, cliffMonths: 3, linearMonths: 12 },
    ecosystemBps: 9501,
  } });
});

test("referral cannot be described as an extra trade take", () => {
  const config = quick();
  assertInvalid({ ...config, fees: { ...config.fees, referralSource: "extraTradeTake" } });
});

test("required disclosure contents cannot be deleted even if flags remain", () => {
  for (const section of ["identity", "warnings", "authority", "fees"] as const) {
    const { [section]: omitted, ...config } = quick();
    assertInvalid(config);
  }
});

test("layout rejects duplicate and sparse sections", () => {
  const config = quick();
  assertInvalid({ ...config, layout: { ...config.layout, sectionOrder: [...config.layout.sectionOrder, "identity"] } });
  const order = [...config.layout.sectionOrder];
  order.length++;
  assertInvalid({ ...config, layout: { ...config.layout, sectionOrder: order } });
});

test("unknown and unavailable evidence cannot masquerade as an observed value", () => {
  assertInvalid({ ...quick(), warnings: { status: "unknown", value: [] } });
  assertInvalid({ ...quick(), warnings: { status: "unavailable" } });
  assertInvalid({ ...quick(), warnings: [] });
});

function assertIssue(input: unknown, path: string): void {
  const issues = validateProjectConfig(input);
  assert.ok(issues.some(issue => issue.path === path), `expected an issue for ${path}, got ${JSON.stringify(issues)}`);
}

test("every configuration field is explicit, even when its observation or request is unknown or off", () => {
  const config = quick();
  for (const key of Object.keys(config) as (keyof ProjectConfiguration)[]) {
    const { [key]: omitted, ...incomplete } = config;
    assertIssue(incomplete, key);
  }
});

test("unknown, unavailable and observed-empty warnings are valid distinct states, unmodified by validation", () => {
  for (const warnings of [
    { status: "unknown" },
    { status: "unavailable", reason: "Synthetic warnings not recorded" },
    { status: "observed", value: [], evidence: fixture.evidence },
  ]) {
    const config = { ...quick(), warnings };
    const before = structuredClone(config);
    assert.deepEqual(validateProjectConfig(config), []);
    assert.deepEqual(config, before);
  }
  assertIssue({ ...quick(), warnings: { status: "unavailable", reason: " " } }, "warnings.reason");
  assertIssue({ ...quick(), warnings: { status: "observed", value: [], evidence: { ...fixture.evidence, source: "" } } },
    "warnings.evidence.source");
});

test("both launch paths accept each LP observation form and require its corresponding reference", () => {
  const config = quick();
  const direct = {
    kind: "directPool",
    quoteReference: { status: "observed", value: "synthetic-quote", evidence: fixture.evidence },
    poolId: {
      status: "observed", value: { chain: "synthetic-localnet", address: "synthetic-pool" }, evidence: fixture.evidence,
    },
  };
  for (const path of [direct, { ...curve(), ...direct, kind: "curve" }]) {
    for (const [kind, key] of [["controlled", "controller"], ["locked", "reference"], ["burned", "reference"]]) {
      const lpControl = { status: "observed", value: { kind, [key]: "synthetic-reference" }, evidence: fixture.evidence };
      assert.deepEqual(validateProjectConfig({ ...config, path: { ...path, lpControl } }), []);
      assertIssue({ ...config, path: { ...path, lpControl: { ...lpControl, value: { kind } } } }, `path.lpControl.value.${key}`);
    }
    assertIssue({ ...config, path: { ...path, lpControl: { status: "unknown" },
      poolId: { ...direct.poolId, value: { ...direct.poolId.value, address: " " } } } }, "path.poolId.value.address");
  }
});

test("observation and migration timestamps require real calendar dates and canonical millisecond UTC strings", () => {
  const observedAt = "2024-02-29T23:59:59.999Z";
  const pathWithTimestamp = (value: unknown, evidenceTime: unknown) => ({
    ...quick(), path: { ...curve(), migrationTime: {
      status: "observed", value, evidence: { ...fixture.evidence, observedAt: evidenceTime },
    } },
  });
  assert.deepEqual(validateProjectConfig(pathWithTimestamp(observedAt, observedAt)), []);
  for (const invalid of [
    "2023-02-29T12:00:00.000Z", "2024-04-31T12:00:00.000Z", "2024-01-01T24:00:00.000Z",
    "2024-01-01T12:00:60.000Z", "2024-01-01T12:00:00Z", "2024-01-01T12:00:00.000+00:00",
    "", null, 1704067200000,
  ]) {
    assertIssue(pathWithTimestamp(invalid, observedAt), "path.migrationTime.value");
    assertIssue(pathWithTimestamp(observedAt, invalid), "path.migrationTime.evidence.observedAt");
  }
});

test("creator buy is an explicit boolean, not coerced from other configuration values", () => {
  assert.deepEqual(validateProjectConfig({ ...quick(), creatorBuy: true }), []);
  for (const creatorBuy of [0, 1, "false", "true", null, undefined]) {
    assertIssue({ ...quick(), creatorBuy }, "creatorBuy");
  }
});

test("content and observed warning arrays reject blank, non-text and missing elements", () => {
  for (const values of [[" "], [3], [undefined], Array(1)]) {
    assertInvalid({ ...quick(), content: values });
    assertInvalid({ ...quick(), warnings: { status: "observed", value: values, evidence: fixture.evidence } });
  }
});

test("layout and text arrays reject attached metadata that the plain-data repository cannot preserve", () => {
  const config = quick();
  const withNote = <T>(elements: readonly T[]) => Object.assign([...elements], { note: "Synthetic editor note" });
  assertIssue({ ...config, content: withNote(["Synthetic content"]) }, "content");
  assertIssue({ ...config, warnings: { status: "observed", value: withNote([]), evidence: fixture.evidence } }, "warnings.value");
  assertIssue({ ...config, layout: { ...config.layout, sectionOrder: withNote(config.layout.sectionOrder) } }, "layout.sectionOrder");
  assertIssue({ ...config, layout: { ...config.layout, hiddenSections: withNote([]) } }, "layout.hiddenSections");
  const hiddenNote = Object.defineProperty([], "note", { value: "Synthetic editor note" });
  const symbolNote = Object.assign([], { [Symbol("note")]: "Synthetic editor note" });
  const computedElement = Object.defineProperty(["Synthetic content"], "0", { get: () => "Synthetic content" });
  for (const content of [hiddenNote, symbolNote, computedElement]) assertIssue({ ...config, content }, "content");
});

test("record fields must be enumerable data so they survive the repository snapshot", () => {
  const config = quick();
  const identity = { ...config.identity };
  Object.defineProperty(identity, "description", { enumerable: false });
  assertIssue({ ...config, identity }, "identity.description");
  const extraNote = Object.defineProperty({ ...config.identity }, "note", { value: "Synthetic editor note" });
  assertIssue({ ...config, identity: extraNote }, "identity.note");
  const computedDescription = { ...config.identity, get description() { return config.identity.description; } };
  assertIssue({ ...config, identity: computedDescription }, "identity.description");
  const symbolNote = { ...config.identity, [Symbol("note")]: "Synthetic editor note" };
  assertIssue({ ...config, identity: symbolNote }, "identity");
});
