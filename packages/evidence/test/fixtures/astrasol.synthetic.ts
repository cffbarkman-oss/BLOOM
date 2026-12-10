import type { AstraSolClient, EvidenceSubject, Evidence, Input } from "../../src/index.js";

/** In-memory deterministic response fixture, no transport or credentials. */
export class FakeAstraSolClient implements AstraSolClient {
  readonly synthetic = true;
  readonly requests: EvidenceSubject[] = [];
  constructor(private readonly response: Input<readonly Evidence<unknown>[]>) {}

  async read(subject: EvidenceSubject): Promise<Input<readonly Evidence<unknown>[]>> {
    this.requests.push(structuredClone(subject));
    return structuredClone(this.response);
  }
}
