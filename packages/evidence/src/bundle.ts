import { mapAstraSolEvidence } from "./astrasol.js";
import { modelCardFor } from "./modelcard.js";
import { copyNeutral, coverage, evidence, isComplete, type Coverage, type Evidence } from "./evidence.js";
import type { M2RecordedStep } from "./m2-recorded-driver.js";
import { replayM2Rehearsal, type M2CycleStep } from "./m2-full-launch-cycle.js";

export type EvidenceSubject =
  | { readonly kind: "token"; readonly mint: string }
  | { readonly kind: "developer"; readonly wallet: string };

/** These dimensions are intentionally not combined, weighted or converted into a rating. */
export interface ResearchGrade {
  readonly dataQuality: {
    readonly observed: number;
    readonly unknown: number;
    readonly unavailable: number;
  };
  readonly method: readonly { readonly index: number; readonly method: string; readonly source: string | null }[];
  readonly coverage: readonly {
    readonly index: number; readonly counts: Coverage;
    readonly extent: "complete" | "partial" | "unknown";
  }[];
  readonly freshness: readonly {
    readonly index: number; readonly observedAt: number | null; readonly ageSeconds: number | null;
  }[];
}

export interface EvidenceBundle {
  readonly subject: EvidenceSubject;
  /** Unix seconds on the caller's clock; no implicit wall clock or TTL. */
  readonly asOf: number;
  readonly entries: readonly Evidence<unknown>[];
  readonly grade: ResearchGrade;
}

export function researchGrade(entries: readonly Evidence<unknown>[], asOf: number): ResearchGrade {
  if (!Number.isFinite(asOf) || asOf < 0) throw new RangeError("Invalid research time");
  return copyNeutral({
    dataQuality: {
      observed: entries.filter(e => e.state === "observed").length,
      unknown: entries.filter(e => e.state === "unknown").length,
      unavailable: entries.filter(e => e.state === "unavailable").length,
    },
    method: entries.map((e, index) => ({ index, method: e.method, source: e.source })),
    coverage: entries.map((e, index) => ({
      index, counts: e.coverage,
      extent: isComplete(e.coverage) ? "complete" as const
        : e.coverage.examined !== null && e.coverage.total !== null ? "partial" as const : "unknown" as const,
    })),
    freshness: entries.map((e, index) => ({
      index, observedAt: e.observedAt,
      ageSeconds: e.observedAt === null || e.observedAt > asOf ? null : asOf - e.observedAt,
    })),
  });
}

/** No supported calibrated prediction producer yet (TODO Q09). Do not publish such entries. */
export function createEvidenceBundle(
  subject: EvidenceSubject, entries: readonly Evidence<unknown>[], asOf: number,
): EvidenceBundle {
  const observations = entries.filter(e => e.kind !== "prediction")
    .map(e => {
      if (e.astrasol === undefined) return { ...e, modelCard: modelCardFor(e.method) };
      // Bind the synthetic disclosure to this bundle's subject and canonical registry,
      // rather than accepting a caller-supplied card or promoting unavailable values.
      const a = e.astrasol;
      const mapped = mapAstraSolEvidence({
        version: a.version, capability: a.capability, subject: a.subject, synthetic: a.synthetic,
        status: a.status, modelVersion: a.modelVersion, limitations: a.limitations,
        provenance: { source: e.source, method: a.reportedMethod, observedAt: e.observedAt },
        confidence: e.confidence, coverage: e.coverage, output: { kind: e.kind, value: e.value },
      }, { version: "v1", capability: a.capability, subject });
      if (mapped.method !== e.method || mapped.state !== e.state) throw new TypeError("Inconsistent AstraSol evidence");
      return { ...e, ...mapped };
    });
  const histories = observations.filter(e => e.method === "market-intel.launchRecords" && e.state === "observed");
  // Do not concatenate histories or choose between conflicting source windows.
  if (histories.length > 1 || histories.some(e => !Array.isArray(e.value) || e.value.length > 3)) {
    throw new TypeError("Bundle requires one bounded history observation");
  }
  return copyNeutral({
    subject, asOf, entries: observations, grade: researchGrade(observations, asOf),
  });
}

/**
 * A recorded M2 rehearsal as evidence about the token it launched, with one entry per step.
 * `serializeBundle` and `renderPlain` take it like any other bundle.
 *
 * A step with an unknown outcome is `unknown`, and one that did not run is `unavailable`.
 * Classic coverage counts conditions settled either way.
 * Full-cycle entries require successful checks. A failure stays explicit in the replay.
 * Null when the recording has no launched mint: without a token there is nothing to attach evidence to.
 * Throws a TypeError when the replay refuses the recording.
 */
export function createM2RehearsalBundle(recording: unknown, asOf: number): EvidenceBundle | null {
  const report = replayM2Rehearsal(recording);
  const { label, steps } = report;
  const cycle = "plan" in report;
  const mint = steps[0]?.facts.mint;
  if (mint == null || cycle && steps[0]?.result !== "passed") return null;
  const input = ({ result, reasons, cluster, facts }: M2RecordedStep | M2CycleStep) =>
    result === "not-run" || result === "unsupported" ? { state: "unavailable" as const }
      : result === "unknown" || cycle && result === "failed" ? { state: "unknown" as const }
      : { state: "observed" as const, value: { result, reasons, cluster, facts } };
  return createEvidenceBundle({ kind: "token", mint }, steps.map(step => {
    const outcomes = Object.values(step.conditions);
    return evidence("fact", "m2-rehearsal." + step.name, input(step), {
      source: cycle && report.plan?.graduation ? label + " / " + report.plan.graduation.disclosure : label,
      observedAt: step.observedAt === null ? null : Math.floor(Date.parse(step.observedAt) / 1000),
      coverage: coverage(outcomes.filter(outcome => cycle ? outcome === "held" : outcome !== "unknown").length, outcomes.length),
      confidence: null,
    });
  }), asOf);
}

/** TODO(Q09): choose providers, data retention, cost accounting and thresholds per field. */
export interface EvidenceFieldPolicy {
  readonly provider: string | null;
  readonly retentionSeconds: number | null;
  /** Opaque denomination; no cost calculation or provider selection is implemented. */
  readonly costPerField: { readonly units: bigint; readonly denomination: string } | null;
  readonly freshnessSeconds: number | null;
  readonly minimumConfidence: number | null;
}
