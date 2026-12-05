import type { EvidenceSubject } from "./bundle.js";
import { copyNeutral, evidence, type Evidence, type Input } from "./evidence.js";
import { parseAstraSolRequest, parseAstraSolResponse, type AstraSolCapability,
  type AstraSolRequest, type AstraSolResponse } from "./astrasol-contract.js";
import { modelCardForAstraSol, type AstraSolModelCard } from "./astrasol-modelcard.js";

/** Local read port; this is not a provider API agreement (Q09). */
export interface AstraSolClient {
  read(subject: EvidenceSubject): Promise<Input<readonly Evidence<unknown>[]>>;
}

/** A supplied transport receives a validated request and returns untrusted data.
 * No endpoint, credentials, provider selection, HTTP implementation or retries. */
export type AstraSolTransport = (request: AstraSolRequest) => Promise<unknown>;

export interface AstraSolDisclosure {
  readonly synthetic: true;
  readonly version: AstraSolResponse["version"];
  readonly capability: AstraSolCapability;
  readonly subject: EvidenceSubject;
  readonly modelVersion: string;
  readonly status: AstraSolResponse["status"];
  readonly reportedMethod: string;
  readonly limitations: readonly string[];
  readonly modelCard: AstraSolModelCard;
}

export type AstraSolEvidence = Evidence<string> & { readonly astrasol: AstraSolDisclosure };

function requiredCard(response: AstraSolResponse): AstraSolModelCard {
  const card = modelCardForAstraSol(response.capability, response.modelVersion);
  if (card === null) throw new TypeError("Unregistered AstraSol model version");
  return card;
}

function mapValidated(response: AstraSolResponse): AstraSolEvidence {
  const card = requiredCard(response);
  const disclosure: AstraSolDisclosure = {
    synthetic: true,
    version: response.version,
    capability: response.capability,
    subject: response.subject,
    modelVersion: response.modelVersion,
    status: response.status,
    reportedMethod: response.provenance.method,
    limitations: response.limitations,
    modelCard: card,
  };
  // The namespace keeps synthetic model results distinct from Bark's own methods.
  const method = `astrasol.${response.capability}.${response.modelVersion}`;
  const context = {
    source: response.provenance.source,
    observedAt: response.provenance.observedAt,
    coverage: response.coverage,
    confidence: response.confidence,
  };
  const { kind, value } = response.output;
  if (kind === "prediction") {
    // TODO(frontier: F15) Q09: no qualified prospective evaluation/calibration; withhold all predictions.
    const entry = evidence("interpretation", method, { state: "unavailable" }, context);
    return copyNeutral({ ...entry, kind: "prediction", state: "unavailable", value: null, astrasol: disclosure });
  }
  const input: Input<string> = (response.status === "ok" || response.status === "partial") && value !== null
    ? { state: "observed", value } : { state: "unavailable" };
  return copyNeutral({ ...evidence(kind, method, input, context), astrasol: disclosure });
}

/** Map a validated, request-bound synthetic packet. Confidence is claim confidence,
 * not a prediction probability; counts retain their original population scope. */
export function mapAstraSolEvidence(value: unknown, request: AstraSolRequest): AstraSolEvidence {
  return mapValidated(parseAstraSolResponse(value, parseAstraSolRequest(request)));
}

/** Synthetic-only contract consumer. TODO(frontier: F15) Q09: a real provider
 * agreement, field policy, source admission and calibrated model are not established. */
export class AstraSolContractClient implements AstraSolClient {
  constructor(private readonly transport: AstraSolTransport, private readonly capability: AstraSolCapability) {}

  /** The validating boundary, also usable directly for full coverage reporting. */
  async readCapability(request: AstraSolRequest): Promise<AstraSolResponse> {
    const bound = parseAstraSolRequest(request);
    let raw: unknown;
    try {
      raw = await this.transport(bound);
    } catch {
      // No unqualified error body or transport details in the research surface.
      throw new Error("AstraSol contract transport unavailable");
    }
    const response = parseAstraSolResponse(raw, bound);
    requiredCard(response);
    return response;
  }

  /** An observed batch means the response envelope arrived, not that its claim
   * is available. A degraded, stale or error packet retains its disclosures on
   * an unavailable entry; a malformed packet rejects the whole call. */
  async read(subject: EvidenceSubject): Promise<Input<readonly AstraSolEvidence[]>> {
    const response = await this.readCapability({ version: "v1", capability: this.capability, subject });
    return Object.freeze({ state: "observed", value: Object.freeze([mapValidated(response)]) });
  }
}
