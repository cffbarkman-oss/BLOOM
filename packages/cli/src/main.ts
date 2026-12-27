#!/usr/bin/env node
import { AsyncLocalStorage } from "node:async_hooks";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { legacyArgs, USAGE } from "./legacy-args.js";
import { SolanaRpc } from "@bark/solana";
import { JupiterSwapV2Venue } from "@bark/venues";
import { renderOrder } from "./providers.js";
import { fail, type Args } from "./commands/shared.js";

// TODO(frontier: F16) AUD-033: the protected quote adapter below still uses
// its legacy exact-string formatting. The read-only command modules use
// serializeJson from commands/shared; quote must join that path only after
// the protected quote response and denomination contract is reviewed.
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
      swapMode: order.swapMode,
      inputMint: order.inputMint,
      outputMint: order.outputMint,
      feeSubtotalLamports: order.totalLamportCost.toString(),
      nativeFundedLamports: order.nativeFundedLamports?.toString() ?? null,
      totalLamportCost: order.totalLamportCost.toString(),
      lastValidBlockHeight: order.lastValidBlockHeight.toString(),
      route: order.routePlan.map((step) => step.label),
    }, null, 2) + String.fromCharCode(10));
    return;
  }
  process.stdout.write(renderOrder(order, null) + String.fromCharCode(10));
}

// Each invocation runs its handler inside an async-local scope holding its own argument snapshot, and process.argv
// reads that snapshot only while the handler's own code runs. process.argv is never assigned by dispatch.
// A callback that a handler schedules (setImmediate, timers) inherits the scope, but once control has returned to the
// caller such a callback runs on top of the entry module, the test runner or user code, never on top of a command
// module. In that case process.argv is the caller's real array, so a later invocation started there reads its own
// arguments. packages/cli/src/entry.ts saves and restores process.argv around route(); those reads and writes always
// use the real array.
const argvScope = new AsyncLocalStorage<string[]>();
let backingArgv = process.argv;
const COMMAND_FRAME = /\/packages\/cli\/(?:dist\/)?src\/(?:main|commands\/[^/]+)\.js/;
const ENTRY_FRAME = /\/packages\/cli\/(?:dist\/)?src\/entry\.js/;

function readFromEntry(): boolean {
  const lines = (new Error().stack ?? "").split("\n").slice(2);
  for (const line of lines) {
    if (ENTRY_FRAME.test(line)) return true;
    if (COMMAND_FRAME.test(line)) return false;
  }
  return true;
}

Object.defineProperty(process, "argv", {
  configurable: true,
  enumerable: true,
  get(): string[] {
    const scoped = argvScope.getStore();
    if (scoped === undefined || readFromEntry()) return backingArgv;
    return scoped;
  },
  set(value: string[]) {
    backingArgv = value;
  },
});

function runWithArgv<T>(argv: readonly string[], fn: () => Promise<T>): Promise<T> {
  return argvScope.run([...argv], fn);
}

