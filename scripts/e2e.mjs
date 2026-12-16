#!/usr/bin/env node
/**
 * End-to-end harness.
 *
 * Everything in this repository is tested against fixtures. That is strong evidence for the
 * decoders and weak evidence for the wiring: nothing has ever run from a real RPC response to a
 * rendered token page view-model.
 *
 * This script closes half the gap. The default dry run proves the wiring offline - every package
 * imports, the contracts compose, and a page is produced from fixture trades. With --live it also
 * calls a real RPC and GoPlus, reports each step's latency, and fails loudly rather than hiding a
 * broken step.
 *
 * Usage:
 *   node scripts/e2e.mjs --dry-run
 *   E2E_RPC_URL=https://... node scripts/e2e.mjs --live
 */

import { buildCandles } from "../packages/chart/dist/src/candles.js";
import { feeChangeMarkers, launchMarker, reserveMarkers } from "../packages/chart/dist/src/markers.js";
import { composeTokenPage, fairnessVerdict } from "../packages/tokenpage/dist/src/page.js";
import { buildSellSimulation, classifySimulation, honeypotFactor } from "../packages/simulate/dist/src/honeypot.js";
import { confusionMatrix } from "../packages/eval/dist/src/metrics.js";
import { tierForVolume } from "../packages/rewards/dist/src/cashback.js";
import { feeAtPeriod } from "../packages/launch/dist/src/fee-schedule.js";
import { validateLaunchConfig } from "../packages/launch/dist/src/config.js";
import { buildLaunchPlan, assertPlanOrder } from "../packages/txbuilder/dist/src/launch-plan.js";
import { indexTransactions } from "../packages/indexer/dist/src/indexer.js";
import { FileEventStore } from "../packages/runner/dist/src/store.js";
import { marketFromStore } from "../packages/runner/dist/src/market.js";
import { pageFromStore, runOnce } from "../packages/runner/dist/src/runner.js";
import { tick, emptyState } from "../packages/orders/dist/src/keeper.js";
import { fillsFromEvents } from "../packages/pnl/dist/src/fills.js";
import { checkFee } from "../packages/venues/dist/src/attribution.js";
import { decodePumpfunTransactionDetailed } from "../packages/pumpfun/dist/src/decode-transaction.js";
import { PUMP_PROGRAM_ID } from "../packages/pumpfun/dist/src/programs.js";
import { runMigrationScenario } from "../packages/integration/dist/src/scenario.js";
import { evaluateGates } from "../packages/execution/dist/src/gates.js";
import { issueKey, KeyStore, parseAuthorization } from "../packages/auth/dist/src/keys.js";
import { computePosition } from "../packages/pnl/dist/src/pnl.js";
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { tradesFromEvents } from "../packages/stream/dist/src/trades.js";

const MINT = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
const DRY = process.argv.includes("--dry-run") || !process.argv.includes("--live");

const steps = [];
function record(name, fn) {
  const started = process.hrtime.bigint();
  try {
    const detail = fn();
    const ms = Number((process.hrtime.bigint() - started) / 1000n) / 1000;
    steps.push({ name, ok: true, ms, detail: detail ?? "" });
    return true;
  } catch (error) {
    const ms = Number((process.hrtime.bigint() - started) / 1000n) / 1000;
    steps.push({ name, ok: false, ms, detail: error instanceof Error ? error.message : String(error) });
    return false;
  }
}

// ---- 1. contract composition, offline ----
let page = null;
record("chart: candles from trades", () => {
  const trades = Array.from({ length: 30 }, (_, i) => ({
    timestamp: 1_700_000_000 + i * 20,
    price: 1 + i / 100,
    baseSize: 10n,
    quoteSize: 10n,
  }));
  const candles = buildCandles(trades, "1m");
  if (candles.length === 0) throw new Error("no candles built");
  return candles.length + " candles";
});

record("chart: markers from launch config", () => {
  const markers = [
    launchMarker(1_700_000_000),
    ...feeChangeMarkers(1_700_000_000, { mode: "linear", cliffBps: 500, floorBps: 100, periods: 3 }, 60),
    ...reserveMarkers({ reservedBps: 3_500, rounds: [{ opensAt: 1_700_003_600, shareBps: 10_000 }] }),
  ];
  if (markers.length !== 5) throw new Error("expected 5 markers, got " + markers.length);
  return markers.length + " markers";
});

