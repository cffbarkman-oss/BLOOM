import { LiquidityWatch, withLockedLiquidityState } from "@bark/alerts";
import { measureDexScreenerPairs } from "@bark/venues";
import { readFileSync } from "node:fs";
import { type Args, fail, numericFlag, serializeJson } from "./shared.js";

async function commandLiqalert(args: Args, argv: readonly string[] = process.argv): Promise<void> {
    const valueOf = (flag: string): string => { const index = argv.indexOf(flag); return index >= 0 ? (argv[index + 1] ?? "") : ""; };
    const mint = args.target;
    if (mint.length < 32) fail("liqalert: needs a mint", 2);
    const recoverBaseline = argv.includes("--recover-baseline");
    // Without its value, --state would use the default file and --fixture would ask the live provider.
    // Recovery must be intentional, so it checks the threshold here too; otherwise numericFlag does that below.
    const needValue = recoverBaseline ? ["--state", "--fixture", "--min-drop-bps"] : ["--state", "--fixture"];
    for (const [index, flag] of argv.entries()) {
      if (!needValue.includes(flag)) continue;
      const value = argv[index + 1];
      // The legacy flag scanner cannot distinguish a flag-shaped argument from a missing value.
      if (value === undefined || value.trim().length === 0 || value.startsWith("--")) {
        fail("liqalert: " + flag + " needs a value" + (recoverBaseline ? " before recovering a baseline" : ""), 2);
      }
    }
    const statePath = valueOf("--state").length > 0 ? valueOf("--state") : ".bark-watch.json";
    // Checked before the state file is locked or read. The watch itself holds the default threshold.
    const minDropBps = numericFlag(argv, "liqalert", "--min-drop-bps", "a number of bps within 0..10000", (bps) => bps >= 0 && bps <= 10_000);
    const options = minDropBps === undefined ? {} : { minDropBps };
    let usd: number | null;
    let alert: ReturnType<LiquidityWatch["observe"]>;
    try {
      ({ usd, alert } = await withLockedLiquidityState(statePath, async (_path, save, watch) => {
        const fixture = valueOf("--fixture");
        let payload: unknown;
        if (fixture.length > 0) {
          const parsed: unknown = JSON.parse(readFileSync(fixture, "utf8"));
          // Legacy fixture arrays are accepted, but still require scoped pair identity.
          payload = Array.isArray(parsed) ? { pairs: parsed } : parsed;
        } else {
          const response = await fetch("https://api.dexscreener.com/latest/dex/tokens/" + mint, {
            headers: { "user-agent": "bark-recon/0.1" }, signal: AbortSignal.timeout(15000),
          });
          if (!response.ok) throw new Error("liquidity HTTP status " + response.status);
          payload = await response.json();
        }
        const observation = measureDexScreenerPairs(payload, mint, false);
        if (observation.status === "unavailable") {
          throw new Error("liquidity observation " + observation.reason);
        }
        const usd = observation.status === "empty" ? null : observation.value.liquidityUsd;
        const alert = watch.observe(mint, usd, Math.floor(Date.now() / 1000));
        if (usd !== null) save(watch);
        return { usd, alert };
      }, {
        watchOptions: options,
        ...(recoverBaseline ? { recovery: { report: (message) => process.stderr.write("liqalert: " + message + "\n") } } : {}),
      }));
    } catch (error) {
      fail("liqalert: " + (error instanceof Error ? error.message : String(error)), 2);
    }
    // An unavailable observation has the same status regardless of rendering.
    if (usd === null) process.exitCode = 1;
    if (args.json) {
      process.stdout.write(serializeJson({ mint, liquidityUsd: usd, alert }));
      return;
    }
    if (usd === null) {
      process.stdout.write("no pair for " + mint + String.fromCharCode(10));
      return;
    }
    process.stdout.write(alert === null ? "no alert: " + mint + " at $" + Math.round(usd) + String.fromCharCode(10) : "alert: " + alert.message + String.fromCharCode(10));
    return;
  }

export { commandLiqalert };
