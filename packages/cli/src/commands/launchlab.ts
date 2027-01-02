import { SolanaRpc, readProgramAccountData, quoteDenomination } from "@bark/solana";
import { existsSync, readFileSync } from "node:fs";
import { decodeRaydiumLaunchPool, graduationPercent, graduationSignal, graduationState, launchProgress, RAYDIUM_LAUNCHLAB_PROGRAM_ID,
  LAUNCHLAB_POOL_SIZE, LAUNCHLAB_POOL_DISCRIMINATOR } from "@bark/venues";
import { formatAmount } from "../format.js";
import { type Args, fail, numericFlag, serializeJson } from "./shared.js";

const launchLabPoolContract = {
  program: RAYDIUM_LAUNCHLAB_PROGRAM_ID,
  name: "LaunchLab pool",
  size: LAUNCHLAB_POOL_SIZE,
  discriminator: LAUNCHLAB_POOL_DISCRIMINATOR,
};

async function runLaunchlab(rpc: SolanaRpc, address: string, json: boolean, fixturePath = "", watchSeconds = 0, iterations = 0): Promise<void> {
  if (address.length === 0) fail("usage: bark-recon launchlab <pool> [--fixture <file>] [--json]", 2);
  let bytes: Uint8Array;
  if (fixturePath.length > 0) {
    // Offline layout inspection only: this raw fixture format does not establish program ownership.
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
    bytes = readProgramAccountData(account, launchLabPoolContract);
  }
  let pool = decodeRaydiumLaunchPool(bytes);
  let progress = launchProgress(pool);
  let state = graduationState(progress);
  let previous: typeof state | null = null;
  let signal = graduationSignal(previous, state, progress);
  if (watchSeconds > 0) {
    const polls = iterations > 0 ? iterations : 60;
    for (let poll = 0; poll < polls; poll += 1) {
      // Wait between readings, not before the first one. Poll 1 uses the opening read above: a second
      // read right after it can hit a provider's rate limit.
      if (poll > 0) await new Promise((resolve) => setTimeout(resolve, watchSeconds * 1_000));
      if (poll > 0 && fixturePath.length === 0) {
        const fresh = await rpc.getAccountInfo(address);
        if (fresh === null) fail("no account at " + address, 1);
        pool = decodeRaydiumLaunchPool(readProgramAccountData(fresh, launchLabPoolContract));
      }
      progress = launchProgress(pool);
      state = graduationState(progress);
      signal = graduationSignal(previous, state, progress);
      previous = state;
      process.stdout.write("poll " + (poll + 1) + ": " + state + ", " + graduationPercent(progress.progressPpm) + "%" + (signal.fire ? " SIGNAL " + signal.text : " (no new signal: " + signal.reason + ")") + String.fromCharCode(10));
      if (iterations > 0 && poll + 1 >= iterations) break;
    }
    return;
  }
  if (json) {
    process.stdout.write(serializeJson({
      pool: address,
      status: pool.status,
      baseMint: pool.baseMint,
      quoteMint: pool.quoteMint,
      baseDecimals: pool.baseDecimals,
      quoteDecimals: pool.quoteDecimals,
      virtualBase: pool.virtualBase,
      virtualQuote: pool.virtualQuote,
      realQuote: progress.realQuote,
      targetQuote: progress.targetQuote,
      progressBps: progress.progressBps,
      progressPpm: progress.progressPpm,
      state,
      eligible: progress.eligible,
      signal: { fire: signal.fire, text: signal.text, reason: signal.reason },
    }));
    return;
  }
  process.stdout.write("pool       " + address + String.fromCharCode(10));
  process.stdout.write("progress   " + graduationPercent(progress.progressPpm) + "% (" + progress.progressPpm + " ppm, " + progress.progressBps + " bps)" + String.fromCharCode(10));
  const quote = quoteDenomination(pool.quoteMint, pool.quoteDecimals);
  process.stdout.write("real       " + formatAmount(progress.realQuote, quote) + " of " + formatAmount(progress.targetQuote, quote) + String.fromCharCode(10));
  process.stdout.write("state      " + state + (progress.eligible ? " (eligible for migration, not migrated)" : "") + String.fromCharCode(10));
  process.stdout.write("signal     " + (signal.fire ? signal.text : "none: " + signal.reason) + String.fromCharCode(10));
}

async function commandLaunchlab(args: Args, rpc: SolanaRpc, argv: readonly string[] = process.argv): Promise<void> {
      const fixtureAt = argv.indexOf("--fixture");
      // An absent flag is 0 here: one reading, and the default number of polls.
      const watchSeconds = numericFlag(argv, "launchlab", "--watch", "1..3600 seconds", (seconds) => seconds >= 1 && seconds <= 3600) ?? 0;
      const iterations = numericFlag(argv, "launchlab", "--iterations", "a whole number of at least 1", (polls) => Number.isSafeInteger(polls) && polls >= 1) ?? 0;
      await runLaunchlab(rpc, args.target, args.json, fixtureAt >= 0 ? (argv[fixtureAt + 1] ?? "") : "", watchSeconds, iterations);
      return;
    }

export { commandLaunchlab };
