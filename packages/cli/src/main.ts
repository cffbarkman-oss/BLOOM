#!/usr/bin/env node
import { SolanaRpc, decodeAccountData, decodeTokenAccount } from "@bark/solana";
import { FileEventStore } from "@bark/runner";
import { decodePool } from "@bark/pumpswap";
import { BackpackVenue, GoPlusVenue, JupiterSwapV2Venue, JupiterSwapVenue, parseBackpackAssets, resolveToken, resolveWithOverrides, securityFactors } from "@bark/venues";
import { parseDexScreenerPairs, summariseDexVenues } from "@bark/venues";
import { baseSymbolOf, looksLikeMint, renderVenueSpread } from "./venues-cmd.js";
import { aggregateSentiment, fetchFullHolders, parseSentimentPosts } from "@bark/market-intel";
import { renderPool } from "./pool.js";
import { renderOrder, renderRisk } from "./providers.js";
import { parseBelieveCoinRecord, renderBelievePage } from "@bark/tokenpage";
import { LiquidityWatch, deepestLiquidityUsd, withLockedLiquidityState } from "@bark/alerts";
import { portfolio, renderPnlCard, walletLeaderboard, type Fill } from "@bark/pnl";
import {
  decodeBondingCurve,
  deriveBondingCurveAddress,
  matchesDiscriminator,
  DISCRIMINATORS,
  parsePumpTransaction,
  reconcileTrade,
  PumpLaunchWatcher,
  type BondingCurveAccount,
} from "@bark/pumpfun";
import { analyseConcentration, buildHolderSnapshot } from "@bark/market-intel";
import { renderCurve, renderTransaction } from "./render.js";
import { parseHolderConfig, parseRiskConfig, parseSnapshotAmount, renderCandleSummary, renderPageFacts, summariseCandles, summarisePage, type LaunchFacts } from "./chart-page.js";
import { renderResolution, exitCodeFor } from "./resolve-cmd.js";
import { renderPageHtml } from "./page-html.js";
import { describeSource, readAssetCache, writeAssetCache } from "./asset-cache.js";
import { buildCandles, renderCandlesSvg } from "@bark/chart";
import { renderHolders } from "./holders.js";
import { holderShares } from "./holders-data.js";
import { appendFileSync, existsSync, mkdtempSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { decodeMoonshotCurve, spreadAlert, decodeRaydiumLaunchPool, graduationSignal, graduationState, launchProgress, moonshotSold, readSolUsdcChainQuotes, summarizeQuotes } from "@bark/venues";
import { findOriginPrograms, labelPrograms } from "@bark/market-intel";
import { renderDemoPage } from "@bark/tokenpage";
import { basisSeriesLine, chainBasis, metricMismatch, parsePair, renderBasis, renderChainBasis, renderSeriesSummary, summarizeBasis, parseSeries, detectGaps, renderSeriesReport, type BasisSample } from "./basis.js";
import { auditDataset, joinDataset, labellingCost, parseLabels, labellingProgress, readStoredMints, renderAudit, renderCost, renderJoin, renderProgress } from "@bark/eval";
import { createEngine, countingChannel, proposeRules, renderDryRun, renderProposals, summarizeDryRun, telegramRequest, discordRequest, webhookRequest, sentimentAlert, sentimentDelivery, isSolanaAddress, type AlertEvent, type AlertRule } from "@bark/alerts";
import { compareEvents, type EventOrderKey } from "@bark/stream";
import { summarize, detectGaps as seriesGaps, sampleFor } from "@bark/series";
import { readSeriesFlags, runNotes } from "./series-cli.js";
import { appendFileSync as appendLabel } from "node:fs";
import { fetchHealth, lagMetricMismatch, parseLagSeries, renderLagReport } from "./lag.js";

const USAGE = [
  "bark-recon - inspect pump.fun activity on Solana",
  "",
  "Usage:",
  "  bark-recon capture <signature> [--rpc <url>] [--json]",
  "  bark-recon curve <mint-or-curve-address> [--rpc <url>] [--account <file>] [--json]",
  "  bark-recon holders <mint> [--rpc <url>] [--full] [--fixture <file>] [--json]",
  "  bark-recon prices SOL/USDC   four on-chain venue prices with the spread",
  "  bark-recon launchlab <pool> [--fixture <file>] [--json]   graduation progress",
  "  bark-recon moonshot <curve> [--fixture <file>] [--json]   curve supply and sold share",
  "  bark-recon origin <address> [--pages 3] [--json]   oldest reachable programs",
  "  bark-recon demo [--mint <mint>] [--wallet <address>] [--server URL] [--out file]   thin demo page",
  "  bark-recon pool <pool-address> [--rpc <url>] [--json]",
  "  bark-recon quote <inputMint> <outputMint> <amount> [--taker <pubkey>] [--json]",
  "  bark-recon risk <mint> [--json]",
  "  bark-recon watch [--seconds 30] [--json]",
  "  bark-recon basis <pair> [--chain] [--watch 60] [--out <path>]  e.g. SOL/USDC",
  "  bark-recon basis --summary <file.jsonl>        summarise a recorded series",
  "  bark-recon lag [--server http://127.0.0.1:8080] [--watch 60] [--out lag.jsonl]",
  "  bark-recon lag --summary <file.jsonl>",
  "  bark-recon label add <mint> --verdict rug|survivor|unclear --notes <text> [--file labels.jsonl]",
  "  bark-recon label status [--file labels.jsonl] [--target 200]",
  "  bark-recon label export --store events.jsonl --labels labels.jsonl [--out dataset.jsonl]",
  "  bark-recon label audit --dataset dataset.jsonl",
  "  bark-recon label cost [--file labels.jsonl] [--target 200]",
  "  bark-recon alerts --rules rules.json --store events.jsonl [--json]   dry run, no delivery",
  "  bark-recon alerts from <mint> [--rpc URL | --holders h.json] [--labels l.json] [--out rules.json]",
  "  bark-recon page <mint> [--store events.jsonl] [--launch l.json] [--risks r.json] [--holders h.json] [--venues-file pairs.json] [--out chart.svg] [--html page.html]",
  "  bark-recon believe <record.json> [--out page.html] [--json]   coin page from an observed record",
  "  bark-recon liqalert <mint> [--state f] [--fixture pairs.json] [--min-drop-bps 3000] [--json]",
  "  bark-recon leaderboard <fills.jsonl> [--top 10] [--json]   wallets ranked by realized PnL",
  "  bark-recon sentiment <posts.jsonl> [--min-followers 0] [--since 0] [--json]",
  "  bark-recon pnlcard <fills.jsonl> --wallet <w> [--out card.svg]   PnL card from fills",
  "  bark-recon resolve <symbol> [--chain <name>] [--assets <file>] [--cache <file>] [--max-age 3600]",
  "",
  "Environment:",
  "  SOLANA_RPC_URL   endpoint to use when --rpc is omitted",
  "",
  "Exit codes: 0 ok, 1 request failed, 2 usage error",
].join(String.fromCharCode(10));

interface Args {
  command: string;
  target: string;
  extra: string[];
  rpcUrl: string;
  json: boolean;
  seconds: number;
  taker: string;
  watchSeconds: number;
  outPath: string;
}

function parseArgs(argv: string[]): Args {
  const positional: string[] = [];
  let rpcUrl = process.env.SOLANA_RPC_URL ?? "";
  let json = false;
  let seconds = 30;
  let taker = "11111111111111111111111111111111";
  let watchSeconds = 0;
  let outPath = "";

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i] as string;
    if (arg === "--json") {
      json = true;
      continue;
    }
    if (arg === "--rpc") {
      rpcUrl = argv[i + 1] ?? "";
      i += 1;
      continue;
    }
    if (arg === "--seconds") {
      seconds = Number(argv[i + 1] ?? "30");
      i += 1;
      continue;
    }
    if (arg === "--watch") {
      watchSeconds = Number(argv[i + 1] ?? "60");
      i += 1;
      continue;
    }
    if (arg === "--out") {
      outPath = argv[i + 1] ?? "";
      i += 1;
      continue;
    }
    if (arg === "--taker") {
      taker = argv[i + 1] ?? taker;
      i += 1;
      continue;
    }
    if (arg === "--help" || arg === "-h") {
      positional.push("help");
      continue;
    }
    positional.push(arg);
  }

  return {
    command: positional[0] ?? "help",
    target: positional[1] ?? "",
    extra: positional.slice(2),
    rpcUrl,
    json,
    seconds: Number.isFinite(seconds) && seconds > 0 ? seconds : 30,
    taker,
    watchSeconds: Number.isFinite(watchSeconds) && watchSeconds > 0 ? watchSeconds : 0,
    outPath,
  };
}

function fail(message: string, code: number): never {
  process.stderr.write(message + String.fromCharCode(10));
  process.exit(code);
}

/** Preserve exact base-unit amounts as decimal strings in JSON output. */
function bigintReplacer(_key: string, value: unknown): unknown {
  return typeof value === "bigint" ? value.toString() : value;
}

const USDC_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const SOL_MINT = "So11111111111111111111111111111111111111112";

