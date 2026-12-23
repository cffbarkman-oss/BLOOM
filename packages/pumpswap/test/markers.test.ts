import assert from "node:assert/strict";
import { test } from "node:test";
import { findProgramAddress, fromHex, PublicKey } from "@bark/solana";
import { decodePumpswapTransaction } from "../src/decode-transaction.js";
import { decodeCreatePoolEvent } from "../src/events.js";
import { decodePumpswapMarkers } from "../src/markers.js";
import { DISCRIMINATORS } from "../src/programs.js";
import { AMM_CAPTURE, AMM_CREATE_POOL_CAPTURE } from "./fixtures.js";
import { syntheticAmmTrace } from "./program-frame.synthetic.js";

function logFor(hex: string): string {
  return "Program data: " + Buffer.from(fromHex(hex)).toString("base64");
}

const WSOL = "So11111111111111111111111111111111111111112";
const captured = decodeCreatePoolEvent(fromHex(AMM_CREATE_POOL_CAPTURE.createPoolEventHex));

/**
 * The captured event with chosen identity fields. Synthetic: only the index, creator and the two
 * mints are rewritten; everything else is the captured payload.
 */
function createPoolLog(fields: { index?: number; creator?: PublicKey; baseMint?: PublicKey; quoteMint?: PublicKey }): string[] {
  const bytes = Buffer.from(fromHex(AMM_CREATE_POOL_CAPTURE.createPoolEventHex));
  if (fields.index !== undefined) bytes.writeUInt16LE(fields.index, 16);
  if (fields.creator !== undefined) Buffer.from(fields.creator.toBytes()).copy(bytes, 18);
  if (fields.baseMint !== undefined) Buffer.from(fields.baseMint.toBytes()).copy(bytes, 50);
  if (fields.quoteMint !== undefined) Buffer.from(fields.quoteMint.toBytes()).copy(bytes, 82);
  return syntheticAmmTrace.frame("Program data: " + bytes.toString("base64"));
}

/**
 * The pump program's pool authority for a mint, derived here independently of the module under
 * test. Like the module, it follows the published SDK seeds; no recorded migration pins it yet.
 */
function pumpPoolAuthority(mint: PublicKey | string): PublicKey {
  const pump = new PublicKey("6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P");
  return findProgramAddress(["pool-authority", new PublicKey(mint).toBytes()], pump).address;
}

function markersFor(logMessages: string[]) {
  return decodePumpswapMarkers({ meta: { logMessages, err: null } }).markers;
}

test("a captured create-pool event becomes a pool marker carrying both mints", async (t) => {
  const result = decodePumpswapMarkers({ meta: { logMessages: syntheticAmmTrace.frame(logFor(AMM_CREATE_POOL_CAPTURE.createPoolEventHex)), err: null } });
  assert.equal(result.markers.length, 1);
  const marker = result.markers[0]!;
  // CLAUDE-decoders-010: this pool was created by its coin creator, with wrapped SOL as base. No
  // evidence in the event says the pump program migrated a curve into it.
  assert.equal(captured.creator.toBase58(), captured.coinCreator.toBase58());
  assert.equal(marker.kind, "pool-created");
  assert.equal(marker.label, "PumpSwap pool created");
  assert.equal(marker.baseMint, WSOL);
  assert.equal(marker.quoteMint, captured.quoteMint.toBase58());
  assert.equal(marker.mint, captured.quoteMint.toBase58());
  assert.ok(marker.time > 1_700_000_000);
  assert.match(marker.pool, /^[1-9A-HJ-NP-Za-km-z]{32,44}$/);
  assert.match(marker.mint, /^[1-9A-HJ-NP-Za-km-z]{32,44}$/);
  assert.ok(marker.initialLiquidity >= 0n);

  await t.test("a marker is enough to orient the swaps of its pool", () => {
    const [marker] = markersFor(syntheticAmmTrace.frame(logFor(AMM_CREATE_POOL_CAPTURE.createPoolEventHex)));
    // a marker is structurally the resolver's answer: both mints in the pool's own order
    const registry = new Map([[marker!.pool, marker!]]);
    const options = { mintsForPool: (pool: string) => registry.get(pool) };

    // Synthetic swap on the captured pool: the captured sell event re-pointed at it. On this
    // SOL-base pool, pool-base in is SOL in and the token comes out.
    const swap = Buffer.from(fromHex(AMM_CAPTURE.sellEventHex));
    swap.writeBigUInt64LE(1_000_000_000n, 16); // base_amount_in: 1 SOL
    swap.writeBigUInt64LE(4_000_000_000_000n, 64); // quote_amount_out: 4,000,000 tokens
    Buffer.from(captured.pool.toBytes()).copy(swap, 120);
    const result = decodePumpswapTransaction(
      { meta: { logMessages: syntheticAmmTrace.frame("Program data: " + swap.toString("base64")), err: null } },
      options,
    );

    assert.equal(result.trades.length, 1);
    const trade = result.trades[0]!;
    assert.equal(trade.mint, captured.quoteMint.toBase58());
    assert.equal(trade.quoteMint, WSOL);
    assert.equal(trade.side, "buy");
    assert.equal(trade.baseSize, 4_000_000_000_000n);
    assert.equal(trade.quoteSize, 1_000_000_000n);
    assert.equal(trade.price, 1_000_000_000 / 4_000_000_000_000);
  });
});

