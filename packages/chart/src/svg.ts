/**
 * A server-side candlestick renderer.
 *
 * The chart contract (F16) described what a chart should contain but nothing drew one, so item 11
 * stayed partial. An interactive renderer needs a browser; this does not, which makes it useful for
 * the places that have no browser at all - link previews, OG images, screenshots and the embed.
 *
 * No dependencies, no layout engine, deterministic output: the same candles produce the same bytes,
 * so a preview that changes between requests looks like a bug to everyone who sees both.
 */

import { MAX_BAR_SLOTS } from "./bar-identity.js";
import type { Candle } from "./candles.js";

/**
 * A fixed time axis. Every bucket keeps its own place, so a bucket without a bar stays empty.
 * Without a window the candles stand side by side, and a bucket that has no bar cannot be seen.
 */
export interface ChartWindow {
  /** Start of the first bucket, unix seconds. */
  from: number;
  /** Length of one bucket in seconds. */
  step: number;
  /** Number of buckets. */
  count: number;
  /** Starts of the buckets whose trades are not all known. Each one is shaded over the full height. */
  unknown?: readonly number[];
  /** Trades inside the window that have no price. No candle shows them, so an empty chart names them. Default 0. */
  unpricedTrades?: number;
  /** One line above the plot: letters, digits, spaces and .:+- only. */
  caption?: string;
}

export interface RenderOptions {
  /** Places the candles on a time axis and shades what is not known. */
  window?: ChartWindow;
  width?: number;
  height?: number;
  /** Plot area padding; the bottom strip is reserved for volume. */
  padding?: number;
  volumeHeight?: number;
  /** Solid paints only: hex colours or a supported basic colour name. */
  upColor?: string;
  downColor?: string;
  background?: string;
  gridColor?: string;
}

const DEFAULTS = {
  width: 960,
  height: 360,
  padding: 28,
  volumeHeight: 64,
  upColor: "#d8b25a",
  downColor: "#7a6a45",
  background: "#12100e",
  gridColor: "#2a2620",
};

/** The labels and the shade over an unknown bucket. */
const LABEL_COLOR = "#8a8172";
const CAPTION = /^[a-zA-Z\d .:+-]{0,160}$/;
const MIN_DIMENSION = 64;
const MAX_DIMENSION = 4096;
const PAINT_NAMES = new Set([
  "black", "white", "red", "green", "blue", "yellow", "gray", "grey", "silver",
  "maroon", "purple", "fuchsia", "lime", "olive", "navy", "teal", "aqua",
  "orange", "transparent", "none",
]);

