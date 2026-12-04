import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { indexTransactions } from "@bark/indexer";
import { decodePumpfunTransactionDetailed, PUMP_PROGRAM_ID } from "@bark/pumpfun";
import {
  FilePipelineStore, fixtureTradeFromIndexer, parseProgramRegistry, readPipeline, runPipeline,
  type EventSource, type FixtureEvent, type FixturePayload,
} from "@bark/projection";
import type { TradePayload } from "@bark/stream";

type JsonTrade = Omit<Extract<FixturePayload, { type: "trade" }>, "baseSize" | "quoteSize"> & {
  baseSize: string; quoteSize: string;
};
type JsonEvent = Omit<FixtureEvent, "payload"> & { payload: Exclude<FixturePayload, { type: "trade" }> | JsonTrade };

function fixtureEvents(): FixtureEvent[] {
  // The shared fixture is hand-built synthetic bytes, not recorded transactions.
  const input = JSON.parse(readFileSync("packages/projection/test/fixtures/pipeline-replay.synthetic.json", "utf8")) as {
    synthetic: true; events: JsonEvent[];
  };
  assert.equal(input.synthetic, true);
  return input.events.map(event => ({ ...event, payload: event.payload.type === "trade"
    ? { ...event.payload, baseSize: BigInt(event.payload.baseSize), quoteSize: BigInt(event.payload.quoteSize) }
    : event.payload }));
}

function asSource(events: readonly FixtureEvent[]): EventSource {
  return { synthetic: true, read: () => structuredClone(events) };
}

