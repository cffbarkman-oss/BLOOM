/** Ledger record and planning config numeric leaves are integer metadata.
 * JSON.parse can already have rounded fractional literals to whole Numbers.
 * Check the original spellings after syntax validation; decimal unit strings
 * remain the responsibility of the record codec. */
export function parseIntegerJson(text: string): unknown {
  const value: unknown = JSON.parse(text);
  // Skip complete JSON strings, including escaped characters, as in the
  // lifecycle and curve config loaders.
  const tokens = /"(?:[^"\\]|\\.)*"|-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/g;
  for (const [token] of text.matchAll(tokens)) {
    if (token.startsWith('"')) continue;
    const [mantissa, exponent = "0"] = token.split(/[eE]/);
    const fractionalPlaces = (mantissa.split(".")[1]?.length ?? 0) - Number(exponent);
    const digits = mantissa.replace(/[-.]/g, "");
    if (fractionalPlaces > 0 && /[1-9]/.test(digits.slice(-fractionalPlaces))) {
      throw new Error("Expected exact ledger integer literal");
    }
  }
  return value;
}
