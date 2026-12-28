import assert from "node:assert/strict";
import { test } from "node:test";
import fc from "fast-check";
import { isStaticChartSvg, renderCandlesSvg, type RenderOptions } from "../src/svg.js";
import { assertCandles, type Candle } from "../src/candles.js";

// The check reads the renderer's own candle shapes in one step and everything else by attribute.
// The step is only a shortcut: these tests hold both ways of reading to the same verdict.
// Synthetic candles only: no value here was read from a market.

const LINE = '<line x1="480.00" y1="28.00" x2="480.00" y2="268.00" stroke="#d8b25a" stroke-width="1"/>';
const BODY = '<rect x="474.00" y="28.00" width="12.00" height="240.00" fill="#d8b25a"/>';
const VOLUME = '<rect x="474.00" y="268.00" width="12.00" height="64.00" fill="#d8b25a" opacity="0.35"/>';
const SHAPES = [LINE, BODY, VOLUME];

const END = "</svg>";
const EMPTY_CHART = renderCandlesSvg([]);
const ROOT = EMPTY_CHART.slice(0, EMPTY_CHART.indexOf(">") + 1);

function accepted(markup: string): boolean {
  return isStaticChartSvg(ROOT + markup + END);
}

/** Rising and falling candles that all move and all trade. */
function series(count: number, volume = 1_000n): Candle[] {
  const candles = Array.from({ length: count }, (_, index): Candle => {
    const open = 10 + (index % 7);
    const close = 10 + (index % 5);
    return {
      time: 1_700_000_040 + index * 60, open, close, high: Math.max(open, close) + 1, low: Math.min(open, close) - 1,
      volumeBase: volume, volumeQuote: volume, trades: 1,
    };
  });
  assertCandles(candles);
  return candles;
}

/** How many patterns run while one accepted document is checked. A count, so no clock is involved. */
function patternRuns(document: string): number {
  const original = RegExp.prototype.exec;
  let runs = 0;
  let verdict = false;
  RegExp.prototype.exec = function (this: RegExp, text: string) {
    runs += 1;
    return original.call(this, text);
  };
  try {
    verdict = isStaticChartSvg(document);
  } finally {
    RegExp.prototype.exec = original;
  }
  assert.ok(verdict, "the counted document is accepted");
  return runs;
}

/**
 * The same shape with its attributes in reverse order, or null when the text is no shape at all.
 * The attribute rules accept any order, while the one-step match has a fixed one. So the twin always
 * gets its verdict from the rules.
 */
