/**
 * A Believe-style coin page rendered from the observed record.
 *
 * No external assets, no fonts, no scripts: a clean-room page that shows what the record actually carries and
 * labels product fields as product fields. It is a renderer, not a fetcher - the caller supplies the record.
 */

import { believeBadges } from "./believe-badges.js";
import type { BelieveCoinRecord } from "./believe-record.js";
import { escapeHtml } from "./html.js";

/**
 * Throws a TypeError unless the record is a non-null object. A captured or hand-built record is not a
 * TypeScript guarantee; a null record must never reach the property reads below.
 *
 * Record text goes through the token page's own `escapeHtml`, so a NUL or a lone surrogate, which no
 * HTML document can hold, refuses the page here too.
 */
export function renderBelievePage(record: BelieveCoinRecord): string {
  if (typeof record !== "object" || record === null) {
    throw new TypeError("renderBelievePage expects a record object, got " + (record === null ? "null" : typeof record));
  }
  // A whitespace-only name or ticker counts as blank, so the title falls through to the next source rather than an empty heading.
  const name = record.name.trim();
  const ticker = record.ticker.trim();
  // Eight code points, not code units: half a surrogate pair is no character, and it would refuse the page.
  const title = name.length > 0 ? name : ticker.length > 0 ? ticker : [...record.mint].slice(0, 8).join("");
  const badges = believeBadges(record)
    .map((badge) => "<li class=badge data-tone=\"" + escapeHtml(badge.tone) + "\">" + escapeHtml(badge.label) + "</li>")
    .join("");
  const supply = record.totalSupply !== null && Number.isFinite(record.totalSupply) && record.totalSupply >= 0
    ? String(record.totalSupply) : "unknown";
  const version = record.version !== null && Number.isSafeInteger(record.version) && record.version >= 0
    ? String(record.version) : "unknown";
  return [
    "<!doctype html>",
    "<html lang=en><head><meta charset=utf-8><title>" + escapeHtml(title) + "</title>",
    "<style>body{font:15px/1.6 system-ui;margin:2rem;max-width:44rem}h1{margin:.2rem 0}.ticker{color:#666}ul.badges{display:flex;gap:.5rem;flex-wrap:wrap;padding:0;list-style:none}.badge{border:1px solid #ccc;border-radius:999px;padding:.1rem .6rem;font-size:.85rem}.badge[data-tone=warn]{border-color:#b45309;color:#b45309}.badge[data-tone=good]{border-color:#15803d;color:#15803d}dl{display:grid;grid-template-columns:11rem 1fr;gap:.3rem 1rem}dt{color:#666}code{background:#f4f4f4;padding:.1rem .3rem}</style>",
    "</head><body>",
    "<h1>" + escapeHtml(title) + "</h1>",
    "<div class=ticker>" + escapeHtml(record.ticker) + " &middot; <code>" + escapeHtml(record.mint) + "</code></div>",
    "<ul class=badges>" + badges + "</ul>",
    "<dl>",
    "<dt>Status</dt><dd>" + escapeHtml(record.status) + "</dd>",
    "<dt>Verification</dt><dd>" + escapeHtml(record.verificationStatus) + "</dd>",
    "<dt>Total supply</dt><dd>" + escapeHtml(supply) + "</dd>",
    "<dt>Minted</dt><dd>" + escapeHtml(record.mintedAt ?? "unknown") + "</dd>",
    "<dt>Record version</dt><dd>" + escapeHtml(version) + "</dd>",
    "</dl>",
    "<p>Status, verification, health and fee flags are <strong>product labels</strong> from the observed record, not chain facts.</p>",
    "</body></html>",
  ].join(String.fromCharCode(10));
}
