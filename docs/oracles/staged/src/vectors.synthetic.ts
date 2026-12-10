// Shared, synthetic arithmetic smoke vectors derived from §4 of
// docs/frontier/curve-engine-and-final-fill.md (Configuration A).
// The model-specific cohorts are added by subsequent prompts.
export const rationalVectors = [
  { id: "rational.reduce", synthetic: true, input: { operation: "reduce", n: 4n, d: 6n } },
  { id: "rational.zero", synthetic: true, input: { operation: "reduce", n: 0n, d: 3n } },
  { id: "rational.opening-base", synthetic: true, input: { operation: "reduce", n: 3200000000000000n, d: 3n } },
  { id: "rational.opening-quote", synthetic: true, input: { operation: "reduce", n: 25000000000n, d: 3n } },
  { id: "rational.terminal-floor", synthetic: true, input: { operation: "floor", n: 800000000n, d: 3n } },
  { id: "rational.terminal-ceil", synthetic: true, input: { operation: "ceil", n: 800000000n, d: 3n } },
  { id: "rational.u64-floor", synthetic: true, input: { operation: "floor", n: 18446744073709551615n, d: 2n } },
  { id: "rational.u64-ceil", synthetic: true, input: { operation: "ceil", n: 18446744073709551615n, d: 2n } },
  { id: "rational.exact-ceil", synthetic: true, input: { operation: "ceil", n: 9n, d: 3n } },
] as const;
