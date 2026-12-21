import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

// Synthetic chain slots: listing n of getProgramAccounts (from 0) is read at LISTING_SLOT + n, and the
// transaction of signature i lands at TRANSACTION_SLOT + i, so a label that keeps the wrong read shows.
const LISTING_SLOT = 310_000_000;
const TRANSACTION_SLOT = 320_000_000;

// Run the actual CLI entry points in isolated child processes with synthetic discovery responses.
// Only the first DexScreener observation fails; the remaining two must still be labelled honestly.
// The mainnet-beta mock answers in the RPC's own shapes: a listing asked withContext comes wrapped with
// the slot it was read at, and a transaction carries its slot. Every RPC request is recorded.
const mockedSampler = `
import { writeFileSync } from "node:fs";
const [script, file, failure, ...flags] = process.argv.slice(1);
process.argv = [process.execPath, script, "--file", file, ...flags];
const mints = [1, 2, 3].map(i => Buffer.alloc(32, i));
const pairRequests = [];
const rpcRequests = [];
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
    const { id, method, params } = JSON.parse(options.body);
    rpcRequests.push({ method, commitment: params[1]?.commitment ?? null });
    if (method === "getProgramAccounts") {
      const listing = accountRequests++;
      const rows = listing === 0 ? mints.map(mint => ({
        account: { data: [mint.toString("base64"), "base64"] },
      })) : [];
      // Like the RPC, withContext wraps the rows with their read slot; without it the rows come bare.
      const slot = ${LISTING_SLOT} + listing;
      return Response.json({ jsonrpc: "2.0", id, result: params[1]?.withContext === true ? { context: { slot }, value: rows } : rows });
    }
    if (method === "getSignaturesForAddress") {
      return Response.json({ jsonrpc: "2.0", id, result: mints.map((_, i) => ({ signature: String(i), slot: ${TRANSACTION_SLOT} + i })) });
    }
    if (method === "getTransaction") {
      const i = Number(params[0]);
      return Response.json({ jsonrpc: "2.0", id, result: { slot: ${TRANSACTION_SLOT} + i, meta: { logMessages: [createEvent(i)] } } });
    }
  }
  throw new Error("unexpected mock fetch: " + url);
};
// Avoid real sleeps for the production scripts' rate-limit pacing.
globalThis.setTimeout = callback => { queueMicrotask(callback); };
await import("./" + script);
if (pairRequests.length !== 3) throw new Error("expected three pair requests, got " + pairRequests.length);
writeFileSync(file + ".requests", JSON.stringify(pairRequests));
writeFileSync(file + ".rpc", JSON.stringify(rpcRequests));
`;

interface ChainRead {
  cluster: string;
  slot: number;
  commitment: string;
  observedAt: string;
}

/**
 * The slots the two written labels keep from their mainnet-beta read, in label order. Null marks a
 * sampler that reads no Solana RPC. It runs without the BARK_MAINNET_READ opt-in, and the test checks
 * it made no RPC request at all.
 */
type LabelSlots = readonly [number, number] | null;
// Both labels come from the first listing, which is LaunchLab's own or the LaunchLab pad of sample-launchpads.
const LISTING_SLOTS: LabelSlots = [LISTING_SLOT, LISTING_SLOT];
// The labelled mints are create events 1 and 2; event 0 is the one whose observation fails.
const CREATE_EVENT_SLOTS: LabelSlots = [TRANSACTION_SLOT + 1, TRANSACTION_SLOT + 2];
// sample-pools reads GeckoTerminal and DexScreener only.
const NO_RPC_READ: LabelSlots = null;

function checkSampler(script: string, failure: string, flags: string[], slots: LabelSlots): void {
  const dir = mkdtempSync(join(tmpdir(), "bark-sampler-provider-"));
  try {
    const file = join(dir, "labels.jsonl");
    // The exact opt-in goes only to a sampler that reads mainnet-beta (owner Q8, 7 Dec 2026; Q21, 10 Dec 2026),
    // and an opt-in set in the calling shell never reaches the other runs.
    const env: NodeJS.ProcessEnv = { ...process.env };
    delete env.BARK_MAINNET_READ;
    if (slots !== null) env.BARK_MAINNET_READ = "1";
    const startedAt = Date.now();
    execFileSync(process.execPath, ["--input-type=module", "-e", mockedSampler, "scripts/" + script, file, failure, ...flags], {
      encoding: "utf8", timeout: 10_000, env,
    });
    const finishedAt = Date.now();
    const labels = readFileSync(file, "utf8").trim().split("\n").map(line => JSON.parse(line));
    const requestedMints = JSON.parse(readFileSync(file + ".requests", "utf8"));
    assert.deepEqual(labels.map(label => label.mint), requestedMints.slice(1));
    assert.deepEqual(labels.map(label => [label.verdict, label.liquidityUsd, label.volume24hUsd]), [
      ["rug", 0, 0],
      ["survivor", 30_000, 40_000],
    ]);
    const rpcRequests: Array<{ method: string; commitment: string | null }> = JSON.parse(readFileSync(file + ".rpc", "utf8"));
    if (slots === null) {
      assert.deepEqual(rpcRequests, []);
      return;
    }
    // Every chain read asks for finalized, and each label keeps the read it came from (owner 6 Dec #4).
    assert.ok(rpcRequests.length > 0, "a mainnet-beta sampler made no RPC request");
    assert.deepEqual(rpcRequests.filter(request => request.commitment !== "finalized"), []);
    const reads = labels.map(label => label.chainRead as ChainRead | undefined);
    assert.deepEqual(
      reads.map(read => read && { cluster: read.cluster, slot: read.slot, commitment: read.commitment }),
      slots.map(slot => ({ cluster: "mainnet-beta", slot, commitment: "finalized" })),
    );
    for (const read of reads) {
      assert.ok(read);
      assert.match(read.observedAt, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
      const readAt = Date.parse(read.observedAt);
      assert.ok(readAt >= startedAt && readAt <= finishedAt, read.observedAt + " is not a read time of this run");
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("LaunchLab sampling defers a rejected provider request without labelling it a rug", () => {
  checkSampler("sample-launchlab.mjs", "rejection", ["--want", "3"], LISTING_SLOTS);
});

test("launchpad sampling defers non-2xx pairs responses even with an empty pairs array", () => {
  checkSampler("sample-launchpads.mjs", "http", ["--each", "3"], LISTING_SLOTS);
});

test("pool sampling defers a malformed provider response instead of treating missing pairs as empty", () => {
  checkSampler("sample-pools.mjs", "shape", ["--pages", "1", "--per-dex", "3", "--write"], NO_RPC_READ);
});

test("pump event sampling defers unparseable provider data rather than writing a rug label", () => {
  checkSampler("sample-pump-launches.mjs", "json", ["--scan", "3", "--want", "3"], CREATE_EVENT_SLOTS);
});

test("AUD-010/130: sampling defers wrong-chain market evidence", () => {
  checkSampler("sample-launchlab.mjs", "identity", ["--want", "3"], LISTING_SLOTS);
});
