import type { RiskFactor } from "./page.js";
import { isStaticChartSvg } from "@bark/chart";
import { buildTradePanel, type TradePanelFact, type TradePanelInput, type TradePanelTrades } from "./tokenpage-trade-panel.js";

const NL = String.fromCharCode(10);

/** A UTF-16 surrogate half without its partner: not a character, so no HTML encoder can write it. */
function hasLoneSurrogate(value: string): boolean {
  for (let at = 0; at < value.length; at += 1) {
    const unit = value.charCodeAt(at);
    if (unit >= 0xdc00 && unit <= 0xdfff) return true;
    if (unit >= 0xd800 && unit <= 0xdbff) {
      // charCodeAt past the end is NaN, which fails both comparisons: a trailing high half is lone.
      const next = value.charCodeAt(at + 1);
      if (!(next >= 0xdc00 && next <= 0xdfff)) return true;
      at += 1;
    }
  }
  return false;
}

/**
 * Everything user-supplied passes through here; a token symbol is not trusted markup.
 *
 * Input the encoder cannot write faithfully is refused rather than repaired: a non-string (captured
 * JSON is not a TypeScript guarantee, and an object's own `replace` would bypass the escaping), a NUL
 * (the HTML parser swaps it for U+FFFD, so the reader would not see what was supplied) and a lone
 * surrogate (no character at all; the UTF-8 encoder would emit U+FFFD instead). The message names the
 * rule and never the value, so a refusal cannot echo the untrusted text.
 */