record("tokenpage: compose a page", () => {
  const candles = buildCandles(
    [{ timestamp: 1_700_000_000, price: 1, baseSize: 10n, quoteSize: 10n }],
    "1m",
  );
  page = composeTokenPage({
    identity: { mint: MINT, symbol: "BONK", name: "Bonk", decimals: 5 },
    tradeSubject: { mint: MINT, chain: "solana" },
    candles,
    markers: [launchMarker(1_700_000_000)],
    cost: { platformFeeBps: 95, priorityLamports: 1_000n, rentLamports: 2_000n, totalLamports: 3_000n },
    risks: [],
    concentration: { holders: 1, top10Bps: 0, hhi: 0 },
    flow: { lateBuyerNetLamports: -1n, earlyBuyerNetLamports: 1n, topClusterVolumeBps: 0 },
    launch: { targetLamports: 85_000_000_000n, raisedLamports: 0n, reservedReleasedBps: 0 },
    authenticity: { verified: false, warnings: [] },
    now: 1_700_000_000,
  });
  return "phase=" + page.phase + ", " + fairnessVerdict(page).slice(0, 32);
});

record("simulate: build and classify", () => {
  const request = buildSellSimulation("AQID");
  if (request.method !== "simulateTransaction") throw new Error("wrong method");
  // R3-G11-003, N9 and Q28 A: exact verdicts, not truthiness. The cases are in simulateVerdicts(),
  // a function declaration after the live steps.
  return simulateVerdicts();
});

record("eval: confusion matrix", () => {
  const matrix = confusionMatrix(
    [
      { id: "a", label: 1, score: 0.9 },
      { id: "b", label: 0, score: 0.1 },
    ],
    0.5,
  );
  if (matrix.truePositives !== 1 || matrix.falsePositives !== 0) throw new Error("wrong matrix");
  return "precision=" + matrix.precision;
});

record("rewards: cashback tier", () => {
  const tier = tierForVolume(10_000n, {
    maxCashbackBps: 2_500,
    tiers: [
      { name: "Iron", minVolumeLamports: 0n, cashbackBps: 500 },
      { name: "Platinum", minVolumeLamports: 10_000n, cashbackBps: 2_500 },
    ],
  });
  if (tier.name !== "Platinum") throw new Error("wrong tier");
  return tier.name;
});

record("launch: fee schedule and config", () => {
  if (feeAtPeriod({ mode: "linear", cliffBps: 500, floorBps: 100, periods: 4 }, 4) !== 100) {
    throw new Error("schedule did not reach its floor");
  }
  const errors = validateLaunchConfig({
    totalSupply: 1n,
    onCurveBps: 6_500,
    targetLamports: 85_000_000_000n,
    protocolFeeBps: 95,
    creatorFeeBps: 30,
    referralFeeBps: 10,
    feeSchedule: { mode: "linear", cliffBps: 500, floorBps: 100, periods: 3 },
    migration: "cpmm",
  });
  if (errors.length > 0) throw new Error("valid config rejected: " + errors.map((e) => e.code).join(","));
  return "valid";
});

record("txbuilder: launch plan", () => {
  const params = {
    payer: "HMjMJZqF9vT5t5M8q7nWQb7Z6u3kJm2yH8V9pQ1sR2tK",
    mint: "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263",
    poolOwner: "HMjMJZqF9vT5t5M8q7nWQb7Z6u3kJm2yH8V9pQ1sR2tK",
    poolAta: "So11111111111111111111111111111111111111112",
    totalSupply: 1_000_000_000n,
    decimals: 6, mintRentLamports: 1_461_600n,
  };
  const plan = buildLaunchPlan(params);
  assertPlanOrder(plan, params); // bound to the params it was built from, never to the plan itself
  return plan.length + " instructions, revoke last";
});