async function runPropose(mint: string, holdersPath: string, labelsPath: string, outPath: string, json: boolean, rpcUrl: string): Promise<void> {
  let holders: Array<{ address: string; shareBps: number }> = [];
  if (rpcUrl.length > 0) {
    const rpc = new SolanaRpc({ endpoint: rpcUrl, maxRetries: 2, requestsPerSecond: 4 });
    try {
      holders = await holderShares(rpc, mint);
    } catch (error) {
      fail("could not read holders for " + mint + ": " + (error instanceof Error ? error.message : String(error)), 1);
    }
  } else if (holdersPath.length > 0 && existsSync(holdersPath))
    holders = JSON.parse(readFileSync(holdersPath, "utf8")) as Array<{ address: string; shareBps: number }>;
  const labels = labelsPath.length > 0 && existsSync(labelsPath)
    ? (JSON.parse(readFileSync(labelsPath, "utf8")) as Array<{ address: string; kind: string; source?: string }>).map((entry) => ({ address: entry.address, kind: entry.kind, source: entry.source ?? labelsPath }))
    : [];
  const set = proposeRules({ mint, holders, labels });
  if (json) {
    process.stdout.write(JSON.stringify({ proposals: set.proposals, skipped: set.skipped }, null, 2) + String.fromCharCode(10));
  } else {
    process.stdout.write(renderProposals(set, mint) + String.fromCharCode(10));
  }
  if (outPath.length > 0) {
    writeFileSync(outPath, JSON.stringify(set.proposals.map((proposal) => proposal.rule), null, 1) + String.fromCharCode(10));
    process.stdout.write("wrote " + outPath + " (" + set.proposals.length + " rule(s))" + String.fromCharCode(10));
  }
}

async function runResolve(symbol: string, chain: string, assetsPath: string, json: boolean, cachePath: string, maxAgeSeconds: number): Promise<void> {
  let assets;
  let source = "fixture file";
  try {
    if (assetsPath.length > 0) {
      assets = parseBackpackAssets(JSON.parse(readFileSync(assetsPath, "utf8"))).assets;
    } else {
      const cached = cachePath.length > 0 ? readAssetCache(cachePath, maxAgeSeconds) : { status: "missing" as const };
      if (cached.status === "fresh") {
        assets = parseBackpackAssets(cached.assets).assets;
        source = describeSource(cached, false);
      } else {
        assets = (await new BackpackVenue().assets()).assets;
        source = cachePath.length > 0 ? describeSource(cached, true) : "live (no cache requested)";
        if (cachePath.length > 0) writeAssetCache(cachePath, JSON.parse(JSON.stringify(assets)));
      }
    }
  } catch (error) {
    fail("resolve: could not load assets: " + (error instanceof Error ? error.message : String(error)), 1);
  }
  const resolution = chain.length > 0 ? resolveToken(assets, symbol, chain) : resolveWithOverrides(assets, symbol);
  const view = {
    symbol: symbol.toUpperCase(),
    mode: (chain.length > 0 ? "exact-chain" : "policy") as "exact-chain" | "policy",
    resolution,
    capturedAt: new Date().toISOString(),
    source,
  };
  if (json) {
    process.stdout.write(JSON.stringify(view, null, 2) + String.fromCharCode(10));
  } else {
    process.stdout.write(renderResolution(view) + String.fromCharCode(10));
  }
  process.exitCode = exitCodeFor(resolution);
}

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

async function runAlerts(rulesPath: string, storePath: string, json: boolean, preview: { kind: string; chat: string; webhook: string }): Promise<void> {
  if (!existsSync(rulesPath)) fail("alerts: no such rules file: " + rulesPath, 2);
  if (!existsSync(storePath)) fail("alerts: no such store: " + storePath, 2);
  let rules: AlertRule[];
  try {
    const parsed: unknown = JSON.parse(readFileSync(rulesPath, "utf8"));
    if (!Array.isArray(parsed)) fail("alerts: the rules file must be an array", 2);
    rules = parsed.map((entry: unknown, index) => {
      const prefix = "alerts: rule " + (index + 1) + ": ";
      if (typeof entry !== "object" || entry === null || Array.isArray(entry)) fail(prefix + "expected an object", 2);
      const { id, source, minQuote, firstTouchOnly, throttleSeconds } = entry as Record<string, unknown>;
      if (typeof id !== "string" || id.trim().length === 0) fail(prefix + "id must be a nonempty string", 2);
      if (typeof source !== "object" || source === null || Array.isArray(source)) fail(prefix + "source must be an object", 2);
      const { kind, mint, address } = source as Record<string, unknown>;
      if (kind !== "token" && kind !== "wallet") fail(prefix + "source.kind must be token or wallet (trending is not implemented)", 2);
      const target = kind === "token" ? mint : address;
      if (typeof target !== "string" || target.length < 32 || target.length > 44 || !isSolanaAddress(target)) {
        fail(prefix + "source." + (kind === "token" ? "mint" : "address") + " must be a valid Solana address", 2);
      }
      if (minQuote !== undefined && (typeof minQuote !== "string" || !/^[0-9]+$/.test(minQuote))) {
        fail(prefix + "minQuote must be a nonnegative decimal integer string", 2);
      }
      if (firstTouchOnly !== undefined && typeof firstTouchOnly !== "boolean") fail(prefix + "firstTouchOnly must be a boolean", 2);
      if (throttleSeconds !== undefined && (typeof throttleSeconds !== "number" || !Number.isFinite(throttleSeconds) || throttleSeconds < 0)) {
        fail(prefix + "throttleSeconds must be a finite nonnegative number", 2);
      }
      return {
        id,
        source: kind === "token" ? { kind: "token", mint: target } : { kind: "wallet", address: target },
        ...(minQuote !== undefined ? { minQuote: BigInt(minQuote) } : {}),
        ...(firstTouchOnly !== undefined ? { firstTouchOnly } : {}),
        ...(throttleSeconds !== undefined ? { throttleSeconds } : {}),
        channels: ["app" as const],
      };
    });
  } catch (error) {
    if (error instanceof Error && error.message.startsWith("alerts:")) throw error;
    fail("alerts: could not read rules: " + (error instanceof Error ? error.message : String(error)), 2);
  }

  const channel = countingChannel();
  const engine = createEngine({ rules, channels: [channel] });
  const outcomes = [];
  const trades: Array<{ event: AlertEvent; order: EventOrderKey }> = [];
  let malformed = 0;
  let skippedNonTrade = 0;
  for (const line of readFileSync(storePath, "utf8").split(String.fromCharCode(10))) {
    const trimmed = line.trim();
    if (trimmed.length === 0) continue;
    try {
      const record = JSON.parse(trimmed) as Partial<Omit<EventOrderKey, "id" | "kind">> & {
        id?: unknown; kind?: unknown; mint?: unknown; blockTime?: unknown; payload?: { quoteSize?: unknown; trader?: unknown } | null;
      };
      switch (record.kind) {
        case "trade": break;
        case "launch":
        case "graduation":
        case "liquidity":
        case "settlement":
        case "fee-claim":
          skippedNonTrade += 1;
          continue;
        default:
          malformed += 1;
          continue;
      }
      const { mint, blockTime: at, payload } = record;
      const quote = payload?.quoteSize;
      const wallet = payload?.trader;
      // Validate before entering the engine, which consumes dedupe and first-touch state.
      // The timestamp must also be representable as a Date for the delivery message.
      if (typeof mint !== "string" || mint.trim().length === 0 ||
          typeof quote !== "string" || !/^[0-9]+$/.test(quote) ||
          typeof at !== "number" || at <= 0 || !Number.isFinite(new Date(at * 1000).getTime()) ||
          (wallet !== undefined && (typeof wallet !== "string" || wallet.trim().length === 0))) {
        malformed += 1;
        continue;
      }
      const quoteSize = BigInt(quote);
      const eventKey = typeof record.id === "string" ? record.id : String(at) + ":" + mint;
      const { slot, signature, transactionIndex, index, source } = record;
      trades.push({
        event: { mint, quoteSize, at, ...(wallet !== undefined ? { wallet } : {}) },
        order: {
          id: eventKey, kind: "trade", source, transactionIndex, index,
          // The shared comparator checks the optional ordinals and source itself. Normalize
          // missing or invalid slot/signature metadata to its deterministic fallback order.
          slot: typeof slot === "number" && Number.isSafeInteger(slot) && slot >= 0 ? slot : Infinity,
          signature: typeof signature === "string" && signature.length > 0 ? signature : undefined,
        },
      });
    } catch {
      malformed += 1;
    }
  }

  // Historical calibration uses event time, not append order. Match the shared replay order
  // within a timestamp; keep distinct raw event keys deterministic even if canonical IDs tie.
  trades.sort((a, b) => a.event.at - b.event.at || compareEvents(a.order, b.order)
    || (a.order.id < b.order.id ? -1 : a.order.id > b.order.id ? 1 : 0));
  for (const { event, order } of trades) {
    try {
      outcomes.push(await engine.handle(event, order.id));
    } catch {
      malformed += 1;
    }
  }

  const summary = summarizeDryRun(outcomes, rules.map((rule) => rule.id));
  let previews: Array<{ kind: string; url: string; body: unknown }> = [];
  if (preview.kind.length > 0) {
    try {
    previews = channel.deliveries.map((delivery) => {
      if (preview.kind === "telegram") {
        const request = telegramRequest(preview.chat, delivery);
        return { kind: "telegram", url: "https://api.telegram.org/bot<token>/" + request.method, body: request.body };
      }
      if (preview.kind === "discord") {
        const request = discordRequest(preview.webhook, delivery);
        return { kind: "discord", url: request.url, body: request.body };
      }
      const request = webhookRequest(preview.webhook, delivery);
      return { kind: "webhook", url: request.url, body: request.body };
    });
    } catch (error) {
      fail("alerts: " + (error instanceof Error ? error.message : String(error)), 2);
    }
  }
  if (json) {
    process.stdout.write(JSON.stringify({ ...summary, malformedStoreLines: malformed, skippedNonTradeLines: skippedNonTrade, previews }, null, 2) + String.fromCharCode(10));
    return;
  }
  process.stdout.write(renderDryRun(summary, rulesPath, storePath) + String.fromCharCode(10));
  for (const item of previews) process.stdout.write("preview " + item.kind + " " + item.url + String.fromCharCode(10) + JSON.stringify(item.body) + String.fromCharCode(10));
  if (skippedNonTrade > 0) process.stdout.write("  skipped non-trade store lines " + skippedNonTrade + " (not evaluated)" + String.fromCharCode(10));
  if (malformed > 0) process.stdout.write("  malformed store lines " + malformed + " (ignored, not evaluated)" + String.fromCharCode(10));
}

