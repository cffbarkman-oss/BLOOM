import { modelCardFor } from "./modelcard.js";
import { copyNeutral, isComplete, type Coverage, type Evidence } from "./evidence.js";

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
    .map(e => ({ ...e, modelCard: modelCardFor(e.method) }));
  const histories = observations.filter(e => e.method === "market-intel.launchRecords" && e.state === "observed");
  // Do not concatenate histories or choose between conflicting source windows.
  if (histories.length > 1 || histories.some(e => !Array.isArray(e.value) || e.value.length > 3)) {
    throw new TypeError("Bundle requires one bounded history observation");
  }
  return copyNeutral({
    subject, asOf, entries: observations, grade: researchGrade(observations, asOf),
  });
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
