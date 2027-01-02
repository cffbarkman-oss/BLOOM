/**
 * SYNTHETIC checks of `marketplaceSellPreviewCmd`. Every mint, id, amount and time is made up. Offline, without a wallet.
 *
 * The CLI does not depend on @bark/launch. So the real sell review is loaded by path, and it makes the previews.
 * The tests compare what the command accepts, and how it labels a quote, with that review.
 */
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import net from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { MARKETPLACE_SELL_PREVIEW_USAGE, marketplaceSellPreviewCmd, MAX_PREVIEW_BYTES } from "../src/marketplace-sell-preview-cmd.js";

type Fields = Record<string, unknown>;
type Review = { ok: true; preview: Fields & { quote: Fields } } | { ok: false; reason: string };
const { previewMarketSell } = await import(new URL("../../../launch/dist/src/index.js", import.meta.url).href) as
  { previewMarketSell(request: Fields, quote: Fields | null, now: number): Review };

const TOKEN = "SynthToken" + "1".repeat(33);
const PAYMENT = "SynthQuote" + "2".repeat(33);
const SOL = "So11111111111111111111111111111111111111112";
const U64_MAX = "18446744073709551615";
/** 2027-01-01T00:00:00Z */
const NOW = 1_798_761_600;
const EXPIRES = NOW + 25;
const REQUEST = {
  network: "devnet", side: "sell", requestId: "synthetic-sell-1", tokenMint: TOKEN, quoteMint: SOL,
  // Above 2^53. A trip through a JS number would change it.
  amount: 9_007_199_254_740_993n, barkFeeBps: 0,
};
const QUOTE = {
  state: "observed", quoteId: "synthetic-quote-1", expectedOutput: 1_500_000_001n, worstOutput: 1_485_000_001n,
  quotedAt: NOW - 5, expiresAt: EXPIRES,
};

/** The same trade judged by the real review. `changes` replace the fields of the same name, in the request or the quote. */
function review(changes: Fields = {}, now = NOW): Review {
  const pick = (base: Fields) => Object.fromEntries(Object.entries(base)
    .map(([name, value]) => [name, Object.hasOwn(changes, name) ? changes[name] : value]));
  const request = pick(REQUEST), { network, side, requestId, tokenMint, quoteMint, amount, barkFeeBps } = request;
  const quote = { ...pick(QUOTE), network, side, requestId, inputMint: tokenMint, outputMint: quoteMint, inAmount: amount, barkFeeBps };
  return previewMarketSell(request, quote, now);
}
function reviewed(changes: Fields = {}): Fields & { quote: Fields } {
  const made = review(changes);
  assert.ok(made.ok);
  return structuredClone(made.preview);
}
const PREVIEW = reviewed();
const withQuote = (changes: Fields): Fields => ({ ...PREVIEW, quote: { ...PREVIEW.quote, ...changes } });
const without = (record: Fields, name: string) => Object.fromEntries(Object.entries(record).filter(([key]) => key !== name));

function folder(t: TestContext): string {
  const path = mkdtempSync(join(tmpdir(), "bark-sell-preview-"));
  t.after(() => rmSync(path, { recursive: true, force: true }));
  return path;
}
interface Result { code: number; out: string; err: string }
function run(argv: readonly string[], clock?: () => number): Result {
  const streams = [process.stdout, process.stderr] as const, real = streams.map(stream => stream.write);
  const printed = ["", ""];
  streams.forEach((stream, at) => { stream.write = ((chunk: string) => { printed[at] += chunk; return true; }) as typeof stream.write; });
  try {
    const code = marketplaceSellPreviewCmd(argv, clock);
    return { code, out: printed[0]!, err: printed[1]! };
  } finally {
    streams.forEach((stream, at) => { stream.write = real[at]!; });
  }
}
/** Runs the command on one file, with a clock at `now`. Text is written as it is. */
function shown(t: TestContext, content: unknown, now = NOW): Result {
  const path = join(folder(t), "preview.json");
  writeFileSync(path, typeof content === "string" ? content : JSON.stringify(content, null, 2) + "\n");
  return run([path], () => now);
}
const line = (result: Result, label: string) => result.out.split("\n").find(text => text.startsWith(label + ": "))?.slice(label.length + 2);
const stateOf = (result: Result) => line(result, "Quote")?.split(".")[0];
function refused(result: Result, problem: RegExp, message?: string): void {
  assert.deepEqual([result.code, result.out], [1, ""], message);
  assert.match(result.err, /^Refused: [^\n]+\n$/, message);
  assert.match(result.err, problem, message);
}
/** No price anywhere. The state stands in place of both amounts of the quote. */
function assertNoPrice(result: Result, state: string): void {
  assert.equal(result.code, 1);
  assert.equal(stateOf(result), state);
  assert.deepEqual([line(result, "Receive, expected"), line(result, "Receive, at least")], [state, state]);
  assert.doesNotMatch(result.out, /1\.5|1\.485|1500000001|1485000001|SOL/);
}

