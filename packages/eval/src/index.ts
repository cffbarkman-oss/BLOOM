/**
 * @bark/eval - measuring detectors instead of asserting them.
 *
 * Round 7 of the research established that no public benchmark exists for any of these
 * detectors. Round 18's papers supplied the method: prospective sampling, temporal
 * out-of-sample validation, activity-matched placebos, and honest reporting of the errors that
 * otherwise become apparent profit.
 *
 * This package is that method as code, so a Bark detector's first public claim can be a
 * confusion matrix rather than a screenshot.
 */

export * from "./metrics.js";
export * from "./split.js";
export * from "./placebo.js";
export * from "./labelling.js";
export * from "./dataset.js";
export * from "./decay.js";
export * from "./capture.js";
export * from "./replay-capture-records.js";
export * from "./replay-live-detection-window.js";
export * from "./scoring.js";
export * from "./audit.js";
export * from "./pacing.js";
export * from "./targets.js";
export * from "./protocol.js";
export * from "./holdout-metrics.js";
export * from "./holdout.js";
export * from "./ranking.js";
export * from "./calibration-bins.js";
export * from "./bootstrap.js";
export * from "./eval-report.js";
