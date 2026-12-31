import assert from "node:assert/strict";
import { describe, test } from "node:test";
import * as tokenpage from "../src/index.js";
import {
  buildJupiterPreviewSection, composeTokenPage, JUPITER_PREVIEW_STALE_AFTER_SECONDS, jupiterPreviewFacts, renderHtmlPage,
  type JupiterPreview, type JupiterPreviewBuild, type JupiterPreviewInput, type JupiterPreviewReading, type JupiterPreviewSection,
  type JupiterPreviewStep, type PageHtmlView, type TokenPage, type TokenPageInput,
} from "../src/index.js";

// Synthetic fixtures only: no Jupiter response, no network, no clock, no file writes.

const MINT = "SyntheticMint1111111111111111111";
const OTHER_MINT = "SyntheticOther111111111111111111";
const QUOTE_MINT = "SyntheticQuote111111111111111111";
const MIDDLE_MINT = "SyntheticMidd1e11111111111111111";
/** When the page is composed, in Unix seconds. */
const NOW = Date.parse("2026-12-31T09:00:00.000Z") / 1000;
const U64_MAX = 18_446_744_073_709_551_615n;

type Over<T> = Partial<Record<keyof T, unknown>> & Record<string, unknown>;
const observed = <T>(value: T, ago = 5, source = "synthetic Router build") => ({ status: "observed" as const, value, source, observedAt: NOW - ago });
/** Any field of these fixtures can be replaced, also by a malformed one, and any other field can be added. */
const step = (over: Over<JupiterPreviewStep> = {}) =>
  ({ label: "SynAMM", inputMint: QUOTE_MINT, outputMint: MINT, bps: 10_000, ...over }) as JupiterPreviewStep;
const build = (over: Over<JupiterPreviewBuild> = {}) => ({
  inputMint: QUOTE_MINT, outputMint: MINT, swapMode: "ExactIn", inAmount: 1_500_000_000n, outAmount: 2_000_500_000n, otherAmountThreshold: 1_990_497_500n,
  barkFeeBps: 0, routePlan: [step()], ...over,
}) as JupiterPreviewBuild;
const reading = (over: Over<JupiterPreviewReading> = {}) => ({
  network: "devnet", inputMint: QUOTE_MINT, outputMint: MINT, amount: 1_500_000_000n, quote: { mint: QUOTE_MINT, symbol: "synSOL", decimals: 9 },
  build: observed(build()), ...over,
}) as JupiterPreviewReading;
const built = (over: Over<JupiterPreviewBuild>, ago = 5) => reading({ build: observed(build(over), ago) });
const routed = (...routePlan: unknown[]) => built({ routePlan });

const pageInput = (jupiterPreview?: unknown, over: Partial<TokenPageInput> = {}): TokenPageInput => ({
  identity: { mint: MINT, symbol: "synSOL", name: "Synthetic", decimals: 6 }, tradeSubject: { mint: MINT, chain: "solana" },
  candles: [], markers: [], risks: [], concentration: { holders: 0, top10Bps: 0, hhi: 0 },
  cost: { platformFeeBps: 0, priorityLamports: 0n, rentLamports: 0n, totalLamports: 0n },
  flow: { lateBuyerNetLamports: 0n, earlyBuyerNetLamports: 0n, topClusterVolumeBps: 0 },
  launch: { targetLamports: 85n, raisedLamports: 0n, reservedReleasedBps: 0 },
  authenticity: { verified: false, warnings: [] }, now: NOW,
  ...(jupiterPreview === undefined ? {} : { jupiterPreview: jupiterPreview as JupiterPreviewInput }), ...over,
});
/** The page that a host composes, with the section that every surface reads. */
function composed(jupiterPreview: unknown, over: Partial<TokenPageInput> = {}): { page: TokenPage; section: JupiterPreviewSection } {
  const page = composeTokenPage(pageInput(jupiterPreview, over));
  assert.ok(page.jupiterPreview);
  return { page, section: page.jupiterPreview };
}
const section = (held: unknown): JupiterPreviewSection => composed({ network: "devnet", reading: held }).section;
function shown(held: unknown): JupiterPreview {
  const found = section(held);
  assert.ok(found.state === "preview", found.reason ?? "");
  return found.preview;
}
/** The rows as the HTML page prints them. */
function printed(found: JupiterPreviewSection): Record<string, string> {
  const view: PageHtmlView = { mint: MINT, facts: jupiterPreviewFacts(found), risks: [], missing: [], svg: null, store: "synthetic", generatedAt: "2026-12-31T09:00:00.000Z" };
  const rows = [...renderHtmlPage(view).matchAll(/<tr><th>(.*?)<\/th><td>(.*?)<\/td><\/tr>/g)].map((match) => [match[1]!, match[2]!]);
  assert.deepEqual(rows.pop(), ["authenticity", "cautions unavailable"]);
  return Object.fromEntries(rows) as Record<string, string>;
}
/** No amount, route or fee anywhere: the section holds its state and reason only, and the page prints one row. */
function assertNone(found: JupiterPreviewSection, state: JupiterPreviewSection["state"], reason: string, message?: string): void {
  assert.deepEqual(found, { kind: "read-only-preview", state, network: "devnet", preview: null, reason }, message);
  const word = { preview: "", stale: "Stale", failed: "Failed", partial: "Partial", unknown: "Unknown", refused: "Not shown" }[state];
  assert.deepEqual(printed(found), { "Jupiter preview": word + ". " + reason.replaceAll("'", "&#39;") }, message);
}
const MALFORMED = "The reading is malformed and is not used.";
const PARTIAL = "The preview lacks a part of its amounts or route and is not used.";
const EXTRA = "The preview carries a field that has no place in it, such as a transaction or a second fee.";

