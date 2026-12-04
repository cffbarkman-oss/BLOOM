import { FileEventStore } from "@bark/runner";
import { parseDexScreenerPairs, summariseDexVenues } from "@bark/venues";
import { parseHolderConfig, parseRiskConfig, renderCandleSummary, renderPageFacts, summariseCandles, summarisePage, type LaunchFacts } from "../chart-page.js";
import { renderPageHtml } from "../page-html.js";
import { buildCandles, renderCandlesSvg } from "@bark/chart";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { type Args, fail } from "./shared.js";

async function runPage(mint: string, storePath: string, outPath: string, json: boolean): Promise<void> {
  if (!existsSync(storePath)) fail("page: no such store: " + storePath, 2);
  const store = new FileEventStore(storePath);
  const trades = store.tradesFor(mint);
  const candles = buildCandles(trades, "1m");
  let launch: LaunchFacts | null = null;
  const launchPath = process.argv.includes("--launch") ? (process.argv[process.argv.indexOf("--launch") + 1] ?? "") : "";
  if (launchPath.length > 0) {
    if (!existsSync(launchPath)) fail("page: no such launch config: " + launchPath, 2);
    try {
      const raw = JSON.parse(readFileSync(launchPath, "utf8")) as { targetLamports?: string; raisedLamports?: string; reservedReleasedBps?: number };
      const target = BigInt(raw.targetLamports ?? "0");
      const raised = BigInt(raw.raisedLamports ?? "0");
      if (target <= 0n) fail("page: launch config needs a positive targetLamports", 2);
      launch = { targetLamports: target, raisedLamports: raised, reservedReleasedBps: raw.reservedReleasedBps ?? 0 };
    } catch (error) {
      fail("page: could not read launch config: " + (error instanceof Error ? error.message : String(error)), 2);
    }
  }
  let risks = null;
  const risksPath = process.argv.includes("--risks") ? (process.argv[process.argv.indexOf("--risks") + 1] ?? "") : "";
  if (risksPath.length > 0) {
    if (!existsSync(risksPath)) fail("page: no such risks file: " + risksPath, 2);
    try {
      const parsedRisks = parseRiskConfig(JSON.parse(readFileSync(risksPath, "utf8")));
      if (parsedRisks.problems.length > 0) {
        for (const problem of parsedRisks.problems) process.stderr.write("  " + problem + String.fromCharCode(10));
        fail("page: the risks file has " + parsedRisks.problems.length + " problem(s)", 2);
      }
      risks = parsedRisks.risks;
    } catch (error) {
      fail("page: could not read risks: " + (error instanceof Error ? error.message : String(error)), 2);
    }
  }
  let holders = null;
  const holdersPath = process.argv.includes("--holders") ? (process.argv[process.argv.indexOf("--holders") + 1] ?? "") : "";
  if (holdersPath.length > 0) {
    if (!existsSync(holdersPath)) fail("page: no such holders file: " + holdersPath, 2);
    try {
      const parsedHolders = parseHolderConfig(JSON.parse(readFileSync(holdersPath, "utf8")));
      if (parsedHolders.problems.length > 0) {
        for (const problem of parsedHolders.problems) process.stderr.write("  " + problem + String.fromCharCode(10));
        fail("page: the holders file has " + parsedHolders.problems.length + " problem(s)", 2);
      }
      holders = parsedHolders.config;
    } catch (error) {
      fail("page: could not read holders: " + (error instanceof Error ? error.message : String(error)), 2);
    }
  }
  const facts = summarisePage(trades, candles, launch, risks, holders);
  const summary = summariseCandles(candles);
  if (json) {
    process.stdout.write(JSON.stringify({ mint, ...facts, chart: summary }, null, 2) + String.fromCharCode(10));
  } else {
    process.stdout.write(renderPageFacts(facts, mint, storePath) + String.fromCharCode(10) + String.fromCharCode(10));
    if (candles.length > 0) process.stdout.write(renderCandleSummary(summary, mint, storePath) + String.fromCharCode(10));
  }
  // the venue snapshot is optional: without it the page is the same document it was before
  const venuesAt = process.argv.indexOf("--venues-file");
  let venueView: { venues: import("@bark/venues").DexVenueSummary[]; spread: import("@bark/venues").DexSpread | null } | null = null;
  if (venuesAt >= 0) {
    const venuePath = process.argv[venuesAt + 1] ?? "";
    try {
      const parsed = parseDexScreenerPairs(JSON.parse(readFileSync(venuePath, "utf8")), mint);
      const summary = summariseDexVenues(parsed.pairs);
      venueView = { venues: summary.venues, spread: summary.spread };
    } catch (error) {
      fail("page: could not read venues: " + (error instanceof Error ? error.message : String(error)), 2);
    }
  }
  const htmlAt = process.argv.indexOf("--html");
  const htmlPath = htmlAt >= 0 ? (process.argv[htmlAt + 1] ?? "") : "";
  if (htmlPath.length > 0) {
    const html = renderPageHtml({
      facts,
      candles: summary,
      svg: candles.length > 0 ? renderCandlesSvg(candles) : null,
      mint,
      store: storePath,
      venues: venueView === null ? undefined : venueView.venues,
      spread: venueView === null ? undefined : venueView.spread,
      generatedAt: new Date().toISOString(),
    });
    writeFileSync(htmlPath, html);
    process.stdout.write("wrote " + htmlPath + " (" + html.length + " bytes)" + String.fromCharCode(10));
  }
  if (outPath.length > 0 && candles.length > 0) {
    writeFileSync(outPath, renderCandlesSvg(candles));
    process.stdout.write("wrote " + outPath + " (" + candles.length + " candle(s))" + String.fromCharCode(10));
  }
}

async function commandPage(args: Args): Promise<void> {
    const valueOf = (flag: string): string => {
      const index = process.argv.indexOf(flag);
      return index >= 0 ? (process.argv[index + 1] ?? "") : "";
    };
    await runPage(args.target, valueOf("--store").length > 0 ? valueOf("--store") : ".bark-data/events.jsonl", valueOf("--out"), args.json);
    return;
  }

export { commandPage };
