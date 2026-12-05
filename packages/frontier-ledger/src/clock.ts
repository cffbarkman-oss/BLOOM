export class ClockUnavailable extends Error {}

export class ClockRollback extends RangeError {
  override readonly name = "ClockRollback";
  constructor(readonly observed: bigint, readonly highWaterMark: bigint) {
    super("regressive clock");
  }
}

export type ClockEvent =
  | { kind: "advance"; time: bigint }
  | { kind: "rollback"; observed: string; time: bigint };

export class TrustedClock {
  #time = 0n;
  #incidents: { observed: bigint; highWaterMark: bigint }[] = [];

  constructor(private readonly sample: () => bigint, private readonly record?: (event: ClockEvent) => void) {}

  get highWaterMark() { return this.#time; }
  get incidents() { return structuredClone(this.#incidents); }

  read() {
    let observed: bigint;
    try { observed = this.sample(); }
    catch (cause) { throw new ClockUnavailable("clock sample unavailable", { cause }); }
    if (typeof observed !== "bigint") throw new ClockUnavailable("invalid clock sample");
    if (observed < this.#time) {
      this.record?.({ kind: "rollback", observed: observed.toString(), time: this.#time });
      this.#incidents.push({ observed, highWaterMark: this.#time });
      throw new ClockRollback(observed, this.#time);
    }
    if (observed > this.#time) {
      this.record?.({ kind: "advance", time: observed });
      this.#time = observed;
    }
    return observed;
  }
}