describe("a checked preview", () => {
  test("a buy shows input, output, route and a Bark platform fee of zero", () => {
    const found = section(reading());
    const unknownFee = { status: "unknown", value: null, reason: "The source did not say.", source: null, ageSeconds: null };
    assert.deepEqual(found, {
      kind: "read-only-preview", state: "preview", network: "devnet", reason: null, preview: {
        side: "buy", quote: { symbol: "synSOL", mint: QUOTE_MINT },
        input: { mint: QUOTE_MINT, units: 1_500_000_000n, text: "1.5 synSOL" },
        output: { mint: MINT, units: 2_000_500_000n, text: "2,000.5 tokens" },
        minimumOutput: { mint: MINT, units: 1_990_497_500n, text: "1,990.4975 tokens" },
        route: [{ venue: "SynAMM", inputMint: QUOTE_MINT, outputMint: MINT, shareBps: 10_000, venueFeeBps: unknownFee }],
        barkFeeBps: 0, source: "synthetic Router build", ageSeconds: 5,
      },
    });
    assert.deepEqual(printed(found), {
      "Jupiter preview": "Preview only. It is not an order, and its amounts can change. Network: devnet. Read 5 s before this page was made. " +
        "Source: synthetic Router build",
      "preview trade": "Buy this token with synSOL (" + QUOTE_MINT + ")",
      "preview input": "1.5 synSOL",
      "preview output": "2,000.5 tokens expected, at least 1,990.4975 tokens",
      "preview route": "Step 1: 100% of synSOL to this token through SynAMM",
      "Bark platform fee": "0%",
      "venue fees": "Step 1: Unknown",
      "network fees": "Unknown. The preview does not report them.",
    });
  });

  test("a sell swaps the sides and keeps each asset's own decimals", () => {
    const found = section(reading({ inputMint: MINT, outputMint: QUOTE_MINT, amount: 2_000_000n, build: observed(build({
      inputMint: MINT, outputMint: QUOTE_MINT, inAmount: 2_000_000n, outAmount: 1_500_000_001n, otherAmountThreshold: 1n,
      routePlan: [step({ inputMint: MINT, outputMint: QUOTE_MINT })],
    })) }));
    const rows = printed(found);
    assert.equal(found.preview?.side, "sell");
    assert.deepEqual([rows["preview trade"], rows["preview input"], rows["preview output"], rows["preview route"]], [
      "Sell this token for synSOL (" + QUOTE_MINT + ")", "2 tokens", "1.500000001 synSOL expected, at least 0.000000001 synSOL",
      "Step 1: 100% of this token to synSOL through SynAMM",
    ]);
  });

  test("a split route with an asset in between names every step and its share", () => {
    const found = section(routed(step({ label: "SynAMM", bps: 6_050 }), step({ label: "SynCLMM", outputMint: MIDDLE_MINT, bps: 3_950 }),
      step({ label: "SynDLMM", inputMint: MIDDLE_MINT })));
    assert.equal(printed(found)["preview route"], "Step 1: 60.5% of synSOL to this token through SynAMM. Step 2: 39.5% of synSOL to " + MIDDLE_MINT +
      " through SynCLMM. Step 3: 100% of " + MIDDLE_MINT + " to this token through SynDLMM");
    assert.equal(printed(found)["venue fees"], "Step 1: Unknown. Step 2: Unknown. Step 3: Unknown");
  });

  test("a route step of @bark/venues fits without renaming", () => {
    const wide = { percent: 100, bps: 10_000, usdValue: null, ammKey: null, label: "SynAMM", inputMint: QUOTE_MINT, outputMint: MINT, inAmount: 1n, outAmount: null };
    const plan: readonly JupiterPreviewStep[] = [wide];
    assert.deepEqual(shown(built({ routePlan: plan })).route, shown(reading()).route);
  });

  test("amounts keep every base unit up to the u64 limit", () => {
    const text = (outAmount: bigint, minimum: bigint) => {
      const { output, minimumOutput } = shown(built({ outAmount, otherAmountThreshold: minimum }));
      assert.deepEqual([output.units, minimumOutput.units], [outAmount, minimum]);
      return [output.text, minimumOutput.text];
    };
    assert.deepEqual(text(1n, 0n), ["0.000001 tokens", "0 tokens"]);
    assert.deepEqual(text(U64_MAX, U64_MAX), ["18,446,744,073,709.551615 tokens", "18,446,744,073,709.551615 tokens"]);
    // A fixed pseudo-random sequence: every run checks the same cases.
    let seed = 20_261_231n;
    const next = (limit: bigint) => (seed = (seed * 6_364_136_223_846_793_005n + 1_442_695_040_888_963_407n) % 2n ** 64n) % limit;
    for (let run = 0; run < 200; run += 1) {
      const outAmount = next(10n ** (next(19n) + 1n)) + 1n;
      const [whole, fraction = ""] = text(outAmount, next(outAmount + 1n))[0]!.replace(" tokens", "").replaceAll(",", "").split(".");
      assert.equal(BigInt(whole + fraction.padEnd(6, "0")), outAmount);
    }
  });
});