async function main(): Promise<void> {
  const argv = [...backingArgv];
  const args: Args | null = legacyArgs(argv.slice(2));
  if (args === null) return;

  // basis needs no RPC: it is a public venue read, so it runs before any endpoint is chosen
  if (args.command === "resolve") {
    const mod = await import("./commands/resolve.js"); await runWithArgv(argv, () => mod.commandResolve(args));
    return;
  }

  if (args.command === "page") {
    const mod = await import("./commands/page.js"); await runWithArgv(argv, () => mod.commandPage(args));
    return;
  }

  if (args.command === "sentiment") {
    const mod = await import("./commands/sentiment.js"); await runWithArgv(argv, () => mod.commandSentiment(args));
    return;
  }

  if (args.command === "pnlcard") {
    const mod = await import("./commands/pnlcard.js"); await runWithArgv(argv, () => mod.commandPnlcard(args));
    return;
  }

  if (args.command === "leaderboard") {
    const mod = await import("./commands/leaderboard.js"); await runWithArgv(argv, () => mod.commandLeaderboard(args));
    return;
  }

  if (args.command === "liqalert") {
    const mod = await import("./commands/liqalert.js"); await runWithArgv(argv, () => mod.commandLiqalert(args));
    return;
  }

  if (args.command === "believe") {
    const mod = await import("./commands/believe.js"); await runWithArgv(argv, () => mod.commandBelieve(args));
    return;
  }

  if (args.command === "alerts") {
    // `alerts from` reads holders from any --rpc endpoint it is given: the same opt-in applies to each one.
    if (args.target === "from") {
      argv.forEach((flag, index) => { if (flag === "--rpc") readableEndpoint(argv[index + 1] ?? ""); });
    }
    const mod = await import("./commands/alerts.js"); await runWithArgv(argv, () => mod.commandAlerts(args, argv));
    return;
  }

  if (args.command === "label") {
    const mod = await import("./commands/label.js"); await runWithArgv(argv, () => mod.commandLabel(args));
    return;
  }

  if (args.command === "lag") {
    const mod = await import("./commands/lag.js"); await runWithArgv(argv, () => mod.commandLag(args));
    return;
  }

  if (args.command === "basis") {
    const mod = await import("./commands/basis.js"); await runWithArgv(argv, () => mod.commandBasis(args));
    return;
  }

  const rpcUrl = readableEndpoint(args.rpcUrl.length > 0 ? args.rpcUrl : DEVNET_RPC);
  const rpc = new SolanaRpc({
    endpoint: rpcUrl,
    maxRetries: 3,
    requestsPerSecond: 4,
  });

  try {
    if (args.command === "capture") {
      const mod = await import("./commands/capture.js"); await runWithArgv(argv, () => mod.commandCapture(args, rpc));
      return;
    }
    if (args.command === "curve") {
      const mod = await import("./commands/curve.js"); await runWithArgv(argv, () => mod.commandCurve(args, rpc));
      return;
    }
    if (args.command === "prices") {
      const mod = await import("./commands/prices.js"); await runWithArgv(argv, () => mod.commandPrices(args, rpc));
      return;
    }
    if (args.command === "launchlab") {
      const mod = await import("./commands/launchlab.js"); await runWithArgv(argv, () => mod.commandLaunchlab(args, rpc));
      return;
    }
    if (args.command === "moonshot") {
      const mod = await import("./commands/moonshot.js"); await runWithArgv(argv, () => mod.commandMoonshot(args, rpc));
      return;
    }
    if (args.command === "origin") {
      const mod = await import("./commands/origin.js"); await runWithArgv(argv, () => mod.commandOrigin(args, rpc));
      return;
    }
    if (args.command === "demo") {
      const mod = await import("./commands/demo.js"); await runWithArgv(argv, () => mod.commandDemo(args));
      return;
    }
    if (args.command === "holders") {
      const mod = await import("./commands/holders.js"); await runWithArgv(argv, () => mod.commandHolders(args, rpc));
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
      const mod = await import("./commands/risk.js"); await runWithArgv(argv, () => mod.commandRisk(args));
      return;
    }
    if (args.command === "pool") {
      const mod = await import("./commands/pool.js"); await runWithArgv(argv, () => mod.commandPool(args, rpc));
      return;
    }
    if (args.command === "watch") {
      const mod = await import("./commands/watch.js"); await runWithArgv(argv, () => mod.commandWatch(args, rpcUrl));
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

/** Devnet first (owner Q8, 7 Dec 2026): with no --rpc and no SOLANA_RPC_URL the CLI reads the public devnet root. */
const DEVNET_RPC = "https://api.devnet.solana.com";

/**
 * The RPC endpoint the CLI may read (CLAUDE-decoders-013, CLAUDE-web-embed-cli-003). Without the exact
 * BARK_MAINNET_READ=1 opt-in it uses only an endpoint that cannot be mainnet: a loopback host (a local
 * validator), the public devnet root, or a reserved `.invalid` name, which never resolves (RFC 6761).
 * A URL does not prove any other provider's cluster, so every other endpoint counts as possibly mainnet
 * and is refused with exit 2 before any request. The opt-in allows public read-only data only (6 Dec #4).
 */
function readableEndpoint(endpoint: string): string {
  if (process.env.BARK_MAINNET_READ === "1") return endpoint;
  let url: URL | null = null;
  try {
    url = new URL(endpoint);
  } catch {
    // not a URL, so not a known devnet or local endpoint either
  }
  const host = url === null ? "" : url.hostname.toLowerCase();
  const web = url !== null && (url.protocol === "http:" || url.protocol === "https:");
  const local = host === "127.0.0.1" || host === "localhost" || host === "[::1]";
  const devnet = url !== null && url.protocol === "https:" && host === "api.devnet.solana.com" && url.port === "";
  if (web && (local || devnet || host.endsWith(".invalid"))) return endpoint;
  fail("refused: " + (url === null ? "the endpoint" : url.host) + " is not the public devnet root or a local validator," +
    " so it may be mainnet; set BARK_MAINNET_READ=1 to allow public read-only mainnet data", 2);
}

/** Legacy command runner. entry.ts calls this for non-read commands. */
export async function runMain(): Promise<void> {
  await main();
}

const invokedDirectly = process.argv[1] !== undefined &&
  fileURLToPath(import.meta.url) === resolve(process.argv[1]);
if (invokedDirectly) void main();
