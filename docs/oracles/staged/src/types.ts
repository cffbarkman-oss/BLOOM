// Test inputs and comparison results only. No production or provider types.
export type OracleValue =
  | bigint | string | boolean | null
  | readonly OracleValue[]
  | { readonly [field: string]: OracleValue };

export type ReportValue =
  | string | boolean | null
  | readonly ReportValue[]
  | { readonly [field: string]: ReportValue };

export interface OracleVector<Input> {
  readonly id: string;
  readonly synthetic: true;
  readonly input: Input;
}

export type VectorEvaluator<Input> = (input: Input) => OracleValue | Promise<OracleValue>;

export interface OracleDiff {
  readonly id: string;
  readonly synthetic: true;
  readonly oracle: ReportValue;
  readonly implementation: ReportValue;
  readonly verdict: "agree" | "disagree";
}
