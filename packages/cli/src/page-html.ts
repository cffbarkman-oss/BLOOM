import type { RiskFactor } from "@bark/tokenpage";
import type { CandleSummary, PageFacts } from "./chart-page.js";

const NL = String.fromCharCode(10);

/** Everything user-supplied passes through here; a token symbol is not trusted markup. */
export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export interface PageHtmlInput {
  facts: PageFacts;
  candles: CandleSummary;
  svg: string | null;
  mint: string;
  store: string;
  generatedAt: string;
}

/**
 * The token page as one file.
 *
 * The terminal output is for reading; this is for keeping. It carries the same three-part structure -
 * what is known, what is missing, then the chart - because a page that puts the drawing first teaches
 * a reader to trust the drawing.
 *
 * No script tags: a static document cannot phone home, and a report about a token should not.
 */
export function renderPageHtml(input: PageHtmlInput): string {
  const facts = input.facts;
  const rows: string[] = [];
  rows.push("    <tr><th>trades</th><td>" + facts.trades + "</td></tr>");
  if (facts.spanSeconds !== null) rows.push("    <tr><th>window</th><td>" + facts.spanSeconds + "s between first and last trade</td></tr>");
  if (facts.lastPrice !== null) rows.push("    <tr><th>last price</th><td>" + facts.lastPrice.toPrecision(6) + "</td></tr>");
  rows.push("    <tr><th>phase</th><td>" + (facts.phase ?? "not configured") + "</td></tr>");
  if (facts.concentration !== null) {
    rows.push("    <tr><th>holders</th><td>top 10 hold " + (facts.concentration.top10Share * 100).toFixed(1) + "% of supply, HHI " + facts.concentration.hhi.toFixed(3) + "</td></tr>");
  }

  const riskItems = (facts.risks ?? []).map((risk: RiskFactor) =>
    '      <li class="risk ' + escapeHtml(risk.severity) + '"><strong>' + escapeHtml(risk.severity) + "</strong> " + escapeHtml(risk.id) + ": " + escapeHtml(risk.sentence) + "</li>",
  );
  const missing = facts.missing.map((item) => "      <li>" + escapeHtml(item) + "</li>");

  const chart = input.svg !== null
    ? "  <section>" + NL + "    <h2>Chart</h2>" + NL + '    <div class="chart">' + input.svg + "</div>" + NL + "  </section>"
    : '  <section><h2>Chart</h2><p class="muted">No trades for this mint in this store.</p></section>';

  return [
    "<!doctype html>",
    '<html lang="en">',
    "  <head>",
    '    <meta charset="utf-8">',
    '    <meta name="viewport" content="width=device-width, initial-scale=1">',
    "    <title>" + escapeHtml(input.mint.slice(0, 8)) + " - Bark</title>",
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
    "    <h1>Token " + escapeHtml(input.mint) + "</h1>",
    '    <p class="muted">store ' + escapeHtml(input.store) + "</p>",
    "  </header>",
    "  <section>",
    "    <h2>Facts</h2>",
    "    <table>",
    ...rows,
    "    </table>",
    "  </section>",
  ]
    .concat(riskItems.length > 0 ? ['  <section>', "    <h2>Risks (supplied, not fetched)</h2>", "    <ul>", ...riskItems, "    </ul>", "  </section>"] : [])
    .concat([
      "  <section>",
      "    <h2>Not shown</h2>",
      "    <ul>",
      ...missing,
      "    </ul>",
      "  </section>",
      chart,
      "  <footer>Generated " + escapeHtml(input.generatedAt) + ". Facts marked not shown were not supplied and were not guessed.</footer>",
      "  </body>",
      "</html>",
      "",
    ])
    .join(NL);
}