async function runLabel(args: string[]): Promise<void> {
  const valueOf = (flag: string): string => {
    const index = args.indexOf(flag);
    return index >= 0 ? (args[index + 1] ?? "") : "";
  };
  const file = valueOf("--file").length > 0 ? valueOf("--file") : "labels.jsonl";
  const sub = args[1] ?? "";
  if (sub === "add") {
    const mint = args[2] ?? "";
    const verdict = valueOf("--verdict");
    const notes = valueOf("--notes");
    if (!["rug", "survivor", "unclear"].includes(verdict)) fail("--verdict must be rug, survivor or unclear", 2);
    if (notes.trim().length < 5) fail("--notes must say what you looked at", 2);
    // refuse a duplicate at write time: appending one and failing later means the file was wrong
    // between the two commands, and a labeller may not run the later one
    const existing = existsSync(file) ? parseLabels(readFileSync(file, "utf8")) : { records: [], problems: [] };
    if (existing.records.some((record) => record.mint === mint)) {
      fail("label add: " + mint + " is already labelled in " + file, 1);
    }
    const record = { mint, verdict, verifier: process.env.USER ?? "unknown", labelledAt: new Date().toISOString(), notes, evidence: [] };
    appendLabel(file, JSON.stringify(record) + String.fromCharCode(10));
    process.stdout.write("labelled " + mint.slice(0, 8) + "... as " + verdict + " in " + file + String.fromCharCode(10));
    return;
  }
  if (sub === "export") {
    const store = valueOf("--store");
    const labelsFile = valueOf("--labels");
    if (store.length === 0 || labelsFile.length === 0) fail("label export needs --store and --labels", 2);
    try {
      // Both sources are required; a missing or unreadable file is not an empty dataset.
      const parsed = parseLabels(readFileSync(labelsFile, "utf8"));
      const stored = readStoredMints(readFileSync(store, "utf8"));
      for (const problem of parsed.problems) process.stderr.write("  " + problem + String.fromCharCode(10));
      const dataset = joinDataset(stored, parsed.records);
      const summary = renderJoin(dataset, store, labelsFile) + String.fromCharCode(10);
      if (parsed.problems.length > 0 || dataset.malformedStoreLines > 0 || dataset.labelsWithoutTrades.length > 0) {
        process.stderr.write(summary);
        process.exitCode = 1;
        return;
      }
      const out = valueOf("--out");
      const lines = dataset.rows.map((row) => JSON.stringify(row)).join(String.fromCharCode(10));
      const content = lines.length > 0 ? lines + String.fromCharCode(10) : "";
      if (out.length > 0) {
        // Stage on the same filesystem so a failed write cannot truncate the old export.
        const temporary = mkdtempSync(join(dirname(out), ".label-export-"));
        try {
          const staged = join(temporary, "dataset.jsonl");
          const mode = (statSync(out, { throwIfNoEntry: false })?.mode ?? 0o666) & 0o777;
          writeFileSync(staged, content, { mode });
          renameSync(staged, out);
        } finally {
          rmSync(temporary, { recursive: true, force: true });
        }
        process.stdout.write(summary);
      } else {
        process.stdout.write(content);
        process.stderr.write(summary);
      }
    } catch (error) {
      fail("label export: " + (error instanceof Error ? error.message : String(error)), 1);
    }
    return;
  }

  if (sub === "cost") {
    const path = valueOf("--file").length > 0 ? valueOf("--file") : "labels.jsonl";
    const text = existsSync(path) ? readFileSync(path, "utf8") : "";
    const parsed = parseLabels(text);
    const target = Number(valueOf("--target"));
    const cost = labellingCost(parsed.records);
    process.stdout.write(renderCost(cost, parsed.records.length, Number.isFinite(target) && target > 0 ? target : 200) + String.fromCharCode(10));
    return;
  }

  if (sub === "audit") {
    const path = valueOf("--dataset").length > 0 ? valueOf("--dataset") : "dataset.jsonl";
    if (!existsSync(path)) fail("label audit: no such file: " + path, 2);
    const rows = readFileSync(path, "utf8").split(String.fromCharCode(10)).filter((line) => line.trim().length > 0).map((line): unknown => {
      try {
        return JSON.parse(line);
      } catch {
        // Keep invalid JSON as a malformed row so it blocks readiness too.
        return null;
      }
    });
    const audit = auditDataset(rows);
    process.stdout.write(renderAudit(audit, path) + String.fromCharCode(10));
    if (audit.blockers.length > 0) process.exitCode = 1;
    return;
  }

  if (sub === "status") {
    const text = existsSync(file) ? readFileSync(file, "utf8") : "";
    const parsed = parseLabels(text);
    const target = Number(valueOf("--target"));
    for (const problem of parsed.problems) process.stderr.write("  " + problem + String.fromCharCode(10));
    process.stdout.write(renderProgress(labellingProgress(parsed.records, Number.isFinite(target) && target > 0 ? target : 200), file) + String.fromCharCode(10));
    if (parsed.problems.length > 0) process.exitCode = 1;
    return;
  }
  fail("label: use add or status", 2);
}

async function runLag(server: string, watchSeconds: number, outPath: string, summaryPath: string): Promise<void> {
  const NL = String.fromCharCode(10);
  if (summaryPath.length > 0) {
    const text = readFileSync(summaryPath, "utf8");
    const mismatch = lagMetricMismatch(text);
    if (mismatch !== null) fail(mismatch, 2);
    const parsed = parseLagSeries(text);
    const samples = parsed.samples.map((sample) => ({ at: sample.at, values: { lagSeconds: sample.lagSeconds } }));
    process.stdout.write(renderLagReport({
      summary: summarize(samples, "lagSeconds"),
      gaps: seriesGaps(samples, 5000),
      malformed: parsed.malformed,
      path: summaryPath,
      expectedIntervalMs: 5000,
    }) + NL);
    return;
  }
  const out = outPath.length > 0 ? outPath : ".bark-lag.jsonl";
  const points: Array<{ at: string; lagSeconds: number; events: number }> = [];
  let lastEvents = -1;
  const run = await sampleFor({
    intervalMs: 5000,
    durationMs: watchSeconds * 1000,
    read: async () => {
      const reading = await fetchHealth({ server, fetchImpl: (url) => fetch(url) });
      if (reading.events !== null) lastEvents = reading.events;
      return reading.lagSeconds;
    },
    onPoint: (point) => {
      points.push({ at: point.at, lagSeconds: point.value, events: lastEvents });
      appendFileSync(out, JSON.stringify({ at: point.at, metric: "lag", lagSeconds: point.value, events: lastEvents }) + NL);
      process.stdout.write(point.at + "  lag " + point.value + "s  events " + lastEvents + NL);
    },
  });

  const samples = points.map((point) => ({ at: point.at, values: { lagSeconds: point.lagSeconds } }));
  process.stdout.write(renderLagReport({ summary: summarize(samples, "lagSeconds"), gaps: seriesGaps(samples, 5000), malformed: 0, path: out, expectedIntervalMs: 5000 }) + NL);
  process.stdout.write(runNotes(run));
}