record("runner: replaying a batch stores nothing twice", () => {
  const store = new FileEventStore(join(mkdtempSync(join(tmpdir(), "bark-e2e-runner-")), "events.jsonl"));
  const transactions = [1, 2].map((n) => ({
    signature: "replay-" + n,
    slot: n,
    blockTime: 1_700_000_000 + n,
    transaction: { message: { accountKeys: ["A", "B"] } },
    meta: { err: null },
  }));
  const decode = () => [{ mint: MINT, price: 1, baseSize: 10n, quoteSize: 10n }];
  const first = runOnce(store, transactions, "pumpfun", decode);
  const second = runOnce(store, transactions, "pumpfun", decode);
  if (first.stats.stored !== 2) throw new Error("first pass stored " + first.stats.stored);
  if (second.stats.stored !== 0 || second.stats.duplicates !== 2) {
    throw new Error("replay was not idempotent: stored " + second.stats.stored + ", duplicates " + second.stats.duplicates);
  }
  if (store.size() !== 2) throw new Error("store grew on replay");
  return "2 stored once, replay counted " + second.stats.duplicates + " duplicates";
});

record("runner: a page composed from the store", () => {
  const store = new FileEventStore(join(mkdtempSync(join(tmpdir(), "bark-e2e-page-")), "events.jsonl"));
  runOnce(
    store,
    [{ signature: "page-1", slot: 1, blockTime: 1_700_000_000, transaction: { message: { accountKeys: ["A", "B"] } }, meta: { err: null } }],
    "pumpfun",
    () => [{ mint: MINT, price: 1.5, baseSize: 10n, quoteSize: 15n }],
  );
  const page = pageFromStore(
    store,
    MINT,
    {
      identity: { mint: MINT, symbol: "BONK", name: "Bonk", decimals: 5 },
      cost: { platformFeeBps: 95, priorityLamports: 1_000n, rentLamports: 2_000n, totalLamports: 3_000n },
      risks: [{ id: "mint-authority", severity: "medium", sentence: "mint authority is live" }],
      concentration: { holders: 10, top10Bps: 4_100, hhi: 0.08 },
      flow: { lateBuyerNetLamports: -5_000n, earlyBuyerNetLamports: 12_000n, topClusterVolumeBps: 1_800 },
      launch: { targetLamports: 85_000_000_000n, raisedLamports: 40_000_000_000n, reservedReleasedBps: 0 },
      authenticity: { verified: false, warnings: ["creator claim not signed"] },
    },
    1_700_001_000,
  );
  if (page.phase !== "curve") throw new Error("wrong phase: " + page.phase);
  if (page.candles.length !== 1) throw new Error("expected one candle, got " + page.candles.length);
  if (page.highestRisk?.id !== "mint-authority") throw new Error("highest risk not surfaced");
  return "phase " + page.phase + ", 1 candle, risk " + page.highestRisk.id;
});

record("indexer: transactions to candles", () => {
  const { events, stats } = indexTransactions(
    [
      {
        signature: "sig-e2e",
        slot: 100,
        blockTime: 1_700_000_000,
        transaction: { message: { accountKeys: ["A", "B"] } },
        meta: { err: null },
      },
    ],
    {
      source: "pumpfun",
      decode: () => [{ mint: "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263", price: 1.5, baseSize: 10n, quoteSize: 15n }],
    },
  );
  const candles = buildCandles(tradesFromEvents(events), "1m");
  if (events.length !== 1 || candles.length !== 1) throw new Error("pipeline broken");
  return stats.indexed + " indexed, " + candles.length + " candle";
});

record("runner+orders: snapshot to keeper fire", () => {
  const store = new FileEventStore(join(mkdtempSync(join(tmpdir(), "bark-e2e-")), "events.jsonl"));
  store.append([
    {
      id: "sig:0",
      kind: "trade",
      source: "pumpfun",
      slot: 1,
      index: 0,
      blockTime: 1_700_000_000,
      signature: "sig",
      mint: "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263", pool: "SYNTHETIC-pool-e2e",
      payload: { price: 2.5, baseSize: 1n, quoteSize: 2n, quoteMint: "So11111111111111111111111111111111111111112" },
    },
  ]);
  const market = marketFromStore(store, "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263", 1_700_000_100);
  const order = {
    id: "o-1",
    mint: "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263",
    side: "buy",
    sizeLamports: 1_000_000n,
    trigger: { kind: "price", op: "below", price: 3 },
    settings: { slippageBps: 300, priorityLamports: 1_000n, maxPriceAgeSeconds: 300 }, // exec-03: the keeper refuses a price order with no age limit
    createdAt: 1_700_000_000,
    status: "open", quote: { quoteMint: "So11111111111111111111111111111111111111112", venue: "pumpfun", pool: "SYNTHETIC-pool-e2e" }, // exec-02: the stored trade's quote mint, venue and pool
  };
  const result = tick([order], market, emptyState());
  if (result.fired.length !== 1) throw new Error("keeper did not fire on a stored price");
  return "price " + market.price + " fired " + result.fired[0].order.id;
});

