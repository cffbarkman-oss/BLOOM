import { closeSync, fsyncSync, mkdirSync, openSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { binding, type ConsumedConsent, type Reservation } from "./gate.js";

const stages = ["handoff", "verified", "simulation", "dispatch"] as const;
function syncDirectory(directory: string): void {
  const descriptor = openSync(directory, "r");
  try { fsyncSync(descriptor); } finally { closeSync(descriptor); }
}

// The fixture owns exactly one reservation slot per independently provisioned
// store. Losing an acknowledgment never creates a second slot. Its scope is
// one synthetic operation, not a shared F3/F4 budget implementation.
export function provisionReservation(directory: string, c: ConsumedConsent): void {
  const slot = join(directory, "reserved");
  mkdirSync(slot, { mode: 0o700 });
  syncDirectory(directory);
  const fd = openSync(join(slot, "binding"), "wx", 0o600);
  try {
    writeFileSync(fd, binding(c), "utf8");
    fsyncSync(fd);
  } finally { closeSync(fd); }
  syncDirectory(slot);
}

export class FixtureReservation implements Reservation {
  readonly #consent: ConsumedConsent;
  readonly #slot: string;

  constructor(directory: string, consumed: ConsumedConsent) {
    this.#slot = join(directory, "reserved");
    this.#consent = Object.freeze({ ...consumed });
  }

  read(): ConsumedConsent {
    if (readFileSync(join(this.#slot, "binding"), "utf8") !== binding(this.#consent))
      throw Error("Reservation continuity unknown");
    return this.#consent;
  }

  #prefixLength(): number {
    const entries = readdirSync(this.#slot, { withFileTypes: true });
    let count = 0;
    for (const [index, stage] of stages.entries()) {
      const marker = entries.find(entry => entry.name === stage);
      if (!marker) continue;
      if (index !== count || !marker.isDirectory()) throw Error("Reconciliation required");
      count++;
    }
    return count;
  }

  // A marker records consumption. The corresponding host action may never have run.
  reached(): typeof stages[number] | null {
    this.read();
    const count = this.#prefixLength();
    return count === 0 ? null : stages[count - 1];
  }

  advance(attempt: string, fingerprint: string, stage: typeof stages[number]): void {
    const consent = this.read();
    const index = stages.indexOf(stage);
    if (index < 0 || attempt !== consent.attempt || fingerprint !== binding(consent))
      throw Error("Reservation mismatch");
    if (this.#prefixLength() !== index) throw Error("Reconciliation required");
    // Exclusive create is the inter-worker CAS. A failed fsync leaves the
    // consumed marker in place and never grants permission to call the host.
    mkdirSync(join(this.#slot, stage), { mode: 0o700 });
    syncDirectory(this.#slot);
  }
}
