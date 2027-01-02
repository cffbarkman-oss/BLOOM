import { SolanaRpc } from "@bark/solana";
import { existsSync, readFileSync } from "node:fs";
import { spreadAlert, readSolUsdcChainQuotes, summarizeQuotes } from "@bark/venues";
import { type Args, fail, numericFlag, serializeJson } from "./shared.js";

async function commandPrices(args: Args, rpc: SolanaRpc, argv: readonly string[] = process.argv): Promise<void> {
      if (args.target !== "SOL/USDC" && args.target !== "sol/usdc") fail("prices supports SOL/USDC only for now", 2);
      const fixtureAt = argv.indexOf("--fixture");
      // An absent flag is 0 here: no alert, one reading, and the default number of polls.
      const alertBps = numericFlag(argv, "prices", "--alert-bps", "a number of bps above 0", (bps) => bps > 0) ?? 0;
      const watchSeconds = numericFlag(argv, "prices", "--watch", "1..3600 seconds", (seconds) => seconds >= 1 && seconds <= 3600) ?? 0;
      const iterations = numericFlag(argv, "prices", "--iterations", "a whole number of at least 1", (polls) => Number.isSafeInteger(polls) && polls >= 1) ?? 0;
      const fixturePath = fixtureAt >= 0 ? (argv[fixtureAt + 1] ?? "") : "";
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
        let previousAbove = false;
        const polls = iterations > 0 ? iterations : 12;
        for (let poll = 0; poll < polls; poll += 1) {
          // Wait between readings, not before the first one.
          if (poll > 0) await new Promise((resolve) => setTimeout(resolve, watchSeconds * 1_000));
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
        process.stdout.write(serializeJson({ pair: "SOL/USDC", quotes, ...summary, capturedAt: new Date().toISOString(), alert }));
      } else {
        for (const quote of quotes) process.stdout.write(quote.venue.padEnd(20) + quote.price.toFixed(4) + "  " + quote.pool + String.fromCharCode(10));
        process.stdout.write("spread " + summary.spreadBps.toFixed(1) + " bps  (low " + summary.low.toFixed(4) + ", high " + summary.high.toFixed(4) + ")" + String.fromCharCode(10));
        if (alert !== null) process.stdout.write((alert.fire ? "SIGNAL " + alert.text : "no signal: " + alert.reason) + String.fromCharCode(10));
      }
      return;
    }

export { commandPrices };
