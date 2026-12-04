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
function bigintReplacer(_key: string, value: unknown): unknown {
  return typeof value === "bigint" ? value.toString() : value;
}

export type { Args };

export { fail, bigintReplacer };
