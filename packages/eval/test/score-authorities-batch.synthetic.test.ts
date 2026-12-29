import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { confusionCounts, countsBySource, type ScoredRecord } from "../src/scoring.js";

// SYNTHETIC. Invented mints and accounts. The real scripts/score-authorities.mjs runs in a child process
// against a mocked fetch, and its text is compared with a reference that reads one mint at a time.

interface Row { mint: string; verdict: string; verifier: string }
interface Reply { slot?: number; value?: unknown; result?: null; error?: string }
interface World { rows: Row[]; replies: Record<string, Reply>; batch: string }
interface Call { kind: "read" | "sleep"; method?: string; mints?: string[]; commitment?: string; ms?: number }

const BATCH_SLOT = 9_000;

const child = String.raw`
import { readFileSync, writeFileSync } from "node:fs";
const [script, worldFile, ...args] = process.argv.slice(1);
const world = JSON.parse(readFileSync(worldFile, "utf8"));
const calls = [];
process.env.BARK_MAINNET_READ = "1";
process.argv = [process.execPath, script, ...args];
const wait = globalThis.setTimeout;
// No real pauses: the test checks that they are asked for, not how long they take.
globalThis.setTimeout = (callback, ms) => { calls.push({ kind: "sleep", ms }); queueMicrotask(callback); };
// The batch deadline fires at once, but only for a batch that never answers.
AbortSignal.timeout = () => { const c = new AbortController(); if (world.batch.startsWith("stall")) wait(() => c.abort(new DOMException("timed out", "TimeoutError")), 1); return c.signal; };
let batches = 0;
globalThis.fetch = async (url, options) => {
  if (url !== "https://api.mainnet-beta.solana.com") throw new Error("unexpected mock fetch: " + url);
  const { id, method, params } = JSON.parse(options.body);
  calls.push({ kind: "read", method, mints: [params[0]].flat(), commitment: params[1].commitment });
  const answer = (body) => Response.json({ jsonrpc: "2.0", id, ...body });
  if (method === "getAccountInfo") {
    const reply = world.replies[params[0]];
    if (reply.error !== undefined) return answer({ error: { code: -32000, message: reply.error } });
    return answer({ result: reply.result === null ? null : { context: { slot: reply.slot }, value: reply.value } });
  }
  if (method !== "getMultipleAccounts") throw new Error("unexpected method " + method);
  batches += 1;
  const slot = ${BATCH_SLOT} + batches;
  const value = params[0].map((mint) => world.replies[mint].value ?? null);
  const never = () => new Promise((_, reject) => options.signal.addEventListener("abort", () => reject(options.signal.reason)));
  switch (world.batch) {
    case "rateLimited": return Response.json({ jsonrpc: "2.0", id, error: { code: 429, message: "Too many requests" } }, { status: 429 });
    case "htmlError": return new Response("<html>", { status: 502 });
    case "dropped": throw new TypeError("fetch failed");
    case "halfBody": return new Response(new ReadableStream({ start(c) { c.enqueue(new TextEncoder().encode('{"jsonrpc":"2.0",')); c.error(new TypeError("terminated")); } }));
    case "stallHeaders": return never();
    case "stallBody": return new Response(new ReadableStream({ start(c) { c.enqueue(new TextEncoder().encode("{")); never().catch((e) => c.error(e)); } }));
    case "nullResult": return answer({ result: null });
    case "short": return answer({ result: { context: { slot }, value: value.slice(1) } });
    case "long": return answer({ result: { context: { slot }, value: [...value, null] } });
    case "noSlot": return answer({ result: { value } });
    case "notAList": return answer({ result: { context: { slot }, value: {} } });
    case "arrayLike": return answer({ result: { context: { slot }, value: Object.assign({ length: value.length }, value) } });
    case "negativeSlot": return answer({ result: { context: { slot: -1 }, value } });
    case "wrongRpcId": return Response.json({ jsonrpc: "2.0", id: id + 1, result: { context: { slot }, value } });
    case "httpErrorWithResult": return Response.json({ jsonrpc: "2.0", id, result: { context: { slot }, value } }, { status: 500 });
    case "corruptedBase64": return answer({ result: { context: { slot }, value: value.map((v) => v?.data ? { ...v, data: [v.data[0].slice(0, 1) + "!" + v.data[0].slice(2), "base64"] } : v) } });
    case "spaceMismatch": return answer({ result: { context: { slot }, value: value.map((v) => v?.data ? { ...v, space: 999 } : v) } });
    case "executableAccount": return answer({ result: { context: { slot }, value: value.map((v) => v?.data ? { ...v, executable: true } : v) } });
    case "wrongOwner": return answer({ result: { context: { slot }, value: value.map((v) => v?.data ? { ...v, owner: "11111111111111111111111111111111" } : v) } });
    case "threeElementTuple": return answer({ result: { context: { slot }, value: value.map((v) => v?.data ? { ...v, data: [v.data[0], "base64", "extra"] } : v) } });
    case "uninitializedMint": return answer({ result: { context: { slot }, value: value.map((v) => { if (!v?.data) return v; const b = Buffer.from(v.data[0], "base64"); if (b.length >= 46) b[45] = 0; return { ...v, data: [b.toString("base64"), "base64"] }; }) } });
    case "tokenAccountType": return answer({ result: { context: { slot }, value: value.map((v) => { if (!v?.data) return v; const b = Buffer.alloc(200); b[45] = 1; b[165] = 2; return { ...v, owner: "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb", space: 200, data: [b.toString("base64"), "base64"] }; }) } });
    case "oversizedResponse": return new Response(JSON.stringify({ jsonrpc: "2.0", id, result: { context: { slot }, value }, pad: "x".repeat(2 * 1024 * 1024 + 1024) }), { headers: { "content-type": "application/json" } });
    case "replayedFirstBatch": if (batches > 1) return Response.json({ jsonrpc: "2.0", id: 1, result: { context: { slot }, value } }); return answer({ result: { context: { slot }, value } });
    case "firstFails": if (batches === 1) return answer({ error: { code: -32602, message: "Invalid param" } });
    case "ok": return answer({ result: { context: { slot }, value } });
    case "allNull": return answer({ result: { context: { slot }, value: value.map(() => null) } });
    case "wrongEncoding": return answer({ result: { context: { slot }, value: value.map((v) => v && { ...v, data: { parsed: {} } }) } });
    case "otherEncoding": return answer({ result: { context: { slot }, value: value.map((v) => v?.data ? { ...v, data: [v.data[0], "base58"] } : v) } });
    default: throw new Error("unknown batch mode " + world.batch);
  }
};
process.on("exit", () => writeFileSync(worldFile + ".calls", JSON.stringify(calls)));
await import("./" + script);
`;

