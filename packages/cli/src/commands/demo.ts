import { parseBelieveCoinRecord } from "@bark/tokenpage";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { renderDemoPage } from "@bark/tokenpage";
import { sentimentAlert, sentimentDelivery } from "@bark/alerts";
import { type Args, fail } from "./shared.js";

async function commandDemo(args: Args): Promise<void> {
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

export { commandDemo };
