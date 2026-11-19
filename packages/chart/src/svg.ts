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

import type { Candle } from "./candles.js";

export interface RenderOptions {
  width?: number;
  height?: number;
  /** Plot area padding; the bottom strip is reserved for volume. */
  padding?: number;
  volumeHeight?: number;
  /** Obsidian and champagne: the two colours the product brief names. */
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

function escape(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/**
 * Renders candles to an SVG string.
 *
 * An empty series produces a labelled placeholder rather than a blank box, because a blank chart is
 * indistinguishable from a broken one.
 */
export function renderCandlesSvg(candles: Candle[], options: RenderOptions = {}): string {
  const width = options.width ?? DEFAULTS.width;
  const height = options.height ?? DEFAULTS.height;
  const padding = options.padding ?? DEFAULTS.padding;
  const volumeHeight = options.volumeHeight ?? DEFAULTS.volumeHeight;
  const up = options.upColor ?? DEFAULTS.upColor;
  const down = options.downColor ?? DEFAULTS.downColor;
  const background = options.background ?? DEFAULTS.background;
  const grid = options.gridColor ?? DEFAULTS.gridColor;

  const plotWidth = width - padding * 2;
  const plotHeight = height - padding * 2 - volumeHeight;

  const parts: string[] = [];
  parts.push(
    '<svg xmlns="http://www.w3.org/2000/svg" width="' + width + '" height="' + height +
      '" viewBox="0 0 ' + width + ' ' + height + '" role="img" aria-label="price chart">',
  );
  parts.push('<rect width="' + width + '" height="' + height + '" fill="' + background + '"/>');

  if (candles.length === 0) {
    parts.push(
      '<text x="' + width / 2 + '" y="' + height / 2 +
        '" fill="#8a8172" font-family="ui-monospace, monospace" font-size="14" text-anchor="middle">no trades yet</text>',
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
  // a flat series has zero range; give it a nominal one so the candle is not a zero-height line
  if (high === low) {
    high += 1;
    low = Math.max(0, low - 1);
  }

  const priceToY = (price: number): number => padding + ((high - price) / (high - low)) * plotHeight;
  const slot = plotWidth / candles.length;
  const bodyWidth = Math.max(1, Math.min(12, slot * 0.6));

  // grid: three horizontal lines with price labels
  for (let i = 0; i <= 2; i += 1) {
    const y = padding + (plotHeight / 2) * i;
    const price = high - ((high - low) / 2) * i;
    parts.push(
      '<line x1="' + padding + '" y1="' + y.toFixed(2) + '" x2="' + (width - padding) + '" y2="' + y.toFixed(2) +
        '" stroke="' + grid + '" stroke-width="1"/>',
    );
    // labels sit inside the plot: anchoring them outside clipped every one on the left edge
    parts.push(
      '<text x="' + (padding + 4) + '" y="' + (y + 4).toFixed(2) +
        '" fill="#8a8172" font-family="ui-monospace, monospace" font-size="10">' +
        escape(formatPrice(price)) + "</text>",
    );
  }

  candles.forEach((candle, index) => {
    const x = padding + slot * index + slot / 2;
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
      const barHeight = Number((candle.volumeQuote * BigInt(Math.round(volumeHeight))) / maxVolume);
      const y = height - padding - Math.min(volumeHeight, Math.max(0, barHeight));
      parts.push(
        '<rect x="' + (x - bodyWidth / 2).toFixed(2) + '" y="' + y.toFixed(2) +
          '" width="' + bodyWidth.toFixed(2) + '" height="' + Math.min(volumeHeight, Math.max(0, barHeight)).toFixed(2) +
          '" fill="' + color + '" opacity="0.35"/>',
      );
    }
  });

  const first = candles[0]!;
  const last = candles[candles.length - 1]!;
  parts.push(
    '<text x="' + padding + '" y="' + (height - 8) +
      '" fill="#8a8172" font-family="ui-monospace, monospace" font-size="10">' +
      escape(formatTime(first.time)) + "</text>",
  );
  parts.push(
    '<text x="' + (width - padding) + '" y="' + (height - 8) +
      '" fill="#8a8172" font-family="ui-monospace, monospace" font-size="10" text-anchor="end">' +
      escape(formatTime(last.time)) + "</text>",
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