function isPaint(value: unknown): value is string {
  return typeof value === "string" &&
    (/^#(?:[a-f\d]{3}|[a-f\d]{4}|[a-f\d]{6}|[a-f\d]{8})(?![\s\S])/i.test(value) || PAINT_NAMES.has(value.toLowerCase()));
}

function paint(value: unknown, fallback: string): string {
  if (value === undefined) return fallback;
  if (!isPaint(value)) throw new Error("unsupported chart color");
  return escape(value);
}

function clampPixels(value: unknown, fallback: number, min: number, max: number): number {
  const pixels = typeof value === "number" && Number.isFinite(value) ? value : fallback;
  return Math.max(min, Math.min(max, Math.round(pixels)));
}

function escape(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

type AttributeRule = (value: string) => boolean;
type AttributeRules = Readonly<Record<string, AttributeRule>>;

const numeric = (value: string): boolean =>
  /^[+-]?(?:\d+(?:\.\d+)?|\.\d+)(?:e[+-]?\d+)?$/i.test(value) && Number.isFinite(Number(value));
const dimension = (value: string): boolean =>
  numeric(value) && Number(value) >= 0 && Number(value) <= MAX_DIMENSION;
const rootDimension = (value: string): boolean => dimension(value) && Number(value) > 0;
const literal = (expected: string): AttributeRule => (value) => value === expected;
const rootAttributes: AttributeRules = {
  xmlns: literal("http://www.w3.org/2000/svg"),
  width: rootDimension,
  height: rootDimension,
  viewBox: (value) => {
    const [x, y, w, h, ...rest] = value.split(" ");
    return x === "0" && y === "0" && w !== undefined && h !== undefined &&
      rest.length === 0 && rootDimension(w) && rootDimension(h);
  },
  role: literal("img"),
  "aria-label": literal("price chart"),
};
const rectangleAttributes: AttributeRules = {
  x: numeric, y: numeric, width: dimension, height: dimension, fill: isPaint,
  opacity: (value) => numeric(value) && Number(value) >= 0 && Number(value) <= 1,
};
const lineAttributes: AttributeRules = {
  x1: numeric, y1: numeric, x2: numeric, y2: numeric, stroke: isPaint, "stroke-width": dimension,
};
const textAttributes: AttributeRules = {
  x: numeric, y: numeric, fill: isPaint, "font-family": literal("ui-monospace, monospace"),
  "font-size": dimension, "text-anchor": (value) => value === "middle" || value === "end",
};

function attributesAllowed(source: string, rules: AttributeRules): boolean {
  const seen = new Set<string>();
  const attribute = / ([a-zA-Z][a-zA-Z0-9-]*)="([^"<>&]*)"/y;
  while (attribute.lastIndex < source.length) {
    const match = attribute.exec(source);
    if (match === null) return false;
    const name = match[1]!;
    if (seen.has(name) || !Object.hasOwn(rules, name) || !rules[name]!(match[2]!)) return false;
    seen.add(name);
  }
  return true;
}

// The renderer writes the same two shapes for every candle, and reading them one attribute at a time
// costs more than drawing them. This pattern takes such a shape whole. It must stay narrower than the
// attribute rules above. It fixes the order, the paint form and the digit count, so every number is
// finite and in range without parsing it. A miss is no verdict: the attribute rules then decide.
const COORDINATE = String.raw`-?\d{1,4}(?:\.\d\d)?`;
/** At most 3999.99, below MAX_DIMENSION. */
const LENGTH = String.raw`[1-3]?\d{1,3}(?:\.\d\d)?`;
const HEX_PAINT = String.raw`#(?:[a-fA-F\d]{3,4}|[a-fA-F\d]{6}|[a-fA-F\d]{8})`;
const CANDLE_SHAPE = new RegExp(
  `<(?:line x1="${COORDINATE}" y1="${COORDINATE}" x2="${COORDINATE}" y2="${COORDINATE}"` +
  ` stroke="${HEX_PAINT}" stroke-width="1"` +
  `|rect x="${COORDINATE}" y="${COORDINATE}" width="${LENGTH}" height="${LENGTH}"` +
  ` fill="${HEX_PAINT}"(?: opacity="0\\.\\d\\d")?)/>`,
  "y",
);

/**
 * Validate the deliberately small static chart markup contract before inlining it in HTML.
 * This is not a general SVG parser or sanitizer: only the renderer's root, shapes and text
 * are accepted. The empty SVG placeholder is also part of the legacy view contract.
 */
export function isStaticChartSvg(value: unknown): value is string {
  if (typeof value !== "string" || !value.endsWith("</svg>")) return false;
  const root = /^<svg([^<>]*)>/.exec(value);
  if (root === null || !attributesAllowed(root[1]!, rootAttributes)) return false;
  const child = /<(rect|line)([^<>]*)\/>|<text([^<>]*)>([^<>]*)<\/text>/y;
  const end = value.length - "</svg>".length;
  // Kept here because a sticky pattern that misses resets its own lastIndex to 0.
  let position = root[0].length;
  while (position < end) {
    CANDLE_SHAPE.lastIndex = position;
    if (CANDLE_SHAPE.test(value)) {
      position = CANDLE_SHAPE.lastIndex;
      continue;
    }
    child.lastIndex = position;
    const match = child.exec(value);
    if (match === null) return false;
    if (match[1] !== undefined) {
      if (!attributesAllowed(match[2]!, match[1] === "rect" ? rectangleAttributes : lineAttributes)) return false;
    } else if (!attributesAllowed(match[3]!, textAttributes) ||
      !/^(?:[a-zA-Z\d .:+-]|&(?:amp|lt|gt|quot|apos);)*$/.test(match[4]!)) return false;
    position = child.lastIndex;
  }
  return position === end;
}

