export type BaseUnitDomain = "signed" | "unsigned" | "positive";

const patterns: Readonly<Record<BaseUnitDomain, RegExp>> = {
  signed: /^-?(?:0|[1-9][0-9]*)$(?![\s\S])/u,
  unsigned: /^(?:0|[1-9][0-9]*)$(?![\s\S])/u,
  positive: /^[1-9][0-9]*$(?![\s\S])/u,
};

/** Parse a documented integer base-unit string exactly, without any conversion
 * through Number. Select the domain of the field's wire schema (signed by
 * default). This does not supply asset identity or precision, convert a display
 * amount, or establish that an amount is usable in an effectful operation. */
export function parseBaseUnits(units: string, domain: BaseUnitDomain = "signed"): bigint {
  if (!Object.hasOwn(patterns, domain) || typeof units !== "string" || !patterns[domain].test(units))
    throw new TypeError("invalid decimal base units");
  return BigInt(units);
}