function reversed(shape: string): string | null {
  const parts = /^<(rect|line)((?: [^ ="<>&]+="[^"<>&]*")*)\/>$/.exec(shape);
  if (parts === null) return null;
  const attributes = parts[2]!.match(/ [^ ="<>&]+="[^"<>&]*"/g) ?? [];
  return "<" + parts[1] + attributes.reverse().join("") + "/>";
}

/** One replacement inside a rendered shape, which has to be there. */
function edit(shape: string, from: string, to: string): string {
  assert.ok(shape.includes(from), from + " is part of " + shape);
  return shape.replace(from, () => to);
}

/** The document holds only on the merit of `markup`: alone, first, between and last. */
function placements(markup: string): string[] {
  return [markup, markup + LINE + BODY, LINE + markup + VOLUME, BODY + VOLUME + markup];
}

test("the sample shapes are what the renderer writes for a candle", () => {
  const candle: Candle = {
    time: 1_700_000_040, open: 1, high: 2, low: 1, close: 2, volumeBase: 1n, volumeQuote: 1n, trades: 1,
  };
  assertCandles([candle]);
  const svg = renderCandlesSvg([candle]);
  assert.ok(svg.includes(LINE + BODY + VOLUME));
  assert.ok(svg.startsWith(ROOT));
  for (const shape of SHAPES) for (const markup of placements(shape)) assert.ok(accepted(markup), markup);
});

test("each candle shape is checked in a single step", () => {
  const cases: [name: string, options: RenderOptions][] = [
    ["default", {}],
    ["largest", { width: 4096, height: 4096, padding: 0 }],
    ["crowded, with bodies left of zero", { width: 64, height: 64, padding: 0, volumeHeight: 8 }],
    ["short and long hex paints", { upColor: "#FFF", downColor: "#12ab34CD" }],
  ];
  for (const [name, options] of cases) {
    const one = patternRuns(renderCandlesSvg(series(1), options));
    for (const count of [2, 50, 500]) {
      const runs = patternRuns(renderCandlesSvg(series(count), options));
      // A wick, a body and a volume bar.
      assert.equal(runs - one, 3 * (count - 1), name + ", " + count + " candles");
    }
  }
  const quiet = (count: number): number => patternRuns(renderCandlesSvg(series(count, 0n)));
  assert.equal(quiet(500) - quiet(1), 2 * 499, "a wick and a body when nothing traded");
  assert.match(renderCandlesSvg(series(500), cases[2]![1]), /<rect x="-0\.\d\d"/, "the crowded chart does start below zero");
});

test("a shape in another order still goes through the attribute rules", () => {
  const plain = patternRuns(ROOT + LINE + END);
  for (const shape of SHAPES) {
    const twin = reversed(shape)!;
    assert.notEqual(twin, shape);
    assert.equal(patternRuns(ROOT + shape + END), plain, "one step");
    assert.ok(patternRuns(ROOT + twin + END) > plain + 5, "one step, then each attribute");
  }
});

test("every chart the renderer can draw stays accepted", () => {
  const hex = fc.stringMatching(/^#(?:[a-fA-F0-9]{3,4}|[a-fA-F0-9]{6}|[a-fA-F0-9]{8})$/);
  const color = fc.oneof(hex, fc.constantFrom("red", "Navy", "transparent", "none"));
  const size = fc.integer({ min: 0, max: 5_000 });
  const options = fc.record({
    width: size, height: size, padding: fc.integer({ min: 0, max: 200 }), volumeHeight: size,
    upColor: color, downColor: color, background: color, gridColor: color,
  }, { requiredKeys: [] });
  fc.assert(fc.property(fc.integer({ min: 0, max: 40 }), fc.bigInt({ min: 0n, max: 9n }), options, (count, volume, chosen) => {
    assert.ok(isStaticChartSvg(renderCandlesSvg(series(count, volume), chosen)));
  }), { numRuns: 500, seed: 20_261_228 });
});

test("allowed shapes the renderer does not write stay accepted", () => {
  const allowed = [
    "<rect/>",
    "<line/>",
    '<rect width="2" height="2"/>',
    '<line stroke-width="0.5"/>',
    '<text x="+4" fill="Red" font-size="10" text-anchor="end">1.00e-7 &amp; 22:13 UTC</text>',
    ...SHAPES.map((shape) => reversed(shape)!),
    ...["0", "007", "+4", "-4", ".5", "-.5", "1.234", "1e3", "1E-3", "99999", "1e308"].flatMap((number) => [
      edit(LINE, 'y1="28.00"', 'y1="' + number + '"'),
      edit(BODY, 'x="474.00"', 'x="' + number + '"'),
    ]),
    ...["0", "-0", "3999.99", "4000", "4000.00", "4096", "4096.00", "4.096e3"].flatMap((length) => [
      edit(BODY, 'width="12.00"', 'width="' + length + '"'),
      edit(VOLUME, 'height="64.00"', 'height="' + length + '"'),
      edit(LINE, 'stroke-width="1"', 'stroke-width="' + length + '"'),
    ]),
    ...["0", "1", "1.00", ".35", "0.3", "0.355", "1e-9"].map((opacity) => edit(VOLUME, "0.35", opacity)),
    ...["#abc", "#ABCD", "#a1b2c3", "#A1B2C3d4", "red", "RED", "none"].flatMap((color) => [
      edit(LINE, "#d8b25a", color),
      edit(BODY, "#d8b25a", color),
    ]),
  ];
  for (const shape of allowed) for (const markup of placements(shape)) assert.ok(accepted(markup), markup);
});

test("near misses of a rendered shape stay refused", () => {
  const notNumbers = [
    "", " ", "-", ".", "1.", "1.2.3", "--1", "1e", "0x10", "1_0", "1,0", "12.00 ", " 12.00", "12.00\n", "NaN", "Infinity",
    "1e999", "-1e999", "9".repeat(400), "\u0663", "\uff11\uff12", "1\u0662.00", "12.0\u0660", "url(#a)", "calc(1px)", "12.00px", "50%",
  ];
  const notPaints = [
    "", "#", "#ab", "#abcde", "#abcdef0", "#abcdef012", "#d8b25g", "#d8b25a ", "#d8b25a;", "#d8b25\uff41", "d8b25a",
    "url(#a)", "javascript:alert(1)", "currentColor", "inherit", "rgb(0,0,0)", "redd", "re\u0131",
  ];
  const bad: string[] = [];
  const spoil = (shape: string, from: string, ...to: string[]): void => {
    for (const text of to) bad.push(edit(shape, from, text));
  };
  for (const value of notNumbers) {
    for (const from of ['x1="480.00"', 'y1="28.00"', 'x2="480.00"', 'y2="268.00"', 'stroke-width="1"']) {
      spoil(LINE, from, from.slice(0, from.indexOf('"') + 1) + value + '"');
    }
    for (const from of ['x="474.00"', 'y="268.00"', 'width="12.00"', 'height="64.00"', 'opacity="0.35"']) {
      spoil(VOLUME, from, from.slice(0, from.indexOf('"') + 1) + value + '"');
    }
  }
  for (const value of notPaints) for (const shape of SHAPES) spoil(shape, "#d8b25a", value);
  for (const length of ["4096.01", "4097", "4100.00", "5000.00", "9999", "10000", "1e4", "-1", "-0.01"]) {
    spoil(BODY, 'width="12.00"', 'width="' + length + '"');
    spoil(VOLUME, 'height="64.00"', 'height="' + length + '"');
    spoil(LINE, 'stroke-width="1"', 'stroke-width="' + length + '"');
  }
  spoil(VOLUME, "0.35", "1.01", "1.1", "2", "10.35", "-0.01", "-0.35");
  for (const shape of SHAPES) {
    // Every attribute twice, side by side and again at the end.
    for (const attribute of shape.match(/ [a-z0-9-]+="[^"]*"/g)!) {
      spoil(shape, attribute, attribute + attribute);
      spoil(shape, "/>", attribute + "/>");
      spoil(shape, attribute, attribute.toUpperCase(), attribute.trimStart(), " " + attribute, attribute.replace(" ", "\t"));
      spoil(shape, attribute, attribute.replace(" ", "\n"), attribute.replaceAll('"', "'"), attribute.replaceAll('"', ""));
      spoil(shape, attribute, attribute.replace("=", " = "), attribute.replace('="', '="&quot;'), attribute.replace('="', '=">'));
    }
    for (const extra of [
      'onload="alert(1)"', 'ONLOAD="1"', 'onclick=""', 'style="fill:red"', 'href="#a"', 'xlink:href="#a"', 'class="bar"', 'id="a"',
      'transform="scale(9)"', 'filter="url(#a)"', "onload=alert(1)", "onload", 'constructor="1"', '__proto__="1"',
    ]) {
      spoil(shape, "/>", " " + extra + "/>");
      spoil(shape, " ", " " + extra + " ");
    }
    spoil(shape, "/>", " />", ">", "/", "//>", "/ >", "/>>", "/>x", "/> ", "/>\n", "/><", "></rect>", "></line>");
    spoil(shape, "<", "<<", "< ", "</", "&lt;", "", "x<", " <", "\n<", "<!---->" + "<", "<svg:");
    spoil(shape, shape.slice(1, 5), "circle", "script", "RECT", "Line", "rects", "lines", "image", "use", "a");
  }
  // An attribute that belongs to another element.
  spoil(LINE, "/>", ' opacity="0.35"/>', ' fill="#d8b25a"/>', ' width="1"/>', ' x="1.00"/>');
  spoil(BODY, "/>", ' stroke="#d8b25a"/>', ' stroke-width="1"/>', ' x1="1.00"/>', ' font-size="10"/>');
  spoil(LINE, "<line", "<rect");
  spoil(VOLUME, "<rect", "<line");
  assert.ok(bad.length > 500, bad.length + " near misses");
  for (const shape of bad) for (const markup of placements(shape)) assert.equal(accepted(markup), false, markup);
});

test("a shape cut short anywhere stays refused", () => {
  for (const shape of SHAPES) {
    for (let cut = 1; cut < shape.length; cut += 1) {
      for (const markup of [...placements(shape.slice(0, cut)), ...placements(shape.slice(cut))]) {
        assert.equal(accepted(markup), false, markup);
      }
    }
  }
});

test("text after the last shape or a second end stays refused", () => {
  const svg = renderCandlesSvg(series(3));
  assert.ok(isStaticChartSvg(svg));
  const inside = svg.slice(0, -END.length);
  for (const document of [
    svg + "\n", svg + END, svg + svg, inside, inside + "x" + END, inside + " " + END, inside + END + LINE + END,
    inside + "<script>alert(1)</script>" + END, inside + "<!-- a -->" + END, inside + ROOT + END, " " + svg, LINE + END,
  ]) {
    assert.equal(isStaticChartSvg(document), false, document.slice(-60));
  }
});

test("lengths and opacities keep their exact limits", () => {
  const hundredths = (value: number): string => Math.floor(value / 100) + "." + String(value % 100).padStart(2, "0");
  for (let pixels = 0; pixels <= 10_000; pixels += 1) {
    const whole = BODY.replace('width="12.00"', 'width="' + pixels + '"');
    const above = VOLUME.replace('height="64.00"', 'height="' + pixels + '.01"');
    assert.equal(accepted(whole), pixels <= 4096, whole);
    assert.equal(accepted(above), pixels < 4096, above);
  }
  for (let value = 0; value <= 1_100; value += 1) {
    const bar = VOLUME.replace("0.35", hundredths(value));
    assert.equal(accepted(bar), value <= 100, bar);
  }
});

test("one changed character gets the verdict of the attribute rules", () => {
  const characters = [
    ..."09.-+eExX#aAgG\"'<>&/=:;(), \t\n", "\u0000", "\u00a0", "\u0660", "\uff10", "\u212a", "\u017f", "\u2028", "\ud83d",
  ];
  let kept = 0;
  let refused = 0;
  const compare = (shape: string): void => {
    const twin = reversed(shape);
    const verdict = accepted(shape);
    assert.equal(verdict, twin !== null && accepted(twin), JSON.stringify(shape));
    if (verdict) kept += 1;
    else refused += 1;
  };
  for (const shape of SHAPES) {
    for (let at = 0; at <= shape.length; at += 1) {
      if (at < shape.length) compare(shape.slice(0, at) + shape.slice(at + 1));
      for (const character of characters) {
        compare(shape.slice(0, at) + character + shape.slice(at));
        if (at < shape.length) compare(shape.slice(0, at) + character + shape.slice(at + 1));
      }
    }
  }
  assert.ok(kept > 500 && refused > 10_000, "both verdicts occur: " + kept + " kept, " + refused + " refused");
});

test("random attribute values get the verdict of the attribute rules", () => {
  const digits = (max: number): fc.Arbitrary<string> => fc.stringMatching(new RegExp("^[0-9]{0," + max + "}$"));
  const plain = fc.tuple(fc.constantFrom("", "", "", "-", "+"), digits(5), fc.constantFrom("", ".", "."), digits(3));
  const number = fc.oneof(
    { weight: 6, arbitrary: plain.map((parts) => parts.join("")) },
    { weight: 1, arbitrary: fc.constantFrom("12.00", "4096", "4096.00", "4096.01", "1e3", "1e999", "NaN", "\u0661") },
  );
  const color = fc.oneof(fc.stringMatching(/^#[a-fA-F0-9]{2,9}$/), fc.constantFrom("#d8b25a", "red", "url(#a)", "#d8b25g"));
  const share = fc.oneof(number, fc.stringMatching(/^[01]\.[0-9]{1,3}$/));
  const tall = fc.record({
    x1: number, y1: number, x2: number, y2: number, stroke: color, "stroke-width": fc.oneof(fc.constant("1"), number),
  });
  const wide = fc.record({ x: number, y: number, width: number, height: number, fill: color, opacity: share }, {
    requiredKeys: ["x", "y", "width", "height", "fill"],
  });
  const order = ["x1", "y1", "x2", "y2", "stroke", "stroke-width", "x", "y", "width", "height", "fill", "opacity"];
  let kept = 0;
  let refused = 0;
  const compare = (name: string) => (values: Record<string, string>): void => {
    const attributes = order.filter((key) => Object.hasOwn(values, key)).map((key) => " " + key + '="' + values[key] + '"');
    const shape = "<" + name + attributes.join("") + "/>";
    const twin = reversed(shape);
    assert.ok(twin !== null);
    const verdict = accepted(shape);
    assert.equal(verdict, accepted(twin), shape);
    if (verdict) kept += 1;
    else refused += 1;
  };
  fc.assert(fc.property(tall, compare("line")), { numRuns: 4_000, seed: 20_261_228 });
  fc.assert(fc.property(wide, compare("rect")), { numRuns: 4_000, seed: 20_261_228 });
  assert.ok(kept > 300 && refused > 300, "both verdicts occur: " + kept + " kept, " + refused + " refused");
});
