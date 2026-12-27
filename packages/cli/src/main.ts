#!/usr/bin/env node
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { legacyArgs, USAGE } from "./legacy-args.js";
import { SolanaRpc } from "@bark/solana";
import { JupiterSwapV2Venue } from "@bark/venues";
import { renderOrder } from "./providers.js";
import { fail, type Args } from "./commands/shared.js";
import { commandResolve } from "./commands/resolve.js";
import { commandPage } from "./commands/page.js";
import { commandSentiment } from "./commands/sentiment.js";
import { commandPnlcard } from "./commands/pnlcard.js";
import { commandLeaderboard } from "./commands/leaderboard.js";
import { commandLiqalert } from "./commands/liqalert.js";
import { commandBelieve } from "./commands/believe.js";
import { commandAlerts } from "./commands/alerts.js";
import { commandLabel } from "./commands/label.js";
import { commandLag } from "./commands/lag.js";
import { commandBasis } from "./commands/basis.js";
import { commandCapture } from "./commands/capture.js";
import { commandCurve } from "./commands/curve.js";
import { commandPrices } from "./commands/prices.js";
import { commandLaunchlab } from "./commands/launchlab.js";
import { commandMoonshot } from "./commands/moonshot.js";
import { commandOrigin } from "./commands/origin.js";
import { commandDemo } from "./commands/demo.js";
import { commandHolders } from "./commands/holders.js";
import { commandRisk } from "./commands/risk.js";
import { commandPool } from "./commands/pool.js";
import { commandWatch } from "./commands/watch.js";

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

async function main(): Promise<void> {
  const args: Args | null = legacyArgs(process.argv.slice(2));
  if (args === null) return;

  // basis needs no RPC: it is a public venue read, so it runs before any endpoint is chosen
  if (args.command === "resolve") {
    await commandResolve(args);
    return;
  }

  if (args.command === "page") {
    await commandPage(args);
    return;
  }

  if (args.command === "sentiment") {
    await commandSentiment(args);
    return;
  }

  if (args.command === "pnlcard") {
    await commandPnlcard(args);
    return;
  }

  if (args.command === "leaderboard") {
    await commandLeaderboard(args);
    return;
  }

  if (args.command === "liqalert") {
    await commandLiqalert(args);
    return;
  }

  if (args.command === "believe") {
    await commandBelieve(args);
    return;
  }

  if (args.command === "alerts") {
    // `alerts from` reads holders from any --rpc endpoint it is given: the same opt-in applies to each one.
    if (args.target === "from") {
      process.argv.forEach((flag, index) => { if (flag === "--rpc") readableEndpoint(process.argv[index + 1] ?? ""); });
    }
    await commandAlerts(args);
    return;
  }

  if (args.command === "label") {
    await commandLabel(args);
    return;
  }

  if (args.command === "lag") {
    await commandLag(args);
    return;
  }

  if (args.command === "basis") {
    await commandBasis(args);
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
      await commandCapture(args, rpc);
      return;
    }
    if (args.command === "curve") {
      await commandCurve(args, rpc);
      return;
    }
    if (args.command === "prices") {
      await commandPrices(args, rpc);
      return;
    }
    if (args.command === "launchlab") {
      await commandLaunchlab(args, rpc);
      return;
    }
    if (args.command === "moonshot") {
      await commandMoonshot(args, rpc);
      return;
    }
    if (args.command === "origin") {
      await commandOrigin(args, rpc);
      return;
    }
    if (args.command === "demo") {
      await commandDemo(args);
      return;
    }
    if (args.command === "holders") {
      await commandHolders(args, rpc);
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
      await commandRisk(args);
      return;
    }
    if (args.command === "pool") {
      await commandPool(args, rpc);
      return;
    }
    if (args.command === "watch") {
      await commandWatch(args, rpcUrl);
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