record("pnl: events to fills to position", () => {
  const wallet = "HMjMJZqF9vT5t5M8q7nWQb7Z6u3kJm2yH8V9pQ1sR2tK";
  const mint = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
  const events = [
    { id: "b:0", kind: "trade", blockTime: 1_700_000_000, mint, payload: { price: 10, baseSize: 100n, quoteSize: 1_000n, trader: wallet, side: "buy" } },
    { id: "s:0", kind: "trade", blockTime: 1_700_000_100, mint, payload: { price: 15, baseSize: 100n, quoteSize: 1_500n, trader: wallet, side: "sell" } },
  ];
  const { fills, missingTrader } = fillsFromEvents(events);
  if (missingTrader !== 0 || fills.length !== 2) throw new Error("extraction lost a fill");
  const position = computePosition(fills, wallet, mint);
  if (position.realizedPnl !== 500n) throw new Error("wrong pnl: " + position.realizedPnl);
  return "realized " + position.realizedPnl + " on " + fills.length + " fills";
});

record("attribution: refuse a fee the venue cannot honour", () => {
  const good = checkFee("jupiter", 100);
  const bad = checkFee("pumpfun", 100);
  if (!good.ok || good.netBps !== 80) throw new Error("jupiter check wrong");
  if (bad.ok) throw new Error("pumpfun should refuse a fee");
  return "jupiter nets " + good.netBps + " bps; pumpfun refuses";
});

record("gates: refuse a stale quote before signing", () => {
  const base = {
    now: 1_700_000_000, quoteReceivedAt: 1_700_000_000, maxQuoteAgeSeconds: 10,
    currentBlockHeight: 100, lastValidBlockHeight: 150,
    expectedOutLamports: 1_000n, minOutLamports: 950n,
    feeLamports: 5_000n, maxFeeLamports: 10_000n,
    sizeLamports: 1_000_000n, maxSizeLamports: 2_000_000n,
    balanceLamports: 1_100_000n, requiredLamports: 1_005_000n,
  };
  if (evaluateGates(base).length !== 0) throw new Error("healthy order rejected");
  const stale = evaluateGates({ ...base, now: base.now + 20 });
  if (stale.length !== 1 || stale[0].gate !== "quote-stale") throw new Error("stale quote not caught");
  return "healthy passes; stale refused by " + stale[0].gate;
});

record("auth: a key is issued once and verified, not stored", () => {
  const issued = issueKey({ scopes: ["read", "trade"], label: "e2e", now: 1 });
  const store = new KeyStore([issued.record]);
  const parsed = parseAuthorization("Bearer " + issued.key);
  if (!parsed.ok) throw new Error("header did not parse");
  if (!store.verify(parsed.key, { now: 1, requiredScope: "trade" }).ok) throw new Error("valid key refused");
  const tampered = issued.key.slice(0, -1) + (issued.key.endsWith("A") ? "B" : "A");
  if (store.verify(tampered, { now: 1 }).ok) throw new Error("tampered key accepted");
  return "issued, verified, tamper refused";
});

record("pumpfun: a truncated log line is counted, not thrown", () => {
  const truncated = "vdt/007mYe6kxWaOK9KCXiiAE+rXzByi7LsWPGH1xYCOq2XRkj9QL8XS9lwAAAAAV8tAq6wbAAAA8wp+CxjzShKAKoHZtiVr";
  const result = decodePumpfunTransactionDetailed({ meta: { logMessages: [`Program ${PUMP_PROGRAM_ID} invoke [1]`, "Program data: " + truncated, `Program ${PUMP_PROGRAM_ID} success`], err: null } });
  if (result.trades.length !== 0) throw new Error("truncated payload produced a trade");
  if (result.unreadable !== 1) throw new Error("truncation not counted");
  const reverted = decodePumpfunTransactionDetailed({ meta: { logMessages: [], err: { x: 1 } } });
  if (!reverted.reverted) throw new Error("revert not reported");
  return "unreadable 1, revert flagged";
});

