interface Args {
  command: string;
  target: string;
  extra: string[];
  rpcUrl: string;
  json: boolean;
  seconds: number;
  taker: string;
  watchSeconds: number;
  outPath: string;
}

function fail(message: string, code: number): never {
  process.stderr.write(message + String.fromCharCode(10));
  process.exit(code);
}

/**
 * The value of a numeric flag, or undefined when the flag is absent, so only an absent flag gets the caller's
 * default. A given value must be one plain decimal ("30", "0.5") that `accepts` takes. Anything else, a missing
 * value or a repeated flag exits 2 and names the flag: a typo must never run as the default.
 * `needs` completes the refusal, as in: prices: --watch needs 1..3600 seconds.
 */
function numericFlag(argv: readonly string[], command: string, flag: string, needs: string, accepts: (value: number) => boolean): number | undefined {
  const at = argv.indexOf(flag);
  if (at < 0) return undefined;
  if (argv.includes(flag, at + 1)) fail(command + ": " + flag + " was given more than once", 2);
  const text = argv[at + 1] ?? "";
  // Number() alone reads "" as 0, "0x10" as 16 and "1e3" as 1000.
  const value = /^\d+(?:\.\d+)?$/.test(text) ? Number(text) : Number.NaN;
  if (!Number.isFinite(value) || !accepts(value)) fail(command + ": " + flag + " needs " + needs, 2);
  return value;
}

/** Preserve exact base-unit amounts as decimal strings in JSON output. */
function serializeJson(value: unknown, space = 2): string {
  const json = JSON.stringify(value, (_key, item: unknown) =>
    typeof item === "bigint" ? item.toString(10) : item, space);
  if (json === undefined) throw new TypeError("no JSON value to serialize");
  return json + "\n";
}

export type { Args };

export { fail, numericFlag, serializeJson };
