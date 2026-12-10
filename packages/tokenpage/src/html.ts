import type { RiskFactor } from "./page.js";
import { isStaticChartSvg } from "@bark/chart";

const NL = String.fromCharCode(10);

/** Everything user-supplied passes through here; a token symbol is not trusted markup. */
export function escapeHtml(value: string): string {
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
  liquidityUsd: number;
  volume24hUsd: number;
}

export interface PageHtmlView {
  mint: string;
  /** Where the token trades, when the caller supplied a venue snapshot. */
  venues?: VenueRow[];
  /** The price spread the venues disagree by, printed rather than averaged. */
  spread?: { low: number; high: number; lowVenue: string; highVenue: string; ratio: number } | null;
  /** When the venue snapshot was taken; a page that prints prices must print their age. */
  venuesCapturedAt?: string;
  /** Rendered label/value pairs, in the order a reader should meet them. */
  facts: Array<{ label: string; value: string }>;
  risks: RiskFactor[];
  /** Supplied caller verdict and cautions, never inferred by the renderer. */
  authenticity?: { verified: boolean; warnings: string[] };
  missing: string[];
  /** Static output of @bark/chart (or an empty SVG placeholder); not arbitrary markup. */
  svg: string | null;
  store: string;
  generatedAt: string;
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
  const venueRows = (view.venues ?? []).map((venue) =>
    "    <tr><th>" + escapeHtml(venue.venue) + "</th><td>" + escapeHtml(String(venue.pairs)) + " pair(s), " +
    Math.round(venue.liquidityUsd).toLocaleString("en-US") + " USD liquidity, " +
    Math.round(venue.volume24hUsd).toLocaleString("en-US") + " USD 24h</td></tr>",
  );
  const spreadLine = view.spread === null || view.spread === undefined
    ? '    <p class="muted">No spread measured: fewer than two venues quoted a price.</p>'
    : "    <p>Spread " + ((view.spread.ratio - 1) * 100).toFixed(2) + "% between " +
      escapeHtml(view.spread.lowVenue) + " (low " + escapeHtml(String(view.spread.low)) + ") and " +
      escapeHtml(view.spread.highVenue) + " (high " + escapeHtml(String(view.spread.high)) + "). Reported, not averaged.</p>";
  const chart = view.svg !== null
    ? "  <section>" + NL + "    <h2>Chart</h2>" + NL + '    <div class="chart">' + view.svg + "</div>" + NL + "  </section>"
    : '  <section><h2>Chart</h2><p class="muted">No trades for this mint in this store.</p></section>';

  return [
    "<!doctype html>",
    '<html lang="en">',
    "  <head>",
    '    <meta charset="utf-8">',
    '    <meta name="viewport" content="width=device-width, initial-scale=1">',
    "    <title>" + escapeHtml(view.mint.slice(0, 8)) + " - Bark</title>",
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
    .concat(venueRows.length > 0 ? ["  <section>", "    <h2>Venues</h2>", "    <table>", ...venueRows, "    </table>", spreadLine, ...(view.venuesCapturedAt !== undefined ? ['    <p class="muted">Snapshot captured ' + escapeHtml(view.venuesCapturedAt) + ".</p>"] : []), "  </section>"] : [])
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