test("a devnet preview made by the real sell review prints with exact amounts", t => {
  const result = shown(t, PREVIEW);
  assert.equal(result.out, [
    "Marketplace sell preview: devnet",
    "Checked at: 2027-01-01T00:00:00Z",
    "Previewed at: 2027-01-01T00:00:00Z",
    "Request: synthetic-sell-1",
    "Quote: observed. It expires at 2027-01-01T00:00:25Z.",
    "Quote id: synthetic-quote-1",
    "Sell: 9007199254740993 base units of " + TOKEN + " (precision unknown)",
    "Receive, expected: 1.500000001 SOL",
    "Receive, at least: 1.485000001 SOL",
    "Bark fee: 0 bps",
    "Venue and network fees: unknown. The preview does not report them.",
    "Nothing was signed or sent. The file is unsigned, so this is only what it claims.",
    "",
  ].join("\n"));
  assert.deepEqual([result.code, result.err], [0, ""]);
});

test("the smallest and the largest amounts print to the last unit, in the asset they belong to", t => {
  const edge = reviewed({ quoteMint: PAYMENT, amount: BigInt(U64_MAX), expectedOutput: BigInt(U64_MAX), worstOutput: 1n });
  const result = shown(t, edge);
  assert.equal(line(result, "Sell"), U64_MAX + " base units of " + TOKEN + " (precision unknown)");
  assert.equal(line(result, "Receive, expected"), U64_MAX + " base units of " + PAYMENT + " (precision unknown)");
  assert.equal(line(result, "Receive, at least"), "1 base units of " + PAYMENT + " (precision unknown)");
  assert.equal(line(shown(t, reviewed({ worstOutput: 1n })), "Receive, at least"), "0.000000001 SOL");
});

test("mainnet is refused, and so is every network but devnet", t => {
  for (const network of ["mainnet-beta", "mainnet", "MAINNET", "solana", "testnet", "localnet", "Devnet", "devnet ", "", null, 1, ["devnet"]]) {
    refused(shown(t, { ...PREVIEW, network }), /not for devnet.*does not preview mainnet/, String(network));
  }
  refused(shown(t, without(PREVIEW, "network")), /not for devnet/);
  for (const other of [null, 5, "devnet", ["devnet"]]) refused(shown(t, JSON.stringify(other)), /not for devnet/);
  // The network is named first, even when more is wrong with the file.
  refused(shown(t, { network: "mainnet-beta", transaction: "AQ==" }), /mainnet/);
});

test("the opt-in to mainnet reads does not open this command", t => {
  const before = process.env.BARK_MAINNET_READ;
  t.after(() => { if (before === undefined) delete process.env.BARK_MAINNET_READ; else process.env.BARK_MAINNET_READ = before; });
  process.env.BARK_MAINNET_READ = "1";
  refused(shown(t, { ...PREVIEW, network: "mainnet-beta" }), /mainnet/);
  assert.equal(shown(t, PREVIEW).code, 0);
});

test("a file that names both mainnet and devnet is refused, in either order", t => {
  const text = JSON.stringify(PREVIEW);
  for (const both of ['"network":"mainnet-beta","network":"devnet"', '"network":"devnet","network":"mainnet-beta"',
    '"network":"mainnet-beta","\\u006eetwork":"devnet"']) {
    refused(shown(t, text.replace('"network":"devnet"', both)), /repeated|not for devnet/, both);
  }
});