async function runBasis(pair: string, json: boolean, chain: boolean, watchSeconds: number, outPathArg: string, summaryPath = ""): Promise<void> {
  if (summaryPath.length > 0) {
    const text = readFileSync(summaryPath, "utf8");
    const mismatch = metricMismatch(text, "basis");
    if (mismatch !== null) fail(mismatch, 2);
    const parsed = parseSeries(text);
    const report = renderSeriesReport({
      summary: summarizeBasis(parsed.samples),
      gaps: detectGaps(parsed.samples),
      malformed: parsed.malformed,
      path: summaryPath,
      expectedIntervalMs: 5000,
    });
    if (json) {
      process.stdout.write(JSON.stringify({ summary: summarizeBasis(parsed.samples), gaps: detectGaps(parsed.samples), malformed: parsed.malformed }, null, 2) + String.fromCharCode(10));
      return;
    }
    process.stdout.write(report + String.fromCharCode(10));
    return;
  }
  let parsed;
  try {
    parsed = parsePair(pair);
  } catch (error) {
    fail(error instanceof Error ? error.message : String(error), 2);
  }
  try {
    const venue = new BackpackVenue();
    if (chain) {
      if (parsed.base !== "SOL" || parsed.quote !== "USDC") {
        fail("--chain currently supports SOL/USDC only", 2);
      }
      const [ticker, quote] = await Promise.all([
        venue.ticker("SOL_USDC"),
        new JupiterSwapVenue().quote({ inputMint: SOL_MINT, outputMint: USDC_MINT, amount: 1_000_000_000n, slippageBps: 50 }),
      ]);
      const venuePrice = Number(ticker.lastPrice);
      const chainPrice = (Number(quote.outAmount) / 1e6) / (Number(quote.inAmount) / 1e9);
      const compared = chainBasis("SOL_USDC", venuePrice, chainPrice);
      const watch = watchSeconds;
      if (watch > 0) {
        const outPath = outPathArg.length > 0 ? outPathArg : ".bark-basis.jsonl";
        // each sample re-reads both legs: sampling one fetch repeatedly measures the clock, not the spread
        let last = { venuePrice: 0, chainPrice: 0 };
        const run = await sampleFor({
          intervalMs: 5000,
          durationMs: watch * 1000,
          read: async () => {
            const [freshTicker, freshQuote] = await Promise.all([
              venue.ticker("SOL_USDC"),
              new JupiterSwapVenue().quote({ inputMint: SOL_MINT, outputMint: USDC_MINT, amount: 1_000_000_000n, slippageBps: 50 }),
            ]);
            const freshChain = (Number(freshQuote.outAmount) / 1e6) / (Number(freshQuote.inAmount) / 1e9);
            last = { venuePrice: Number(freshTicker.lastPrice), chainPrice: freshChain };
            return chainBasis("SOL_USDC", last.venuePrice, last.chainPrice).bps;
          },
          onPoint: (point) => {
            appendFileSync(outPath, basisSeriesLine(point.at, { bps: point.value, venuePrice: last.venuePrice, chainPrice: last.chainPrice }) + String.fromCharCode(10));
            process.stdout.write(point.at + "  " + last.venuePrice.toFixed(2) + " vs " + last.chainPrice.toFixed(2) + "  " + (point.value > 0 ? "+" : "") + point.value.toFixed(1) + " bps" + String.fromCharCode(10));
          },
        });
        const samples: BasisSample[] = run.points.map((point) => ({ at: point.at, venuePrice: last.venuePrice, chainPrice: last.chainPrice, bps: point.value }));
        if (run.failures > 0) process.stdout.write("  fetch failures " + run.failures + " (not written as samples)" + String.fromCharCode(10));
        const summary = summarizeBasis(samples);
        if (summary !== null) process.stdout.write(renderSeriesSummary(summary, outPath) + String.fromCharCode(10));
        return;
      }
      if (json) {
        process.stdout.write(JSON.stringify({ ...compared, quote: { inAmount: quote.inAmount, outAmount: quote.outAmount, slippageBps: 50 }, capturedAt: new Date().toISOString() }, bigintReplacer, 2) + String.fromCharCode(10));
        return;
      }
      process.stdout.write(renderChainBasis(compared, { solIn: 1, slippageBps: 50 }, new Date().toISOString()) + String.fromCharCode(10));
      return;
    }
    const basis = await venue.basis(parsed.base, parsed.quote);
    if (json) {
      process.stdout.write(JSON.stringify({ ...basis, capturedAt: new Date().toISOString() }, null, 2) + String.fromCharCode(10));
      return;
    }
    process.stdout.write(renderBasis(basis, new Date().toISOString()) + String.fromCharCode(10));
  } catch (error) {
    fail("basis failed: " + (error instanceof Error ? error.message : String(error)), 1);
  }
}

async function runCapture(rpc: SolanaRpc, signature: string, json: boolean): Promise<void> {
  const transaction = await rpc.getTransaction(signature);
  if (transaction === null) {
    fail("transaction not found: " + signature, 1);
  }
  const parsed = parsePumpTransaction(transaction);
  const settlements = parsed.trades.map((trade) => reconcileTrade(trade, transaction, parsed));

  if (json) {
    process.stdout.write(JSON.stringify({ parsed, settlements }, bigintReplacer, 2) + String.fromCharCode(10));
    return;
  }
  process.stdout.write(renderTransaction(parsed, settlements) + String.fromCharCode(10));
}

async function loadCurve(
  rpc: SolanaRpc,
  argument: string,
): Promise<BondingCurveAccount> {
  const direct = await rpc.getAccountInfo(argument);
  if (direct !== null) {
    const data = decodeAccountData(direct);
    if (matchesDiscriminator(data, DISCRIMINATORS.bondingCurveAccount)) {
      return decodeBondingCurve(argument, data);
    }
  }

  const derived = deriveBondingCurveAddress(argument);
  const account = await rpc.getAccountInfo(derived.address.toBase58());
  if (account === null) {
    fail(
      "no bonding curve found for " + argument +
        " (also tried derived address " + derived.address.toBase58() + ")",
      1,
    );
  }
  return decodeBondingCurve(derived.address.toBase58(), decodeAccountData(account));
}

async function runCurve(rpc: SolanaRpc, target: string, json: boolean, accountPath = ""): Promise<void> {
  let curve;
  if (accountPath.length > 0) {
    // a recorded account, so the decode path can run without a node
    if (!existsSync(accountPath)) fail("curve: no such account fixture: " + accountPath, 2);
    let fixture: { address?: string; data?: string };
    try {
      fixture = JSON.parse(readFileSync(accountPath, "utf8")) as { address?: string; data?: string };
    } catch (error) {
      fail("curve: could not read fixture: " + (error instanceof Error ? error.message : String(error)), 2);
    }
    if (typeof fixture.data !== "string" || fixture.data.length === 0) {
      fail("curve: fixture needs a base64 data field", 2);
    }
    const bytes = new Uint8Array(Buffer.from(fixture.data, "base64"));
    if (!matchesDiscriminator(bytes, DISCRIMINATORS.bondingCurveAccount)) {
      fail("curve: fixture is not a bonding curve account", 1);
    }
    curve = decodeBondingCurve(fixture.address ?? target, bytes);
  } else {
    curve = await loadCurve(rpc, target);
  }
  if (json) {
    process.stdout.write(
      JSON.stringify(
        {
          address: curve.address.toBase58(),
          layout: curve.layout,
          complete: curve.complete,
          virtualTokenReserves: curve.virtualTokenReserves.toString(),
          virtualQuoteReserves: curve.virtualQuoteReserves.toString(),
          realTokenReserves: curve.realTokenReserves.toString(),
          realQuoteReserves: curve.realQuoteReserves.toString(),
          creator: curve.creator === null ? null : curve.creator.toBase58(),
        },
        null,
        2,
      ) + String.fromCharCode(10),
    );
    return;
  }
  process.stdout.write(renderCurve(curve) + String.fromCharCode(10));
}



async function runMoonshot(rpc: SolanaRpc, address: string, json: boolean, fixturePath = ""): Promise<void> {
  if (address.length === 0) fail("usage: bark-recon moonshot <curve> [--fixture <file>] [--json]", 2);
  let bytes: Uint8Array;
  if (fixturePath.length > 0) {
    if (!existsSync(fixturePath)) fail("moonshot: no such fixture: " + fixturePath, 2);
    try {
      const fixture = JSON.parse(readFileSync(fixturePath, "utf8")) as { dataBase64?: string };
      if (typeof fixture.dataBase64 !== "string") fail("moonshot: fixture needs dataBase64", 2);
      bytes = new Uint8Array(Buffer.from(fixture.dataBase64, "base64"));
    } catch (error) {
      if (error instanceof Error && error.message.startsWith("moonshot:")) throw error;
      fail("moonshot: could not read fixture: " + (error instanceof Error ? error.message : String(error)), 2);
    }
  } else {
    const account = await rpc.getAccountInfo(address);
    if (account === null) fail("no account at " + address, 1);
    bytes = new Uint8Array(Buffer.from(account.data[0], "base64"));
  }
  const curve = decodeMoonshotCurve(bytes);
  const sold = moonshotSold(curve);
  if (json) {
    process.stdout.write(JSON.stringify({
      curve: address,
      mint: curve.mint,
      decimals: curve.decimals,
      totalSupply: curve.totalSupply.toString(),
      curveAmount: curve.curveAmount.toString(),
      soldBps: sold.soldBps,
      soldPpm: sold.soldPpm,
      marketcapThreshold: curve.marketcapThreshold.toString(),
      coefB: curve.coefB,
      migrationTarget: curve.migrationTarget,
    }, null, 2) + String.fromCharCode(10));
    return;
  }
  process.stdout.write("curve      " + address + String.fromCharCode(10));
  process.stdout.write("mint       " + curve.mint + " (" + curve.decimals + " decimals)" + String.fromCharCode(10));
  process.stdout.write("supply     " + curve.totalSupply + String.fromCharCode(10));
  process.stdout.write("on curve   " + curve.curveAmount + String.fromCharCode(10));
  process.stdout.write("sold       " + (sold.soldPpm / 10_000).toFixed(3) + "% (" + sold.soldPpm + " ppm, " + sold.soldBps + " bps)" + String.fromCharCode(10));
  process.stdout.write("threshold  " + curve.marketcapThreshold + " (coefB " + curve.coefB + ", migration target " + curve.migrationTarget + ")" + String.fromCharCode(10));
}