test("indexer trade envelope, checkpoints, quarantine and discovery survive a project-pipeline restart", t => {
  const dataDir = mkdtempSync(join(tmpdir(), "bark-project-index-system-"));
  t.after(() => rmSync(dataDir, { recursive: true, force: true }));
  const registry = parseProgramRegistry(JSON.parse(readFileSync("config/programs.json", "utf8")));
  const fixtures = fixtureEvents();

  // Exercise the actual indexer -> stream seam, with the existing Pump transaction
  // decoder over a synthetic log and explicit fixture project identity. No price
  // or amount is calculated in this test or the adapter from indexer envelope.
  const rawTrade = fixtures.find(event => event.projectId === "project-pump" && event.payload.type === "pump-trade");
  assert.ok(rawTrade && rawTrade.payload.type === "pump-trade");
  const indexed = indexTransactions([{
    signature: "synthetic-system-indexer-trade", slot: rawTrade.slot, blockTime: rawTrade.blockTime,
    transaction: { message: { accountKeys: [rawTrade.mint] } },
    meta: { err: null, logMessages: [`Program ${PUMP_PROGRAM_ID} invoke [1]`, "Program data: " + Buffer.from(rawTrade.payload.dataHex, "hex").toString("base64"), `Program ${PUMP_PROGRAM_ID} success`] },
  }], { source: "pumpfun", decode: transaction => {
    const decoded = decodePumpfunTransactionDetailed(transaction);
    return { trades: decoded.trades, reason: decoded.reason,
      ...(decoded.version === null ? {} : { version: String(decoded.version) }) };
  } });
  assert.equal(indexed.stats.indexed, 1);
  assert.equal(indexed.events.length, 1);
  const envelope = indexed.events[0]!;
  assert.equal(envelope.mint, rawTrade.mint);
  const payload = envelope.payload as TradePayload;
  const binding = {
    synthetic: true as const, mint: rawTrade.mint, projectId: rawTrade.projectId,
    chain: rawTrade.chain, programId: rawTrade.programId, commitment: rawTrade.commitment,
    observedAt: rawTrade.observedAt,
  };
  const indexedEvent = fixtureTradeFromIndexer(envelope, binding);
  assert.deepEqual(indexedEvent.payload, { ...payload, type: "trade" });
  const tokenQuoted = fixtureTradeFromIndexer({ ...envelope, payload: { ...payload, quoteMint: "synthetic-quote-mint" } }, binding);
  assert.equal(tokenQuoted.payload.quoteMint, "synthetic-quote-mint");
  assert.throws(() => fixtureTradeFromIndexer(envelope, { ...binding, mint: "different-synthetic-mint" }), /explicitly bound/);
  const explicitlyRaw = { ...envelope, synthetic: false };
  assert.throws(() => fixtureTradeFromIndexer(explicitlyRaw, binding), /explicitly bound/);
  assert.throws(() => fixtureTradeFromIndexer({ ...envelope, payload: { ...payload, baseSize: "17" } }, binding), /Invalid synthetic indexer trade/);
  const events = [...fixtures, indexedEvent];
  const sourceId = "synthetic-system-project-source";
  const from = Math.min(...events.map(event => event.slot));
  const to = Math.max(...events.map(event => event.slot));
  const split = rawTrade.slot;

  const first = runPipeline(asSource(events.filter(event => event.slot <= split)), new FilePipelineStore(dataDir), registry,
    { sourceId, from, to: split });
  assert.ok(first.checkpoints.length > 0);
  assert.equal(first.projection.projects.get(rawTrade.projectId)?.finalized.poolId.status, "unknown");
  assert.deepEqual(readPipeline(new FilePipelineStore(dataDir), registry).checkpoints, first.checkpoints);

  // Out-of-order restart with overlapping and duplicate deliveries. Durable data
  // must not be appended twice and the indexer event must retain its identity.
  const shuffled = [...events].reverse().concat(indexedEvent, indexedEvent);
  const resumed = runPipeline(asSource(shuffled), new FilePipelineStore(dataDir), registry, { sourceId, from, to });
  const reopened = readPipeline(new FilePipelineStore(dataDir), registry);
  assert.deepEqual(reopened.checkpoints, resumed.checkpoints);
  assert.deepEqual(reopened.records, resumed.records);
  assert.deepEqual(reopened.coverage, resumed.coverage);
  assert.deepEqual(reopened.discovery, resumed.discovery);
  const replayed = runPipeline(asSource(shuffled), new FilePipelineStore(dataDir), registry, { sourceId, from, to });
  assert.deepEqual(replayed.records, reopened.records);
  assert.deepEqual(replayed.checkpoints, reopened.checkpoints);

  for (const id of ["project-pump", "project-meteora"]) {
    const row = reopened.discovery.finalized.find(row => row.id === id);
    assert.equal(row?.interpretation.group, "graduated");
    assert.equal(row.risk.status, "unknown");
    const coverage = reopened.coverage.get(id);
    assert.ok(coverage && coverage.state === "observed");
    assert.equal(coverage.kind, "fact");
    assert.equal(coverage.coverage.total, null, "fixture window is not complete chain coverage");
  }
  const pumpCoverage = reopened.coverage.get(rawTrade.projectId);
  assert.ok(pumpCoverage && pumpCoverage.state === "observed");
  assert.equal(pumpCoverage.value.decoderFailures["account-decode-failed"], 1);
  assert.equal(pumpCoverage.value.truncatedHolderSnapshots, 1);
  assert.equal(pumpCoverage.value.unknownPrograms, 1);
  assert.equal(reopened.unknownPrograms["unknown-synthetic-program"], 1);
  assert.deepEqual(reopened.records.filter(record => record.status === "quarantined").map(record => record.event.slot), [104]);
  const meteoraCoverage = reopened.coverage.get("project-meteora");
  assert.ok(meteoraCoverage && meteoraCoverage.state === "observed");
  assert.ok(meteoraCoverage.value.gaps.some(gap => gap.from === 204 && gap.to === 204 && gap.status === "unknown"));
  const pump = reopened.projection.projects.get(rawTrade.projectId)?.finalized;
  assert.ok(pump && pump.tradeHistory.status === "observed");
  const matches = pump.tradeHistory.value.filter(trade => trade.value.id === envelope.id);
  assert.equal(matches.length, 1, "duplicate indexer envelope did not grow trade history");
  assert.equal(matches[0]!.value.baseSize, payload.baseSize);
  assert.equal(matches[0]!.value.quoteSize, payload.quoteSize);
  const price = matches[0]!.value.price;
  assert.equal(price.status, "observed");
  assert.equal(price.value, payload.price);
});