describe("a venue fee", () => {
  const fee = (venueFeeBps: unknown) => {
    const found = section(routed(step({ venueFeeBps })));
    return { fact: found.preview?.route[0]?.venueFeeBps, row: printed(found)["venue fees"] };
  };

  test("an unknown one stays unknown and is never shown as zero", () => {
    const { venueFeeBps: _, ...omitted } = step({ venueFeeBps: 1 });
    const cases: unknown[] = [undefined, null, 0, "0", { status: "unknown" }, { status: "unknown", value: 0 }, observed(null), observed("0"), observed(0n), observed(-0.5),
      observed(-1), observed(10_001), observed(0.25), observed(Number.NaN), { ...observed(0), source: "" }, { ...observed(0), observedAt: undefined }];
    for (const [at, held] of cases.entries()) {
      const { fact, row } = fee(held);
      assert.deepEqual([fact?.status, fact?.value], ["unknown", null], "case " + at);
      assert.equal(row, "Step 1: Unknown", "case " + at);
    }
    assert.equal(printed(section(routed(omitted)))["venue fees"], "Step 1: Unknown");
    // Bark's own zero stands beside it. It says nothing about the venue.
    assert.equal(printed(section(reading()))["Bark platform fee"], "0%");
  });

  test("a failed read is unavailable, and only a reported 0 prints as 0%", () => {
    const failed = fee({ status: "unavailable", reason: "synthetic outage" });
    assert.deepEqual([failed.fact?.status, failed.fact?.value, failed.row], ["unavailable", null, "Step 1: Unavailable: synthetic outage"]);
    assert.deepEqual([0, 1, 25, 10_000].map((bps) => fee(observed(bps)).row), ["Step 1: 0%", "Step 1: 0.01%", "Step 1: 0.25%", "Step 1: 100%"]);
  });

  test("an old or misdated one says so", () => {
    assert.equal(fee(observed(25, 30)).row, "Step 1: 0.25%");
    assert.equal(fee(observed(25, 31)).row, "Step 1: 0.25%, by a stale reading");
    assert.equal(fee(observed(25, -1)).row, "Step 1: 0.25%, by a reading of unknown age");
  });

  test("one known fee does not speak for the other steps", () => {
    const found = section(routed(step({ bps: 5_000, venueFeeBps: observed(30) }), step({ label: "SynCLMM", bps: 5_000 })));
    assert.equal(printed(found)["venue fees"], "Step 1: 0.3%. Step 2: Unknown");
  });
});

