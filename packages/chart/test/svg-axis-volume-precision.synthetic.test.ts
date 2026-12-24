import assert from "node:assert/strict";
import { test } from "node:test";
import fc from "fast-check";
import { formatPrice, isStaticChartSvg, renderCandlesSvg, type RenderOptions } from "../src/svg.js";
import { assertCandles, type Candle } from "../src/candles.js";

// Two promises of the static chart: a moving price never gets three equal axis labels, and traded
// volume is never drawn as nothing. Synthetic candles only: no value here was read from a market.

function candle(low: number, high: number, volumeQuote: bigint, index = 0): Candle {
  return { time: 1_700_000_040 + index * 60, open: low, high, low, close: high, volumeBase: 1n, volumeQuote, trades: 1 };
}

/** Renders candles that pass the contract, and holds every document to the static chart grammar. */
function render(candles: Candle[], options: RenderOptions = {}): string {
  assertCandles(candles);
  const svg = renderCandlesSvg(candles, options);
  assert.ok(isStaticChartSvg(svg), "the document leaves the static chart grammar");
  assert.doesNotMatch(svg, /NaN|Infinity/);
  return svg;
}

/** The tick labels from top to bottom; the two timestamps are always the last texts. */
function tickLabels(svg: string): string[] {
  return Array.from(svg.matchAll(/<text [^>]*>([^<]*)<\/text>/g), (match) => match[1]!).slice(0, -2);
}

function labelsFor(high: number, low: number): string[] {
  return tickLabels(render([candle(low, high, 1n)]));
}

/** The three prices the ticks stand for, from top to bottom. */
function tickPrices(high: number, low: number): number[] {
  return [high, high - (high - low) / 2, low];
}

function differ(values: readonly unknown[]): boolean {
  return new Set(values).size === values.length;
}

function significantDigits(label: string): number {
  return label.replace(/e.*$/, "").replace(".", "").replace(/^0+/, "").length;
}

/** The next double above a positive one. */
function nextUp(value: number): number {
  const view = new DataView(new ArrayBuffer(8));
  view.setFloat64(0, value);
  view.setBigUint64(0, view.getBigUint64(0) + 1n);
  return view.getFloat64(0);
}

interface Bar { y: bigint; height: bigint }

/** The volume bars in hundredths of a pixel, read from the text so no float rounding can hide. */
function volumeBars(svg: string): Bar[] {
  const hundredths = (text: string): bigint => BigInt(text.replace(".", ""));
  return Array.from(
    svg.matchAll(/<rect x="[^"]*" y="(\d+\.\d\d)" width="[^"]*" height="(\d+\.\d\d)" fill="[^"]*" opacity="0\.35"\/>/g),
    (match) => ({ y: hundredths(match[1]!), height: hundredths(match[2]!) }),
  );
}

function barsFor(volumes: readonly bigint[], options: RenderOptions = {}): Bar[] {
  const bars = volumeBars(render(volumes.map((volume, index) => candle(1, 2, volume, index)), options));
  assert.equal(bars.length, volumes.length, "one bar per candle");
  return bars;
}

function heightsFor(volumes: readonly bigint[], options: RenderOptions = {}): bigint[] {
  return barsFor(volumes, options).map((bar) => bar.height);
}

/** The default chart is 360 high with 28 of padding, so every bar stands on 332.00. */
const BASELINE = 33_200n;

test("a narrow range gets the fewest shared digits that tell its ticks apart", () => {
  const cases: [high: number, low: number, plain: string, labels: string[]][] = [
    [1.2349, 1.2301, "1.23", ["1.235", "1.232", "1.230"]],
    [1.234e-7, 1.231e-7, "1.23e-7", ["1.234e-7", "1.232e-7", "1.231e-7"]],
    [1000.4, 1000.1, "1000", ["1000.4", "1000.3", "1000.1"]],
    [123456.7, 123456.5, "123457", ["123456.7", "123456.6", "123456.5"]],
    [0.50004, 0.50002, "0.5000", ["0.50004", "0.50003", "0.50002"]],
  ];
  for (const [high, low, plain, labels] of cases) {
    assert.deepEqual(tickPrices(high, low).map(formatPrice), [plain, plain, plain], "the plain labels all match");
    assert.deepEqual(labelsFor(high, low), labels);
  }
});

