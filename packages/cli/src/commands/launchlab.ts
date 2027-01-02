import { SolanaRpc, readProgramAccountData } from "@bark/solana";
import { existsSync, readFileSync } from "node:fs";
import { decodeRaydiumLaunchPool, graduationPercent, graduationSignal, graduationState, launchProgress, RAYDIUM_LAUNCHLAB_PROGRAM_ID,
  LAUNCHLAB_POOL_SIZE, LAUNCHLAB_POOL_DISCRIMINATOR, type GraduationState, type RaydiumLaunchPool } from "@bark/venues";
import { formatAmount } from "../format.js";
import { type Args, fail, numericFlag, serializeJson } from "./shared.js";

const launchLabPoolContract = {
  program: RAYDIUM_LAUNCHLAB_PROGRAM_ID,
  name: "LaunchLab pool",
  size: LAUNCHLAB_POOL_SIZE,
  discriminator: LAUNCHLAB_POOL_DISCRIMINATOR,
};

// Offline layout inspection only. The fixture cannot establish program ownership.
function fixtureBytes(path: string): Uint8Array {
  if (!existsSync(path)) fail("launchlab: no such fixture: " + path, 2);
  try {
    const fixture = JSON.parse(readFileSync(path, "utf8")) as { dataBase64?: string };
    const data = Object.hasOwn(fixture, "dataBase64") ? fixture.dataBase64 : undefined;
    if (typeof data !== "string") fail("launchlab: fixture needs dataBase64", 2);
    return new Uint8Array(Buffer.from(data, "base64"));
  } catch (error) {
    if (error instanceof Error && error.message.startsWith("launchlab:")) throw error;
    fail("launchlab: could not read fixture: " + (error instanceof Error ? error.message : String(error)), 2);
  }
}

function stateLabel(state: GraduationState, status: number): string {
  return status === 1 ? state + " (waiting for migration)" : state;
}

async function runLaunchlab(rpc: SolanaRpc, address: string, json: boolean, fixturePath = "", watchSeconds = 0, iterations = 0): Promise<void> {
  if (address.length === 0) fail("usage: bark-recon launchlab <pool> [--fixture <file>] [--json]", 2);
  const fixture = fixturePath.length > 0 ? fixtureBytes(fixturePath) : null;
  if (watchSeconds > 0) {
    const polls = iterations > 0 ? iterations : 60;
    let last: { slot: number; pool: RaydiumLaunchPool; state: GraduationState } | undefined;
    for (let poll = 0; poll < polls; poll += 1) {
      if (poll > 0) await new Promise((resolve) => setTimeout(resolve, watchSeconds * 1_000));
      let slot = 0;
      let bytes = fixture;
      if (bytes === null) {
        const { slot: readSlot, value } = await rpc.getAccountInfoAt(address, "confirmed");
        if (value === null) fail("no account at " + address, 1);
        slot = readSlot;
        if (last && slot < last.slot) throw new Error("launchlab: stale pool slot");
        bytes = readProgramAccountData(value, launchLabPoolContract);
      }
      const pool = decodeRaydiumLaunchPool(bytes);
      const progress = launchProgress(pool);
      if (last) {
        const prior = last.pool;
        if (pool.baseMint !== prior.baseMint || pool.quoteMint !== prior.quoteMint ||
            pool.quoteDecimals !== prior.quoteDecimals || pool.totalQuoteFundRaising !== prior.totalQuoteFundRaising) {
          throw new Error("launchlab: pool identity changed");
        }
        if (progress.status < prior.status) throw new Error("launchlab: pool status regressed");
      }
      const state = graduationState(progress);
      const signal = graduationSignal(last?.state ?? null, state, progress);
      last = { slot, pool, state };
      process.stdout.write("poll " + (poll + 1) + ": " + stateLabel(state, progress.status) + ", " +
        graduationPercent(progress.progressPpm) + "%" + (signal.fire ? " SIGNAL " + signal.text : " (no new signal: " + signal.reason + ")") + String.fromCharCode(10));
    }
    return;
  }
  let bytes = fixture;
  if (bytes === null) {
    const account = await rpc.getAccountInfo(address);
    if (account === null) fail("no account at " + address, 1);
    bytes = readProgramAccountData(account, launchLabPoolContract);
  }
  const pool = decodeRaydiumLaunchPool(bytes);
  const progress = launchProgress(pool);
  const state = graduationState(progress);
  const signal = graduationSignal(null, state, progress);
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
  const { quote } = progress;
  const amount = (units: bigint) => formatAmount(units, quote, quote.decimals ?? undefined);
  process.stdout.write("real       " + amount(progress.realQuote) + " of " + amount(progress.targetQuote) + String.fromCharCode(10));
  process.stdout.write("state      " + stateLabel(state, progress.status) + String.fromCharCode(10));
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