describe("a preview that is not current", () => {
  test("a stale one is labelled stale and has no amounts", () => {
    assert.equal(JUPITER_PREVIEW_STALE_AFTER_SECONDS, 30);
    assert.equal(shown(built({}, 30)).ageSeconds, 30);
    for (const held of [built({}, 31), built({}, 86_400), built({ outAmount: undefined }, 31)]) assertNone(section(held), "stale", "The preview is more than 30 s old.");
    // A page that is composed later finds the same preview stale.
    assertNone(composed({ network: "devnet", reading: reading() }, { now: NOW + 26 }).section, "stale", "The preview is more than 30 s old.");
  });

  test("a failed one is labelled failed and gives the reason", () => {
    for (const reason of ["http-error", "timeout", "venue program changed"]) {
      assertNone(section(reading({ build: { status: "unavailable", reason } })), "failed", reason);
      // What is left of an older answer brings no amount back.
      assertNone(section(reading({ build: { ...observed(build()), status: "unavailable", reason } })), "failed", reason);
      // It failed even when the host cannot describe the payment asset.
      assertNone(section(reading({ quote: undefined, build: { status: "unavailable", reason } })), "failed", reason);
    }
    for (const reason of [undefined, "", "two\nlines", "\ud800"]) {
      assertNone(section(reading({ build: { status: "unavailable", reason } })), "failed", "The source gave no reason.");
    }
  });

  test("a time that contradicts the page's own is never fresh", () => {
    const reason = "The preview's time does not match the page's own time.";
    assertNone(section(built({}, -1)), "unknown", reason);
    for (const now of [Number.NaN, Number.POSITIVE_INFINITY]) assertNone(composed({ network: "devnet", reading: reading() }, { now }).section, "unknown", reason);
    // Less than a second ahead is a page clock that counts whole seconds.
    assert.equal(composed({ network: "devnet", reading: reading() }, { now: NOW - 5.5 }).section.preview?.ageSeconds, 0);
  });

  test("a missing one is unknown", () => {
    for (const none of [null, undefined]) assertNone(section(none), "unknown", "There is no Jupiter preview for this token.");
    for (const none of [undefined, null, { status: "unknown" }, {}]) assertNone(section(reading({ build: none })), "unknown", "The source did not say.");
  });

  test("one with a gap is partial and not zero", () => {
    for (const field of ["inputMint", "outputMint", "swapMode", "inAmount", "outAmount", "otherAmountThreshold", "routePlan"]) {
      for (const gap of [undefined, null]) assertNone(section(built({ [field]: gap })), "partial", PARTIAL, field);
    }
    for (const field of ["label", "inputMint", "outputMint", "bps"]) {
      for (const gap of [undefined, null]) assertNone(section(routed(step({ bps: 5_000 }), step({ bps: 5_000, [field]: gap }))), "partial", PARTIAL, field);
    }
    assertNone(section(routed(step({ label: "unknown" }))), "partial", PARTIAL);
    assertNone(section(routed()), "partial", PARTIAL);
    const sparse = [step()];
    sparse[2] = step();
    assertNone(section(built({ routePlan: sparse })), "partial", PARTIAL);
  });

  test("a malformed one is unknown", () => {
    for (const over of [{ outAmount: 0n, otherAmountThreshold: 0n }, { outAmount: -1n }, { outAmount: 2_000 }, { outAmount: "2000" }, { outAmount: U64_MAX + 1n }, { otherAmountThreshold: -1n },
      { otherAmountThreshold: 2_000_500_001n }, { otherAmountThreshold: 0 }, { routePlan: "SynAMM" }, { routePlan: { length: 1, 0: step() } }]) {
      assertNone(section(built(over)), "unknown", MALFORMED, Object.keys(over).join());
    }
    for (const value of [null, undefined, 0n, "text"]) assertNone(section(reading({ build: observed(value) })), "unknown", MALFORMED, String(value));
    for (const over of [{ source: "" }, { source: "two\nlines" }, { observedAt: undefined }, { observedAt: NOW * 1000 }]) {
      assertNone(section(reading({ build: { ...observed(build()), ...over } })), "unknown", MALFORMED, JSON.stringify(over));
    }
    for (const over of [{ amount: 0n }, { amount: "1500000000" }, { amount: undefined }, { amount: U64_MAX + 1n }, { quote: undefined },
      { quote: { mint: OTHER_MINT, symbol: "synSOL", decimals: 9 } }, { quote: { mint: QUOTE_MINT, symbol: "synSOL", decimals: 19 } }, { inputMint: "two words" }]) {
      assertNone(section(reading(over)), "unknown", MALFORMED, Object.keys(over).join());
    }
  });

  test("a route that does not lead from input to output is not used", () => {
    const toMiddle = step({ outputMint: MIDDLE_MINT });
    const fromMiddle = step({ inputMint: MIDDLE_MINT });
    const cases: [string, unknown[]][] = [
      ["one basis point short", [step({ bps: 9_999 })]], ["over the input", [step({ bps: 6_000 }), step({ bps: 4_001 })]],
      ["stops in between", [toMiddle]], ["leaves a part behind", [step({ bps: 5_000 }), step({ bps: 5_000, outputMint: MIDDLE_MINT })]],
      ["starts elsewhere", [fromMiddle, toMiddle]], ["takes an asset that no step supplied", [step(), fromMiddle]],
      ["leaves a later part behind", [step({ outputMint: MIDDLE_MINT, bps: 5_000 }), fromMiddle, step({ outputMint: MIDDLE_MINT, bps: 5_000 })]],
      ["goes past the output", [step(), step({ inputMint: MINT, outputMint: MIDDLE_MINT })]],
      ["returns to the input", [step({ outputMint: MIDDLE_MINT, bps: 5_000 }), step({ inputMint: MIDDLE_MINT, outputMint: QUOTE_MINT }), step({ bps: 5_000 })]],
      ["stands still", [toMiddle, step({ inputMint: MIDDLE_MINT, outputMint: MIDDLE_MINT }), fromMiddle]],
      ["empty share", [step(), step({ bps: 0 })]], ["fractional share", [step({ bps: 9_999.5 }), step({ bps: 0.5 })]], ["text share", [step({ bps: "10000" })]],
      ["label of two lines", [step({ label: "Syn\nAMM" })]], ["label with hidden text", [step({ label: "Syn\u202eAMM" })]], ["long label", [step({ label: "S".repeat(65) })]],
    ];
    for (const [name, plan] of cases) assertNone(section(routed(...plan)), "unknown", MALFORMED, name);
    assert.equal(shown(routed(toMiddle, fromMiddle)).route.length, 2);
    assert.equal(shown(routed(step({ label: "S".repeat(64) }))).route.length, 1);

    const long = (steps: number) => Array.from({ length: steps }, (_, at) => step({ bps: at === 0 ? 10_001 - steps : 1 }));
    assert.equal(shown(routed(...long(32))).route.length, 32);
    assertNone(section(routed(...long(33))), "unknown", MALFORMED);
  });
});

