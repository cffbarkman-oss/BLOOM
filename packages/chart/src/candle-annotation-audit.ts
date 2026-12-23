/**
 * Candle and annotation audit (CH01-BARS with CH11-PRIVACY, M2).
 *
 * A chart surface draws two layers: candles, possibly merged from complementary sources, and the
 * annotations on top of them. Each layer already has its own contract (`bar-identity.ts`,
 * `annotations.ts`). This module answers the question a chart header, an API answer or a reviewer
 * asks about both at once: what exactly would this surface draw for this audience, and is it
 * allowed to draw it?
 *
 * Four rules hold:
 *
 *   - Identity first. The chart's own identity and every source's reported identity are resolved
 *     with `resolveBarIdentity`. A missing part makes it unavailable, never defaulted. Candles are
 *     merged (`mergeCandles`) only when the chart identity is available and every source has the
 *     same identity and bars that agree with it (aligned to the interval, same quote mint and quote
 *     precision). Otherwise the whole series is refused and each source says why: one mismatched
 *     source is never silently dropped, because the merge would then show less than asked,
 *     without saying so.
 *   - Merging is reported, not hidden. `mergeCandles` sums volume where two sources hold one bucket,
 *     so those times are listed as overlaps. The earlier source keeps the open and the
 *     later source sets the close, in the order the sources are given.
 *   - Privacy by construction. Annotations come only from `retrieveAnnotations` and are re-checked
 *     with `assertAnnotationRenderInput`. Nothing in the summary is derived from an annotation the
 *     audience may not see: no withheld count, no withheld time. A public summary built from a
 *     source with other accounts' private activity is identical to one built without it.
 *   - Unknown is not empty. An unreadable annotation source is "unavailable" with the retrieval
 *     reason; an annotation is placed on an "observed" bar, in a "missing" bucket inside the series,
 *     or "outside" it, and never on a bar that does not exist.
 *
 * Pure and deterministic: no clock, no network, no storage. Inputs are not mutated; candles in the
 * result are copies. Malformed candles or an invalid identity part throw, as the contracts it calls
 * do. Display data only, not a price, a quote or a statement of activity.
 */

import {
  assertAnnotationRenderInput,
  isPrivateActivityKind,
  retrieveAnnotations,
  type Annotation,
  type AnnotationAudience,
  type AnnotationKind,
  type AnnotationRequest,
  type AnnotationUnavailableReason,
} from "./annotations.js";
import {
  barIdentityDifferences,
  barIdentityKey,
  resolveBarIdentity,
  sameBarIdentity,
  type BarIdentity,
  type BarIdentityField,
  type BarIdentityInput,
} from "./bar-identity.js";
import { assertCandles, bucketStart, mergeCandles, type Candle } from "./candles.js";

/** One candle source as a feed reports it. */
export interface ChartCandleSource {
  /** Caller's name for the source, non-empty and unique within one call. */
  id: string;
  /** The identity the source reports for its bars. */
  identity: BarIdentityInput;
  /** Bars in strictly increasing time order (see `assertCandles`). */
  candles: Candle[];
}

export interface ChartCandleAnnotationInput {
  /** The identity the chart surface is drawing. */
  identity: BarIdentityInput;
  /** Complementary sources, merged in this order. An empty list is an empty series. */
  sources: readonly ChartCandleSource[];
  /** Annotation source; null or undefined when it could not be read. */
  annotations: readonly Annotation[] | null | undefined;
  /** The audience the chart is drawn for. */
  request: AnnotationRequest;
}

export type ChartIdentityReport =
  | { status: "available"; key: string }
  | { status: "unavailable"; missing: BarIdentityField[] };

/**
 * How one source relates to the chart identity. "unchecked" means the chart identity is itself
 * unavailable, so there was nothing to compare the source with.
 */
export type ChartSourceReport =
  | { id: string; bars: number; status: "matched" }
  | { id: string; bars: number; status: "unchecked" }
  | { id: string; bars: number; status: "identity-unavailable"; missing: BarIdentityField[] }
  | { id: string; bars: number; status: "identity-mismatch"; fields: BarIdentityField[] }
  | { id: string; bars: number; status: "bar-mismatch"; times: number[] };

