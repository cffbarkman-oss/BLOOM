import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

// Run the actual CLI entry points in isolated child processes with synthetic discovery responses.
// Only the first DexScreener observation fails; the remaining two must still be labelled honestly.
const mockedSampler = `
import { writeFileSync } from "node:fs";
const [script, file, failure, ...flags] = process.argv.slice(1);
process.argv = [process.execPath, script, "--file", file, ...flags];
const mints = [1, 2, 3].map(i => Buffer.alloc(32, i));
const pairRequests = [];
let accountRequests = 0;
function createEvent(i) {
  // Read-only log fixture: CreateEvent discriminator, empty strings and zeroed fields, unique mint.
  const event = Buffer.alloc(272);
  event.write("1b72a94ddeeb6376", 0, "hex");
  mints[i].copy(event, 20);
  return "Program data: " + event.toString("base64");
}
globalThis.fetch = async (url, options) => {
  if (url.startsWith("https://api.dexscreener.com/latest/dex/tokens/")) {
    pairRequests.push(url.split("/").at(-1));
    switch (pairRequests.length) {
      case 1:
        if (failure === "rejection") throw new Error("synthetic provider outage");
        if (failure === "http") return Response.json({ pairs: [] }, { status: 429 });
        if (failure === "shape") return Response.json({ error: "unavailable" });
        if (failure === "json") return new Response("not JSON");
        if (failure === "identity") return Response.json({ pairs: [{
          synthetic: true, chainId: "ethereum", dexId: "synthetic-dex", pairAddress: "synthetic-pair",
          baseToken: { address: pairRequests.at(-1) }, quoteToken: { address: "synthetic-quote" },
          liquidity: { usd: 30_000 }, volume: { h24: 40_000 },
        }] });
        throw new Error("unknown test case");
      case 2: return Response.json({ pairs: [] });
      case 3: return Response.json({ pairs: [{ synthetic: true, chainId: "solana", dexId: "synthetic-dex", pairAddress: "synthetic-pair", baseToken: { address: pairRequests.at(-1) }, quoteToken: { address: "synthetic-quote" }, liquidity: { usd: 30_000 }, volume: { h24: 40_000 } }] });
      default: throw new Error("unexpected pair request");
    }
  }
  if (url.startsWith("https://api.geckoterminal.com/")) {
    return Response.json({ data: mints.map((_, i) => ({
      relationships: {
        dex: { data: { id: "pump-fun" } },
        base_token: { data: { id: "solana_" + "M".repeat(32) + i } },
      },
      attributes: { name: "Synthetic / SOL" },
    })) });
  }
  if (url === "https://api.mainnet-beta.solana.com") {
    const { method, params } = JSON.parse(options.body);
    if (method === "getProgramAccounts") {
      const result = ++accountRequests === 1 ? mints.map(mint => ({
        account: { data: [mint.toString("base64"), "base64"] },
      })) : [];
      return Response.json({ result });
    }
    if (method === "getSignaturesForAddress") {
      return Response.json({ result: mints.map((_, i) => ({ signature: String(i) })) });
    }
    if (method === "getTransaction") {
      return Response.json({ result: { meta: { logMessages: [createEvent(Number(params[0]))] } } });
    }
  }
  throw new Error("unexpected mock fetch: " + url);
};
// Avoid real sleeps for the production scripts' rate-limit pacing.
globalThis.setTimeout = callback => { queueMicrotask(callback); };
await import("./" + script);
if (pairRequests.length !== 3) throw new Error("expected three pair requests, got " + pairRequests.length);
writeFileSync(file + ".requests", JSON.stringify(pairRequests));
`;

function checkSampler(script: string, failure: string, flags: string[]): void {
  const dir = mkdtempSync(join(tmpdir(), "bark-sampler-provider-"));
  try {
    const file = join(dir, "labels.jsonl");
    execFileSync(process.execPath, ["--input-type=module", "-e", mockedSampler, "scripts/" + script, file, failure, ...flags], {
      encoding: "utf8", timeout: 10_000,
    });
    const labels = readFileSync(file, "utf8").trim().split("\n").map(line => JSON.parse(line));
    const requestedMints = JSON.parse(readFileSync(file + ".requests", "utf8"));
    assert.deepEqual(labels.map(label => label.mint), requestedMints.slice(1));
    assert.deepEqual(labels.map(label => [label.verdict, label.liquidityUsd, label.volume24hUsd]), [
      ["rug", 0, 0],
      ["survivor", 30_000, 40_000],
    ]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("LaunchLab sampling defers a rejected provider request without labelling it a rug", () => {
  checkSampler("sample-launchlab.mjs", "rejection", ["--want", "3"]);
});

test("launchpad sampling defers non-2xx pairs responses even with an empty pairs array", () => {
  checkSampler("sample-launchpads.mjs", "http", ["--each", "3"]);
});

test("pool sampling defers a malformed provider response instead of treating missing pairs as empty", () => {
  checkSampler("sample-pools.mjs", "shape", ["--pages", "1", "--per-dex", "3", "--write"]);
});

test("pump event sampling defers unparseable provider data rather than writing a rug label", () => {
  checkSampler("sample-pump-launches.mjs", "json", ["--scan", "3", "--want", "3"]);
});

test("AUD-010/130: sampling defers wrong-chain market evidence", () => {
  checkSampler("sample-launchlab.mjs", "identity", ["--want", "3"]);
});
