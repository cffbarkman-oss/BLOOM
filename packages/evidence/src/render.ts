import { createEvidenceBundle, type EvidenceBundle } from "./bundle.js";

function json(value: unknown): string {
  return JSON.stringify(value, (_key, item: unknown) => typeof item === "bigint" ? item.toString() : item);
}

/** Lossless decimal strings for bigint base units; no float conversion. */
export function serializeBundle(bundle: EvidenceBundle): string {
  return json(createEvidenceBundle(bundle.subject, bundle.entries, bundle.asOf));
}

function display(value: string | number | null): string {
  return value === null ? "unknown" : String(value);
}

/** Plain, deterministic research text. Age is always shown where known, with no chosen TTL. */
export function renderPlain(bundle: EvidenceBundle): string {
  const b = createEvidenceBundle(bundle.subject, bundle.entries, bundle.asOf);
  const { observed, unknown, unavailable } = b.grade.dataQuality;
  const lines = [
    "Research observations",
    b.subject.kind + ": " + (b.subject.kind === "token" ? b.subject.mint : b.subject.wallet),
    "As of (Unix seconds): " + b.asOf,
    "Data quality: " + observed + " observed; " + unknown + " unknown; " + unavailable + " unavailable",
  ];
  b.entries.forEach((entry, index) => {
    const { extent } = b.grade.coverage[index]!;
    const age = b.grade.freshness[index]!.ageSeconds;
    lines.push(
      "",
      entry.kind + " | " + entry.method + " | " + entry.state,
      "Source: " + display(entry.source),
      "Observed at (Unix seconds): " + display(entry.observedAt),
      "Age: " + (age === null ? "unknown" : age + " seconds"),
      "Coverage: " + display(entry.coverage.examined) + " of " + display(entry.coverage.total) +
        " (" + extent + ")",
      "Claim confidence: " + (entry.confidence === null ? "unknown" : entry.confidence.basis === "source-reported"
        ? "source-reported score " + entry.confidence.score : "heuristic " + entry.confidence.level),
    );
    if (entry.state === "observed") lines.push("Observation: " + json(entry.value));
    if (entry.modelCard !== null) {
      const card = entry.modelCard;
      lines.push("Model card: " + card.detector,
        "Label counts: " + card.labels.total + " total; " + card.labels.rug + " rug; " +
        card.labels.unclear + " unclear; " + card.labels.survivor + " survivor",
        ...card.caveats.map(caveat => "Limitation: " + caveat));
    }
  });
  return lines.join("\n");
}
