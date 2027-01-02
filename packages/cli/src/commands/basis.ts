import { quoteDenomination } from "@bark/solana";
import { BackpackVenue, JupiterSwapVenue, parseBackpackAssets, resolveToken } from "@bark/venues";
import { parseDexScreenerPairs, summariseDexVenues } from "@bark/venues";
import { baseSymbolOf, looksLikeMint, renderVenueSpread } from "../venues-cmd.js";
import { appendFileSync, readFileSync } from "node:fs";
import { basisSeriesLine, chainBasis, metricMismatch, parsePair, renderBasis, renderChainBasis, renderSeriesSummary, summarizeBasis, parseSeries, detectGaps, renderSeriesReport, type BasisSample } from "../basis.js";
import { sampleFor } from "@bark/series";
import { readSeriesFlags, runNotes } from "../series-cli.js";
import { fetchUnlessQuiet } from "../quiet-fetch.js";
import { type Args, fail, serializeJson } from "./shared.js";

const USDC_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";

const SOL_MINT = "So11111111111111111111111111111111111111112";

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
      process.stdout.write(serializeJson({ summary: summarizeBasis(parsed.samples), gaps: detectGaps(parsed.samples), malformed: parsed.malformed }));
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
      const watch = watchSeconds;
      if (watch > 0) {
        const outPath = outPathArg.length > 0 ? outPathArg : ".bark-basis.jsonl";
        // each sample re-reads both legs: sampling one fetch repeatedly measures the clock, not the spread
        let current: Omit<BasisSample, "at"> | null = null;
        const samples: BasisSample[] = [];
        const run = await sampleFor({
          intervalMs: 5000,
          durationMs: watch * 1000,
          read: async () => {
            current = null;
            const [freshTicker, freshQuote] = await Promise.all([
              venue.ticker("SOL_USDC"),
              new JupiterSwapVenue().quote({ inputMint: SOL_MINT, outputMint: USDC_MINT, amount: 1_000_000_000n, slippageBps: 50 }),
            ]);
            const freshChain = (Number(freshQuote.outAmount) / 1e6) / (Number(freshQuote.inAmount) / 1e9);
            const observation = chainBasis("SOL_USDC", Number(freshTicker.lastPrice), freshChain);
            const { bps, venuePrice, chainPrice } = observation;
            if (bps === null || venuePrice === null || chainPrice === null) return null;
            current = { bps, venuePrice, chainPrice };
            return bps;
          },
          onPoint: (point) => {
            // sampleFor delivers each point synchronously after its successful read.
            // Preserve both legs from that observation, not from a later read.
            if (current === null) throw new Error("basis observation unavailable");
            const sample: BasisSample = { at: point.at, ...current };
            appendFileSync(outPath, basisSeriesLine(point.at, sample) + String.fromCharCode(10));
            process.stdout.write(point.at + "  " + sample.venuePrice.toFixed(2) + " vs " + sample.chainPrice.toFixed(2) + "  " + (sample.bps > 0 ? "+" : "") + sample.bps.toFixed(1) + " bps" + String.fromCharCode(10));
            samples.push(sample);
          },
        });
        process.stdout.write(runNotes(run));
        const summary = summarizeBasis(samples);
        if (summary !== null) process.stdout.write(renderSeriesSummary(summary, outPath) + String.fromCharCode(10));
        return;
      }
      const [ticker, quote] = await Promise.all([
        venue.ticker("SOL_USDC"),
        new JupiterSwapVenue().quote({ inputMint: SOL_MINT, outputMint: USDC_MINT, amount: 1_000_000_000n, slippageBps: 50 }),
      ]);
      const venuePrice = Number(ticker.lastPrice);
      const chainPrice = (Number(quote.outAmount) / 1e6) / (Number(quote.inAmount) / 1e9);
      const compared = chainBasis("SOL_USDC", venuePrice, chainPrice);
      if (json) {
        process.stdout.write(serializeJson({
          ...compared, quote: { inAmount: quote.inAmount, outAmount: quote.outAmount, slippageBps: 50 },
          // Quote metadata comes from the returned mint, not the requested pair.
          quoteDenominations: {
            inAmount: quoteDenomination(quote.inputMint),
            outAmount: quoteDenomination(quote.outputMint, quote.outputMint === USDC_MINT ? 6 : undefined),
          },
          capturedAt: new Date().toISOString(),
        }));
        return;
      }
      process.stdout.write(renderChainBasis(compared, { solIn: 1, slippageBps: 50 }, new Date().toISOString()) + String.fromCharCode(10));
      return;
    }
    const basis = await venue.basis(parsed.base, parsed.quote);
    if (json) {
      process.stdout.write(serializeJson({ ...basis, capturedAt: new Date().toISOString() }));
      return;
    }
    process.stdout.write(renderBasis(basis, new Date().toISOString()) + String.fromCharCode(10));
  } catch (error) {
    fail("basis failed: " + (error instanceof Error ? error.message : String(error)), 1);
  }
}