test("one matching pair is enough to raise all three labels", () => {
  // formatPrice changes its own precision at 1000, at 1 and at 0.01, so only two labels match here.
  const cases: [high: number, low: number, plain: string[], labels: string[]][] = [
    [1000.4, 999.8, ["1000", "1000", "999.80"], ["1000.4", "1000.1", "999.80"]],
    [1.004, 0.996, ["1.00", "1.00", "0.9960"], ["1.004", "1.000", "0.9960"]],
    [0.01004, 0.00996, ["0.0100", "0.0100", "9.96e-3"], ["0.01004", "0.01000", "0.009960"]],
    [1.2349, 1.2249, ["1.23", "1.23", "1.22"], ["1.235", "1.230", "1.225"]],
  ];
  for (const [high, low, plain, labels] of cases) {
    assert.deepEqual(tickPrices(high, low).map(formatPrice), plain);
    assert.deepEqual(labelsFor(high, low), labels);
  }
});

test("a price below 0.01 keeps the exponent form when its range narrows", () => {
  assert.deepEqual(labelsFor(3.6e-5, 3.4e-5), ["3.60e-5", "3.50e-5", "3.40e-5"]);
  assert.deepEqual(labelsFor(3.512e-5, 3.51e-5), ["3.512e-5", "3.511e-5", "3.510e-5"]);
  assert.deepEqual(labelsFor(0.0099, 0.009898), ["9.900e-3", "9.899e-3", "9.898e-3"]);
});

test("one number is never printed two ways to look like a difference", () => {
  // At four digits the top two ticks both round to 0.01. In mixed notation they would read 0.01000
  // and 1.000e-2, which differ as text only.
  const labels = labelsFor(0.010001, 0.0099982);
  assert.deepEqual(labels, ["0.010001", "0.0099996", "0.0099982"]);
  assert.ok(differ(labels.map(Number)));
});

test("labels that already differ are left as formatPrice wrote them", () => {
  const cases: [high: number, low: number, labels: string[]][] = [
    [2, 1, ["2.00", "1.50", "1.00"]],
    [1.25, 1.23, ["1.25", "1.24", "1.23"]],
    [5000, 10, ["5000", "2505", "10.00"]],
    [1, 1e-7, ["1.00", "0.5000", "1.00e-7"]],
    [3.51e-5, 1.12e-5, ["3.51e-5", "2.32e-5", "1.12e-5"]],
  ];
  for (const [high, low, labels] of cases) assert.deepEqual(labelsFor(high, low), labels);
});

test("adjacent floats show both ends and no invented middle", () => {
  for (const low of [
    Number.MIN_VALUE, 2 ** -1022, 1.231e-7, 0.01, 0.1, 1, 1.2349, 999.99, 1000, 123456.7, 2 ** 53, 1e17, 1e21, 1e300,
  ]) {
    const high = nextUp(low);
    const labels = labelsFor(high, low);
    assert.equal(labels.length, 3);
    // No double lies between the two, so the middle tick holds one of them and says so.
    const middle = tickPrices(high, low)[1]!;
    assert.ok(middle === high || middle === low);
    assert.equal(labels[1], middle === high ? labels[0] : labels[2]);
    // The ends did move: 17 digits read back as the exact floats.
    assert.notEqual(labels[0], labels[2]);
    assert.deepEqual(labels.map(Number), [high, middle, low]);
    assert.deepEqual(labels.map(significantDigits), [17, 17, 17]);
  }
});

test("three neighbouring floats get three labels", () => {
  for (const low of [Number.MIN_VALUE, 1.231e-7, 0.01, 1, 1000, 1e17, 1e21, 1e300]) {
    const middle = nextUp(low);
    const high = nextUp(middle);
    assert.deepEqual(tickPrices(high, low), [high, middle, low]);
    const labels = labelsFor(high, low);
    assert.ok(differ(labels), labels.join(" "));
    assert.ok(Number(labels[0]) > Number(labels[1]) && Number(labels[1]) > Number(labels[2]), labels.join(" "));
  }
});