async function runLaunchlab(rpc: SolanaRpc, address: string, json: boolean, fixturePath = "", watchSeconds = 0, iterations = 0): Promise<void> {
  if (address.length === 0) fail("usage: bark-recon launchlab <pool> [--fixture <file>] [--json]", 2);
  let bytes: Uint8Array;
  if (fixturePath.length > 0) {
    if (!existsSync(fixturePath)) fail("launchlab: no such fixture: " + fixturePath, 2);
    try {
      const fixture = JSON.parse(readFileSync(fixturePath, "utf8")) as { dataBase64?: string };
      if (typeof fixture.dataBase64 !== "string") fail("launchlab: fixture needs dataBase64", 2);
      bytes = new Uint8Array(Buffer.from(fixture.dataBase64, "base64"));
    } catch (error) {
      if (error instanceof Error && error.message.startsWith("launchlab:")) throw error;
      fail("launchlab: could not read fixture: " + (error instanceof Error ? error.message : String(error)), 2);
    }
  } else {
    const account = await rpc.getAccountInfo(address);
    if (account === null) fail("no account at " + address, 1);
    bytes = new Uint8Array(Buffer.from(account.data[0], "base64"));
  }
  let pool = decodeRaydiumLaunchPool(bytes);
  let progress = launchProgress(pool);
  let state = graduationState(progress);
  let previous: typeof state | null = null;
  let signal = graduationSignal(previous, state, progress);
  if (watchSeconds > 0) {
    if (!(watchSeconds > 0) || watchSeconds > 3600) fail("launchlab: --watch needs 1..3600 seconds", 2);
    const polls = iterations > 0 ? iterations : 60;
    for (let poll = 0; poll < polls; poll += 1) {
      await new Promise((resolve) => setTimeout(resolve, watchSeconds * 1_000));
      if (fixturePath.length === 0) {
        const fresh = await rpc.getAccountInfo(address);
        if (fresh === null) fail("no account at " + address, 1);
        pool = decodeRaydiumLaunchPool(new Uint8Array(Buffer.from(fresh.data[0], "base64")));
      }
      progress = launchProgress(pool);
      state = graduationState(progress);
      signal = graduationSignal(previous, state, progress);
      previous = state;
      process.stdout.write("poll " + (poll + 1) + ": " + state + ", " + (progress.progressPpm / 10_000).toFixed(3) + "%" + (signal.fire ? " SIGNAL " + signal.text : " (no new signal: " + signal.reason + ")") + String.fromCharCode(10));
      if (iterations > 0 && poll + 1 >= iterations) break;
    }
    return;
  }
  if (json) {
    process.stdout.write(JSON.stringify({
      pool: address,
      status: pool.status,
      baseDecimals: pool.baseDecimals,
      quoteDecimals: pool.quoteDecimals,
      virtualBase: pool.virtualBase.toString(),
      virtualQuote: pool.virtualQuote.toString(),
      realQuote: progress.realQuote.toString(),
      targetQuote: progress.targetQuote.toString(),
      progressBps: progress.progressBps,
      progressPpm: progress.progressPpm,
      state,
      eligible: progress.eligible,
      signal: { fire: signal.fire, text: signal.text, reason: signal.reason },
    }, null, 2) + String.fromCharCode(10));
    return;
  }
  process.stdout.write("pool       " + address + String.fromCharCode(10));
  process.stdout.write("progress   " + (progress.progressPpm / 10_000).toFixed(3) + "% (" + progress.progressPpm + " ppm, " + progress.progressBps + " bps)" + String.fromCharCode(10));
  process.stdout.write("real       " + progress.realQuote + " of " + progress.targetQuote + " lamports" + String.fromCharCode(10));
  process.stdout.write("state      " + state + (progress.eligible ? " (eligible for migration, not migrated)" : "") + String.fromCharCode(10));
  process.stdout.write("signal     " + (signal.fire ? signal.text : "none: " + signal.reason) + String.fromCharCode(10));
}

async function runHolders(rpc: SolanaRpc, mint: string, json: boolean, fixturePath = "", full = false): Promise<void> {
  let supply;
  let largest;
  let accountsScanned = 0;
  if (fixturePath.length > 0) {
    // recorded responses, so the command can be exercised without a node
    if (!existsSync(fixturePath)) fail("holders: no such fixture: " + fixturePath, 2);
    try {
      const fixture: unknown = JSON.parse(readFileSync(fixturePath, "utf8"));
      if (typeof fixture !== "object" || fixture === null ||
          !("supply" in fixture) || typeof fixture.supply !== "object" || fixture.supply === null ||
          !("amount" in fixture.supply) || typeof fixture.supply.amount !== "string" ||
          !("decimals" in fixture.supply) || typeof fixture.supply.decimals !== "number" ||
          !("largest" in fixture) || !Array.isArray(fixture.largest)) {
        fail("holders: fixture needs supply.amount, supply.decimals and a largest array", 2);
      }
      supply = { amount: parseSnapshotAmount(fixture.supply.amount).toString(), decimals: fixture.supply.decimals };
      largest = fixture.largest.map((account: unknown) => {
        if (typeof account !== "object" || account === null ||
            !("address" in account) || typeof account.address !== "string" || !("amount" in account)) {
          fail("holders: fixture largest entries need an address string and an amount", 2);
        }
        return { address: account.address, amount: parseSnapshotAmount(account.amount).toString() };
      });
    } catch (error) {
      if (error instanceof Error && error.message.startsWith("holders:")) throw error;
      fail("holders: could not read fixture: " + (error instanceof Error ? error.message : String(error)), 2);
    }
  } else {
    const live = await rpc.getTokenSupply(mint);
    if (live === null) fail("no token supply for " + mint, 1);
    supply = live;
    if (full) {
      const fullSet = await fetchFullHolders(rpc, mint);
      largest = fullSet.holders.map((holder) => ({ address: holder.owner, amount: holder.amount.toString() }));
      accountsScanned = fullSet.accountsScanned;
    } else {
      largest = await rpc.getTokenLargestAccounts(mint);
    }
  }
  const snapshot = buildHolderSnapshot(
    largest.map((account) => ({ address: account.address, amount: BigInt(account.amount) })),
    { truncated: full === true ? false : undefined },
  );
  const report = analyseConcentration(snapshot.balances, BigInt(supply.amount));

  if (json) {
    process.stdout.write(
      JSON.stringify(
        {
          mint,
          decimals: supply.decimals,
          covered: snapshot.coveredAccounts,
          truncated: snapshot.truncated,
          topShares: report.topShares,
          hhi: report.hhi,
          gini: report.gini,
          effectiveHolders: report.effectiveHolders,
          full: full === true,
          accountsScanned,
        },
        null,
        2,
      ) + String.fromCharCode(10),
    );
    return;
  }
  process.stdout.write(renderHolders(mint, snapshot, report, supply.decimals) + String.fromCharCode(10));
}

async function runPool(rpc: SolanaRpc, target: string, json: boolean): Promise<void> {
  const poolAccount = await rpc.getAccountInfo(target);
  if (poolAccount === null) {
    fail("no account at " + target, 1);
  }
  const pool = decodePool(target, decodeAccountData(poolAccount));

  const [baseAccount, quoteAccount] = await Promise.all([
    rpc.getAccountInfo(pool.poolBaseTokenAccount.toBase58()),
    rpc.getAccountInfo(pool.poolQuoteTokenAccount.toBase58()),
  ]);
  if (baseAccount === null || quoteAccount === null) {
    fail("pool token accounts are missing", 1);
  }
  const base = decodeTokenAccount(pool.poolBaseTokenAccount.toBase58(), decodeAccountData(baseAccount));
  const quote = decodeTokenAccount(pool.poolQuoteTokenAccount.toBase58(), decodeAccountData(quoteAccount));

  const reserves = {
    base: base.amount,
    quote: quote.amount,
    virtualQuote: pool.virtualQuoteReserves,
  };

  if (json) {
    process.stdout.write(JSON.stringify({
      pool: pool.address.toBase58(),
      baseMint: pool.baseMint.toBase58(),
      quoteMint: pool.quoteMint.toBase58(),
      baseReserves: reserves.base.toString(),
      quoteReserves: reserves.quote.toString(),
      virtualQuoteReserves: reserves.virtualQuote.toString(),
      lpSupply: pool.lpSupply.toString(),
    }, null, 2) + String.fromCharCode(10));
    return;
  }
  process.stdout.write(renderPool(pool, reserves, { baseDecimals: 6, quoteDecimals: 9 }) + String.fromCharCode(10));
}

