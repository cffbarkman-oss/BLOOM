import { FrontierPendingError } from "@bark/frontier";

export const BACKUP_USAGE = [
  "Backup (offline synthetic checkpoints only; explicit BARK_FRONTIER_PROFILE=test):",
  "  bark-recon backup create --quiescent --source <dir> --backup <dir> --checkpoint <id>",
  "  bark-recon backup verify --backup <dir> --checkpoint <id>",
  "  bark-recon backup restore --backup <dir> --target <empty-dir> --checkpoint <id>",
].join("\n");

class UsageError extends Error {}

const known = new Set(["--quiescent", "--source", "--backup", "--target", "--checkpoint"]);
const requiredByOperation = {
  create: ["--quiescent", "--source", "--backup", "--checkpoint"],
  verify: ["--backup", "--checkpoint"],
  restore: ["--backup", "--target", "--checkpoint"],
} as const;
type Operation = keyof typeof requiredByOperation;

type Parsed =
  | { operation: "create"; source: string; backup: string; checkpoint: string }
  | { operation: "verify"; backup: string; checkpoint: string }
  | { operation: "restore"; backup: string; target: string; checkpoint: string };

function parse(argv: readonly string[]): Parsed {
  const operation: string | undefined = argv[0];
  if (operation !== "create" && operation !== "verify" && operation !== "restore") {
    throw new UsageError("Expected backup create, verify or restore");
  }
  const allowed: readonly string[] = requiredByOperation[operation];
  const values = new Map<string, string>();
  for (let i = 1; i < argv.length; i++) {
    const flag = argv[i]!;
    if (!known.has(flag) || !allowed.includes(flag) || values.has(flag)) {
      throw new UsageError("Unexpected or duplicate backup option or positional argument");
    }
    if (flag === "--quiescent") {
      values.set(flag, "true");
    } else {
      const value = argv[++i];
      if (value === undefined || !value.trim() || value.startsWith("-")) {
        throw new UsageError("Missing backup option value");
      }
      values.set(flag, value);
    }
  }

  if (!allowed.every(flag => values.has(flag))) throw new UsageError("Required backup options are missing");

  function required(flag: string): string {
    const value = values.get(flag);
    if (value === undefined) throw new UsageError("Required backup options are missing");
    return value;
  }

  const backup = required("--backup");
  const checkpoint = required("--checkpoint");
  switch (operation) {
    case "create": return { operation, backup, checkpoint, source: required("--source") };
    case "verify": return { operation, backup, checkpoint };
    case "restore": return { operation, backup, checkpoint, target: required("--target") };
  }
}

/** New isolated parser, with no legacy money-moving dispatch or path defaults. */
export async function runBackupCommand(argv: readonly string[]): Promise<number> {
  try {
    if (argv.length === 1 && (argv[0] === "--help" || argv[0] === "-h")) {
      process.stdout.write(BACKUP_USAGE + "\n");
      return 0;
    }
    const options = parse(argv);
    // Require an explicit test profile even for child processes of test workers.
    // Real-data preservation and retention authority remain subject to Q05.
    if (process.env.BARK_FRONTIER_PROFILE !== "test") {
      throw new FrontierPendingError("F14", "backup", "Q05");
    }
    const { createBackup, verifyBackup, restoreBackup, BackupError } = await import("./backup.js");
    try {
      switch (options.operation) {
        case "create": createBackup(options.source, options.backup, options.checkpoint); break;
        case "verify": verifyBackup(options.backup, options.checkpoint); break;
        case "restore": restoreBackup(options.backup, options.target, options.checkpoint); break;
      }
    } catch (error) {
      if (!(error instanceof BackupError)) throw error;
      // The enum code is fixed, never print paths, checkpoint identifiers or
      // raw exceptions, which might contain untrusted data.
      process.stderr.write("Backup refused: " + error.code + "\n");
      return 1;
    }
    const operation: Operation = options.operation;
    process.stdout.write(JSON.stringify({ synthetic: true, operation, status: "ok" }) + "\n");
    return 0;
  } catch (error) {
    if (error instanceof UsageError) {
      process.stderr.write(error.message + "\n" + BACKUP_USAGE + "\n");
      return 2;
    }
    process.stderr.write(error instanceof FrontierPendingError
      ? "Backup unavailable: owner decision pending (Q05); test profile only.\n"
      : "Offline synthetic backup could not complete.\n");
    return 1;
  }
}