describe("a preview that does not belong here", () => {
  test("one for another token is refused and not repeated", () => {
    const reason = "The preview is for another token.";
    for (const pair of [{ outputMint: OTHER_MINT }, { outputMint: MINT.toLowerCase() }, { outputMint: undefined }, { inputMint: MINT },
      { inputMint: OTHER_MINT, outputMint: QUOTE_MINT }]) {
      assertNone(section(reading({ ...pair, build: observed(build(pair)) })), "refused", reason, JSON.stringify(pair));
    }
    // The same preview on the other token's page: only the page decides which token it is about.
    const other = composed({ network: "devnet", reading: reading() }, { identity: { mint: OTHER_MINT, symbol: "SYN", name: "Synthetic", decimals: 6 },
      tradeSubject: { mint: OTHER_MINT, chain: "solana" } });
    assertNone(other.section, "refused", reason);
  });

  test("an answer to another trade is refused", () => {
    const reason = "The preview answers another trade than the one asked for.";
    for (const over of [{ inputMint: OTHER_MINT }, { outputMint: OTHER_MINT }, { inputMint: MINT, outputMint: QUOTE_MINT }, { inAmount: 1_499_999_999n }, { inAmount: 1_500_000_001n },
      { inAmount: "1500000000" }]) assertNone(section(built(over)), "refused", reason, Object.keys(over).join());
    assertNone(section(built({ swapMode: "ExactOut" })), "refused", "The preview is not for an exact input.");
  });

  test("another network and mainnet are refused", () => {
    for (const network of ["localnet", "mainnet-beta", "Devnet", undefined, null]) {
      assertNone(section(reading({ network })), "refused", "The preview is for another network.", String(network));
    }
    for (const network of ["mainnet-beta", "mainnet", "testnet", "", undefined, null, 1]) {
      const found = composed({ network, reading: reading({ network }) }).section;
      assert.deepEqual(found, { kind: "read-only-preview", state: "refused", network: null, preview: null, reason: "This section supports devnet and localnet only." });
    }
    const local = composed({ network: "localnet", reading: reading({ network: "localnet" }) }).section;
    assert.deepEqual([local.network, local.state], ["localnet", "preview"]);
  });

  test("any Bark fee but a reported 0 is refused, also when other parts are missing or old", () => {
    const reason = "The preview does not report a Bark fee of 0.";
    for (const barkFeeBps of [1, 95, -0, "0", 0n, false, null, undefined, Number.NaN]) {
      assertNone(section(built({ barkFeeBps })), "refused", reason, String(barkFeeBps));
      assertNone(section(built({ barkFeeBps, outAmount: undefined, routePlan: undefined }, 3_600)), "refused", reason, String(barkFeeBps));
    }
    const inherited = Object.assign(Object.create({ barkFeeBps: 0 }) as object, build());
    delete (inherited as { barkFeeBps?: unknown }).barkFeeBps;
    assert.equal((inherited as JupiterPreviewBuild).barkFeeBps, 0);
    assertNone(section(reading({ build: observed(inherited) })), "refused", reason);
  });

  test("a second fee is refused wherever it stands", () => {
    for (const extra of [{ platformFeeBps: 95 }, { platformFee: { amount: "1", feeBps: 95 } }, { feeBps: 0 }]) {
      const label = Object.keys(extra).join();
      assertNone(section(reading(extra)), "refused", EXTRA, label);
      assertNone(section(built(extra)), "refused", EXTRA, label);
      // A gap in an earlier step does not hide it.
      assertNone(section(routed(step({ label: undefined, bps: 5_000 }), step({ bps: 5_000, ...extra }))), "refused", EXTRA, label);
    }
  });

  test("a page without a readable mint or decimals is refused", () => {
    const at = { mint: MINT, atMs: NOW * 1000, staleAfterSeconds: 30, tokenDecimals: 6 };
    const input: JupiterPreviewInput = { network: "devnet", reading: reading() };
    assert.equal(buildJupiterPreviewSection(input, at).state, "preview");
    for (const over of [{ mint: "two words" }, { tokenDecimals: 19 }, { tokenDecimals: -1 }, { tokenDecimals: Number.NaN }]) {
      assertNone(buildJupiterPreviewSection(input, { ...at, ...over }), "refused", "This page does not name a readable token address and decimals.");
    }
  });
});

