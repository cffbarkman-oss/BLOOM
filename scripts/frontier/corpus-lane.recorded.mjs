// Offline report inputs. Only the closed S80 capture schema and the two
// reviewed A09b projections have decoders. Neither format records a quote.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { assessRecorded } from "../../packages/frontier-curve/dist/src/corpus.js";
import { modes, paths } from "../../packages/frontier-curve/dist/src/model.synthetic.js";
import { decodeRaydiumInstruction, launchLab } from "../../packages/frontier-solana/dist/src/instruction-data.js";
import { candidatePrograms } from "../devnet-programs.mjs";
import { readRecordedInventory } from "./recorded-candidates.mjs";

const labels = { lane: "recorded", recorded: true, synthetic: false, cluster: "devnet", profile: "devnet",
  evidence: "third-party, not qualification" };

export function corpusRoot(args) {
  if (args.length === 0) return undefined;
  assert(args.length === 2 && args[0] === "--corpus-root" && args[1], "Expected --corpus-root DEVNET_DIRECTORY");
  return pathToFileURL(resolve(args[1]) + sep);
}

function pairedBalanceDeltas(pre, post) {
  if (pre === null || post === null) return null;
  const before = new Map(pre.map(balance => [balance.tokenAccount, balance]));
  return post.flatMap(after => {
    const prior = before.get(after.tokenAccount);
    if (!prior || prior.mint !== after.mint || prior.decimals !== after.decimals ||
        prior.tokenProgramId !== after.tokenProgramId) return [];
    return [{ tokenAccount: after.tokenAccount, mint: after.mint, decimals: after.decimals,
      delta: BigInt(after.amount) - BigInt(prior.amount) }];
  });
}

function exampleTrades() {
  const root = new URL("../../packages/frontier-solana/test/fixtures/recorded/devnet/", import.meta.url);
  return ["buy", "sell"].map(direction => {
    const file = "raydium-" + direction + "-exact-in.json";
    const tx = JSON.parse(readFileSync(new URL(file, root), "utf8"));
    assert.deepEqual([tx.recorded, tx.synthetic, tx.cluster, tx.profile, tx.sourceHost, tx.commitment, tx.status,
      tx.programId, tx.instructions.length], [true, false, "devnet", "devnet", "api.devnet.solana.com",
      "finalized", "succeeded", launchLab, 1]);
    const [ix] = tx.instructions;
    const decoded = decodeRaydiumInstruction(tx.programId, Buffer.from(ix.dataBase64, "base64"), ix.accountIndices);
    assert(decoded.status === "decoded" && decoded.action === ix.action && ix.action === direction + "_exact_in");
    assert(/^sha256:[0-9a-f]{64}$/.test(tx.transactionSha256) && /^[1-9]\d*$/.test(tx.slot));
    assert(Number.isSafeInteger(tx.transactionIndex) && tx.transactionIndex >= 0);
    assert.equal(new Date(tx.capturedAt).toISOString(), tx.capturedAt);
    return { classification: direction, transactionStatus: tx.status, provenance: { signature: null, transactionSha256: tx.transactionSha256,
      transactionIndex: tx.transactionIndex, slot: tx.slot, programId: tx.programId, capturedAt: tx.capturedAt,
      captureProfile: tx.profile, decoderVersion: "A09b/launchlab:" + candidatePrograms[launchLab].idlSha256 },
      instruction: { action: decoded.action, amountIn: decoded.amountIn, minimumAmountOut: decoded.minimumAmountOut },
      quote: null, outcome: null, pairedTransactionBalanceDeltas: null };
  });
}