test("the largest and smallest prices keep finite, distinct labels", () => {
  const max = Number.MAX_VALUE;
  const cases: [high: number, low: number][] = [
    [max, Number.MIN_VALUE], [max, max * (1 - 2 ** -50)], [1.0004e300, 1.0001e300], [1.2349e21, 1.2301e21],
    [1.0004e-300, 1.0001e-300], [Number.MIN_VALUE * 4, Number.MIN_VALUE * 2],
  ];
  for (const [high, low] of cases) {
    const labels = labelsFor(high, low);
    assert.equal(labels.length, 3);
    assert.ok(differ(labels), labels.join(" "));
  }
});

test("random ranges: labels stay if they differ, and otherwise gain as few digits as will do", () => {
  let kept = 0;
  let raised = 0;
  const range = fc.tuple(
    fc.double({ min: 1, max: 10, noNaN: true }), fc.integer({ min: -12, max: 15 }),
    fc.double({ min: 0.1, max: 1, noNaN: true }), fc.integer({ min: 0, max: 14 }),
  );
  fc.assert(fc.property(range, ([mantissa, exponent, step, narrowness]) => {
    const low = mantissa * 10 ** exponent;
    const high = low * (1 + step * 10 ** -narrowness);
    const prices = tickPrices(high, low);
    assert.ok(differ(prices), "the generator keeps the three ticks apart");
    const labels = labelsFor(high, low);
    const plain = prices.map(formatPrice);
    assert.ok(differ(labels), labels.join(" "));
    if (differ(plain)) {
      kept += 1;
      assert.deepEqual(labels, plain);
      return;
    }
    raised += 1;
    const digits = significantDigits(labels[0]!);
    assert.ok(digits >= 4 && digits <= 17);
    assert.deepEqual(labels.map(significantDigits), [digits, digits, digits], "the digits are shared");
    // Reading the text back gives each price correctly rounded, so no label states a wrong price.
    assert.deepEqual(labels.map(Number), prices.map((price) => Number(price.toPrecision(digits))));
    if (digits > 4) assert.ok(!differ(prices.map((price) => price.toPrecision(digits - 1))), "one digit less would do");
    assert.deepEqual(labels.map((label) => label.includes("e")), prices.map(() => high < 0.01), "one notation");
  }), { numRuns: 2_000, seed: 20_261_224 });
  assert.ok(kept > 200 && raised > 200, "both branches ran: " + kept + " kept, " + raised + " raised");
});

test("a flat series keeps its single label on the midpoint line", () => {
  for (const price of [Number.MIN_VALUE, 1.234e-7, 1.2349, 1000.4, Number.MAX_VALUE]) {
    const svg = render([candle(price, price, 1n), candle(price, price, 1_000_000n, 1)]);
    assert.deepEqual(tickLabels(svg), ["Flat price: " + price]);
    assert.equal(svg.match(/stroke="#2a2620"/g)?.length, 1);
    assert.match(svg, /<line x1="28" y1="148\.00" x2="932" y2="148\.00" stroke="#2a2620"/);
  }
});

test("a price the candle contract refuses keeps its dash and never becomes a word", () => {
  for (const high of [Number.POSITIVE_INFINITY, Number.NaN]) {
    const broken = [candle(1, high, 1n)];
    assert.throws(() => assertCandles(broken), /finite|outside/);
    const svg = renderCandlesSvg(broken);
    const labels = tickLabels(svg);
    assert.equal(labels.length, 3);
    assert.ok(labels.includes("-"));
    assert.doesNotMatch(labels.join(" "), /NaN|Infinity/);
    assert.equal(isStaticChartSvg(svg), false, "the page still refuses to inline this chart");
  }
});

test("one part in a million of the volume still draws one pixel", () => {
  assert.deepEqual(barsFor([1n, 1_000_000n]), [
    { y: BASELINE - 100n, height: 100n },
    { y: BASELINE - 6_400n, height: 6_400n },
  ]);
  assert.deepEqual(heightsFor([1n, 10n ** 30n]), [100n, 6_400n]);
});