/** Deterministic 32-bit generator (mulberry32). */
function seeded(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

const SPL_TOKEN_PROGRAM = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
const TOKEN_2022_PROGRAM = "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb";

function account(mintAuthority: boolean, freezeAuthority: boolean, size: number): unknown {
  const data = Buffer.alloc(size);
  if (mintAuthority && size >= 4) data.writeUInt32LE(1, 0);
  if (size >= 46) data[45] = 1; // initialized mint
  if (freezeAuthority && size >= 50) data.writeUInt32LE(1, 46);
  if (size >= 166) data[165] = 1; // Token-2022 AccountType.Mint
  return {
    data: [data.toString("base64"), "base64"],
    executable: false,
    owner: size === 82 ? SPL_TOKEN_PROGRAM : TOKEN_2022_PROGRAM,
    space: size,
  };
}

function makeWorld(seed: number, count: number, batch: string, oddShare = 0.15): World {
  const random = seeded(seed);
  const rows: Row[] = [];
  const replies: Record<string, Reply> = {};
  for (let i = 0; i < count; i += 1) {
    const mint = "Synthetic" + seed + "Mint" + i;
    rows.push({ mint, verdict: random() < 0.5 ? "rug" : "survivor", verifier: random() < 0.5 ? "random-sample" : "feed" });
    const slot = 1_000 + i;
    const odd = random() < oddShare ? Math.floor(random() * 6) : -1;
    if (odd === 0) replies[mint] = { slot, value: null };
    else if (odd === 1) replies[mint] = { slot, value: account(true, false, 20) };
    else if (odd === 2) replies[mint] = { slot, value: account(random() < 0.5, random() < 0.5, 60) };
    else if (odd === 3) replies[mint] = { error: "synthetic failure for " + mint };
    else if (odd === 4) replies[mint] = { result: null };
    else if (odd === 5) replies[mint] = { slot, value: { data: null } };
    else replies[mint] = { slot, value: account(random() < 0.4, random() < 0.2, random() < 0.5 ? 82 : 200) };
    // The same mint can carry more than one label.
    if (random() < 0.03) rows.push({ mint, verdict: "rug", verifier: "feed" });
  }
  rows.splice(3, 0, { mint: "SyntheticUndecided", verdict: "unknown", verifier: "feed" });
  return { rows, replies, batch };
}

/** One read per mint, as the script did before batching. Everything it prints except slots and times. */
function reference(world: World, picked: Row[], decidable: number): string {
  const scored: ScoredRecord[] = [];
  const skipped: Array<[string, string]> = [];
  for (const row of picked) {
    const reply = world.replies[row.mint]!;
    try {
      if (reply.error !== undefined) throw new Error(reply.error);
      if (reply.result === null) { skipped.push([row.mint, "no mint account"]); continue; }
      const data = Buffer.from((reply as { value: { data: [string, string] } }).value.data[0], "base64");
      const set = [data.readUInt32LE(0) !== 0, data.readUInt32LE(46) !== 0];
      scored.push({ source: row.verifier === "random-sample" ? "uniform launchpad sample" : "promoted feeds",
        label: row.verdict as "rug" | "survivor", predicted: set[0] || set[1] ? "rug" : "survivor" });
    } catch (error) {
      skipped.push([row.mint, (error as Error).message.slice(0, 60)]);
    }
  }
  const percent = (value: number | null) => value === null ? "n/a" : (value * 100).toFixed(1) + "%";
  const line = (name: string, c: ReturnType<typeof confusionCounts>) =>
    name.padEnd(26) + String(c.total).padEnd(6) + percent(c.precision).padEnd(11) + percent(c.recall);
  return [
    "scored " + scored.length + " of " + decidable + "; skipped " + skipped.length,
    "READ LINE",
    ...skipped.slice(0, 4).map(([mint, reason]) => "  skip " + mint.slice(0, 8) + "... " + reason),
    "detector: mint or freeze authority still set",
    "source                    n     precision  recall",
    ...countsBySource(scored).map((entry) => line(entry.source, entry.confusion)),
    line("pooled", confusionCounts(scored)),
    "",
  ].join("\n");
}

function run(world: World, flags: string[] = []): { text: string; slots: string; calls: Call[] } {
  const directory = mkdtempSync(join(tmpdir(), "bark-authority-batch-"));
  try {
    const labels = join(directory, "labels.jsonl");
    const worldFile = join(directory, "world.json");
    writeFileSync(labels, world.rows.map((row) => JSON.stringify(row)).join("\n") + "\n");
    writeFileSync(worldFile, JSON.stringify(world));
    const output = execFileSync(process.execPath,
      ["--input-type=module", "-e", child, "scripts/score-authorities.mjs", worldFile, "--file", labels, ...flags],
      { encoding: "utf8", timeout: 60_000 });
    const read = /^read mainnet-beta at finalized commitment, slots (\S+ to \S+), \S+Z to \S+Z$/m.exec(output);
    assert.ok(read, output);
    return { text: output.replace(read[0], "READ LINE"), slots: read[1]!, calls: JSON.parse(readFileSync(worldFile + ".calls", "utf8")) };
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

function check(world: World, limit = 0) {
  const decidable = world.rows.filter((row) => row.verdict !== "unknown");
  const picked = limit > 0 ? decidable.slice(0, limit) : decidable;
  const result = run(world, limit > 0 ? ["--limit", String(limit)] : []);
  assert.equal(result.text, reference(world, picked, decidable.length), world.batch);
  const reads = result.calls.filter((call) => call.kind === "read");
  assert.deepEqual(reads.filter((call) => call.commitment !== "finalized"), []);
  assert.ok(reads.every((call) => call.mints!.length <= 100));
  // Every request is followed by the pause, except after a null result, which never had one.
  for (const [index, call] of result.calls.entries()) {
    if (call.kind !== "read" || (call.method === "getAccountInfo" && world.replies[call.mints![0]!]!.result === null)) continue;
    assert.deepEqual(result.calls[index + 1], { kind: "sleep", ms: 700 }, "no pause after " + call.method);
  }
  const batches = reads.filter((call) => call.method === "getMultipleAccounts");
  const singles = reads.filter((call) => call.method === "getAccountInfo").map((call) => call.mints![0]!);
  return { ...result, picked, batches, singles };
}

/** Whether the batch may answer for this mint: a full mint account under base64. */
const clear = (world: World, row: Row): boolean => {
  const value = world.replies[row.mint]!.value as { data?: [string, string] | null } | null | undefined;
  return Array.isArray(value?.data) && Buffer.from(value.data[0], "base64").length >= 82;
};

test("batched reads print what one read per mint prints, and re-read every unclear mint alone", () => {
  for (const [seed, count] of [[1, 235], [2, 100], [3, 101], [4, 7], [5, 200]] as const) {
    const world = makeWorld(seed, count, "ok");
    const { picked, batches, singles } = check(world);
    assert.deepEqual(batches.flatMap((call) => call.mints), picked.slice(0, batches.flatMap((call) => call.mints).length).map((row) => row.mint));
    const lone = picked.length % 100 === 1 ? picked.slice(-1) : [];
    assert.deepEqual(singles, picked.filter((row) => lone.includes(row) || !clear(world, row)).map((row) => row.mint));
  }
});

test("a failed or odd batch answer leaves every mint to its own read", () => {
  const modes = ["rateLimited", "htmlError", "dropped", "halfBody", "nullResult", "short", "long", "noSlot", "notAList", "arrayLike", "negativeSlot", "wrongRpcId", "httpErrorWithResult", "corruptedBase64", "spaceMismatch", "executableAccount", "wrongOwner", "threeElementTuple", "uninitializedMint", "tokenAccountType", "oversizedResponse", "allNull", "wrongEncoding", "otherEncoding"];
  for (const [index, mode] of modes.entries()) {
    const world = makeWorld(100 + index, 120, mode);
    const { picked, batches, singles, slots } = check(world);
    assert.equal(batches.length, 2, mode);
    assert.deepEqual(singles, picked.map((row) => row.mint), mode);
    // The slot of an unused batch is not reported as a slot anything was read at.
    assert.ok(Number(slots.split(" to ")[1]) < BATCH_SLOT, mode + " " + slots);
  }
});

test("a batch that never answers is given up once, then not tried again", () => {
  for (const mode of ["stallHeaders", "stallBody"]) {
    const { picked, batches, singles } = check(makeWorld(200, 230, mode));
    assert.equal(batches.length, 1, mode);
    assert.deepEqual(singles, picked.map((row) => row.mint), mode);
  }
});

test("one failed batch costs only its own hundred mints", () => {
  const { picked, batches, singles } = check(makeWorld(300, 230, "firstFails", 0));
  assert.equal(batches.length, 3);
  assert.deepEqual(singles, picked.slice(0, 100).map((row) => row.mint));
});

test("the printed slots span only the reads that were used", () => {
  const plain = check(makeWorld(400, 150, "ok", 0));
  assert.equal(plain.slots, BATCH_SLOT + 1 + " to " + (BATCH_SLOT + 2));
  const world = makeWorld(401, 150, "ok", 0);
  world.replies[world.rows[0]!.mint] = { slot: 77, value: null };
  assert.equal(check(world).slots, "77 to " + (BATCH_SLOT + 2));
});

test("--limit still reads only the first labels, and one mint needs one request", () => {
  const some = check(makeWorld(500, 150, "ok"), 40);
  assert.equal(some.batches.length, 1);
  assert.equal(some.batches[0]!.mints!.length, 40);
  // A last mint alone in its hundred is read alone, not matched against the batch before it.
  const odd = check(makeWorld(502, 150, "ok"), 101);
  assert.equal(odd.batches.length, 1);
  assert.equal(odd.singles.at(-1), odd.picked[100]!.mint);
  const one = check(makeWorld(501, 5, "ok"), 1);
  assert.equal(one.batches.length, 0);
  assert.equal(one.singles.length, 1);
});

test("a replayed previous batch response (stale JSON-RPC id) falls back to individual reads", () => {
  const world = makeWorld(601, 150, "replayedFirstBatch", 0);
  const { picked, batches, singles } = check(world);
  assert.equal(batches.length, 2);
  assert.deepEqual(singles, picked.slice(100).map((row) => row.mint));
});

test("a malformed verifier in the batch fast path skips only that row instead of terminating", () => {
  const world = makeWorld(602, 5, "ok", 0);
  (world.rows[0] as unknown as { verifier: unknown }).verifier = { toString: "non-callable" };
  const result = run(world);
  assert.match(result.text, /scored 4 of 5; skipped 1/);
});

test("batch payload limit accepts 12288-byte Token-2022 mint and falls back at 12289 bytes with matching space", () => {
  const world = makeWorld(603, 2, "ok", 0);
  world.replies[world.rows[0]!.mint] = { slot: 500, value: account(true, false, 12_288) };
  world.replies[world.rows[1]!.mint] = { slot: 501, value: account(true, false, 12_289) };
  const { batches, singles } = check(world);
  assert.equal(batches.length, 1);
  assert.deepEqual(singles, [world.rows[1]!.mint]);
});