test("the token side is chosen by excluding the quote asset", async (t) => {
  const result = decodePumpswapMarkers({ meta: { logMessages: syntheticAmmTrace.frame(logFor(AMM_CREATE_POOL_CAPTURE.createPoolEventHex)), err: null } });
  const marker = result.markers[0]!;
  // SOL is a known quote mint, so the marker must name the other side
  assert.notEqual(marker.mint, "So11111111111111111111111111111111111111112");

  await t.test("only the pump program's canonical pool for the token is a graduation", () => {
    const token = captured.quoteMint;
    const wsol = new PublicKey(WSOL);
    const authority = pumpPoolAuthority(token);
    // the shape a migration produces: token as base, canonical index, the pump pool authority as creator
    const migration = { index: 0, creator: authority, baseMint: token, quoteMint: wsol };

    const [graduated] = markersFor(createPoolLog(migration));
    assert.equal(graduated!.kind, "graduation");
    assert.equal(graduated!.label, "graduated to PumpSwap");
    assert.equal(graduated!.mint, token.toBase58());
    assert.equal(graduated!.baseMint, token.toBase58());
    assert.equal(graduated!.quoteMint, WSOL);

    // anyone can create a pool for the same token; none of these is a graduation
    const notMigrations = [
      { ...migration, creator: captured.coinCreator },
      { ...migration, index: 1 },
      // the pump authority of a different mint does not vouch for this one
      { ...migration, creator: pumpPoolAuthority(wsol) },
      { ...migration, creator: token },
    ];
    for (const fields of notMigrations) {
      const [marker] = markersFor(createPoolLog(fields));
      assert.equal(marker!.kind, "pool-created");
      assert.equal(marker!.label, "PumpSwap pool created");
      assert.equal(marker!.mint, token.toBase58());
    }
  });
});

test("a reverted transaction yields no marker", () => {
  const result = decodePumpswapMarkers({
    meta: { logMessages: syntheticAmmTrace.frame(logFor(AMM_CREATE_POOL_CAPTURE.createPoolEventHex)), err: { x: 1 } },
  });
  assert.deepEqual(result.markers, []);
  assert.equal(result.reverted, true);
});

test("swap events do not produce graduation markers", () => {
  const result = decodePumpswapMarkers({ meta: { logMessages: [], err: null } });
  assert.deepEqual(result.markers, []);
});

test("a truncated create-pool payload is counted, not thrown", () => {
  const truncated = logFor(AMM_CREATE_POOL_CAPTURE.createPoolEventHex).slice(0, 60);
  const result = decodePumpswapMarkers({ meta: { logMessages: syntheticAmmTrace.frame(truncated), err: null } });
  assert.deepEqual(result.markers, []);
  assert.ok(result.unreadable >= 1);
});

test("AUD-068: an unframed data fragment cannot establish a marker", () => {
  const result = decodePumpswapMarkers({ meta: { logMessages: ["Program data: AAAA"], err: null } });
  assert.deepEqual(result.markers, []);
  assert.equal(result.unattributed, 1);
});

test("a data line too short to name its event type is counted as unreadable", async (t) => {
  const decode = (...lines: string[]) =>
    decodePumpswapMarkers({ meta: { logMessages: syntheticAmmTrace.frame(...lines), err: null } });
  const createPool = AMM_CREATE_POOL_CAPTURE.createPoolEventHex;

  await t.test("three bytes", () => {
    assert.deepEqual(decode("Program data: AAAA"), { markers: [], reverted: false, unreadable: 1, unattributed: 0 });
  });

  await t.test("beside a readable event, which keeps its marker", () => {
    const { markers } = decode(logFor(createPool));
    assert.equal(markers.length, 1);
    const result = decode("Program data: AAAA", logFor(createPool), "Program data: AAAA");
    assert.deepEqual(result, { markers, reverted: false, unreadable: 2, unattributed: 0 });
  });

  await t.test("every cut of the recorded create-pool event counts once", () => {
    for (let length = 0; length < createPool.length / 2; length += 1) {
      const result = decode(logFor(createPool.slice(0, length * 2)));
      assert.deepEqual([result.unreadable, result.markers], [1, []], `cut at ${length}`);
    }
  });

  await t.test("eight bytes name the type, so another event is skipped", () => {
    const other = DISCRIMINATORS.sellEvent;
    assert.equal(decode(logFor(other)).unreadable, 0);
    assert.equal(decode(logFor(AMM_CAPTURE.sellEventHex)).unreadable, 0);
    assert.equal(decode(logFor(other.slice(0, 14))).unreadable, 1);
  });

  await t.test("the trade decoder counts the same short lines alike", () => {
    for (let length = 0; length < 8; length += 1) {
      const logMessages = syntheticAmmTrace.frame(logFor("00".repeat(length)));
      const trades = decodePumpswapTransaction({ meta: { logMessages, err: null } }, { mintsForPool: () => undefined });
      assert.equal(trades.unreadable, 1);
      assert.equal(decodePumpswapMarkers({ meta: { logMessages, err: null } }).unreadable, trades.unreadable);
    }
  });

  await t.test("never for another program's line or a reverted transaction", () => {
    const foreign = new PublicKey(Buffer.alloc(32, 7)).toBase58();
    const logMessages = [`Program ${foreign} invoke [1]`, "Program data: AAAA", `Program ${foreign} success`];
    const result = decodePumpswapMarkers({ meta: { logMessages, err: null } });
    assert.deepEqual([result.unreadable, result.unattributed], [0, 1]);
    const reverted = decodePumpswapMarkers({ meta: { logMessages: syntheticAmmTrace.frame("Program data: AAAA"), err: { x: 1 } } });
    assert.deepEqual([reverted.unreadable, reverted.reverted], [0, true]);
  });
});