/** A time axis whose fields were read once and checked. */
interface TimeAxis {
  from: number;
  count: number;
  caption: string;
  /** Runs of neighbouring unknown buckets, as positions on the axis: [first, last]. */
  unknown: (readonly [number, number])[];
  unpricedTrades: number;
  /** The place of a bucket on the axis, counted from 0. */
  position(time: number): number;
  /** Start of the last bucket. */
  last: number;
}

function timeAxis(window: ChartWindow): TimeAxis {
  const { from, step, count, unknown = [], unpricedTrades = 0, caption = "" } = window;
  if (!Number.isSafeInteger(from) || from < 0 || !Number.isSafeInteger(step) || step <= 0) {
    throw new Error("chart window needs a nonnegative start and a positive step in whole seconds");
  }
  if (!Number.isSafeInteger(count) || count < 1 || count > MAX_BAR_SLOTS) {
    throw new Error("chart window holds 1 to " + MAX_BAR_SLOTS + " buckets");
  }
  if (!Number.isSafeInteger(unpricedTrades) || unpricedTrades < 0) {
    throw new Error("the unpriced trades of a chart window must be a nonnegative whole number");
  }
  if (typeof caption !== "string" || !CAPTION.test(caption)) {
    throw new Error("chart caption allows at most 160 letters, digits, spaces and .:+-");
  }
  const position = (time: number): number => {
    const place = (time - from) / step;
    if (!Number.isInteger(place) || place < 0 || place >= count) {
      throw new Error("no bucket of the chart window starts at " + time);
    }
    return place;
  };
  const runs: (readonly [number, number])[] = [];
  for (const place of [...unknown].map(position).sort((a, b) => a - b)) {
    const run = runs.at(-1);
    if (run !== undefined && place <= run[1] + 1) runs[runs.length - 1] = [run[0], place];
    else runs.push([place, place]);
  }
  return { from, count, caption, unknown: runs, unpricedTrades, position, last: from + (count - 1) * step };
}

/**
 * What a chart without a candle may say. "no trades yet" needs both: no trade was seen, and no bucket is unknown.
 * A trade without a price is still a trade. It says nothing about the buckets that are not known.
 */
function emptyText(axis: TimeAxis | undefined): string {
  const gaps = axis !== undefined && axis.unknown.length > 0;
  if (axis !== undefined && axis.unpricedTrades > 0) {
    return "trades exist without a price" + (gaps ? " - others not known" : "");
  }
  return gaps ? "trades not known" : "no trades yet";
}

/**
 * Renders candles to an SVG string.
 *
 * An empty series produces a labelled placeholder rather than a blank box, because a blank chart is
 * indistinguishable from a broken one.
 */
