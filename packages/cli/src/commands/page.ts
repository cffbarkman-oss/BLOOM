import { FileEventStore } from "@bark/runner";
import { parseDexScreenerPairs, summariseDexVenues } from "@bark/venues";
import { chartQuote, parseHolderConfig, parseRiskConfig, renderCandleSummary, renderPageFacts, summariseCandles, summarisePage, type LaunchFacts } from "../chart-page.js";
import { renderPageHtml } from "../page-html.js";
import { buildCandles, renderCandlesSvg } from "@bark/chart";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { type Args, fail, serializeJson } from "./shared.js";
import { assertPlainIntegerTokens, parseExactAmount } from "../exact-amount.js";

// Read explicitly supplied file arguments before any document is written.
function pageFile(argv: readonly string[], flag: string): string {
  const index = argv.indexOf(flag);
  if (index < 0) return "";
  const value = argv[index + 1];
  if (value === undefined || value.trim().length === 0 || value.startsWith("--")) {
    fail("page: " + flag + " requires a file", 2);
  }
  return value;
}

async function runPage(mint: string, storePath: string, outPath: string, json: boolean, argv: readonly string[]): Promise<void> {
  if (!existsSync(storePath)) fail("page: no such store: " + storePath, 2);
  const store = new FileEventStore(storePath);
  const trades = store.tradesFor(mint);
  let candles: ReturnType<typeof buildCandles>;
  try {
    chartQuote(trades);
    candles = buildCandles(trades, "1m");
  } catch (error) {
    fail("page: " + (error instanceof Error ? error.message : "invalid chart history"), 2);
  }
  let launch: LaunchFacts | null = null;
  const launchPath = pageFile(argv, "--launch");
  if (launchPath.length > 0) {
    if (!existsSync(launchPath)) fail("page: no such launch config: " + launchPath, 2);
    try {
      const text = readFileSync(launchPath, "utf8");
      const payload: unknown = JSON.parse(text);
      if (typeof payload !== "object" || payload === null || Array.isArray(payload)) {
        throw new TypeError("launch config must be an object");
      }
      const raw = payload as Record<string, unknown>;
      assertPlainIntegerTokens(text, raw, ["targetLamports", "raisedLamports", "reservedReleasedBps"]);
      // Lamports are already base units; do not apply another decimal scale.
      const target = parseExactAmount(raw.targetLamports, 0, "targetLamports");
      if (target <= 0n) throw new RangeError("targetLamports must be positive");
      const raised = raw.raisedLamports === undefined ? null : parseExactAmount(raw.raisedLamports, 0, "raisedLamports");
      launch = { targetLamports: target, raisedLamports: raised };
      if (raw.reservedReleasedBps !== undefined) {
        const bps = raw.reservedReleasedBps;
        if (typeof bps !== "number" || !Number.isInteger(bps) || bps < 0 || bps > 10_000) {
          throw new RangeError("reservedReleasedBps must be an integer within 0..10000 bps");
        }
        launch.reservedReleasedBps = bps;
      }
    } catch (error) {
      fail("page: could not read launch config: " + (error instanceof Error ? error.message : String(error)), 2);
    }
  }
  let risks = null;
  const risksPath = pageFile(argv, "--risks");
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
  const holdersPath = pageFile(argv, "--holders");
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
  // the venue snapshot is optional: without it the page is the same document it was before
  const venuePath = pageFile(argv, "--venues-file");
  let venueView: { venues: import("@bark/venues").DexVenueSummary[]; spread: import("@bark/venues").DexSpread | null } | null = null;
  let rejectedVenuePairs: number | undefined;
  if (venuePath.length > 0) {
    try {
      const parsed = parseDexScreenerPairs(JSON.parse(readFileSync(venuePath, "utf8")), mint);
      rejectedVenuePairs = parsed.skipped;
      const summary = summariseDexVenues(parsed.pairs);
      venueView = { venues: summary.venues, spread: summary.spread };
    } catch (error) {
      fail("page: could not read venues: " + (error instanceof Error ? error.message : String(error)), 2);
    }
  }
  const htmlPath = pageFile(argv, "--html");
  const progress: string[] = [];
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
    progress.push("wrote " + htmlPath + " (" + html.length + " bytes)" + String.fromCharCode(10));
  }
  if (outPath.length > 0 && candles.length > 0) {
    writeFileSync(outPath, renderCandlesSvg(candles));
    progress.push("wrote " + outPath + " (" + candles.length + " candle(s))" + String.fromCharCode(10));
  }
  // Do not emit a success result before validation and all requested writes finish.
  if (json) {
    process.stdout.write(serializeJson({ mint, ...facts, chart: summary, rejectedVenuePairs }));
  } else {
    process.stdout.write(renderPageFacts(facts, mint, storePath) + String.fromCharCode(10) + String.fromCharCode(10));
    if (candles.length > 0) process.stdout.write(renderCandleSummary(summary, mint, storePath) + String.fromCharCode(10));
    if (rejectedVenuePairs !== undefined) {
      process.stderr.write("rejected venue pairs: " + rejectedVenuePairs + String.fromCharCode(10));
    }
  }
  for (const message of progress) (json ? process.stderr : process.stdout).write(message);
}

async function commandPage(args: Args, argv: readonly string[] = process.argv): Promise<void> {
    await runPage(args.target, pageFile(argv, "--store") || ".bark-data/events.jsonl", pageFile(argv, "--out"), args.json, argv);
    return;
  }

export { commandPage };