describe("read-only", () => {
  const FORBIDDEN = /sign|transaction|instruction|send|submit|blockhash|taker|payer|account|lookup/i;
  /** Every name and every text inside a value. */
  const words = (value: unknown): string[] => typeof value === "object" && value !== null
    ? Object.entries(value).flatMap(([key, held]) => [key, ...words(held)]) : typeof value === "string" ? [value] : [];

  test("a shown preview has no signature and no send instruction", () => {
    const found = section(routed(step({ venueFeeBps: observed(25) })));
    assert.equal(found.state, "preview");
    assert.ok(words(found).length > 30);
    assert.deepEqual(words(found).filter((word) => FORBIDDEN.test(word)), []);
    assert.deepEqual(words(printed(found)).filter((word) => FORBIDDEN.test(word)), []);
    assert.doesNotMatch(Object.values(printed(found)).join(" "), /<a |href|<form|<button/);
    const names = Object.keys(tokenpage).filter((name) => /jupiter/i.test(name)).sort();
    assert.deepEqual(names, ["JUPITER_PREVIEW_STALE_AFTER_SECONDS", "buildJupiterPreviewSection", "jupiterPreviewFacts"]);
  });

  test("a preview that carries a transaction or a signature is refused without a trace of it", () => {
    const probe = "synthetic-payload-7731";
    for (const field of ["signature", "transaction", "signedTransaction", "swapInstruction", "setupInstructions", "blockhashWithMetadata", "taker"]) {
      for (const held of [reading({ [field]: probe }), built({ [field]: probe }), routed(step({ [field]: probe })), built({ [field]: undefined })]) {
        const found = section(held);
        assertNone(found, "refused", EXTRA, field);
        assert.ok(!JSON.stringify(found).includes(probe), field);
      }
    }
    assertNone(section(built({ [Symbol("transaction") as unknown as string]: probe })), "refused", EXTRA);
  });
});