async function runQuote(
  inputMint: string,
  outputMint: string,
  amount: string,
  taker: string,
  json: boolean,
): Promise<void> {
  const venue = new JupiterSwapV2Venue();
  const order = await venue.order({
    inputMint,
    outputMint,
    amount: BigInt(amount),
    taker,
    slippageBps: 50,
  });
  if (json) {
    process.stdout.write(JSON.stringify({
      inAmount: order.inAmount.toString(),
      outAmount: order.outAmount.toString(),
      otherAmountThreshold: order.otherAmountThreshold.toString(),
      priceImpact: order.priceImpact,
      totalLamportCost: order.totalLamportCost.toString(),
      lastValidBlockHeight: order.lastValidBlockHeight.toString(),
      route: order.routePlan.map((step) => step.label),
    }, null, 2) + String.fromCharCode(10));
    return;
  }
  process.stdout.write(renderOrder(order, null) + String.fromCharCode(10));
}

async function runRisk(mint: string, json: boolean): Promise<void> {
  const venue = new GoPlusVenue();
  const security = await venue.tokenSecurity(mint);
  if (security === null) {
    fail("no security record for " + mint, 1);
  }
  const factors = securityFactors(security);
  if (json) {
    process.stdout.write(JSON.stringify({ security, factors }, bigintReplacer, 2) + String.fromCharCode(10));
    return;
  }
  process.stdout.write(renderRisk(security, factors) + String.fromCharCode(10));
}

