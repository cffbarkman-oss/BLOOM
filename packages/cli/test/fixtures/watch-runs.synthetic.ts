// Child process of watch-first-reading.synthetic.test.ts. It has its own process because the CLI's captured
// output and the test runner's report would otherwise share one stdout. Synthetic data, no network.
import { readFileSync, writeFileSync } from "node:fs";
import { RAYDIUM_LAUNCHLAB_PROGRAM_ID } from "@bark/venues";
import { main } from "../../src/entry.js";

/** One provider answer: account bytes in base64, no account, or an RPC error. */
export type Answer = { data: string } | "missing" | "down";

export interface Scenario {
  argv: string[];
  /** Answer to each provider request, in order; the last one repeats. */
  answers?: Answer[];
  /** The provider answers 429 to a request that comes sooner than this after the last one it answered. */
  minGapMs?: number;
  /** Quote fixture before the first poll and after each wait; the last one repeats. */
  quotes?: { path: string; readings: unknown[] };
}

export interface Run { code: number; lines: string[]; stderr: string; log: string[] }

/** Only the watch interval is faked: it moves the clock and returns at once. `log` is the order of events. */
async function run(scenario: Scenario, intervalMs: number): Promise<Run> {
  const log: string[] = [];
  const lines: string[] = [];
  let stderr = "";
  let clock = 0;
  let waits = 0;
  let requests = 0;
  let answeredAt = -Infinity;
  const at = <T>(values: T[], index: number): T => values[Math.min(index, values.length - 1)]!;
  const publish = () => {
    if (scenario.quotes) writeFileSync(scenario.quotes.path, JSON.stringify({ synthetic: true, quotes: at(scenario.quotes.readings, waits) }));
  };
  const real = { setTimeout: globalThis.setTimeout, now: Date.now, fetch: globalThis.fetch };
  globalThis.setTimeout = ((callback: () => void, delay?: number) => {
    if (delay !== intervalMs) return real.setTimeout(callback, delay);
    clock += delay;
    waits += 1;
    log.push("wait");
    publish();
    return real.setTimeout(callback, 0);
  }) as typeof setTimeout;
  Date.now = () => real.now() + clock;
  globalThis.fetch = async (_input, init) => {
    const request = JSON.parse(String(init?.body)) as { id: number; method: string; params: unknown[] };
    if (request.method !== "getAccountInfo" || request.params[0] !== scenario.argv[1]) throw new Error("unexpected synthetic fetch");
    if (Date.now() - answeredAt < (scenario.minGapMs ?? 0)) {
      log.push("429");
      return new Response("synthetic rate limit", { status: 429 });
    }
    answeredAt = Date.now();
    const answer = at<Answer>(scenario.answers ?? ["missing"], requests);
    requests += 1;
    log.push("request");
    const reply = { synthetic: true, jsonrpc: "2.0", id: request.id };
    if (answer === "down") return Response.json({ ...reply, error: { code: -32000, message: "synthetic outage" } });
    return Response.json({ ...reply, result: { context: { slot: 1 }, value: answer === "missing" ? null : {
      owner: RAYDIUM_LAUNCHLAB_PROGRAM_ID, data: [answer.data, "base64"],
      executable: false, lamports: 1, rentEpoch: 0, space: Buffer.from(answer.data, "base64").length,
    } } });
  };
  try {
    publish();
    const code = await main(scenario.argv, {
      stdout: { write(chunk) { lines.push(chunk); log.push("line"); } },
      stderr: { write(chunk) { stderr += chunk; } },
    });
    return { code, lines, stderr, log };
  } finally {
    globalThis.setTimeout = real.setTimeout;
    Date.now = real.now;
    globalThis.fetch = real.fetch;
  }
}

const input = JSON.parse(readFileSync(0, "utf8")) as { intervalMs: number; scenarios: Scenario[] };
const runs: Run[] = [];
for (const scenario of input.scenarios) runs.push(await run(scenario, input.intervalMs));
process.stdout.write(JSON.stringify(runs));