test("an unknown quote prints unknown and no price", t => {
  for (const quote of [null, { state: "unknown" }]) {
    const result = shown(t, { ...PREVIEW, quote });
    assertNoPrice(result, "unknown");
    // What the seller asked for is still known.
    assert.equal(line(result, "Sell"), "9007199254740993 base units of " + TOKEN + " (precision unknown)");
    assert.equal(line(result, "Quote id"), undefined);
  }
  assertNoPrice(shown(t, { ...PREVIEW, quote: { state: "unavailable" } }), "unavailable");
});

test("amounts beside an unknown quote, or a state that no quote has, are refused", t => {
  for (const state of ["unknown", "unavailable", "live", "confirmed", "stale", "Observed", "", null, true]) {
    refused(shown(t, withQuote({ state })), /quote has/, String(state));
  }
  refused(shown(t, { ...PREVIEW, quote: { state: "unknown", expectedOutput: "1500000001" } }), /quote has/);
  for (const quote of [{}, { state: "observed" }, [], "unknown", 0, false]) {
    refused(shown(t, { ...PREVIEW, quote }), /quote has/, JSON.stringify(quote));
  }
});

test("an expired quote is stale from its first invalid second on, and its price is gone", t => {
  assert.equal(shown(t, PREVIEW, EXPIRES - 1).code, 0);
  for (const now of [EXPIRES, EXPIRES + 1, EXPIRES + 86_400]) assertNoPrice(shown(t, PREVIEW, now), "stale");
  assert.equal(line(shown(t, PREVIEW, EXPIRES), "Quote"), "stale. It expired at 2027-01-01T00:00:25Z.");
  // Time does not turn a missing quote into an expired one.
  assertNoPrice(shown(t, { ...PREVIEW, quote: null }, EXPIRES), "unknown");
  assertNoPrice(shown(t, { ...PREVIEW, quote: { state: "unavailable" } }, EXPIRES), "unavailable");
});

test("a preview from after the check has an unknown age and an unknown quote", t => {
  assertNoPrice(shown(t, PREVIEW, NOW - 1), "unknown");
  assert.match(line(shown(t, PREVIEW, NOW - 1), "Quote")!, /after the time of this check/);
});

test("the state is the one that the real review gives this quote at the same time", t => {
  const words: Record<string, string> = { "quote-unknown": "unknown", "quote-unavailable": "unavailable", "quote-expired": "stale" };
  const seen = new Set<string>();
  for (const lifetime of [1, 29, 30, 31, 86_400]) for (const age of [0, 1, 29, 30, 31, 90_000]) {
    const times = { quotedAt: NOW, expiresAt: NOW + lifetime };
    const real = review(times, NOW + age);
    const expected = real.ok ? "observed" : words[real.reason];
    const result = shown(t, withQuote(times), NOW + age);
    assert.equal(stateOf(result), expected, lifetime + " s, checked after " + age + " s");
    assert.equal(result.code, real.ok ? 0 : 1);
    seen.add(expected!);
  }
  assert.deepEqual([...seen].sort(), ["observed", "stale", "unknown"]);
});

test("the command shows a price exactly when the real review accepts the same terms", t => {
  const system = "1".repeat(32);
  const cases: [string, unknown[]][] = [
    ["amount", [1n, 0n, -1n, BigInt(U64_MAX), BigInt(U64_MAX) + 1n, null]],
    ["expectedOutput", [1_485_000_001n, 1_485_000_000n, 0n, BigInt(U64_MAX) + 1n, null]],
    ["worstOutput", [1n, 0n, -1n, 1_500_000_001n, 1_500_000_002n, null]],
    ["barkFeeBps", [0, 1, 25, -1, 0.5, "0", null, false]],
    ["side", ["sell", "buy", "Sell", "", null]],
    ["tokenMint", [TOKEN, PAYMENT, SOL, system, TOKEN.slice(0, 31), TOKEN + "1", TOKEN.replace("S", "0"), TOKEN + "\n", 7, null]],
    ["quoteMint", [PAYMENT, TOKEN, system, "", null]],
    ["requestId", ["a", "a".repeat(128), "a".repeat(129), "", "-a", "a b", "a\n", "\u001b[2Ja", "<b>", 1, null]],
    ["quoteId", ["a", "a".repeat(129), "", "a\u202eb", "a\nQuote: observed", 1, null]],
    ["quotedAt", [NOW, NOW + 1, -1, 0.5, String(NOW), null]],
    ["expiresAt", [NOW + 1, NOW, NOW - 6, NOW + 0.5, String(EXPIRES), null]],
  ];
  const verdicts = { shown: 0, refused: 0 };
  for (const [name, values] of cases) for (const value of values) {
    const real = review({ [name]: value });
    const text = typeof value === "bigint" ? String(value) : value;
    const result = shown(t, Object.hasOwn(QUOTE, name) ? withQuote({ [name]: text }) : { ...PREVIEW, [name]: text });
    assert.equal(result.code === 0, real.ok, name + " " + JSON.stringify(text));
    verdicts[real.ok ? "shown" : "refused"]++;
    if (real.ok) assert.equal(stateOf(result), "observed"); else refused(result, /./, name + " " + JSON.stringify(text));
  }
  assert.ok(verdicts.shown >= 10 && verdicts.refused >= 40, JSON.stringify(verdicts));
});

