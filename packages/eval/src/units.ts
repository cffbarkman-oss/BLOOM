/** The evaluation unit is one exact, case-sensitive mint identity. No symbol or whitespace
 * normalization: short synthetic/lightweight IDs are allowed at this layer. */
export function isUnitMint(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && !/\s/.test(value);
}

/** Chain observations use positive, representable Unix seconds; null means unavailable. */
export function isObservationTime(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value > 0 && value <= 8.64e12;
}
