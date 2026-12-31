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

/** The public devnet root; main.ts reads it by default. */
const DEVNET_ORIGIN = "https://api.devnet.solana.com";

/**
 * The network a live read counts as, for the unknown-layout rule (owner pick A8).
 * `rpcUrl` is the endpoint argument, or empty for the default. `host` is the host the client really reads.
 * Only the public devnet root and a loopback host are known. Anything else counts as mainnet: another
 * provider, a malformed URL, or a client whose host differs from the argument.
 * main.ts admits the same endpoints without BARK_MAINNET_READ=1. It also admits `.invalid` names, which
 * prove no network.
 */
function readNetwork(rpcUrl: string, host: string | null): "mainnet" | "devnet" | "localnet" {
  let url: URL;
  try {
    url = new URL(rpcUrl.length > 0 ? rpcUrl : DEVNET_ORIGIN);
  } catch {
    return "mainnet";
  }
  if (url.host !== host) return "mainnet";
  if (url.origin === DEVNET_ORIGIN) return "devnet";
  return ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname) ? "localnet" : "mainnet";
}

/**
 * The flag of a live account whose layout is longer than its decoder knows; no field for a known layout.
 * Only a devnet or local read gets this far: the decoder refuses such an account on the mainnet path.
 */
function layoutFlag(layout: string): { warning?: string } {
  return layout === "extended-unknown"
    ? { warning: "unknown layout: the venue program may have changed, so values may be wrong" }
    : {};
}

/** The flag as the first line of a text report, ahead of every number. Empty when there is none. */
function flagLine(flag: { warning?: string }): string {
  return flag.warning === undefined ? "" : "warning    " + flag.warning + String.fromCharCode(10);
}

export type { Args };

export { fail, flagLine, layoutFlag, numericFlag, readNetwork, serializeJson };