test("an amount that is not plain decimal text is refused", t => {
  for (const value of ["01", "+1", "1.5", "1e3", "0x10", " 1", "1 ", "1,000", "\u0661", "unknown", 1, 1500000001, ["1"], {}]) {
    refused(shown(t, { ...PREVIEW, amount: value }), /amount/, JSON.stringify(value));
    refused(shown(t, withQuote({ expectedOutput: value })), /amount/, JSON.stringify(value));
  }
  // One unit apart above 2^53. As doubles they are equal.
  refused(shown(t, withQuote({ expectedOutput: "9007199254740992", worstOutput: "9007199254740993" })), /least output is above/);
});

test("a missing field, a second fee, or anything that could be signed is refused", t => {
  for (const name of Object.keys(PREVIEW)) refused(shown(t, without(PREVIEW, name)), /field is missing|not for devnet/, name);
  for (const name of Object.keys(PREVIEW.quote)) refused(shown(t, { ...PREVIEW, quote: without(PREVIEW.quote, name) }), /missing field/, name);
  for (const extra of [{ transaction: "AQ==" }, { signature: "x" }, { unsigned: true }, { secretKey: [1] }, { platformFeeBps: 25 }]) {
    refused(shown(t, { ...PREVIEW, ...extra }), /no place in a sell preview/, JSON.stringify(extra));
    refused(shown(t, withQuote(extra)), /unexpected field/, JSON.stringify(extra));
  }
  refused(shown(t, JSON.stringify(PREVIEW).replace("{", '{"__proto__":{"signed":true},')), /no place in a sell preview/);
});

test("a repeated field is refused, and a number that JSON.parse would round too", t => {
  const text = JSON.stringify(PREVIEW);
  const changed: [string, string][] = [
    ['"expectedOutput":"1500000001"', '"expectedOutput":"1","expectedOutput":"1500000001"'],
    ['"barkFeeBps":0', '"barkFeeBps":25,"barkFeeBps":0'],
    ['"barkFeeBps":0', '"barkFeeBps":1e-400'],
    ['"barkFeeBps":0', '"barkFeeBps":-0'],
    ['"expiresAt":' + EXPIRES, '"expiresAt":' + EXPIRES + ".00000000001"],
  ];
  for (const [from, to] of changed) {
    assert.ok(text.includes(from));
    refused(shown(t, text.replace(from, to)), /repeated, or a value is written/, to);
  }
  // Space between the parts is no reason to refuse.
  assert.equal(shown(t, text.replaceAll(",", " ,\r\n\t")).code, 0);
});

test("an unreadable file is refused, and no refusal repeats the path or a value", t => {
  const dir = folder(t), at = (name: string) => join(dir, name);
  writeFileSync(at("large.json"), JSON.stringify(PREVIEW).padEnd(MAX_PREVIEW_BYTES + 1));
  writeFileSync(at("full.json"), JSON.stringify(PREVIEW).padEnd(MAX_PREVIEW_BYTES));
  writeFileSync(at("bytes.json"), Buffer.from([0x22, 0xff, 0x22]));
  mkdirSync(at("folder.json"));
  symlinkSync(at("full.json"), at("link.json"));
  assert.equal(run([at("full.json")], () => NOW).code, 0);
  for (const name of ["absent.json", "large.json", "bytes.json", "folder.json", "link.json"]) {
    const result = run([at(name)], () => NOW);
    refused(result, /readable UTF-8 text of at most 16 KiB/, name);
    assert.ok(!result.err.includes(name) && !result.err.includes(dir));
  }
  for (const text of ["", "{", JSON.stringify(PREVIEW).slice(0, -1), JSON.stringify(PREVIEW) + "}"]) refused(shown(t, text), /not JSON/);
  const marked = shown(t, { ...PREVIEW, requestId: "PLANTED VALUE" });
  refused(marked, /request id is malformed/);
  assert.doesNotMatch(marked.err, /PLANTED/);
});

