import { PumpLaunchWatcher } from "@bark/pumpfun";
import { join } from "node:path";
import { terminalText } from "../format.js";
import { type Args, serializeJson } from "./shared.js";

async function runWatch(seconds: number, json: boolean): Promise<void> {
  const launches: string[] = [];
  const watcher = new PumpLaunchWatcher({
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

async function commandWatch(args: Args): Promise<void> {
      await runWatch(args.seconds, args.json);
      return;
    }

export { commandWatch };