test("bars above one pixel keep hundredths instead of whole pixels", () => {
  // 64 * 1/3 = 21.33, 64 * 2/3 = 42.66 and 64 * 1/40 = 1.60 pixels; they were 21, 42 and 1.
  assert.deepEqual(heightsFor([1n, 2n, 3n]), [2_133n, 4_266n, 6_400n]);
  assert.deepEqual(heightsFor([1n, 40n]), [160n, 6_400n]);
  // 64 * 1/64 is exactly the minimum, and the next smaller share is raised to it.
  assert.deepEqual(heightsFor([1n, 64n]), [100n, 6_400n]);
  assert.deepEqual(heightsFor([1n, 65n]), [100n, 6_400n]);
});

test("the volume ratio is exact beyond the integers a double can hold", () => {
  // As doubles the two volumes are equal, and the first bar would be a full 64.00.
  const max = 2n ** 200n;
  assert.equal(Number(max - 1n), Number(max));
  assert.deepEqual(heightsFor([max - 1n, max]), [6_399n, 6_400n]);
});

test("a candle without volume stays empty next to one with volume", () => {
  assert.deepEqual(barsFor([0n, 1n, 1_000_000n, 0n]), [
    { y: BASELINE, height: 0n },
    { y: BASELINE - 100n, height: 100n },
    { y: BASELINE - 6_400n, height: 6_400n },
    { y: BASELINE, height: 0n },
  ]);
  assert.deepEqual(volumeBars(render([candle(1, 2, 0n), candle(1, 2, 0n, 1)])), [], "no volume at all draws no bars");
});

test("the one-pixel minimum never outgrows the volume strip", () => {
  assert.deepEqual(heightsFor([0n, 1n, 1_000_000n], { volumeHeight: 0 }), [0n, 0n, 0n]);
  assert.deepEqual(heightsFor([0n, 1n, 1_000_000n], { volumeHeight: 1 }), [0n, 100n, 100n]);
  // The smallest chart with the widest padding leaves the strip one pixel, whatever it asks for.
  assert.deepEqual(heightsFor([0n, 1n, 1_000_000n], { height: 64, padding: 32, volumeHeight: 64 }), [0n, 100n, 100n]);
});

test("random volumes: every bar is its exact share, with the minimum and the strip as bounds", () => {
  const volume = fc.oneof(fc.constant(0n), fc.bigInt({ min: 0n, max: 1_000n }), fc.bigInt({ min: 0n, max: 2n ** 128n }));
  let raised = 0;
  let exact = 0;
  fc.assert(fc.property(fc.array(volume, { minLength: 1, maxLength: 12 }), fc.integer({ min: 0, max: 300 }), (volumes, volumeHeight) => {
    const max = volumes.reduce((a, b) => (a > b ? a : b));
    if (max === 0n) {
      assert.deepEqual(volumeBars(render(volumes.map((v, index) => candle(1, 2, v, index)), { volumeHeight })), []);
      return;
    }
    // Integers from end to end, in hundredths of a pixel: the expected text has no float in it.
    const strip = BigInt(volumeHeight) * 100n;
    const expected = volumes.map((traded) => {
      if (traded === 0n) return 0n;
      const share = (traded * strip) / max;
      if (share >= 100n) {
        exact += 1;
        return share;
      }
      raised += 1;
      return strip < 100n ? strip : 100n;
    });
    const bars = barsFor(volumes, { volumeHeight });
    assert.deepEqual(bars.map((bar) => bar.height), expected);
    for (const { y, height } of bars) assert.equal(y + height, BASELINE, "the bar stands on the baseline");
  }), { numRuns: 500, seed: 20_261_224 });
  assert.ok(raised > 100 && exact > 100, "both kinds ran: " + raised + " raised, " + exact + " exact");
});

test("the same candles give the same bytes and are not changed", () => {
  const candles = [candle(1.2301, 1.2349, 1n), candle(1.231, 1.234, 0n, 1), candle(1.232, 1.233, 1_000_000n, 2)];
  for (const entry of candles) Object.freeze(entry);
  Object.freeze(candles);
  const first = render(candles);
  assert.equal(render(candles), first);
  assert.equal(render(candles.map((entry) => ({ ...entry }))), first);
  assert.deepEqual(tickLabels(first), ["1.235", "1.232", "1.230"]);
  assert.deepEqual(volumeBars(first).map((bar) => bar.height), [100n, 0n, 6_400n]);
});