async function commandBasis(args: Args, argv: readonly string[] = process.argv): Promise<void> {
    // Refused before any read, request or write: otherwise the run would silently ignore the flag.
    const watch = argv.includes("--watch");
    if (watch && !argv.includes("--chain")) fail("basis: --watch needs --chain", 2);
    // Not args.json: the legacy parser takes the word after --watch as its value, so it misses `--watch --json`.
    if (watch && argv.includes("--json")) fail("basis: --watch cannot be used with --json", 2);
    if (!watch && argv.includes("--out")) fail("basis: --out needs --watch", 2);
    const venuesAt = argv.indexOf("--venues");
    const venuesFileAt = argv.indexOf("--venues-file");
    if (venuesAt >= 0 || venuesFileAt >= 0) {
      const venuesValue = venuesAt >= 0 ? (argv[venuesAt + 1] ?? "") : "";
      // a bare --venues means "the pair I already gave"
      let mint = venuesValue.length > 0 && !venuesValue.startsWith("--") ? venuesValue : args.target;
      const filePath = venuesFileAt >= 0 ? (argv[venuesFileAt + 1] ?? "") : "";
      // a pair is what a user types; the venue source wants a mint
      let resolvedFrom: string | null = null;
      if (!looksLikeMint(mint)) {
        const symbol = baseSymbolOf(mint);
        const assetsPath = argv.indexOf("--assets") >= 0 ? (argv[argv.indexOf("--assets") + 1] ?? "") : "";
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
          // With --json, stdout holds the one document and nothing else.
          (args.json ? process.stderr : process.stdout).write("resolved " + symbol + " -> " + mint + String.fromCharCode(10));
        } catch (error) {
          fail("venues: could not resolve " + symbol + ": " + (error instanceof Error ? error.message : String(error)), 1);
        }
      }
      let payload;
      try {
        if (filePath.length > 0) {
          payload = JSON.parse(readFileSync(filePath, "utf8"));
        } else {
          const response = await fetchUnlessQuiet("https://api.dexscreener.com/latest/dex/tokens/" + mint, { "user-agent": "bark-recon/0.1" });
          if (!response.ok) fail("venues: dexscreener answered " + response.status, 1);
          payload = await response.json();
        }
      } catch (error) {
        fail("venues: could not load pairs: " + (error instanceof Error ? error.message : String(error)), 1);
      }
      const parsed = parseDexScreenerPairs(payload, mint);
      const summary = summariseDexVenues(parsed.pairs);
      if (parsed.skipped > 0) {
        process.stderr.write("venues: rejected pair rows " + parsed.skipped + " (scope or identity); report is incomplete" + String.fromCharCode(10));
      }
      if (summary.venues.length === 0) {
        fail(parsed.skipped > 0 ? "venues: no accepted pair observations for " + mint : "venues: no pairs for " + mint, 1);
      }
      const report = {
        mint,
        venues: summary.venues,
        spread: summary.spread,
        pairs: parsed.pairs.length,
        unpriced: parsed.pairs.filter((pair) => pair.priceUsd === null).length,
        capturedAt: new Date().toISOString(),
      };
      // Rendered for both outputs: it checks every field, so JSON never holds a figure that the text refuses.
      const text = renderVenueSpread(report);
      if (args.json) {
        // A total over no published figure is 0 but measures nothing: null here, as the text says "unknown".
        // With some pairs unknown the total is a floor, so both counts are printed.
        const venues = summary.venues.map((venue) => {
          const { pairs, liquidityUnknownPairs = 0, volume24hUnknownPairs = 0 } = venue;
          return {
            ...venue,
            liquidityUsd: liquidityUnknownPairs === pairs ? null : venue.liquidityUsd,
            volume24hUsd: volume24hUnknownPairs === pairs ? null : venue.volume24hUsd,
            liquidityUnknownPairs,
            volume24hUnknownPairs,
          };
        });
        process.stdout.write(serializeJson({ ...report, venues, rejectedPairs: parsed.skipped }));
        return;
      }
      process.stdout.write(text + String.fromCharCode(10));
      return;
    }

    // A bare --watch runs for 60 seconds, as the help says; 0 means no watch.
    const flags = readSeriesFlags(argv.slice(2), { watchSeconds: watch ? 60 : 0, server: "" });
    await runBasis(args.target, args.json, argv.includes("--chain"), flags.watchSeconds, flags.outPath, flags.summaryPath);
    return;
  }

export { commandBasis };
