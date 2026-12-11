export type DisplayAmount =
  | { status: "observed"; decimal: string; asset: string; decimals: number }
  | { status: "frontier-pending"; item: string }
  | { status: "unknown" };

// The presenter accepts an exact, preformatted fixture value. Never scale or sum wire amounts here.
export function amountText(value: DisplayAmount): string {
  if (value.status === "frontier-pending") return "Frontier pending · " + value.item;
  if (value.status !== "observed" || typeof value.decimal !== "string" ||
      !/^(?:0|[1-9][0-9]*)(?:\.[0-9]+)?$/.test(value.decimal) || !value.asset.trim() ||
      !Number.isInteger(value.decimals) || value.decimals < 0 || value.decimals > 255 ||
      (value.decimal.split(".")[1]?.length ?? 0) > value.decimals) return "Unknown amount";
  return value.decimal + " " + value.asset;
}
