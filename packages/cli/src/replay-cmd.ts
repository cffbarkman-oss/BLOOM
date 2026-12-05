import type { ReplayOptions } from "./replay.js";

export const REPLAY_USAGE = [
  "Replay (offline synthetic journals; scratch output only):",
  "  bark-recon replay --from <slot> --to <slot> --target projection|search|views|notifications --dry-run --journal <file.synthetic.jsonl> --live-dir <dir> --source-id <id> [--scratch-parent <dir>] [--programs <file>] [--context <file.synthetic.json>] [--source fixtures|rpc] [--json]",
].join("\n");

class UsageError extends Error {}

const known = new Set(["--from", "--to", "--target", "--dry-run", "--journal", "--live-dir",
  "--source-id", "--scratch-parent", "--programs", "--context", "--source", "--json"]);

function parse(argv: readonly string[]): { options: ReplayOptions; source: "fixtures" | "rpc" } {
  const values = new Map<string, string>();
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i]!;
    if (!known.has(flag)) throw new UsageError("Unexpected replay option or positional argument");
    if (values.has(flag)) throw new UsageError("Duplicate option: " + flag);
    if (flag === "--json" || flag === "--dry-run") {
      values.set(flag, "true");
    } else {
      const value = argv[++i];
      if (value === undefined || !value.trim() || value.startsWith("-")) {
        throw new UsageError("Missing value for " + flag);
      }
      values.set(flag, value);
    }
  }
  if (!values.has("--dry-run")) throw new UsageError("--dry-run is required; replay never writes to the live store");

  function required(flag: string): string {
    const value = values.get(flag);
    if (value === undefined) throw new UsageError(flag + " is required");
    return value;
  }

  function slot(flag: string): number {
    const value = required(flag);
    if (!/^(0|[1-9][0-9]*)$/.test(value) || !Number.isSafeInteger(Number(value))) {
      throw new UsageError(flag + " requires a nonnegative safe integer slot");
    }
    return Number(value);
  }

  const from = slot("--from");
  const to = slot("--to");
  if (to < from) throw new UsageError("--to must not precede --from");
  const target = required("--target");
  if (target !== "projection" && target !== "search" && target !== "views" && target !== "notifications") {
    throw new UsageError("Invalid replay target");
  }
  const source = values.get("--source") ?? "fixtures";
  if (source !== "fixtures" && source !== "rpc") throw new UsageError("--source must be fixtures or rpc");

  const scratchParent = values.get("--scratch-parent");
  const programs = values.get("--programs");
  const context = values.get("--context");
  return { source, options: {
    from, to, target,
    journal: required("--journal"), liveDir: required("--live-dir"), sourceId: required("--source-id"),
    ...(scratchParent === undefined ? {} : { scratchParent }),
    ...(programs === undefined ? {} : { programs }),
    ...(context === undefined ? {} : { context }),
  } };
}

/** Isolated parser; legacy CLI option handling is not used here. */
export async function runReplayCommand(argv: readonly string[]): Promise<number> {
  try {
    if (argv.length === 1 && (argv[0] === "--help" || argv[0] === "-h")) {
      process.stdout.write(REPLAY_USAGE + "\n");
      return 0;
    }

    const { options, source } = parse(argv);
    if (source === "rpc") {
      // TODO(frontier: F4): Q09 provider admission and project identity binding
      // remain open. An explicit RPC request does not qualify raw observations.
      // Refuse before importing rebuild code or opening any files.
      process.stderr.write("RPC replay unavailable (F4/Q09); no network read or checkpoint attempted\n");
      return 1;
    }

    const { replay } = await import("./replay.js");
    const report = replay(options);
    process.stdout.write(JSON.stringify(report, (_key, item) => typeof item === "bigint" ? item.toString() : item, 2) + "\n");
    return report.status === "match" ? 0 : 1;
  } catch (error) {
    if (error instanceof UsageError) {
      process.stderr.write(error.message + "\n" + REPLAY_USAGE + "\n");
      return 2;
    }
    // Do not echo journal payloads or context from arbitrary exceptions.
    process.stderr.write("Replay could not complete; inspect local inputs and scratch output\n");
    return 1;
  }
}