export type ChartSeriesRefusal = "chart-identity-unavailable" | "source-refused";

export type ChartSeriesReport =
  | {
      status: "merged";
      bars: Candle[];
      /** First and last bar time, null for an empty series. */
      first: number | null;
      last: number | null;
      /** Bucket times held by more than one source, where `mergeCandles` summed the volume. */
      overlapTimes: number[];
    }
  | { status: "refused"; reason: ChartSeriesRefusal };

/** Where an annotation lands on the merged series. */
export type AnnotationPlacementKind = "observed" | "missing" | "outside";

export interface AnnotationPlacement {
  id: string;
  kind: AnnotationKind;
  audience: AnnotationAudience;
  time: number;
  /** Start of the interval bucket that holds `time`. */
  bucket: number;
  placement: AnnotationPlacementKind;
}

export interface AnnotationPlacementCounts {
  observed: number;
  missing: number;
  outside: number;
}

export type ChartAnnotationReport =
  | { status: "unavailable"; reason: AnnotationUnavailableReason; detail: string }
  | {
      status: "available";
      audience: AnnotationAudience;
      /** Annotations visible to this audience. Nothing withheld is counted. */
      count: number;
      /** The viewer's own trading activity in the set; always 0 for a public audience. */
      privateActivityCount: number;
      /** In time order. Null when the series was refused: there is no bar to place them on. */
      placements: AnnotationPlacement[] | null;
      placementCounts: AnnotationPlacementCounts | null;
    };

export interface ChartCandleAnnotationSummary {
  identity: ChartIdentityReport;
  /** One report per source, in input order. */
  sources: ChartSourceReport[];
  series: ChartSeriesReport;
  annotations: ChartAnnotationReport;
  /** True only when the series merged and the annotation set is available to draw. */
  complete: boolean;
}

/** Bar times that disagree with the identity: off the interval grid, or another quote. */
function barMismatchTimes(candles: readonly Candle[], identity: BarIdentity): number[] {
  const times: number[] = [];
  for (const candle of candles) {
    if (bucketStart(candle.time, identity.interval) !== candle.time
      || candle.quoteMint !== identity.quoteMint
      || candle.quoteDecimals !== identity.quoteDecimals) {
      times.push(candle.time);
    }
  }
  return times;
}

function sourceReport(source: ChartCandleSource, chart: BarIdentity | null): ChartSourceReport {
  const bars = source.candles.length;
  const resolved = resolveBarIdentity(source.identity);
  if (resolved.status === "unavailable") {
    return { id: source.id, bars, status: "identity-unavailable", missing: resolved.missing };
  }
  if (chart === null) return { id: source.id, bars, status: "unchecked" };
  if (!sameBarIdentity(chart, resolved.identity)) {
    return { id: source.id, bars, status: "identity-mismatch", fields: barIdentityDifferences(chart, resolved.identity) };
  }
  const times = barMismatchTimes(source.candles, chart);
  if (times.length > 0) return { id: source.id, bars, status: "bar-mismatch", times };
  return { id: source.id, bars, status: "matched" };
}

/** Throws unless every source has a non-empty id, a unique id and a valid candle list. */
function assertSources(sources: readonly ChartCandleSource[]): void {
  if (!Array.isArray(sources)) throw new Error("candle sources must be a list");
  for (const source of sources) {
    if (typeof source !== "object" || source === null || typeof source.id !== "string" || source.id.length === 0) {
      throw new Error("every candle source needs a non-empty id");
    }
    if (!Array.isArray(source.candles)) throw new Error("candle source " + source.id + " has no candle list");
    assertCandles(source.candles);
  }
  const ids = sources.map((source) => source.id).sort();
  for (let i = 1; i < ids.length; i += 1) {
    if (ids[i] === ids[i - 1]) throw new Error("candle source id " + ids[i] + " appears twice");
  }
}

