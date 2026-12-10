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

/** Preserve exact base-unit amounts as decimal strings in JSON output. */
function serializeJson(value: unknown, space = 2): string {
  const json = JSON.stringify(value, (_key, item: unknown) =>
    typeof item === "bigint" ? item.toString(10) : item, space);
  if (json === undefined) throw new TypeError("no JSON value to serialize");
  return json + "\n";
}

export type { Args };

export { fail, serializeJson };