async function runWatch(seconds: number, json: boolean): Promise<void> {
  const launches: string[] = [];
  const watcher = new PumpLaunchWatcher({
    onLaunch: (launch) => {
      launches.push(launch.mint.toBase58());
      if (json) {
        process.stdout.write(JSON.stringify({
          signature: launch.signature,
          mint: launch.mint.toBase58(),
          symbol: launch.symbol,
          name: launch.name,
          curve: launch.bondingCurve.toBase58(),
          creator: launch.creator.toBase58(),
        }) + String.fromCharCode(10));
        return;
      }
      process.stdout.write(
        [
          "LAUNCH  " + launch.symbol + "  " + launch.name,
          "  mint      " + launch.mint.toBase58(),
          "  curve     " + launch.bondingCurve.toBase58(),
          "  creator   " + launch.creator.toBase58(),
          "  mayhem    " + (launch.isMayhemMode ? "yes" : "no"),
        ].join(String.fromCharCode(10)) + String.fromCharCode(10),
      );
    },
    onError: (error) => process.stderr.write("stream: " + error.message + String.fromCharCode(10)),
    onReconnect: (attempt) => process.stderr.write("reconnecting (attempt " + attempt + ")" + String.fromCharCode(10)),
  });

  process.stderr.write("watching pump.fun launches for " + seconds + "s..." + String.fromCharCode(10));
  watcher.connect();
  await new Promise((resolve) => setTimeout(resolve, seconds * 1000));
  watcher.close();
  process.stderr.write("saw " + launches.length + " launch(es)" + String.fromCharCode(10));
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));

  // the CLI used to ignore unrecognized flags, which turns a typo into a default value and a
  // plausible run; the guard lists what it does know so the mistake is one line away from fixed
  if (args.command !== "help") {
    const known = new Set(["--account", "--assets", "--believe", "--state", "--min-drop-bps", "--top", "--min-followers", "--since", "--cache", "--chain", "--dataset", "--file", "--fixture", "--full", "--holders", "--html", "--json", "--labels", "--launch", "--max-age", "--notes", "--channel", "--chat", "--webhook", "--alert-bps", "--mint", "--wallet", "--iterations", "--pages", "--out", "--risks", "--rpc", "--rules", "--seconds", "--server", "--store", "--summary", "--taker", "--target", "--venues", "--venues-file", "--verdict", "--watch"]);
    const unknown: string[] = [];
    for (let index = 2; index < process.argv.length; index += 1) {
      const argument = process.argv[index] ?? "";
      if (!argument.startsWith("--") || argument === "--") continue;
      if (!known.has(argument)) unknown.push(argument);
    }
    if (unknown.length > 0) {
      process.stderr.write("unknown flag(s): " + unknown.join(", ") + String.fromCharCode(10));
      process.stderr.write("known flags: " + [...known].join(" ") + String.fromCharCode(10));
      process.exit(2);
    }
  }

  const needsTarget = !["watch", "help", "lag", "label", "alerts"].includes(args.command);
  if (args.command === "help" || (needsTarget && args.target.length === 0)) {
    process.stdout.write(USAGE + String.fromCharCode(10));
    if (args.command !== "help") {
      process.exit(2);
    }
    return;
  }

  // basis needs no RPC: it is a public venue read, so it runs before any endpoint is chosen
  if (args.command === "resolve") {
    const valueOf = (flag: string): string => {
      const index = process.argv.indexOf(flag);
      return index >= 0 ? (process.argv[index + 1] ?? "") : "";
    };
    const maxAgeRaw = Number(valueOf("--max-age"));
    await runResolve(args.target, valueOf("--chain"), valueOf("--assets"), args.json, valueOf("--cache"), Number.isFinite(maxAgeRaw) && maxAgeRaw > 0 ? maxAgeRaw : 3600);
    return;
  }

  if (args.command === "page") {
    const valueOf = (flag: string): string => {
      const index = process.argv.indexOf(flag);
      return index >= 0 ? (process.argv[index + 1] ?? "") : "";
    };
    await runPage(args.target, valueOf("--store").length > 0 ? valueOf("--store") : ".bark-data/events.jsonl", valueOf("--out"), args.json);
    return;
  }

  if (args.command === "sentiment") {
    const valueOf = (flag: string): string => { const index = process.argv.indexOf(flag); return index >= 0 ? (process.argv[index + 1] ?? "") : ""; };
    if (!existsSync(args.target)) fail("sentiment: no such posts file: " + args.target, 2);
    const minFollowersRaw = Number(valueOf("--min-followers"));
    const sinceRaw = Number(valueOf("--since"));
    const options = {
      ...(Number.isFinite(minFollowersRaw) && minFollowersRaw > 0 ? { minFollowers: minFollowersRaw } : {}),
      ...(Number.isFinite(sinceRaw) && sinceRaw > 0 ? { since: sinceRaw } : {}),
    };
    const ingested = parseSentimentPosts(readFileSync(args.target, "utf8"));
    const summary = aggregateSentiment(ingested.posts, options);
    if (args.json) {
      process.stdout.write(JSON.stringify({ summary, skipped: ingested.skipped, duplicates: ingested.duplicates }, null, 2) + String.fromCharCode(10));
      return;
    }
    process.stdout.write("posts " + summary.posts + " from " + summary.authors + " authors; score " + summary.score.toFixed(2) + "; confidence " + summary.confidence.toFixed(2) + "; skipped " + ingested.skipped + ", duplicates " + ingested.duplicates + String.fromCharCode(10));
    return;
  }

  if (args.command === "pnlcard") {
    const walletAt = process.argv.indexOf("--wallet");
    const cardWallet = walletAt >= 0 ? (process.argv[walletAt + 1] ?? "") : "";
    if (cardWallet.length === 0) fail("pnlcard: --wallet is required", 2);
    if (!existsSync(args.target)) fail("pnlcard: no such fills file: " + args.target, 2);
    const fills: Fill[] = [];
    try {
      for (const line of readFileSync(args.target, "utf8").split(String.fromCharCode(10))) {
        if (line.trim().length === 0) continue;
        const row = JSON.parse(line) as Omit<Fill, "baseSize" | "quoteSize"> & { baseSize: string; quoteSize: string };
        fills.push({ id: row.id, wallet: row.wallet, mint: row.mint, side: row.side, baseSize: BigInt(row.baseSize), quoteSize: BigInt(row.quoteSize), at: row.at,
          slot: row.slot, transactionIndex: row.transactionIndex, index: row.index, source: row.source, signature: row.signature });
      }
    } catch (error) {
      fail("pnlcard: could not read fills: " + (error instanceof Error ? error.message : String(error)), 2);
    }
    const card = renderPnlCard(portfolio(fills, cardWallet), { unit: "quote units" });
    const outAt = process.argv.indexOf("--out");
    if (outAt >= 0) {
      const out = process.argv[outAt + 1] ?? "";
      if (out.length === 0) fail("pnlcard: --out needs a path", 2);
      writeFileSync(out, card + String.fromCharCode(10));
      process.stdout.write("wrote " + out + String.fromCharCode(10));
      return;
    }
    process.stdout.write(card + String.fromCharCode(10));
    return;
  }

  if (args.command === "leaderboard") {
    const topAt = process.argv.indexOf("--top");
    const top = topAt >= 0 ? Number(process.argv[topAt + 1] ?? "10") : 10;
    if (!Number.isInteger(top) || top < 0) fail("leaderboard: --top must be a non-negative integer", 2);
    if (!existsSync(args.target)) fail("leaderboard: no such fills file: " + args.target, 2);
    const fills: Fill[] = [];
    try {
      for (const line of readFileSync(args.target, "utf8").split(String.fromCharCode(10))) {
        if (line.trim().length === 0) continue;
        const row = JSON.parse(line) as Omit<Fill, "baseSize" | "quoteSize"> & { baseSize: string; quoteSize: string };
        fills.push({ id: row.id, wallet: row.wallet, mint: row.mint, side: row.side, baseSize: BigInt(row.baseSize), quoteSize: BigInt(row.quoteSize), at: row.at,
          slot: row.slot, transactionIndex: row.transactionIndex, index: row.index, source: row.source, signature: row.signature });
      }
    } catch (error) {
      fail("leaderboard: could not read fills: " + (error instanceof Error ? error.message : String(error)), 2);
    }
    const ranks = walletLeaderboard(fills, { limit: top });
    if (args.json) {
      process.stdout.write(JSON.stringify({ count: ranks.length, rows: ranks.map((rank) => ({ ...rank, realizedPnl: rank.realizedPnl.toString(), volume: rank.volume.toString() })) }, null, 2) + String.fromCharCode(10));
      return;
    }
    for (const rank of ranks) {
      process.stdout.write(rank.wallet + "  pnl " + rank.realizedPnl.toString() + "  volume " + rank.volume.toString() + "  trades " + rank.trades + (rank.incomplete ? "  INCOMPLETE" : "") + String.fromCharCode(10));
    }
    process.stdout.write("ranked " + ranks.length + " wallets" + String.fromCharCode(10));
    return;
  }

  if (args.command === "liqalert") {
    const valueOf = (flag: string): string => { const index = process.argv.indexOf(flag); return index >= 0 ? (process.argv[index + 1] ?? "") : ""; };
    const mint = args.target;
    if (mint.length < 32) fail("liqalert: needs a mint", 2);
    const statePath = valueOf("--state").length > 0 ? valueOf("--state") : ".bark-watch.json";
    const minDrop = Number(valueOf("--min-drop-bps"));
    const options = Number.isFinite(minDrop) && minDrop > 0 ? { minDropBps: minDrop } : {};
    let usd: number | null;
    let alert: ReturnType<LiquidityWatch["observe"]>;
    try {
      ({ usd, alert } = await withLockedLiquidityState(statePath, async (path, save) => {
        let watch: LiquidityWatch;
        if (existsSync(path)) {
          try {
            watch = LiquidityWatch.fromJSON(JSON.parse(readFileSync(path, "utf8")), options).watch;
          } catch {
            watch = new LiquidityWatch(options);
          }
        } else {
          watch = new LiquidityWatch(options);
        }
        const fixture = valueOf("--fixture");
        const payload = fixture.length > 0
          ? JSON.parse(readFileSync(fixture, "utf8"))
          : await (await fetch("https://api.dexscreener.com/latest/dex/tokens/" + mint, { headers: { "user-agent": "bark-recon/0.1" }, signal: AbortSignal.timeout(15000) })).json();
        const pairs = Array.isArray(payload) ? payload : ((payload as { pairs?: unknown }).pairs ?? []);
        const usd = deepestLiquidityUsd(pairs as Array<{ liquidity?: { usd?: number } }>);
        const alert = watch.observe(mint, usd, Math.floor(Date.now() / 1000));
        save(watch);
        return { usd, alert };
      }));
    } catch (error) {
      fail("liqalert: " + (error instanceof Error ? error.message : String(error)), 2);
    }
    if (args.json) {
      process.stdout.write(JSON.stringify({ mint, liquidityUsd: usd, alert }, null, 2) + String.fromCharCode(10));
      return;
    }
    if (usd === null) {
      process.stdout.write("no pair for " + mint + String.fromCharCode(10));
      process.exitCode = 1;
      return;
    }
    process.stdout.write(alert === null ? "no alert: " + mint + " at $" + Math.round(usd) + String.fromCharCode(10) : "alert: " + alert.message + String.fromCharCode(10));
    return;
  }

  if (args.command === "believe") {
    const outIndex = process.argv.indexOf("--out");
    const out = outIndex >= 0 ? (process.argv[outIndex + 1] ?? "") : "";
    if (args.target.length === 0) fail("believe: needs a record file", 2);
    if (!existsSync(args.target)) fail("believe: no such record: " + args.target, 2);
    let record;
    try {
      record = parseBelieveCoinRecord(JSON.parse(readFileSync(args.target, "utf8")));
    } catch (error) {
      fail("believe: " + (error instanceof Error ? error.message : String(error)), 2);
    }
    if (args.json) {
      const printable = { ...record, totalSupply: record.totalSupply === null ? null : record.totalSupply.toString() };
      process.stdout.write(JSON.stringify(printable, null, 2) + String.fromCharCode(10));
      return;
    }
    const html = renderBelievePage(record);
    if (out.length > 0) {
      writeFileSync(out, html);
      process.stdout.write("wrote " + out + String.fromCharCode(10));
    } else {
      process.stdout.write(html + String.fromCharCode(10));
    }
    return;
  }

  if (args.command === "alerts") {
    const valueOf = (flag: string): string => {
      const index = process.argv.indexOf(flag);
      return index >= 0 ? (process.argv[index + 1] ?? "") : "";
    };
    if (args.target === "from") {
      const mint = process.argv[process.argv.indexOf("from") + 1] ?? "";
      if (mint.length < 32) fail("alerts from needs a mint", 2);
      await runPropose(mint, valueOf("--holders"), valueOf("--labels"), valueOf("--out"), args.json, valueOf("--rpc"));
      return;
    }
    await runAlerts(valueOf("--rules"), valueOf("--store"), args.json, { kind: valueOf("--channel"), chat: valueOf("--chat"), webhook: valueOf("--webhook") });
    return;
  }

  if (args.command === "label") {
    await runLabel(process.argv.slice(2));
    return;
  }

  if (args.command === "lag") {
    const flags = readSeriesFlags(process.argv.slice(2), { watchSeconds: 30, server: "http://127.0.0.1:8080" });
    await runLag(flags.server, flags.watchSeconds, flags.outPath, flags.summaryPath);
    return;
  }

  if (args.command === "basis") {
    const venuesAt = process.argv.indexOf("--venues");
    const venuesFileAt = process.argv.indexOf("--venues-file");
    if (venuesAt >= 0 || venuesFileAt >= 0) {
      const venuesValue = venuesAt >= 0 ? (process.argv[venuesAt + 1] ?? "") : "";
      // a bare --venues means "the pair I already gave"
      let mint = venuesValue.length > 0 && !venuesValue.startsWith("--") ? venuesValue : args.target;
      const filePath = venuesFileAt >= 0 ? (process.argv[venuesFileAt + 1] ?? "") : "";
      // a pair is what a user types; the venue source wants a mint
      let resolvedFrom: string | null = null;
      if (!looksLikeMint(mint)) {
        const symbol = baseSymbolOf(mint);
        const assetsPath = process.argv.indexOf("--assets") >= 0 ? (process.argv[process.argv.indexOf("--assets") + 1] ?? "") : "";
        try {
          const assets = assetsPath.length > 0
            ? parseBackpackAssets(JSON.parse(readFileSync(assetsPath, "utf8"))).assets
            : (await new BackpackVenue().assets()).assets;
          const resolution = resolveToken(assets, symbol, "solana");
          if (resolution.status !== "found") {
            fail("venues: could not resolve " + symbol + " to a solana mint (" + (resolution.status === "missing" ? resolution.reason : "ambiguous") + ")", 1);
          }
          resolvedFrom = symbol;
          mint = resolution.contractAddress;
          process.stdout.write("resolved " + symbol + " -> " + mint + String.fromCharCode(10));
        } catch (error) {
          fail("venues: could not resolve " + symbol + ": " + (error instanceof Error ? error.message : String(error)), 1);
        }
      }
      let payload;
      try {
        if (filePath.length > 0) {
          payload = JSON.parse(readFileSync(filePath, "utf8"));
        } else {
          const response = await fetch("https://api.dexscreener.com/latest/dex/tokens/" + mint, { headers: { "user-agent": "bark-recon/0.1" } });
          if (!response.ok) fail("venues: dexscreener answered " + response.status, 1);
          payload = await response.json();
        }
      } catch (error) {
        fail("venues: could not load pairs: " + (error instanceof Error ? error.message : String(error)), 1);
      }
      const parsed = parseDexScreenerPairs(payload, mint);
      const summary = summariseDexVenues(parsed.pairs);
      if (summary.venues.length === 0) fail("venues: no pairs for " + mint, 1);
      process.stdout.write(
        renderVenueSpread({
          mint,
          venues: summary.venues,
          spread: summary.spread,
          pairs: parsed.pairs.length,
          unpriced: parsed.pairs.filter((pair) => pair.priceUsd === null).length,
          capturedAt: new Date().toISOString(),
        }) + String.fromCharCode(10),
      );
      return;
    }

    const flags = readSeriesFlags(process.argv.slice(2), { watchSeconds: 0, server: "" });
    await runBasis(args.target, args.json, process.argv.includes("--chain"), flags.watchSeconds, flags.outPath, flags.summaryPath);
    return;
  }

  const rpcUrl = args.rpcUrl.length > 0 ? args.rpcUrl : "https://api.mainnet-beta.solana.com";
  const rpc = new SolanaRpc({
    endpoint: rpcUrl,
    maxRetries: 3,
    requestsPerSecond: 4,
  });

  try {
    if (args.command === "capture") {
      await runCapture(rpc, args.target, args.json);
      return;
    }
    if (args.command === "curve") {
      const accountAt = process.argv.indexOf("--account");
    await runCurve(rpc, args.target, args.json, accountAt >= 0 ? (process.argv[accountAt + 1] ?? "") : "");
      return;
    }
    if (args.command === "prices") {
      if (args.target !== "SOL/USDC" && args.target !== "sol/usdc") fail("prices supports SOL/USDC only for now", 2);
      const fixtureAt = process.argv.indexOf("--fixture");
      const alertAt = process.argv.indexOf("--alert-bps");
      const watchAt = process.argv.indexOf("--watch");
      const iterationsAt = process.argv.indexOf("--iterations");
      const alertBps = alertAt >= 0 ? Number(process.argv[alertAt + 1] ?? "0") : 0;
      const watchSeconds = watchAt >= 0 ? Number(process.argv[watchAt + 1] ?? "0") : 0;
      const iterations = iterationsAt >= 0 ? Number(process.argv[iterationsAt + 1] ?? "0") : 0;
      const fixturePath = fixtureAt >= 0 ? (process.argv[fixtureAt + 1] ?? "") : "";
      const readQuotes = async () => {
        if (fixturePath.length === 0) return readSolUsdcChainQuotes(rpc);
        if (!existsSync(fixturePath)) fail("prices: no such fixture: " + fixturePath, 2);
        try {
          const fixture = JSON.parse(readFileSync(fixturePath, "utf8")) as { quotes?: Array<{ venue?: string; pool?: string; price?: number }> };
          if (!Array.isArray(fixture.quotes) || fixture.quotes.length < 2) fail("prices: fixture needs at least two quotes", 2);
          return fixture.quotes.map((quote) => ({ venue: String(quote.venue) as never, pool: String(quote.pool), price: Number(quote.price) }));
        } catch (error) {
          if (error instanceof Error && error.message.startsWith("prices:")) throw error;
          fail("prices: could not read fixture: " + (error instanceof Error ? error.message : String(error)), 2);
        }
      };
      if (watchSeconds > 0) {
        if (watchSeconds > 3600) fail("prices: --watch needs 1..3600 seconds", 2);
        let previousAbove = false;
        const polls = iterations > 0 ? iterations : 12;
        for (let poll = 0; poll < polls; poll += 1) {
          await new Promise((resolve) => setTimeout(resolve, watchSeconds * 1_000));
          const quotes = await readQuotes();
          const summary = summarizeQuotes(quotes);
          const alert: ReturnType<typeof spreadAlert> | null = alertBps > 0 ? spreadAlert(quotes, alertBps, previousAbove) : null;
          if (alert !== null) previousAbove = alert.above;
          process.stdout.write("poll " + (poll + 1) + ": spread " + summary.spreadBps.toFixed(1) + " bps" + (alert === null ? "" : alert.fire ? " SIGNAL " + alert.text : " (no new signal: " + alert.reason + ")") + String.fromCharCode(10));
          if (iterations > 0 && poll + 1 >= iterations) break;
        }
        return;
      }
      const quotes = await readQuotes();
      const summary = summarizeQuotes(quotes);
      const alert: ReturnType<typeof spreadAlert> | null = alertBps > 0 ? spreadAlert(quotes, alertBps, false) : null;
      if (args.json) {
        process.stdout.write(JSON.stringify({ pair: "SOL/USDC", quotes, ...summary, capturedAt: new Date().toISOString(), alert }, null, 2) + String.fromCharCode(10));
      } else {
        for (const quote of quotes) process.stdout.write(quote.venue.padEnd(20) + quote.price.toFixed(4) + "  " + quote.pool + String.fromCharCode(10));
        process.stdout.write("spread " + summary.spreadBps.toFixed(1) + " bps  (low " + summary.low.toFixed(4) + ", high " + summary.high.toFixed(4) + ")" + String.fromCharCode(10));
        if (alert !== null) process.stdout.write((alert.fire ? "SIGNAL " + alert.text : "no signal: " + alert.reason) + String.fromCharCode(10));
      }
      return;
    }
    if (args.command === "launchlab") {
      const fixtureAt = process.argv.indexOf("--fixture");
      const watchAt = process.argv.indexOf("--watch");
      const iterationsAt = process.argv.indexOf("--iterations");
      const watchSeconds = watchAt >= 0 ? Number(process.argv[watchAt + 1] ?? "0") : 0;
      const iterations = iterationsAt >= 0 ? Number(process.argv[iterationsAt + 1] ?? "0") : 0;
      await runLaunchlab(rpc, args.target, args.json, fixtureAt >= 0 ? (process.argv[fixtureAt + 1] ?? "") : "", watchSeconds, iterations);
      return;
    }
    if (args.command === "moonshot") {
      const fixtureAt = process.argv.indexOf("--fixture");
      await runMoonshot(rpc, args.target, args.json, fixtureAt >= 0 ? (process.argv[fixtureAt + 1] ?? "") : "");
      return;
    }
    if (args.command === "origin") {
      const pagesAt = process.argv.indexOf("--pages");
      const pages = pagesAt >= 0 ? Number(process.argv[pagesAt + 1] ?? "3") : 3;
      if (!Number.isInteger(pages) || pages <= 0) fail("usage: bark-recon origin <address> [--pages 3] [--json]", 2);
      const result = await findOriginPrograms(rpc, args.target, pages);
      const labelled = labelPrograms(result.programs);
      if (args.json) {
        process.stdout.write(JSON.stringify({ ...result, labelledPrograms: labelled }, null, 2) + String.fromCharCode(10));
      } else {
        process.stdout.write("address    " + result.address + String.fromCharCode(10));
        process.stdout.write("walked     " + result.signaturesWalked + " signatures over " + result.pages + " page(s), reached end: " + result.reachedEnd + String.fromCharCode(10));
        process.stdout.write("earliest   " + (result.earliestSignature ?? "none") + String.fromCharCode(10));
        process.stdout.write("programs   " + (labelled.length === 0 ? "none decoded" : labelled.map((entry) => (entry.known ? entry.label + " (" + entry.id + ")" : "unknown " + entry.id)).join(", ")) + String.fromCharCode(10));
        if (!result.reachedEnd) process.stdout.write("note       creation not reached; raise --pages or pick a younger address" + String.fromCharCode(10));
      }
      return;
    }
    if (args.command === "demo") {
      const walletAt = process.argv.indexOf("--wallet");
      const outAt = process.argv.indexOf("--out");
      const serverAt = process.argv.indexOf("--server");
      const apiBase = serverAt >= 0 ? (process.argv[serverAt + 1] ?? "http://127.0.0.1:8080") : "http://127.0.0.1:8080";
      const out = outAt >= 0 ? (process.argv[outAt + 1] ?? ".bark-demo.html") : ".bark-demo.html";
      const wallet = walletAt >= 0 ? (process.argv[walletAt + 1] ?? "") : "";
      const mintAt = process.argv.indexOf("--mint");
      const mint = mintAt >= 0 ? (process.argv[mintAt + 1] ?? "") : args.target;
      const believeAt = process.argv.indexOf("--believe");
      let believe: ReturnType<typeof parseBelieveCoinRecord> | undefined;
      if (believeAt >= 0) {
        const believePath = process.argv[believeAt + 1] ?? "";
        if (!existsSync(believePath)) fail("demo: no such believe record: " + believePath, 2);
        try {
          believe = parseBelieveCoinRecord(JSON.parse(readFileSync(believePath, "utf8")));
        } catch (error) {
          fail("demo: " + (error instanceof Error ? error.message : String(error)), 2);
        }
      }
      const sampleAlert = sentimentAlert("AbCYsiWBRxk4JpU1mveQ231pUjE2YgTrqGxaRE5cpump", { score: -0.82, posts: 9, authors: 6, confidence: 0.9, bullish: 0, bearish: 9 });
      const alerts = sampleAlert === null ? [] : [{ title: "Sentiment rule fires (preview)", delivery: sentimentDelivery(sampleAlert, { channels: ["telegram"], at: 1_700_000_000 }) }];
      try {
        writeFileSync(out, renderDemoPage({ apiBase, mint, wallet, alerts, ...(believe === undefined ? {} : { believe }) }));
      } catch (error) {
        fail("demo failed: " + (error instanceof Error ? error.message : String(error)), 2);
      }
      process.stdout.write("wrote " + out + String.fromCharCode(10));
      return;
    }
    if (args.command === "holders") {
      const fixtureAt = process.argv.indexOf("--fixture");
    await runHolders(rpc, args.target, args.json, fixtureAt >= 0 ? (process.argv[fixtureAt + 1] ?? "") : "", process.argv.includes("--full"));
      return;
    }
    if (args.command === "quote") {
      const inputMint = args.target;
      const outputMint = args.extra[0] ?? "";
      const amount = args.extra[1] ?? "";
      if (outputMint === "" || amount === "") {
        fail("usage: bark-recon quote <inputMint> <outputMint> <amount> [--taker <pubkey>]", 2);
      }
      await runQuote(inputMint, outputMint, amount, args.taker, args.json);
      return;
    }
    if (args.command === "risk") {
      await runRisk(args.target, args.json);
      return;
    }
    if (args.command === "pool") {
      await runPool(rpc, args.target, args.json);
      return;
    }
    if (args.command === "watch") {
      await runWatch(args.seconds, args.json);
      return;
    }
    fail("unknown command: " + args.command + String.fromCharCode(10) + USAGE, 2);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const hint = message.includes("429")
      ? String.fromCharCode(10) +
        "hint: the public RPC throttles holder and account queries. Point SOLANA_RPC_URL or --rpc at your own endpoint."
      : "";
    fail(message + hint, 1);
  }
}

void main();
