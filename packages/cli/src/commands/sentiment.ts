import { aggregateSentiment, parseSentimentPosts } from "@bark/market-intel";
import { existsSync, readFileSync } from "node:fs";
import { type Args, fail, numericFlag, serializeJson } from "./shared.js";

/** 9999-12-31T23:59:59Z. A larger value is a time in milliseconds, which would leave out every post. */
const LAST_UNIX_SECOND = 253_402_300_799;

async function commandSentiment(args: Args, argv: readonly string[] = process.argv): Promise<void> {
    if (!existsSync(args.target)) fail("sentiment: no such posts file: " + args.target, 2);
    const minFollowers = numericFlag(argv, "sentiment", "--min-followers", "a whole number of followers", Number.isSafeInteger) ?? 0;
    const since = numericFlag(argv, "sentiment", "--since", "a Unix time in whole seconds", (at) => Number.isInteger(at) && at <= LAST_UNIX_SECOND) ?? 0;
    const ingested = parseSentimentPosts(readFileSync(args.target, "utf8"));
    const summary = aggregateSentiment(ingested.posts, { minFollowers, since });
    if (args.json) {
      process.stdout.write(serializeJson({ summary, skipped: ingested.skipped, duplicates: ingested.duplicates }));
      return;
    }
    process.stdout.write("posts " + summary.posts + " from " + summary.authors + " authors; score " + summary.score.toFixed(2) + "; confidence " + summary.confidence.toFixed(2) + "; skipped " + ingested.skipped + ", duplicates " + ingested.duplicates + String.fromCharCode(10));
    return;
  }

export { commandSentiment };
