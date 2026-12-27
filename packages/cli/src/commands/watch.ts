import { PumpLaunchWatcher } from "@bark/pumpfun";
import { join } from "node:path";
import { terminalText } from "../format.js";
import { type Args, serializeJson } from "./shared.js";

/**
 * The websocket endpoint of the RPC endpoint the CLI chose (CLAUDE-web-embed-cli-003): wss for https,
 * ws for http, and the next port when one is given, because a local validator serves RPC on 8899 and
 * its websocket on 8900. Host, path and query are kept, so the feed reads the cluster the RPC reads.
 */
function socketEndpoint(rpcUrl: string): string {
  const url = new URL(rpcUrl);
  if (url.protocol === "https:" || url.protocol === "http:") {
    url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
    if (url.port !== "") url.port = String(Number(url.port) + 1);
  }
  return url.href;
}

/** A reader that closes stderr loses the messages, not the launches: without this the next message ends the command. */
const ignoreClosedStderr = (): void => {};

async function runWatch(seconds: number, json: boolean, rpcUrl: string): Promise<void> {
  process.stderr.off("error", ignoreClosedStderr).on("error", ignoreClosedStderr);
  const launches: string[] = [];
  const watcher = new PumpLaunchWatcher({
    url: socketEndpoint(rpcUrl),
    onLaunch: (launch) => {
      launches.push(launch.mint.toBase58());
      if (json) {
        process.stdout.write(serializeJson({
          signature: launch.signature,
          mint: launch.mint.toBase58(),
          symbol: launch.symbol,
          name: launch.name,
          curve: launch.bondingCurve.toBase58(),
          creator: launch.creator.toBase58(),
        }, 0));
        return;
      }
      process.stdout.write(
        [
          "LAUNCH  " + terminalText(launch.symbol) + "  " + terminalText(launch.name),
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

/** `rpcUrl` is the endpoint main.ts already chose and checked against the mainnet-read opt-in. */
async function commandWatch(args: Args, rpcUrl: string): Promise<void> {
      await runWatch(args.seconds, args.json, rpcUrl);
      return;
    }

export { commandWatch };
