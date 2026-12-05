import { ASTRA_SOL_CAPABILITIES, type AstraSolCapability } from "./astrasol-contract.js";
import { neutralText } from "./evidence.js";

export const ASTRA_SOL_SYNTHETIC_MODEL_VERSION = "synthetic-v1" as const;
export const ASTRA_SOL_EVALUATION_SUMMARY = "docs/eval/astrasol-v1.synthetic.md" as const;

/** Separate from Bark detector cards: their historical labels and metrics do
 * not describe AstraSol. The local contract fake has no qualified model data. */
export interface AstraSolModelCard {
  readonly capability: AstraSolCapability;
  readonly modelVersion: typeof ASTRA_SOL_SYNTHETIC_MODEL_VERSION;
  readonly synthetic: true;
  readonly purpose: string;
  /** Training/evaluation data window, not the time of an individual response. */
  readonly dataWindow: { readonly from: null; readonly to: null };
  readonly evaluationSummary: typeof ASTRA_SOL_EVALUATION_SUMMARY;
  readonly knownFailureModes: readonly string[];
  readonly prohibitedUses: readonly string[];
  readonly heldOutValidated: false;
  readonly calibrationReference: null;
}

const COMMON_PROHIBITED_USES = Object.freeze([
  "Live model performance claims",
  "Automated economic decisions or transaction authorization",
  "Person identification or attribution",
  "Token endorsements or outcome guarantees",
  "Calibrated event probability estimates",
]);

const CAPABILITY_CONTEXT: Record<AstraSolCapability, { purpose: string; failureMode: string }> = {
  discovery: {
    purpose: "Exercise discovery observation envelopes, not candidate selection or ranking.",
    failureMode: "The sample does not establish discovery recall or the size of the candidate population.",
  },
  "smart-wallets": {
    purpose: "Exercise address-level research envelopes, not wallet reputation scoring.",
    failureMode: "Synthetic address associations cannot establish attribution, conduct or historical completeness.",
  },
  social: {
    purpose: "Exercise social observation envelopes, not sentiment inference.",
    failureMode: "Coverage of sources, sampling and language is not established by sample text.",
  },
  risk: {
    purpose: "Exercise risk observation envelopes, not detection or classification.",
    failureMode: "The response does not measure false positive or false negative rates.",
  },
  historical: {
    purpose: "Exercise historical observation envelopes, not historical data acquisition.",
    failureMode: "A synthetic observation does not establish completeness of an archive or historical ordering.",
  },
  reasoning: {
    purpose: "Exercise interpretation envelopes, not reasoning quality or advice.",
    failureMode: "An example explanation does not establish entailment, correctness or source agreement.",
  },
  temporal: {
    purpose: "Exercise temporal observation envelopes, not temporal model performance.",
    failureMode: "Sample timestamps do not establish clock accuracy, timeliness or predictive validity.",
  },
  regime: {
    purpose: "Exercise market regime interpretation envelopes, not regime classification.",
    failureMode: "Synthetic regime descriptions cannot establish generalization across market conditions.",
  },
};

export const ASTRA_SOL_MODEL_CARDS: readonly AstraSolModelCard[] = Object.freeze(
  ASTRA_SOL_CAPABILITIES.map(capability => Object.freeze({
    capability,
    modelVersion: ASTRA_SOL_SYNTHETIC_MODEL_VERSION,
    synthetic: true as const,
    purpose: CAPABILITY_CONTEXT[capability].purpose,
    dataWindow: Object.freeze({ from: null, to: null }),
    evaluationSummary: ASTRA_SOL_EVALUATION_SUMMARY,
    knownFailureModes: Object.freeze([
      CAPABILITY_CONTEXT[capability].failureMode,
      "The contract fake exercises partial, degraded, stale and error disclosures, not their real frequency.",
    ]),
    prohibitedUses: COMMON_PROHIBITED_USES,
    heldOutValidated: false as const,
    calibrationReference: null,
  })),
);

function closedRecord(value: unknown, keys: readonly string[]): value is Record<string, unknown> {
  return value !== null && typeof value === "object" &&
    (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null) &&
    Reflect.ownKeys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
}

function nonemptyTextList(value: unknown): value is readonly string[] {
  if (!Array.isArray(value) || value.length === 0) return false;
  for (let i = 0; i < value.length; i++) {
    if (!Object.hasOwn(value, i) || typeof value[i] !== "string" || !neutralText(value[i])) return false;
  }
  return new Set(value).size === value.length;
}

/** Gate contract: exactly one complete, explicitly unqualified v1 fake card
 * per capability. This checks the disclosed record, not quality of a model. */
export function validateAstraSolModelCards(value: unknown): value is readonly AstraSolModelCard[] {
  if (!Array.isArray(value) || value.length !== ASTRA_SOL_CAPABILITIES.length) return false;
  const remaining = new Set<unknown>(ASTRA_SOL_CAPABILITIES);
  for (const card of value) {
    if (!closedRecord(card, ["capability", "modelVersion", "synthetic", "purpose", "dataWindow",
      "evaluationSummary", "knownFailureModes", "prohibitedUses", "heldOutValidated", "calibrationReference"]) ||
      !remaining.delete(card.capability) || card.modelVersion !== ASTRA_SOL_SYNTHETIC_MODEL_VERSION ||
      card.synthetic !== true || typeof card.purpose !== "string" || !neutralText(card.purpose) ||
      !closedRecord(card.dataWindow, ["from", "to"]) || card.dataWindow.from !== null || card.dataWindow.to !== null ||
      card.evaluationSummary !== ASTRA_SOL_EVALUATION_SUMMARY ||
      !nonemptyTextList(card.knownFailureModes) || !nonemptyTextList(card.prohibitedUses) ||
      !COMMON_PROHIBITED_USES.every(use => (card.prohibitedUses as readonly string[]).includes(use)) ||
      card.heldOutValidated !== false || card.calibrationReference !== null) return false;
  }
  return remaining.size === 0;
}

/** No fallback to another version, capability or Bark detector evaluation. */
export function modelCardForAstraSol(capability: string, modelVersion: string): AstraSolModelCard | null {
  return ASTRA_SOL_MODEL_CARDS.find(card => card.capability === capability && card.modelVersion === modelVersion) ?? null;
}
