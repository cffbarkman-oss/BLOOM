import { aggregateSentiment, parseSentimentPosts } from "@bark/market-intel";
import { existsSync, readFileSync } from "node:fs";
import { type Args, fail, serializeJson } from "./shared.js";

async function commandSentiment(args: Args, argv: readonly string[] = process.argv): Promise<void> {
    const valueOf = (flag: string): string => { const index = argv.indexOf(flag); return index >= 0 ? (argv[index + 1] ?? "") : ""; };
    if (!existsSync(args.target)) fail("sentiment: no such posts file: " + args.target, 2);
    const minFollowersRaw = Number(valueOf("--min-followers"));
    const sinceRaw = Number(valueOf("--since"));
    const options = {
      ...(Number.isFinite(minFollowersRaw) && minFollowersRaw > 0 ? { minFollowers: minFollowersRaw } : {}),
      ...(Number.isFinite(sinceRaw) && sinceRaw > 0 ? { since: sinceRaw } : {}),
    };
    const ingested = parseSentimentPosts(readFileSync(args.target, "utf8"));
    const summary = aggregateSentiment(ingested.posts, options);
    if (args.json) {
      process.stdout.write(serializeJson({ summary, skipped: ingested.skipped, duplicates: ingested.duplicates }));
      return;
    }
    process.stdout.write("posts " + summary.posts + " from " + summary.authors + " authors; score " + summary.score.toFixed(2) + "; confidence " + summary.confidence.toFixed(2) + "; skipped " + ingested.skipped + ", duplicates " + ingested.duplicates + String.fromCharCode(10));
    return;
  }

export { commandSentiment };
