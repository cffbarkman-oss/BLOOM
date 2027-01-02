/**
 * The graduation label of a marketplace sell preview: in progress, graduated or unknown.
 *
 * `buildGraduationProgressView` judges the reading of the curve account. This module repeats its answer in the three
 * words of a sell preview and adds one check: the preview must sell the token of that very launch. It keeps nothing,
 * calls no network, signs nothing and sends nothing. Devnet and localnet only.
 *
 * - in-progress: the token has not graduated. `curveState` tells an open curve from a complete one that has not migrated.
 * - graduated: the curve has migrated into its pool. No progress is shown, because the token has left the curve.
 * - unknown: everything else. `reason` says why. Unknown is never shown as 0%.
 *
 * Progress is the quote that the curve held at `readingSlot`, against the launch's own target. It is cut, never rounded
 * up. The sell in the preview has not happened, so it is not part of the progress.
 *
 * The label is as new as the reading. Pass the newest one, and build the label again for every preview.
 */
import {
  buildGraduationProgressView, type GraduationDoubt, type GraduationNetwork, type GraduationProgressRequest,
  type GraduationProgressView, type GraduationRaise,
} from "./graduation-progress-view.js";

/** What is read of a sell preview. A `MarketSellPreview` of @bark/launch has these fields. */
export interface SellPreviewSubject {
  readonly network: GraduationNetwork;
  readonly side: "sell";
  readonly tokenMint: string;
}

/** The launch, its newest curve reading and the newest finalized slot, as for the graduation view. */
export interface SellProgressInput extends Pick<GraduationProgressRequest, "launch" | "reading" | "asOfSlot"> {
  readonly preview: SellPreviewSubject;
}

export type SellProgressDoubt =
  | GraduationDoubt
  /** The input is no plain data, or a part of it cannot be read. */
  | "malformed-input"
  | "not-a-sell"
  /** The preview sells another token than the launch's, or is for another network. */
  | "other-launch"
  | "network-not-allowed"
  | "launch-malformed";

interface SellProgressFacts {
  /** The launch that the label is about. All three are null when no launch fits the preview. */
  readonly network: GraduationNetwork | null;
  readonly tokenMint: string | null;
  readonly curve: string | null;
  /** Show it with the label: it says that this is not production data. */
  readonly dataLabel: GraduationProgressView["label"] | null;
  /** Slot of the finalized reading that was judged. */
  readonly readingSlot: number | null;
  readonly ageSlots: number | null;
  /** One plain line for a person to read. */
  readonly text: string;
}

export type SellProgressLabel = SellProgressFacts & (
  | {
    readonly state: "in-progress";
    /** The state that the curve account reports. */
    readonly curveState: "funding" | "awaiting-migration";
    /** Raised / target, cut to basis points. 10,000 means that the target is reached, not that the token graduated. */
    readonly progressBps: number;
    readonly reason: null;
  }
  | { readonly state: "graduated"; readonly curveState: "graduated"; readonly progressBps: null; readonly reason: null }
  | { readonly state: "unknown"; readonly curveState: "unknown"; readonly progressBps: null; readonly reason: SellProgressDoubt }
);

const WHY: Readonly<Record<SellProgressDoubt, string>> = {
  "malformed-input": "the input cannot be read",
  "not-a-sell": "the preview is not for a sell",
  "other-launch": "the preview is for another token or network",
  "network-not-allowed": "only devnet and localnet are supported",
  "launch-malformed": "the launch is not named correctly",
  "no-reading": "there is no reading of the curve",
  "malformed-reading": "the curve reading is malformed",
  "other-entity": "the curve reading is for another token, curve or network",
  "not-finalized": "the curve reading is not finalized",
  "status-unknown": "the status of the curve is not known",
  "partial-reading": "the curve reading is partial",
  "age-unknown": "the age of the curve reading is not known",
  "stale-reading": "the curve reading is stale",
  "targets-unknown": "the graduation target is not known",
  "contradictory-reading": "the status of the curve contradicts its reserves",
};

const NO_LAUNCH = { network: null, tokenMint: null, curve: null, dataLabel: null, readingSlot: null, ageSlots: null } as const;

function unknownLabel(reason: SellProgressDoubt, facts: Omit<SellProgressFacts, "text"> = NO_LAUNCH): SellProgressLabel {
  return Object.freeze({ ...facts, state: "unknown", curveState: "unknown", progressBps: null, reason, text: "Unknown: " + WHY[reason] + "." });
}

/** The same words as on the token page: exact, or cut and marked as cut. Never 100% below the target, never 0% above nothing. */
function percentText({ ratio, bps }: GraduationRaise): string {
  const percent = String(bps / 100) + "%";
  if (ratio.numerator * 10_000n === BigInt(bps) * ratio.denominator) return percent;
  return bps === 0 ? "less than 0.01%" : "over " + percent;
}

/** Labels one sell preview. No input makes it throw, and every field of the input is read once. */
export function sellProgressLabel(input: SellProgressInput): SellProgressLabel {
  let sell: { readonly [Name in keyof SellPreviewSubject]?: unknown };
  let view: ReturnType<typeof buildGraduationProgressView>;
  try {
    const { preview, launch, reading, asOfSlot } = input;
    const { network, side, tokenMint } = structuredClone(preview);
    sell = { network, side, tokenMint };
    // Built here and not accepted from the caller, so an older view cannot pass for the current one.
    view = buildGraduationProgressView({ launch, reading, asOfSlot });
  } catch {
    return unknownLabel("malformed-input");
  }
  if (sell.side !== "sell") return unknownLabel("not-a-sell");
  if (!view.ok) return unknownLabel(view.reason);
  if (sell.network !== view.network || sell.tokenMint !== view.mint) return unknownLabel("other-launch");

  const facts = {
    network: view.network, tokenMint: view.mint, curve: view.curve, dataLabel: view.label,
    readingSlot: view.readingSlot, ageSlots: view.ageSlots,
  };
  if (view.state === "unknown") return unknownLabel(view.reason, facts);
  if (view.state === "graduated") {
    return Object.freeze({
      ...facts, state: "graduated", curveState: view.state, progressBps: null, reason: null,
      text: "Graduated: the curve has migrated into its pool.",
    });
  }
  return Object.freeze({
    ...facts, state: "in-progress", curveState: view.state, progressBps: view.raise.bps, reason: null,
    text: "In progress: " + percentText(view.raise) + " of the graduation target raised. " +
      (view.state === "funding" ? "The curve is still open." : "The curve is complete, but it has not migrated yet."),
  });
}
