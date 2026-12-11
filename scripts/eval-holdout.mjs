#!/usr/bin/env node
/**
 * Reproduce a frozen, retrospective held-out benchmark using committed observations.
 * No RPC, clock-derived seed, test threshold sweep, detector changes or relabelling.
 *
 * npm run eval:holdout           # write report and machine-readable companion
 * npm run eval:holdout -- --check # read-only, compare every artifact byte
 *
 * The split is a separately frozen input. --init-split creates it once, never overwrites it.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  buildHoldoutResults, createHoldoutSplits, parseHoldoutLabels, renderSplitIds, sha256, validateEvalProtocol,
} from "../packages/eval/dist/src/index.js";
import { readSignalCache } from "../packages/eval/dist/src/signal-cache.js";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const PROTOCOL_PATH = "config/eval-protocol.json";
const SPLIT_PATH = "data/eval/split-ids.json";
const LATEST_PATH = "docs/eval/holdout-latest.json";

function frozenSnapshot(root, snapshot) {
  const bytes = readFileSync(join(root, snapshot.path));
  if (sha256(bytes) !== snapshot.sha256) {
    throw new Error("snapshot checksum mismatch: " + snapshot.path);
  }
  return bytes.toString("utf8");
}

function sameArtifact(root, path, wanted) {
  if (readFileSync(join(root, path), "utf8") !== wanted) {
    throw new Error("frozen artifact mismatch: " + path);
  }
}

function formatEstimate(metric) {
  if (metric === null || metric.value === null) return "unavailable";
  const pct = value => (value * 100).toFixed(1) + "%";
  return pct(metric.value) + " [" + pct(metric.interval.low) + ", " + pct(metric.interval.high) + "]";
}

function counts(c) {
  return c.total + " (" + c.rug + "/" + c.unclear + "/" + c.survivor + ")";
}

function renderMarkdown(report, protocol) {
  const lines = [
    "# Held-out detector evaluation — " + report.reportDate,
    "",
    "**Retrospective research exercise, not a production accuracy claim.**",
    "",
    "The frozen label set was previously used in exploratory pooled/run-by-source comparisons.",
    "The split prevents test rows from entering this run's threshold search; it does not make these",
    "historical data a previously unseen sample. The holder cache was captured retrospectively and",
    "does not establish feature availability before the labelled outcome. No prospective validation",
    "or calibrated outcome probability is established.",
    "",
    "## Frozen inputs and procedure",
    "",
    "- Protocol: `config/eval-protocol.json` (SHA-256 `" + report.protocolSha256 + "`).",
    "- Labels: `" + protocol.labelFile.path + "`, commit `" + protocol.labelFile.commit + "`, SHA-256 `" + protocol.labelFile.sha256 + "`.",
    "- Signals: `" + protocol.signalCache.path + "`, commit `" + protocol.signalCache.commit + "`, SHA-256 `" + protocol.signalCache.sha256 + "`.",
    "- Frozen split IDs: `data/eval/split-ids.json` (SHA-256 `" + report.splitSha256 + "`).",
    "- Primary: temporal by actual launch slot, nearest " + (protocol.split.trainFraction * 100) + "% train cut between distinct slots, earlier cut on a tie. Same-slot rows cannot straddle the boundary; unknown slots are excluded.",
    "- Secondary: retrospective stratification by label verdict and source cohort. Rank each stratum by SHA-256 of the JSON array [seed, mint], ascending (mint as tie-break); first floor(" + protocol.split.trainFraction + " × stratum size) train, rest test. Seed " + protocol.split.seed + ".",
    "- Rug is the positive class, survivor negative. Unclear is included in split accounting but excluded from binary metrics.",
    "- One operating point per detector/split, maximising F1 with precision ≥ " + protocol.threshold.minPrecision + " **on train only**, reusing the AUD-013-fixed selector (higher-threshold tie break, null disables flags). No test sweep or retuning.",
    "- Raw holder share and inverse owner count (1 / (1 + owners)) are monotone evaluation scores, not probabilities. The union is the existing fixed OR rule (share >= 0.3 or owners < 50) as a binary score; a threshold of 0 flags all, 1 preserves the rule. All selected thresholds are evaluation-only; no new weights or detector changes.",
    "",
    "## Coverage and limitations",
    "",
    "Counts below are total (rug/unclear/survivor). The class skew is substantial:",
    "",
    "- Labels: **" + report.labels.total + "** (" + report.labels.rug + " rug, " + report.labels.unclear + " unclear, " + report.labels.survivor + " survivor).",
    "- Decidable labels with usable cached holder signals: " + counts(report.coverage.scored) + ".",
    "- Decidable labels missing usable holder signals: " + counts(report.coverage.missingSignals) + "; missingness is not random (partial historical RPC capture).",
    "- Missing actual launch slot: " + report.missingLaunchSlots + " of " + report.labels.total + ". Label/capture times are not launch slots.",
    "- Only " + report.labels.survivor + " survivor labels in the entire corpus; even fewer are scored and held out. Specificity and balanced accuracy are particularly uncertain.",
    "- Rule-based labels and five historical source cohorts are not representative sampling or independent human ground truth. A blind audit and activity-matched placebo comparison are not available here.",
    "- Authority-based and other detector methods lack appropriate pinned per-mint scores; their performance is unavailable, not zero. Do not transfer these results to broader market-intel methods.",
    "",
    "Intervals are nominal 95% Wilson score intervals for precision, recall and specificity;",
    "balanced accuracy averages 97.5% Wilson recall and specificity component bounds",
    "(Bonferroni nominal joint 95% coverage). Undefined denominators are unavailable.",
    "Intervals are conditional on scored rows, and do not account for missingness, label",
    "error, cohort dependence, post-outcome feature timing or prior exploratory exposure.",
    "",
  ];
  for (const [key, split] of Object.entries(report.splits)) {
    lines.push("## " + (key === "temporal" ? "Temporal (primary)" : "Stratified (secondary, retrospective only)"), "");
    if (split.train.labels.total === 0 || split.test.labels.total === 0) {
      lines.push("**Unavailable:** no two-sided split with the required inputs. No threshold or test metrics can be estimated.", "");
    }
    lines.push(
      "| Partition | Labels | Unclear excluded | Binary scored | Binary missing signals |",
      "| --- | --- | ---: | --- | --- |",
      "| Train | " + counts(split.train.labels) + " | " + split.train.unclearExcluded + " | " + counts(split.train.scored) + " | " + counts(split.train.missingSignals) + " |",
      "| Test | " + counts(split.test.labels) + " | " + split.test.unclearExcluded + " | " + counts(split.test.scored) + " | " + counts(split.test.missingSignals) + " |",
      "",
      "Excluded from partition: " + counts(split.excluded) + ".",
      "",
      "| Source cohort | Train labels | Train scored | Test labels | Test scored | Excluded from partition |",
      "| --- | --- | --- | --- | --- | --- |",
    );
    for (const c of split.cohorts) {
      lines.push("| " + c.cohort + " | " + counts(c.train.labels) + " | " + counts(c.train.scored)
        + " | " + counts(c.test.labels) + " | " + counts(c.test.scored) + " | " + counts(c.excluded) + " |");
    }
    lines.push("", "Metrics pool the scored test subset across cohorts; the mix is not a deployment population.", "",
      "| Detector | Train threshold | TP / FP / TN / FN | Precision [95% interval] | Recall [95% interval] | Specificity [95% interval] | Balanced accuracy [95% interval] | Calibration |",
      "| --- | --- | --- | --- | --- | --- | --- | --- |");
    for (const d of split.detectors) {
      const m = d.metrics;
      const threshold = d.thresholdStatus === "selected" ? String(d.threshold) : d.thresholdStatus;
      const matrix = m === null ? "unavailable" : [m.matrix.truePositives, m.matrix.falsePositives, m.matrix.trueNegatives, m.matrix.falseNegatives].join(" / ");
      lines.push("| " + d.id + " | " + threshold + " | " + matrix + " | " + formatEstimate(m?.precision ?? null)
        + " | " + formatEstimate(m?.recall ?? null) + " | " + formatEstimate(m?.specificity ?? null)
        + " | " + formatEstimate(m?.balancedAccuracy ?? null) + " | " + d.calibration + " |");
    }
    lines.push("");
    if (split.test.scored.total > 0) {
      lines.push("Always-rug reference: precision equals the scored test rug prevalence (" + split.test.scored.rug
        + "/" + split.test.scored.total + "); specificity is 0 if negatives exist. This is context, not a selected detector.", "");
    }
  }
  lines.push("## Calibration and reproducibility", "",
    "All evaluated signals are `not-calibrated`. No reliability table is appropriate: none is an outcome probability.",
    "",
    "Run `npm run eval:holdout` offline after build to regenerate this report and its aggregate-only",
    "JSON companion (`docs/eval/holdout-latest.json`). Run `npm run eval:holdout -- --check`",
    "to verify input hashes, frozen IDs and both generated reports byte for byte, without writes.",
    "A changed dataset or protocol requires deliberate new evaluation versioning, not a new random split",
    "chosen after seeing test outcomes. The reported values are research metrics only.",
    "");
  return lines.join("\n");
}

/** Root parameter is for isolated offline regression tests; CLI always uses its own workspace. */
export function runHoldout(root, mode) {
  if (!["write", "check", "init-split"].includes(mode)) throw new Error("invalid holdout mode");
  const protocolBytes = readFileSync(join(root, PROTOCOL_PATH));
  const protocol = validateEvalProtocol(JSON.parse(protocolBytes.toString("utf8")));
  const labels = parseHoldoutLabels(frozenSnapshot(root, protocol.labelFile));
  const cache = readSignalCache(frozenSnapshot(root, protocol.signalCache));
  const expectedSplit = renderSplitIds(createHoldoutSplits(labels, protocol));
  if (mode === "init-split") {
    mkdirSync(join(root, "data/eval"), { recursive: true });
    writeFileSync(join(root, SPLIT_PATH), expectedSplit, { encoding: "utf8", flag: "wx" });
    return "created frozen split IDs: " + SPLIT_PATH;
  }
  sameArtifact(root, SPLIT_PATH, expectedSplit);
  // Use the committed split, not freshly assigned rows, to determine test membership.
  const splitBytes = readFileSync(join(root, SPLIT_PATH), "utf8");
  const report = {
    version: protocol.version,
    reportDate: protocol.reportDate,
    protocolSha256: sha256(protocolBytes),
    splitSha256: sha256(splitBytes),
    labelFile: protocol.labelFile,
    signalCache: protocol.signalCache,
    ...buildHoldoutResults(labels, JSON.parse(splitBytes), cache, protocol),
  };
  const markdown = renderMarkdown(report, protocol);
  const machine = JSON.stringify(report, null, 2) + "\n";
  const reportPath = "docs/eval/holdout-" + protocol.reportDate + ".md";
  if (mode === "check") {
    sameArtifact(root, reportPath, markdown);
    sameArtifact(root, LATEST_PATH, machine);
    return "held-out report reproduces protocol, data and frozen split";
  }
  mkdirSync(join(root, "docs/eval"), { recursive: true });
  writeFileSync(join(root, reportPath), markdown, "utf8");
  writeFileSync(join(root, LATEST_PATH), machine, "utf8");
  return "wrote " + reportPath + " and " + LATEST_PATH;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const args = process.argv.slice(2);
    if (args.length > 1 || args.some(arg => arg !== "--check" && arg !== "--init-split")) {
      throw new Error("usage: node scripts/eval-holdout.mjs [--check|--init-split]");
    }
    console.log(runHoldout(ROOT, args[0] === "--check" ? "check" : args[0] === "--init-split" ? "init-split" : "write"));
  } catch (error) {
    console.error("held-out evaluation failed: " + error.message);
    process.exitCode = 1;
  }
}