describe("the contract", () => {
  test("a page without a preview is unchanged, and a preview changes nothing else", () => {
    const page = composeTokenPage(pageInput());
    assert.ok(!Object.hasOwn(page, "jupiterPreview"));
    for (const none of [undefined, null]) assert.deepEqual(composeTokenPage({ ...pageInput(), jupiterPreview: none } as unknown as TokenPageInput), page);
    const { jupiterPreview, ...rest } = composed({ network: "devnet", reading: reading() }).page;
    assert.equal(jupiterPreview?.state, "preview");
    assert.deepEqual(rest, page);
  });

  test("garbage never throws and never shows a preview", () => {
    for (const garbage of ["text", 7, [], {}, true, () => 0]) {
      assert.equal(composed(garbage).section.state, "refused");
      assert.equal(section(garbage).state, "refused");
      for (const held of [reading({ build: garbage }), reading({ build: observed(garbage) }), built({ routePlan: garbage }), routed(garbage)]) {
        assert.notEqual(section(held).state, "preview");
        assert.equal(section(held).preview, null);
      }
    }
  });

  test("a getter or a proxy that throws leaves the rest of the page standing", () => {
    const thrower = new Proxy({}, { getOwnPropertyDescriptor: () => { throw new Error("synthetic trap"); } });
    const getter = Object.defineProperty({ ...build() }, "outAmount", { enumerable: true, get: () => { throw new Error("synthetic getter"); } });
    for (const held of [thrower, reading({ build: thrower }), reading({ build: observed(getter) }), routed(thrower)]) {
      const { page, section: found } = composed({ network: "devnet", reading: held });
      assert.deepEqual([found.state, found.preview, found.reason], ["unknown", null, "The preview is malformed and is not used."]);
      assert.deepEqual([page.identity.mint, page.phase], [MINT, "curve"]);
    }
  });

  test("every supplied field is read once, so a value cannot change between its check and its use", () => {
    const reads: Record<string, number> = {};
    const counted = (value: unknown, at: string): unknown => {
      if (typeof value !== "object" || value === null) return value;
      const copy = Array.isArray(value) ? [] : {};
      for (const [key, held] of Object.entries(value)) {
        const inner = counted(held, at + "." + key);
        Object.defineProperty(copy, key, { enumerable: true, get: () => { reads[at + "." + key] = (reads[at + "." + key] ?? 0) + 1; return inner; } });
      }
      return copy;
    };
    const input = { network: "devnet", reading: routed(step({ venueFeeBps: observed(25) })) };
    assert.deepEqual(composed(counted(input, "input")).section, composed(input).section);
    assert.equal(Object.keys(reads).length, 33, "every supplied field was looked at");
    assert.deepEqual(Object.entries(reads).filter(([, count]) => count !== 1), []);
  });

  test("hostile text is printed as text, and the mint stands in for an unreadable symbol, never the raw text", () => {
    const probe = `'"><img src=x>&`;
    const rows = printed(section({ ...routed(step({ label: probe })), quote: { mint: QUOTE_MINT, symbol: probe, decimals: 9 } }));
    const escaped = "&#39;&quot;&gt;&lt;img src=x&gt;&amp;";
    assert.equal(rows["preview input"], "1.5 " + escaped);
    assert.equal(rows["preview route"], "Step 1: 100% of " + escaped + " to this token through " + escaped);
    for (const symbol of ["syn\nSOL", "syn\u202eSOL", "", "\udc00", undefined]) {
      const plain = printed(section(reading({ quote: { mint: QUOTE_MINT, symbol, decimals: 9 } })));
      assert.deepEqual([plain["preview trade"], plain["preview input"]], ["Buy this token with " + QUOTE_MINT, "1.5 " + QUOTE_MINT]);
    }
  });
});