export function renderCandlesSvg(candles: Candle[], options: RenderOptions = {}): string {
  const width = clampPixels(options.width, DEFAULTS.width, MIN_DIMENSION, MAX_DIMENSION);
  const height = clampPixels(options.height, DEFAULTS.height, MIN_DIMENSION, MAX_DIMENSION);
  const padding = clampPixels(options.padding, DEFAULTS.padding, 0, Math.floor((Math.min(width, height) - 1) / 2));
  const volumeHeight = clampPixels(options.volumeHeight, DEFAULTS.volumeHeight, 0, height - 2 * padding - 1);
  const up = paint(options.upColor, DEFAULTS.upColor);
  const down = paint(options.downColor, DEFAULTS.downColor);
  const background = paint(options.background, DEFAULTS.background);
  const grid = paint(options.gridColor, DEFAULTS.gridColor);
  const axis = options.window === undefined ? undefined : timeAxis(options.window);

  const plotWidth = width - padding * 2;
  const plotHeight = height - padding * 2 - volumeHeight;

  const parts: string[] = [];
  parts.push(
    '<svg xmlns="http://www.w3.org/2000/svg" width="' + width + '" height="' + height +
      '" viewBox="0 0 ' + width + ' ' + height + '" role="img" aria-label="price chart">',
  );
  parts.push('<rect width="' + width + '" height="' + height + '" fill="' + background + '"/>');

  const slot = plotWidth / (axis?.count ?? candles.length);
  for (const [first, last] of axis?.unknown ?? []) {
    parts.push(
      '<rect x="' + (padding + slot * first).toFixed(2) + '" y="' + padding + '" width="' +
        (slot * (last - first + 1)).toFixed(2) + '" height="' + (height - padding * 2) +
        '" fill="' + LABEL_COLOR + '" opacity="0.25"/>',
    );
  }
  if (axis !== undefined && axis.caption !== "") {
    parts.push(
      '<text x="' + padding + '" y="' + Math.max(10, padding - 10) +
        '" fill="' + LABEL_COLOR + '" font-family="ui-monospace, monospace" font-size="10">' + escape(axis.caption) + "</text>",
    );
  }

  if (candles.length === 0) {
    parts.push(
      '<text x="' + width / 2 + '" y="' + height / 2 +
        '" fill="#8a8172" font-family="ui-monospace, monospace" font-size="14" text-anchor="middle">' + emptyText(axis) + "</text>",
    );
    parts.push("</svg>");
    return parts.join("");
  }

  let low = Infinity;
  let high = -Infinity;
  let maxVolume = 0n;
  for (const candle of candles) {
    if (candle.low < low) low = candle.low;
    if (candle.high > high) high = candle.high;
    if (candle.volumeQuote > maxVolume) maxVolume = candle.volumeQuote;
  }
  // Valid candle prices are positive and finite, so a varying series has a finite,
  // positive range. A degenerate range instead maps every price to the midpoint;
  // inventing bounds would misrepresent the price and might not even change the
  // underlying floating-point value.
  const flat = high === low;
  const range = high - low;
  const priceToY = (price: number): number => padding + (flat ? 0.5 : (high - price) / range) * plotHeight;
  const bodyWidth = Math.max(1, Math.min(12, slot * 0.6));

  // A flat scale has one observed price, not artificial upper and lower ticks.
  // For a varying scale preserve the exact endpoints even for subnormal ranges.
  const ticks = flat
    ? [{ fraction: 0.5, label: "Flat price: " + high }]
    : tickLabels([high, high - range / 2, low]).map((label, index) => ({ fraction: index / 2, label }));
  for (const { fraction, label } of ticks) {
    const y = padding + plotHeight * fraction;
    parts.push(
      '<line x1="' + padding + '" y1="' + y.toFixed(2) + '" x2="' + (width - padding) + '" y2="' + y.toFixed(2) +
        '" stroke="' + grid + '" stroke-width="1"/>',
    );
    // labels sit inside the plot: anchoring them outside clipped every one on the left edge
    parts.push(
      '<text x="' + (padding + 4) + '" y="' + (y + 4).toFixed(2) +
        '" fill="#8a8172" font-family="ui-monospace, monospace" font-size="10">' +
        escape(label) + "</text>",
    );
  }

  candles.forEach((candle, index) => {
    const x = padding + slot * (axis?.position(candle.time) ?? index) + slot / 2;
    const rising = candle.close >= candle.open;
    const color = rising ? up : down;
    const bodyTop = priceToY(Math.max(candle.open, candle.close));
    const bodyBottom = priceToY(Math.min(candle.open, candle.close));
    const bodyHeight = Math.max(1, bodyBottom - bodyTop);

    parts.push(
      '<line x1="' + x.toFixed(2) + '" y1="' + priceToY(candle.high).toFixed(2) +
        '" x2="' + x.toFixed(2) + '" y2="' + priceToY(candle.low).toFixed(2) +
        '" stroke="' + color + '" stroke-width="1"/>',
    );
    parts.push(
      '<rect x="' + (x - bodyWidth / 2).toFixed(2) + '" y="' + bodyTop.toFixed(2) +
        '" width="' + bodyWidth.toFixed(2) + '" height="' + bodyHeight.toFixed(2) +
        '" fill="' + color + '"/>',
    );

    if (maxVolume > 0n) {
      // The ratio stays exact in bigint, down to a hundredth of a pixel. Traded volume then gets at
      // least one pixel, as a candle body does: an empty strip has to mean that nothing traded.
      const scaled = Number((candle.volumeQuote * BigInt(Math.round(volumeHeight * 100))) / maxVolume) / 100;
      const barHeight = candle.volumeQuote > 0n ? Math.min(volumeHeight, Math.max(1, scaled)) : 0;
      const y = height - padding - barHeight;
      parts.push(
        '<rect x="' + (x - bodyWidth / 2).toFixed(2) + '" y="' + y.toFixed(2) +
          '" width="' + bodyWidth.toFixed(2) + '" height="' + barHeight.toFixed(2) +
          '" fill="' + color + '" opacity="0.35"/>',
      );
    }
  });

  const first = axis?.from ?? candles[0]!.time;
  const last = axis?.last ?? candles[candles.length - 1]!.time;
  parts.push(
    '<text x="' + padding + '" y="' + (height - 8) +
      '" fill="#8a8172" font-family="ui-monospace, monospace" font-size="10">' +
      escape(formatTime(first)) + "</text>",
  );
  parts.push(
    '<text x="' + (width - padding) + '" y="' + (height - 8) +
      '" fill="#8a8172" font-family="ui-monospace, monospace" font-size="10" text-anchor="end">' +
      escape(formatTime(last)) + "</text>",
  );
  parts.push("</svg>");
  return parts.join("");
}