// Only a source decoder can attach measurements to a row. An instruction limit,
// transaction-level balance change or capture timestamp supplies neither side.
function observedPair(row) {
  const { quote, outcome } = row;
  if (quote === null || outcome === null) return null;
  const signature = row.provenance.signature;
  if (!signature || quote.signature !== signature || outcome.signature !== signature ||
      quote.programId !== row.provenance.programId || outcome.programId !== row.provenance.programId ||
      !Number.isSafeInteger(quote.outerIndex) || quote.outerIndex < 0 || quote.outerIndex !== outcome.outerIndex ||
      !(quote.innerIndex === null || Number.isSafeInteger(quote.innerIndex) && quote.innerIndex >= 0) ||
      quote.innerIndex !== outcome.innerIndex || row.direction === "unknown" ||
      quote.direction !== row.direction || outcome.direction !== row.direction ||
      !quote.outputMint || quote.outputMint !== outcome.outputMint ||
      !Number.isInteger(quote.decimals) || quote.decimals < 0 || quote.decimals > 255 || quote.decimals !== outcome.decimals ||
      typeof quote.amount !== "bigint" || quote.amount <= 0n ||
      typeof outcome.amount !== "bigint" || outcome.amount < 0n ||
      !(Date.parse(quote.observedAt) <= Date.parse(outcome.observedAt))) return null;
  return { quote, outcome, receiptMinusQuote: outcome.amount - quote.amount };
}

function calibrationCoverage(rows, requiredPerMode) {
  const byDirection = Object.fromEntries(["buy", "sell", "unknown"].map(side =>
    [side, { witnesses: 0, observedPairs: 0 }]));
  const byFinishingMode = Object.fromEntries(modes.map(mode => [mode, { observedPairs: 0,
    finalFills: 0, requiredFinalFillsIfSupported: requiredPerMode }]));
  let admitted = 0;
  let unknownFinishingMode = 0;
  for (const row of rows) {
    const direction = byDirection[row.direction];
    direction.witnesses++;
    if (row.finishingMode === "unknown") unknownFinishingMode++;
    if (row.calibrationPair === null) continue;
    admitted++;
    direction.observedPairs++;
    if (row.finishingMode !== "unknown") byFinishingMode[row.finishingMode].observedPairs++;
  }
  return { ...labels, candidates: rows.length, admitted, byDirection, byFinishingMode, unknownFinishingMode };
}

export function recordedReports(root, { exampleFallback = root === undefined } = {}) {
  const inventories = paths.map(path => readRecordedInventory(path, root));
  // An explicitly requested hold must have all four validated manifests.
  if (root && !exampleFallback) assert(inventories.every(i => i.discovery.status === "manifest-checked"), "Incomplete requested corpus");
  const useExamples = exampleFallback && inventories.every(i => i.candidates.length === 0);
  return inventories.map(({ candidates, discovery }, index) => {
    const path = paths[index];
    const assessment = assessRecorded(path, candidates);
    const examples = useExamples && path === "launchlab-cpmm";
    const observations = examples ? exampleTrades() : candidates.map(candidate => ({
      classification: candidate.classification, transactionStatus: candidate.status,
      instructionWitnesses: candidate.instructionWitnesses, provenance: candidate.provenance, recordSha256: candidate.recordSha256,
      quote: null, outcome: null, pairedTransactionBalanceDeltas: pairedBalanceDeltas(candidate.pre, candidate.post),
    }));
    const rows = observations.map(observation => {
      const row = { ...labels, path, ...observation,
      direction: ["buy", "sell"].includes(observation.classification) ? observation.classification : "unknown",
      finishingMode: "unknown", replay: "unreconstructable", missingState: "historical pool and config account data",
      adapterDelta: null, engineRDelta: null, engineIDelta: null };
      return { ...row, calibrationPair: observedPair(row) };
    });
    const classes = { buy: 0, sell: 0, migrate: 0, failed: 0, create: 0, unknown: 0 };
    for (const row of rows) classes[row.classification]++;
    return { ...labels, path, source: examples ? "A09b-examples" : "S80-manifests", discovery,
      verdict: assessment.verdict, classes, distinctTransactions: new Set(rows.map(row =>
        row.provenance.signature ?? row.provenance.transactionSha256)).size, rows,
      barkControlled: assessment.count, deficit: assessment.deficit,
      calibration: calibrationCoverage(rows, assessment.requiredPerSupportedMode) };
  });
}