test("the second argument asks about another time, and the output shows that it did", t => {
  const path = join(folder(t), "preview.json");
  writeFileSync(path, JSON.stringify(PREVIEW));
  const never = (): number => { throw new Error("the clock was read"); };
  const result = run([path, String(NOW + 24)], never);
  assert.equal(result.code, 0);
  assert.equal(line(result, "Checked at"), "2027-01-01T00:00:24Z (the time that you gave, not the current time)");
  assertNoPrice(run([path, String(EXPIRES)], never), "stale");
  assertNoPrice(run([path, "0"], never), "unknown");
});

test("without a second argument, the clock of this computer decides, never the file", t => {
  const path = join(folder(t), "preview.json");
  // Quoted in 2001. By its own times it has not expired.
  const old = { ...withQuote({ quotedAt: 1_000_000_000, expiresAt: 1_000_000_030 }), previewedAt: 1_000_000_000 };
  writeFileSync(path, JSON.stringify(old));
  assertNoPrice(run([path]), "stale");
  assert.equal(run([path, "1000000000"]).code, 0);
  for (const clock of [NaN, -1, NOW + 0.5, Infinity, 1e16]) refused(run([path], () => clock), /clock/, String(clock));
});

test("a wrong command line exits 2 with the usage, and help exits 0", t => {
  const path = join(folder(t), "preview.json");
  writeFileSync(path, JSON.stringify(PREVIEW));
  const now = String(NOW);
  for (const argv of [
    [], [""], [" "], ["--send"], ["-x", now], [path, path], [now, path], [path, "--sign"], [path, now, "--send"],
    ["--rpc", path], [path, "--mainnet"], [path, ""], [path, "now"], [path, "-1"], [path, "1.5"], [path, "1e9"],
    [path, " 1"], [path, "9999999999999"], [path, now, now], [path, "--help"],
  ]) {
    const result = run(argv, () => NOW);
    assert.deepEqual([result.code, result.out], [2, ""], argv.slice(1).join(" "));
    assert.ok(result.err.endsWith(MARKETPLACE_SELL_PREVIEW_USAGE + "\n"));
    assert.ok(!result.err.includes(path));
  }
  for (const flag of ["--help", "-h"]) assert.deepEqual(run([flag]), { code: 0, out: MARKETPLACE_SELL_PREVIEW_USAGE + "\n", err: "" });
});

test("nothing is signed, sent or written, whatever the file says", async t => {
  const dir = folder(t), path = join(dir, "preview.json");
  const calls: string[] = [];
  const trap = (owner: object, name: string) => {
    const record = owner as Record<string, unknown>, real = record[name];
    assert.equal(typeof real, "function", name);
    record[name] = () => { calls.push(name); throw new Error("blocked: " + name); };
    t.after(() => { record[name] = real; syncBuiltinESMExports(); });
  };
  trap(globalThis, "fetch");
  trap(net.Socket.prototype, "connect");
  for (const name of ["sign", "createSign", "createPrivateKey", "generateKeyPairSync"]) trap(crypto, name);
  syncBuiltinESMExports();
  // The traps work: each one is hit once.
  assert.throws(() => net.connect(1, "127.0.0.1"));
  assert.throws(() => crypto.sign(null, Buffer.alloc(1), ""));
  assert.deepEqual(calls.splice(0), ["connect", "sign"]);

  for (const content of [PREVIEW, { ...PREVIEW, quote: null }, { ...PREVIEW, network: "mainnet-beta" }, { ...PREVIEW, transaction: "AQ==" }]) {
    const text = JSON.stringify(content);
    writeFileSync(path, text);
    run([path], () => NOW);
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(readFileSync(path, "utf8"), text);
    assert.deepEqual(readdirSync(dir), ["preview.json"]);
  }
  assert.deepEqual(calls, []);
});