record("migration: one history across two programs", () => {
  const report = runMigrationScenario();
  if (!report.continuous || report.candles !== 2) throw new Error("series restarted at graduation");
  return report.sources.join(" + ") + ", " + report.candles + " candles";
});

record("project-index: checkpointed fixture replay and discovery", () => {
  const dir = mkdtempSync(join(tmpdir(), "bark-e2e-project-index-"));
  try {
    const fixture = "packages/projection/test/fixtures/pipeline-replay.synthetic.json";
    const { synthetic, events } = JSON.parse(readFileSync(fixture, "utf8"));
    if (synthetic !== true || !Array.isArray(events) || events.length === 0) throw new Error("missing synthetic pipeline fixture");
    copyFileSync(fixture, join(dir, "events.synthetic.json"));
    const from = Math.min(...events.map(event => event.slot));
    const to = Math.max(...events.map(event => event.slot));
    // Every invocation starts a fresh process and opens the same on-disk store.
    const recon = (...args) => JSON.parse(execFileSync(process.execPath,
      ["packages/cli/dist/src/entry.js", ...args, "--data-dir", dir], { encoding: "utf8" }));
    const first = recon("project-index", "--source", "fixtures", "--from", String(from), "--to", String(to));
    const replay = recon("project-index", "--source", "fixtures", "--from", String(from), "--to", String(to));
    if (first.synthetic !== true || replay.synthetic !== true || !Array.isArray(first.checkpoints) || first.checkpoints.length === 0 ||
        !Array.isArray(first.records) || first.records.length === 0 || JSON.stringify(first.checkpoints) !== JSON.stringify(replay.checkpoints) ||
        JSON.stringify(first.records) !== JSON.stringify(replay.records)) throw new Error("project replay changed durable ingest records or checkpoints");
    for (const projectId of ["project-pump", "project-meteora"]) {
      const status = recon("project-status", projectId);
      if (status.synthetic !== true || status.projectId !== projectId || status.coverage?.state !== "observed" || status.coverage?.coverage?.total !== null ||
          status.finalized?.facts.tradeHistory.status !== "observed" ||
          status.finalized?.facts.tradeHistory.value.length < 2 ||
          status.finalized?.interpretation.group !== "graduated" || status.finalized?.risk.status !== "unknown") {
        throw new Error("project read model or coverage missing for " + projectId);
      }
      const coverage = status.coverage.value;
      if (projectId === "project-pump" && (coverage.decoderFailures["account-decode-failed"] !== 1 ||
          coverage.truncatedHolderSnapshots !== 1 || coverage.unknownPrograms !== 1)) {
        throw new Error("project coverage omitted a failed decode, unknown program or truncated holder snapshot");
      }
      if (projectId === "project-meteora" && !coverage.gaps.some(gap => gap.from === 204 && gap.to === 204 && gap.status === "unknown")) {
        throw new Error("project coverage omitted an unknown slot gap");
      }
    }
    return "2 projects with fixture-linked venues, replay unchanged, coverage visible";
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// ---- 2. live steps, only with --live ----
if (!DRY) {
  const rpc = process.env.E2E_RPC_URL ?? "https://solana-rpc.publicnode.com";
  await recordAsync("live: RPC getAccountInfo", async () => {
    const body = JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "getAccountInfo",
      params: [MINT, { encoding: "base64" }],
    });
    const response = await fetch(rpc, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body,
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) throw new Error("RPC returned " + response.status);
    const json = await response.json();
    const value = json?.result?.value;
    if (value === null || value === undefined) throw new Error("mint account not found");
    return "owner=" + value.owner.slice(0, 8) + "...";
  });

  await recordAsync("live: GoPlus risk factors", async () => {
    const response = await fetch(
      "https://api.gopluslabs.io/api/v1/solana/token_security?contract_addresses=" + MINT,
      { signal: AbortSignal.timeout(10_000) },
    );
    if (!response.ok) throw new Error("GoPlus returned " + response.status);
    const json = await response.json();
    if (json.code !== 1) throw new Error("GoPlus code " + json.code);
    return "code=1";
  });
}

async function recordAsync(name, fn) {
  const started = process.hrtime.bigint();
  try {
    const detail = await fn();
    const ms = Number((process.hrtime.bigint() - started) / 1000n) / 1000;
    steps.push({ name, ok: true, ms, detail });
  } catch (error) {
    const ms = Number((process.hrtime.bigint() - started) / 1000n) / 1000;
    steps.push({ name, ok: false, ms, detail: error instanceof Error ? error.message : String(error) });
  }
}

// The contract of the "simulate: build and classify" step (hoisted, so the step can call it).
function simulateVerdicts() {
  const verdictOf = (detail) => [detail.verdict, String(detail.honeypot), String(detail.sellable), String(honeypotFactor(detail).severity)].join(" ");
  const token = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
  const expect = (label, actual, wanted) => {
    if (actual !== wanted) throw new Error(label + ": expected " + wanted + ", got " + actual);
  };
  // R3-G11-003, N9: a revert the classifier cannot attribute is "unattributed", unsellable and high.
  const detail = classifySimulation({ value: { err: { InstructionError: [0, { Custom: 1 }] } } });
  expect("unattributed custom revert", verdictOf(detail), "reverts unattributed false high");
  expect("built-in instruction error", verdictOf(classifySimulation({ value: { err: { InstructionError: [0, "ProgramFailedToComplete"] } } })),
    "reverts unattributed false high");
  // The separately attributed positive control: a verified direct token-program failure (AccountFrozen).
  const attributed = classifySimulation({
    value: { err: { InstructionError: [0, { Custom: 17 }] }, logs: ["Program " + token + " invoke [1]", "Program " + token + " failed: custom program error: 0x11"] },
  }, { tokenProgram: token, instructionPrograms: [token] });
  expect("attributed token revert", verdictOf(attributed), "reverts true false high");
  // Q28 A: a sell that ran has no verdict and no severity until proceeds are checked.
  const unchecked = classifySimulation({ context: { slot: 7 }, value: { err: null, logs: ["Program " + token + " invoke [1]", "Program " + token + " success"] } });
  expect("sell ran, proceeds unchecked", verdictOf(unchecked), "ran-proceeds-unchecked null false null");
  expect("sell ran sentence", honeypotFactor(unchecked).sentence, "the sell ran in simulation at slot 7; proceeds not checked");
  // A failure before execution is unknown, not a verdict.
  expect("expired blockhash", verdictOf(classifySimulation({ value: { err: "BlockhashNotFound" } })), "unknown null false null");
  return verdictOf(detail) + "; " + verdictOf(unchecked);
}

// ---- report ----
const mode = DRY ? "dry run (offline)" : "live";
console.log("end-to-end harness - " + mode);
console.log("");
for (const step of steps) {
  const status = step.ok ? "ok  " : "FAIL";
  console.log("  " + status + "  " + step.name.padEnd(34) + String(Math.round(step.ms)).padStart(4) + "ms  " + step.detail);
}
const failed = steps.filter((s) => !s.ok);
console.log("");
console.log(steps.length - failed.length + "/" + steps.length + " steps passed");

// The step list is part of the contract: a renamed, removed or replaced step changes what the
// harness proves, even when every remaining step passes. Same guard as the calibration figures.
const goldenPath = "docs/e2e-golden.json";
const golden = { mode: "dry run", steps: steps.map((step) => step.name) };
if (process.argv.includes("--golden")) {
  writeFileSync(goldenPath, JSON.stringify(golden, null, 2) + "\n", "utf8");
  console.log("wrote " + goldenPath);
} else if (process.argv.includes("--check")) {
  const expected = JSON.parse(readFileSync(goldenPath, "utf8"));
  if (JSON.stringify(expected) !== JSON.stringify(golden)) {
    console.log("");
    console.log("e2e step list changed:");
    const before = new Set(expected.steps);
    const after = new Set(golden.steps);
    for (const name of golden.steps) if (!before.has(name)) console.log("  + " + name);
    for (const name of expected.steps) if (!after.has(name)) console.log("  - " + name);
    console.log("  if this is intentional, run: node scripts/e2e.mjs --dry-run --golden");
    process.exit(1);
  }
  console.log("e2e step list matches the golden file");
}

if (failed.length > 0) {
  process.exit(1);
}