/** UTC hour-and-minute, because a unix timestamp in a chart axis is a number nobody reads. */
export function formatTime(unixSeconds: number): string {
  const date = new Date(unixSeconds * 1_000);
  if (Number.isNaN(date.getTime())) return "-";
  const pad = (value: number): string => String(value).padStart(2, "0");
  return (
    pad(date.getUTCMonth() + 1) + "-" + pad(date.getUTCDate()) + " " +
    pad(date.getUTCHours()) + ":" + pad(date.getUTCMinutes()) + " UTC"
  );
}

/** Compact price formatting: enough significant digits to distinguish adjacent candles. */
export function formatPrice(price: number): string {
  if (!Number.isFinite(price)) return "-";
  const abs = Math.abs(price);
  if (abs >= 1_000) return price.toFixed(0);
  if (abs >= 1) return price.toFixed(2);
  if (abs >= 0.01) return price.toFixed(4);
  return price.toExponential(2);
}

/**
 * Labels for the ticks of a varying price scale.
 *
 * formatPrice stands whenever it already tells the ticks apart. When two labels match, every tick is
 * rewritten with the fewest significant digits that separate them all.
 * The digits are shared, so the reader compares like with like. 17 digits identify any double: ticks
 * that still match there are the same float and keep the same label.
 */
function tickLabels(prices: readonly number[]): string[] {
  let labels = prices.map((price) => formatPrice(price));
  // More digits cannot improve the "-" of a price that is not a finite number.
  if (!prices.every((price) => Number.isFinite(price))) return labels;
  // One notation for the whole scale, or 0.01000 and 1.000e-2 would pass for two different prices.
  // That is the exponent form only when formatPrice uses it for every tick.
  const exponent = prices.every((price) => price < 0.01);
  // formatPrice shows at least three significant digits, so four is the first step up.
  for (let digits = 4; digits <= 17 && labels.some((label, index) => labels.indexOf(label) !== index); digits += 1) {
    labels = prices.map((price) => (exponent ? price.toExponential(digits - 1) : price.toPrecision(digits)));
  }
  return labels;
}