export function escapeHtml(value: string): string {
  if (typeof value !== "string") {
    throw new TypeError("escapeHtml expects a string, got " + (value === null ? "null" : typeof value));
  }
  if (value.includes("\u0000")) throw new RangeError("escapeHtml refuses a NUL character");
  if (hasLoneSurrogate(value)) throw new RangeError("escapeHtml refuses a lone UTF-16 surrogate");
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export interface VenueRow {
  venue: string;
  pairs: number;
  /** Summed over the pairs that publish a figure: only a floor when `liquidityUnknownPairs` is above 0. */
  liquidityUsd: number;
  /** Summed over the pairs that publish a figure: only a floor when `volume24hUnknownPairs` is above 0. */
  volume24hUsd: number;
  /**
   * How many of `pairs` have no known USD liquidity; summariseDexVenues (@bark/venues) sets it.
   * Absent or 0 means every pair was measured, and only then is a `liquidityUsd` of 0 a real zero.
   */
  liquidityUnknownPairs?: number;
  /**
   * How many of `pairs` published no USD 24h volume. Absent or 0 means every pair published one, and
   * only then is a `volume24hUsd` of 0 a real zero: a caller that skips pairs while summing must set it.
   */
  volume24hUnknownPairs?: number;
}

export interface PageHtmlView {
  mint: string;
  /** Where the token trades. Absent means no snapshot was supplied; an empty list is a snapshot that held no rows. */
  venues?: VenueRow[];
  /**
   * The price spread the venues disagree by, printed rather than averaged. Null means it was looked for
   * and fewer than two venues quoted a price; absent means the caller supplied no result either way.
   */
  spread?: { low: number; high: number; lowVenue: string; highVenue: string; ratio: number } | null;
  /**
   * When the venue snapshot was taken, as an ISO 8601 time with a zone. A page that prints prices must
   * print their age, or say it has none: any other text is printed as supplied, with its age unknown.
   * Past `VENUE_SNAPSHOT_STALE_AFTER_SECONDS` the section is labelled stale.
   */
  venuesCapturedAt?: string;
  /**
   * The observation time: when the page is read, as an ISO 8601 time with a zone. Supply it when a
   * cached view is drawn again after `generatedAt`. The snapshot's age is measured at the later of the
   * two, so it is never understated; absent means at `generatedAt`. This is not the time a source
   * observed a value, which is `venuesCapturedAt`.
   */
  observedAt?: string;
  /**
   * The marketplace panel: the host's last test-network reading for this token and where a trade preview
   * opens. The reading must name this page's `mint`, or none of it is shown. Absent means no panel.
   */
  tradePanel?: TradePanelInput;
  /** Rendered label/value pairs, in the order a reader should meet them. */
  facts: Array<{ label: string; value: string }>;
  risks: RiskFactor[];
  /** Supplied caller verdict and cautions, never inferred by the renderer. */
  authenticity?: { verified: boolean; warnings: string[] };
  /** What the page could not show. With no `svg`, a "chart (<reason>)" entry is the chart section's text. */
  missing: string[];
  /** Static output of @bark/chart (or an empty SVG placeholder); not arbitrary markup. */
  svg: string | null;
  store: string;
  generatedAt: string;
}

function kindOf(value: unknown): string {
  return value === null ? "null" : Array.isArray(value) ? "array" : typeof value;
}

function requireNumber(value: unknown, field: string): number {
  if (typeof value !== "number") throw new TypeError(field + " must be a number, got " + kindOf(value));
  return value;
}

/**
 * Venue and spread numbers are checked before anything is printed: NaN, an infinity or a negative
 * total would otherwise render as a confident "NaN USD liquidity" or "Spread Infinity%". The rules are
 * the invariants summariseDexVenues (@bark/venues) already guarantees, so a well-formed snapshot
 * renders as before. A spread is checked even when no venue row prints it: the whole view is valid,
 * or no page renders.
 */
function assertVenueNumbers(view: PageHtmlView): void {
  const venues: unknown = view.venues ?? [];
  if (!Array.isArray(venues)) throw new TypeError("venues must be an array, got " + kindOf(venues));
  // An index loop, not forEach: a hole in a sparse list is an invalid row and is never skipped.
  for (let at = 0; at < venues.length; at += 1) {
    const field = "venues[" + at + "]";
    const venue: unknown = venues[at];
    if (venue === null || typeof venue !== "object") throw new TypeError(field + " must be an object, got " + kindOf(venue));
    const { pairs, liquidityUsd, volume24hUsd, liquidityUnknownPairs, volume24hUnknownPairs } = venue as Record<string, unknown>;
    const count = requireNumber(pairs, field + ".pairs");
    if (!Number.isSafeInteger(count) || count < 0) throw new RangeError(field + ".pairs must be a nonnegative safe integer");
    for (const [name, value] of [["liquidityUsd", liquidityUsd], ["volume24hUsd", volume24hUsd]] as const) {
      const usd = requireNumber(value, field + "." + name);
      if (!Number.isFinite(usd) || usd < 0) throw new RangeError(field + "." + name + " must be a finite nonnegative number");
    }
    // Only undefined counts as absent: a captured null is malformed, not a claim that every pair is known.
    for (const [name, value] of [["liquidityUnknownPairs", liquidityUnknownPairs], ["volume24hUnknownPairs", volume24hUnknownPairs]] as const) {
      if (value === undefined) continue;
      const unknown = requireNumber(value, field + "." + name);
      if (!Number.isSafeInteger(unknown) || unknown < 0 || unknown > count) {
        throw new RangeError(field + "." + name + " must be a safe integer from 0 to pairs");
      }
    }
  }
  const spread = view.spread;
  if (spread === null || spread === undefined) return;
  for (const name of ["low", "high", "ratio"] as const) {
    const value = requireNumber(spread[name], "spread." + name);
    if (!Number.isFinite(value) || value <= 0) throw new RangeError("spread." + name + " must be a finite positive number");
  }
  if (spread.low > spread.high) throw new RangeError("spread.low must not exceed spread.high");
  if (spread.ratio < 1) throw new RangeError("spread.ratio must be at least 1");
  // A finite ratio near Number.MAX_VALUE still overflows once it becomes a percentage.
  if (!Number.isFinite((spread.ratio - 1) * 100)) throw new RangeError("spread.ratio is too large to print as a percentage");
}

/**
 * Whole US dollars with thousands separators; adding +0 turns a negative zero into 0, never "-0".
 * A positive amount that rounds to 0 is no measured zero: it prints as "less than 1".
 */
function wholeUsd(value: number): string {
  const rounded = Math.round(value) + 0;
  return rounded === 0 && value > 0 ? "less than 1" : rounded.toLocaleString("en-US");
}

/**
 * A venue total (its liquidity or its 24h volume), which never prints a missing figure as a measured one.
 *
 * With no known pair the stored total measures nothing, so no number is printed. With some unknown the
 * total is a lower bound and is rounded down: rounding 1,234.5 up to "at least 1,235" would claim more
 * than was measured, and a floor below 1 is "at least 0", the only whole-dollar bound that holds. The
 * zero test comes first, so a row with 0 pairs is a plain zero, not unknown.
 */
function venueTotalText(total: number, unknown: number, pairs: number, unit: string, name: string): string {
  if (unknown === 0) return wholeUsd(total) + " USD " + unit;
  if (unknown === pairs) return name + " unknown";
  return "at least " + wholeUsd(Math.floor(total)) + " USD " + unit + " (" + unknown + " pair(s) unknown)";
}

/** The spread sentence under the venue table: "measured, none found" and "not supplied" stay apart. */
function spreadText(spread: PageHtmlView["spread"]): string {
  if (spread === undefined) return '    <p class="muted">No spread measured: no spread result was supplied.</p>';
  if (spread === null) return '    <p class="muted">No spread measured: fewer than two venues quoted a price.</p>';
  return "    <p>Spread " + ((spread.ratio - 1) * 100).toFixed(2) + "% between " +
    escapeHtml(spread.lowVenue) + " (low " + escapeHtml(String(spread.low)) + ") and " +
    escapeHtml(spread.highVenue) + " (high " + escapeHtml(String(spread.high)) + "). Reported, not averaged.</p>";
}

/**
 * A venue snapshot or a marketplace reading older than this many seconds is labelled stale; the page
 * prints the limit too.
 *
 * Proposal: 60 is the example that docs/TOKEN_PAGE_SPEC.md section 4.3 gives for a price, and the spread
 * in this section compares prices. The spec leaves the exact limits to later tuning. Change it here.
 */
const VENUE_SNAPSHOT_STALE_AFTER_SECONDS = 60;

const ISO_INSTANT = /^(\d{4}-\d{2}-\d{2})T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;

/**
 * The Unix milliseconds of an ISO 8601 time that names its zone, or null for anything else.
 *
 * `Date.parse` alone would read a time without a zone as the server's local time, and would turn
 * 30 February into 2 March. Either one gives a confident age that is wrong.
 */
function instantMs(value: unknown): number | null {
  const day = typeof value === "string" ? ISO_INSTANT.exec(value)?.[1] : undefined;
  if (day === undefined) return null;
  const midnight = Date.parse(day + "T00:00:00Z");
  if (Number.isNaN(midnight) || !new Date(midnight).toISOString().startsWith(day)) return null;
  const at = Date.parse(value as string);
  return Number.isNaN(at) ? null : at;
}

/** An age in its two largest units, cut off below them. */
function ageText(seconds: number): string {
  const minutes = Math.floor(seconds / 60);
  const hours = Math.floor(minutes / 60);
  if (hours >= 24) return Math.floor(hours / 24) + " d " + (hours % 24) + " h";
  if (hours > 0) return hours + " h " + (minutes % 60) + " min";
  return minutes > 0 ? minutes + " min " + (seconds % 60) + " s" : seconds + " s";
}

/** When the page is read, in Unix milliseconds: the later of its two times. Null when that is unknown. */
function pageTimeMs(view: PageHtmlView): number | null {
  const generated = instantMs(view.generatedAt);
  const observed = view.observedAt === undefined ? generated : instantMs(view.observedAt);
  return observed === null || generated === null ? observed : Math.max(observed, generated);
}

/**
 * How old the venue snapshot is, and whether that is past the limit. Null when it carries no time at all.
 *
 * The age counts whole seconds, rounded up, so the printed age and the label always agree. An age that
 * cannot be measured is said to be unknown: it is neither 0 nor current. A capture less than a second
 * after the page's own time is age 0, because a page clock that counts whole seconds is that much behind.
 */
function snapshotAge(view: PageHtmlView): { text: string; stale: boolean } | null {
  if (view.venuesCapturedAt === undefined) return null;
  const captured = instantMs(view.venuesCapturedAt);
  if (captured === null) return { text: "Snapshot age unknown: the capture time is not a full ISO 8601 time with a zone.", stale: false };
  const at = pageTimeMs(view);
  if (at === null) return { text: "Snapshot age unknown: the page has no readable time to measure it at.", stale: false };
  const seconds = Math.ceil((at - captured) / 1000);
  const time = new Date(at).toISOString();
  if (seconds < 0) return { text: "Snapshot age unknown: the capture time is later than the page's time, " + time + ".", stale: false };
  return { text: "Snapshot age " + ageText(seconds) + " at " + time + ".", stale: seconds > VENUE_SNAPSHOT_STALE_AFTER_SECONDS };
}

/**
 * The Venues section, or no lines at all when no snapshot was supplied.
 *
 * An empty snapshot is evidence that somebody looked, so it gets a sentence of its own; with no rows
 * there is nothing a spread could describe. Either way the section states the snapshot's age or that
 * the age is missing: undated prices must not read as current ones. The stale label stands above the
 * figures it qualifies.
 */
function venuesSection(view: PageHtmlView): string[] {
  // Captured JSON may carry a null the type forbids; assertVenueNumbers also reads it as absent.
  if (view.venues === undefined || view.venues === null) return [];
  const body = view.venues.length === 0
    ? ['    <p class="muted">The supplied snapshot held no venue rows.</p>']
    : [
      "    <table>",
      ...view.venues.map((venue) =>
        "    <tr><th>" + escapeHtml(venue.venue) + "</th><td>" + escapeHtml(String(venue.pairs)) + " pair(s), " +
        venueTotalText(venue.liquidityUsd, venue.liquidityUnknownPairs ?? 0, venue.pairs, "liquidity", "liquidity") + ", " +
        venueTotalText(venue.volume24hUsd, venue.volume24hUnknownPairs ?? 0, venue.pairs, "24h", "24h volume") + "</td></tr>",
      ),
      "    </table>",
      spreadText(view.spread),
    ];
  const captured = view.venuesCapturedAt === undefined
    ? "Snapshot time not supplied."
    : "Snapshot captured " + escapeHtml(view.venuesCapturedAt) + ".";
  const age = snapshotAge(view);
  // The server allows the page's style block by its hash, so the label uses an element and no new rule.
  const stale = age?.stale !== true ? [] : [
    "    <p><strong>Stale</strong>: this snapshot is more than " + VENUE_SNAPSHOT_STALE_AFTER_SECONDS + " s old, so it may be outdated.</p>",
  ];
  return [
    "  <section>",
    "    <h2>Venues</h2>",
    ...stale,
    ...body,
    '    <p class="muted">' + captured + "</p>",
    ...(age === null ? [] : ['    <p class="muted">' + escapeHtml(age.text) + "</p>"]),
    "  </section>",
  ];
}

/** Escaped text that can wrap inside a long run, such as a mint, so that a narrow screen still fits the table. */
function wrappable(value: string): string {
  return value.split(/([^\s.,]{16})(?=[^\s.,])/u).filter((part) => part !== "").map(escapeHtml).join("<wbr>");
}

/** The one mark for "take care" in the panel. The words carry the meaning, and the colour only repeats it. */
function warning(text: string): string {
  return '<span class="risk medium"><strong>' + escapeHtml(text) + "</strong></span>";
}

function smallLine(text: string): string {
  return '<br><small class="muted">' + wrappable(text) + "</small>";
}

interface FactWords {
  readonly text: string;
  /** The value itself is a warning. */
  readonly careful?: boolean;
  readonly note?: string;
}

const FACT_WARNING = { current: null, stale: "Stale", "age-unknown": "Age unknown", unknown: "Unknown", unavailable: "Unavailable" } as const;

/**
 * One marketplace fact as a table cell. The warning comes first, then the value, the link, a note, and the
 * age with its source. A fact without a value prints its warning and the reason.
 */
function factCell<T>(fact: TradePanelFact<T>, words: (value: T) => FactWords, link = ""): string {
  const label = FACT_WARNING[fact.status];
  if (fact.value === null) return warning(label ?? "Unknown") + link + (fact.reason === null ? "" : smallLine(fact.reason));
  const { text, careful, note } = words(fact.value);
  const age = fact.ageSeconds === null ? "The time of this reading does not fit the page's time." : "Read " + ageText(fact.ageSeconds) + " ago.";
  return (label === null ? "" : warning(label) + ": ") + (careful === true ? warning(text) : wrappable(text)) + link +
    (note === undefined ? "" : smallLine(note)) + smallLine(age + " Source: " + fact.source);
}

/** Buying or selling, with its preview link. A disabled link has no address and is announced as disabled. */
function sideCell(side: "buy" | "sell", offered: TradePanelFact<boolean>, href: string | null): string {
  const name = "Preview a " + side;
  // "Not available" would read like "Unavailable", which is about a source that could not be read.
  return factCell(offered, (open) => open ? { text: "Available" } : { text: "Closed", careful: true, note: "The venue takes no " + side + " orders now." },
    "<br>" + (href === null ? '<span class="muted"><a role="link" aria-disabled="true">' + name + "</a> (off)</span>"
      : '<a href="' + escapeHtml(href) + '">' + name + "</a>"));
}

function tradesWords({ lines, total, leftOut }: TradePanelTrades): FactWords {
  const text = total > lines.length ? "The newest " + lines.length + " of " + total + " trades"
    : total > 0 ? total + (total === 1 ? " trade" : " trades")
    : leftOut > 0 ? "No trade could be shown" : "No trades in this reading";
  return leftOut === 0 ? { text } : { text, note: leftOut + " more not shown: unreadable, or for another token or network." };
}

/**
 * The Marketplace section, or no lines at all when the caller supplied no panel.
 *
 * The panel is built here from the page's own mint and time, so no caller can print a reading of another
 * token. The Bark fee stands in every state. A static page cannot update itself, so its time comes first,
 * and the reason for a disabled link comes before the figures.
 */
function tradePanelSection(view: PageHtmlView): string[] {
  // Captured JSON may carry a null the type forbids. Like a missing field, it is no panel.
  if (view.tradePanel === undefined || view.tradePanel === null) return [];
  const atMs = pageTimeMs(view);
  const panel = buildTradePanel(view.tradePanel, { mint: view.mint, atMs, staleAfterSeconds: VENUE_SNAPSHOT_STALE_AFTER_SECONDS });
  const row = (label: string, cell: string): string => "      <tr><th>" + label + "</th><td>" + cell + "</td></tr>";
  const lines = panel.trades.value?.lines ?? [];
  return [
    "  <section>",
    "    <h2>Marketplace" + (panel.network === null ? "" : " (" + panel.network + ")") + "</h2>",
    '    <p class="muted">Test network data. This panel is read-only: it signs nothing and sends nothing.<br>' +
      (atMs === null ? "This page has no readable time, so no age is known."
        : "Ages are as of " + new Date(atMs).toISOString().slice(0, 19).replace("T", " ") + " UTC. This page does not update itself. " +
          "A reading over " + VENUE_SNAPSHOT_STALE_AFTER_SECONDS + " s old is stale.") + "</p>",
    ...(panel.withheld === null ? [] : ["    <p>" + warning("Not shown") + ": " + escapeHtml(panel.withheld) + "</p>"]),
    ...(panel.linksOff === null ? [] : ["    <p>" + warning("Preview links are off") + ". " + escapeHtml(panel.linksOff) + "</p>"]),
    "    <table>",
    row("Latest price", factCell(panel.price, (value) => ({ text: value.perToken + " per token", note: "Based on " + value.from + "." }))),
    row("Available liquidity", factCell(panel.liquidity, (value) => ({ text: value, note: "What the pool holds to pay sellers." }))),
    row("Bark fee", panel.barkFeeBps + "% (" + panel.barkFeeBps + " bps)" + smallLine("Venue and network fees are extra and not shown here.")),
    row("Buying", sideCell("buy", panel.buying, panel.buyHref)),
    row("Selling", sideCell("sell", panel.selling, panel.sellHref)),
    ...(panel.quote === null ? [] : [row("Payment asset", wrappable(panel.quote.symbol) + smallLine("Mint " + panel.quote.mint))]),
    row("Recent trades", factCell(panel.trades, tradesWords)),
    "    </table>",
    ...(lines.length === 0 ? [] : [
      "    <table>",
      '      <tr><th scope="col">Time (UTC)</th><th scope="col">Trade</th></tr>',
      ...lines.map((line) => row(escapeHtml(line.time),
        (line.side === null ? "Side unknown" : line.side === "buy" ? "Buy" : "Sell") + ": " + wrappable(line.amounts) +
        smallLine("Transaction " + line.signature))),
      "    </table>",
    ]),
    "  </section>",
  ];
}

const CHART_MISSING_PREFIX = "chart (";

/**
 * Why there is no chart, from the caller's own "chart (<reason>)" entry in `missing`.
 *
 * The wrapper is removed only when it is closed and holds some text; any other entry with the prefix is
 * returned whole, so nothing the caller supplied is lost. Null when the caller named no chart reason.
 */
function chartMissingReason(missing: readonly string[]): string | null {
  const entry = missing.find((item) => item.startsWith(CHART_MISSING_PREFIX));
  if (entry === undefined) return null;
  const reason = entry.endsWith(")") ? entry.slice(CHART_MISSING_PREFIX.length, -1).trim() : "";
  return reason === "" ? entry : reason;
}

/** The first `count` code points: a short label never splits a surrogate pair into lone halves. */
function leadingCodePoints(value: string, count: number): string {
  let end = 0;
  for (let seen = 0; seen < count && end < value.length; seen += 1) {
    end += (value.codePointAt(end) as number) > 0xffff ? 2 : 1;
  }
  return value.slice(0, end);
}

/**
 * A token page as one static document.
 *
 * A view model rather than a TokenPage, because the caller may know fewer facts than the page type
 * requires - the CLI has no identity or authenticity, and a renderer that demanded them would force
 * the caller to invent them. Missing facts arrive as a list, not as defaults.
 *
 * No script tags: a static document cannot phone home, and a report about a token should not.
 */
export function renderHtmlPage(view: PageHtmlView): string {
  if (view.svg !== null && !isStaticChartSvg(view.svg)) throw new Error("invalid chart SVG");
  assertVenueNumbers(view);
  const authenticity = view.authenticity;
  const cautionFacts = authenticity === undefined || (!authenticity.verified && authenticity.warnings.length === 0)
    ? [{ label: "authenticity", value: "cautions unavailable" }]
    : [
      { label: "authenticity", value: authenticity.verified ? "verified (supplied)" : "not verified (supplied)" },
      ...authenticity.warnings.map(value => ({ label: "authenticity caution", value })),
    ];
  const rows = [...view.facts, ...cautionFacts].map((fact) => "    <tr><th>" + escapeHtml(fact.label) + "</th><td>" + escapeHtml(fact.value) + "</td></tr>");
  const riskItems = view.risks.map((risk) =>
    '      <li class="risk ' + escapeHtml(risk.severity) + '"><strong>' + escapeHtml(risk.severity) + "</strong> " + escapeHtml(risk.id) + ": " + escapeHtml(risk.sentence) + "</li>",
  );
  const missing = view.missing.map((item) => "      <li>" + escapeHtml(item) + "</li>");
  // Trades that could not be charted are not "no trades": a stated reason replaces that sentence.
  const chartReason = view.svg === null ? chartMissingReason(view.missing) : null;
  const chart = view.svg !== null
    ? "  <section>" + NL + "    <h2>Chart</h2>" + NL + '    <div class="chart">' + view.svg + "</div>" + NL + "  </section>"
    : '  <section><h2>Chart</h2><p class="muted">' +
      (chartReason === null ? "No trades for this mint in this store." : "Not shown: " + escapeHtml(chartReason)) +
      "</p></section>";
  // Only the panel adds links. The style block is fixed by the server's hash of it, so the dark colour
  // scheme is what gives them a colour that can be read on this background.
  const tradePanel = tradePanelSection(view);

  return [
    "<!doctype html>",
    '<html lang="en">',
    "  <head>",
    '    <meta charset="utf-8">',
    '    <meta name="viewport" content="width=device-width, initial-scale=1">',
    ...(tradePanel.length === 0 ? [] : ['    <meta name="color-scheme" content="dark">']),
    "    <title>" + escapeHtml(leadingCodePoints(view.mint, 8)) + " - Bark</title>",
    "    <style>",
    "      body { background: #12100e; color: #efe6d8; font: 15px/1.5 ui-sans-serif, system-ui; margin: 2rem auto; max-width: 960px; padding: 0 1rem; }",
    "      h1 { font-weight: 600; letter-spacing: -0.01em; }",
    "      h2 { font-size: 0.85rem; text-transform: uppercase; letter-spacing: 0.12em; color: #c9a86a; margin-top: 2rem; }",
    "      table { border-collapse: collapse; width: 100%; }",
    "      th { text-align: left; font-weight: 500; color: #a89b86; padding-right: 1.5rem; }",
    "      td { color: #efe6d8; }",
    "      .muted { color: #8c8273; }",
    "      .risk.high strong { color: #e08a7a; }",
    "      .risk.medium strong { color: #d8b56a; }",
    "      .risk.low strong { color: #8fb89a; }",
    "      footer { margin-top: 3rem; color: #8c8273; font-size: 0.85rem; }",
    "    </style>",
    "  </head>",
    "  <body>",
    "  <header>",
    "    <h1>Token " + escapeHtml(view.mint) + "</h1>",
    '    <p class="muted">store ' + escapeHtml(view.store) + "</p>",
    "  </header>",
    "  <section>",
    "    <h2>Facts</h2>",
    "    <table>",
    ...rows,
    "    </table>",
    "  </section>",
  ]
    .concat(tradePanel)
    .concat(venuesSection(view))
    .concat(riskItems.length > 0 ? ['  <section>', "    <h2>Risks (supplied, not fetched)</h2>", "    <ul>", ...riskItems, "    </ul>", "  </section>"] : [])
    .concat([
      "  <section>",
      "    <h2>Not shown</h2>",
      "    <ul>",
      ...missing,
      "    </ul>",
      "  </section>",
      chart,
      "  <footer>Generated " + escapeHtml(view.generatedAt) + ". Facts marked not shown were not supplied and were not guessed.</footer>",
      "  </body>",
      "</html>",
      "",
    ])
    .join(NL);
}