/** Times present in more than one source, ascending, each listed once. */
function overlapTimes(sources: readonly ChartCandleSource[]): number[] {
  const all = sources.flatMap((source) => source.candles.map((candle) => candle.time)).sort((a, b) => a - b);
  const overlaps: number[] = [];
  for (let i = 1; i < all.length; i += 1) {
    if (all[i] === all[i - 1] && overlaps[overlaps.length - 1] !== all[i]) overlaps.push(all[i]!);
  }
  return overlaps;
}

/** Places time-ordered annotations on ascending bars in a single walk. */
function placeAnnotations(annotations: readonly Annotation[], bars: readonly Candle[], chart: BarIdentity): AnnotationPlacement[] {
  const first = bars[0]?.time;
  const last = bars[bars.length - 1]?.time;
  const placements: AnnotationPlacement[] = [];
  let next = 0;
  for (const annotation of annotations) {
    const bucket = bucketStart(annotation.time, chart.interval);
    while (next < bars.length && bars[next]!.time < bucket) next += 1;
    const placement: AnnotationPlacementKind = first === undefined || last === undefined || bucket < first || bucket > last
      ? "outside"
      : bars[next]?.time === bucket ? "observed" : "missing";
    placements.push({
      id: annotation.id,
      kind: annotation.kind,
      audience: annotation.audience,
      time: annotation.time,
      bucket,
      placement,
    });
  }
  return placements;
}

function countPlacements(placements: readonly AnnotationPlacement[]): AnnotationPlacementCounts {
  const counts: AnnotationPlacementCounts = { observed: 0, missing: 0, outside: 0 };
  for (const entry of placements) counts[entry.placement] += 1;
  return counts;
}

/**
 * Summarises what a chart surface would draw for one audience: the chart identity, how each candle
 * source relates to it, the merged series (or why it was refused), and the audience's annotations
 * placed on that series. See the module comment for the rules.
 */
export function summarizeChartCandleAnnotations(input: ChartCandleAnnotationInput): ChartCandleAnnotationSummary {
  if (typeof input !== "object" || input === null) throw new Error("chart audit input must be an object");
  const resolved = resolveBarIdentity(input.identity);
  assertSources(input.sources);
  const chart = resolved.status === "available" ? resolved.identity : null;
  const identity: ChartIdentityReport = chart === null
    ? { status: "unavailable", missing: (resolved as { missing: BarIdentityField[] }).missing }
    : { status: "available", key: barIdentityKey(chart) };

  const sources = input.sources.map((source) => sourceReport(source, chart));
  let series: ChartSeriesReport;
  if (chart === null) {
    series = { status: "refused", reason: "chart-identity-unavailable" };
  } else if (sources.some((report) => report.status !== "matched")) {
    series = { status: "refused", reason: "source-refused" };
  } else {
    const bars = input.sources.reduce<Candle[]>((merged, source) => mergeCandles(merged, source.candles), []);
    series = {
      status: "merged",
      bars,
      first: bars[0]?.time ?? null,
      last: bars[bars.length - 1]?.time ?? null,
      overlapTimes: overlapTimes(input.sources),
    };
  }

  const retrieval = retrieveAnnotations(input.annotations, input.request);
  let annotations: ChartAnnotationReport;
  if (retrieval.status === "unavailable") {
    annotations = { status: "unavailable", reason: retrieval.reason, detail: retrieval.detail };
  } else {
    // Defence in depth: the set must also pass the renderer's own check before it is summarised.
    assertAnnotationRenderInput(retrieval.set);
    const visible = retrieval.set.annotations;
    const privateActivityCount = visible.filter((annotation) => isPrivateActivityKind(annotation.kind)).length;
    if (retrieval.set.audience === "public" && visible.some((annotation) => annotation.audience !== "public")) {
      throw new Error("a public annotation set holds a non-public annotation");
    }
    const placements = series.status === "merged" && chart !== null ? placeAnnotations(visible, series.bars, chart) : null;
    annotations = {
      status: "available",
      audience: retrieval.set.audience,
      count: visible.length,
      privateActivityCount,
      placements,
      placementCounts: placements === null ? null : countPlacements(placements),
    };
  }

  return {
    identity,
    sources,
    series,
    annotations,
    complete: series.status === "merged" && annotations.status === "available",
  };
}
