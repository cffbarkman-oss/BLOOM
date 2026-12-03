import type { EvidenceSubject } from "./bundle.js";
import type { Evidence, Input } from "./evidence.js";

/**
 * TODO(Q09): provider agreement, available fields, cost, retention and
 * provenance conventions. This is a local port, not an AstraSol service API.
 */
export interface AstraSolClient {
  read(subject: EvidenceSubject): Promise<Input<readonly Evidence<unknown>[]>>;
}
