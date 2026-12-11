import { escapeHtml, renderHtmlPage, type PageHtmlView } from "@bark/tokenpage";
import type { CandleSummary, PageFacts } from "./chart-page.js";

export { escapeHtml };

export interface PageHtmlInput {
  venues?: import("@bark/tokenpage").VenueRow[];
  spread?: { low: number; high: number; lowVenue: string; highVenue: string; ratio: number } | null;
  facts: PageFacts;
  candles: CandleSummary;
  svg: string | null;
  mint: string;
  store: string;
  generatedAt: string;
}

/**
 * Adapt the CLI's facts into the shared view model.
 *
 * The renderer moved to @bark/tokenpage so a server route can use it too; this adapter exists so the
 * command keeps its own input shape and its golden document does not change by a byte.
 */
export function renderPageHtml(input: PageHtmlInput): string {
  const facts = input.facts;
  const rows: PageHtmlView["facts"] = [{ label: "trades", value: String(facts.trades) }];
  if (facts.spanSeconds !== null) rows.push({ label: "window", value: facts.spanSeconds + "s between first and last trade" });
  if (facts.lastPrice !== null) rows.push({ label: "last price", value: facts.lastPrice.toPrecision(6) });
  rows.push({ label: "phase", value: facts.phase ?? "not configured" });
  if (facts.concentration !== null) {
    rows.push({ label: "holders", value: "top 10 hold " + (facts.concentration.top10Share * 100).toFixed(1) + "% of supply, HHI " + facts.concentration.hhi.toFixed(3) });
  }
  return renderHtmlPage({
    mint: input.mint,
    venues: input.venues,
    spread: input.spread,
    facts: rows,
    risks: facts.risks ?? [],
    missing: facts.missing,
    svg: input.svg,
    store: input.store,
    generatedAt: input.generatedAt,
  });
}
