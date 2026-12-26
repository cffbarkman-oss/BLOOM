#!/usr/bin/env node
// Keep the legacy money-moving command entrypoint unchanged. Route the new isolated read-only
// project, inspection and offline backup commands here; all other commands retain legacy parsing, flags, and exit behavior.
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

export interface CliIo {
  stdout?: { write(chunk: string): unknown };
  stderr?: { write(chunk: string): unknown };
  env?: NodeJS.ProcessEnv;
}

class CliExit extends Error {
  readonly code: number;
  constructor(code: number) {
    super("cli-exit");
    this.code = code;
  }
}

function chunkText(chunk: unknown, encoding?: unknown): string {
  if (typeof chunk === "string") return chunk;
  if (chunk instanceof Uint8Array) {
    return Buffer.from(chunk).toString(typeof encoding === "string" ? encoding as BufferEncoding : "utf8");
  }
  return String(chunk);
}

function patchWrite(target: { write(chunk: string): unknown }) {
  return ((chunk: unknown, encoding?: unknown, cb?: unknown) => {
    target.write(chunkText(chunk, encoding));
    const done = typeof encoding === "function" ? encoding : cb;
    if (typeof done === "function") done();
    return true;
  }) as typeof process.stdout.write;
}

async function route(argv: string[]): Promise<void> {
  const command = argv[0];
  if (command === "doctor" || command === "status") {
    const { runOperatorCommand } = await import("./operator-cmd.js");
    process.exitCode = runOperatorCommand(command, argv.slice(1));
  } else if (command === "backup") {
    const { runBackupCommand } = await import("./backup-cmd.js");
    process.exitCode = await runBackupCommand(argv.slice(1));
  } else if (command === "replay") {
    const { runReplayCommand } = await import("./replay-cmd.js");
    process.exitCode = await runReplayCommand(argv.slice(1));
  } else if (command === "project-index" || command === "project-status") {
    const { runProjectCommand } = await import("./project-cmd.js");
    process.exitCode = await runProjectCommand(command, argv.slice(1));
  } else if (command === "project" || command === "discovery" || command === "evidence" ||
      command === "ledger" || command === "support" || command === "harness" ||
      command === "seed" || command === "frontier" || command === "moderation") {
    const { runReadCommand } = await import("./read-cmd.js");
    process.exitCode = await runReadCommand(command, argv.slice(1));
  } else {
    // Help and usage errors end here, before main.js loads the modules of every command.
    const { legacyArgs } = await import("./legacy-args.js");
    if (legacyArgs(argv) !== null) {
      const { runMain } = await import("./main.js");
      await runMain();
      return;
    }
    if (argv.length === 0 || (argv.length === 1 && (command === "--help" || command === "-h" || command === "help"))) {
      const { PROJECT_USAGE } = await import("./project-cmd.js");
      const { READ_USAGE } = await import("./read-usage.js");
      const { REPLAY_USAGE } = await import("./replay-cmd.js");
      const { BACKUP_USAGE } = await import("./backup-cmd.js");
      const { OPERATOR_USAGE } = await import("./operator-cmd.js");
      process.stdout.write("\n" + PROJECT_USAGE + "\n\n" + READ_USAGE + "\n\n" + REPLAY_USAGE + "\n\n" + BACKUP_USAGE + "\n\n" + OPERATOR_USAGE + "\n");
    }
  }
}

/** CLI entry used by the binary and by in-process tests. Binary behaviour is unchanged. */
export async function main(argv: string[] = process.argv.slice(2), io: CliIo = {}): Promise<number> {
  const capturing = io.stdout !== undefined || io.stderr !== undefined || io.env !== undefined;
  const previousArgv = process.argv;
  const previousExitCode = process.exitCode;
  const previousExit = process.exit;
  const previousOut = process.stdout.write;
  const previousErr = process.stderr.write;
  process.argv = [previousArgv[0] ?? "node", previousArgv[1] ?? "entry.js", ...argv];
  process.exitCode = undefined;
  if (io.stdout) process.stdout.write = patchWrite(io.stdout);
  if (io.stderr) process.stderr.write = patchWrite(io.stderr);
  if (capturing) {
    process.exit = ((code?: number) => {
      throw new CliExit(code ?? 0);
    }) as typeof process.exit;
  }
  try {
    await route(argv);
    return typeof process.exitCode === "number" ? process.exitCode : 0;
  } catch (error) {
    if (error instanceof CliExit) return error.code;
    throw error;
  } finally {
    process.argv = previousArgv;
    process.exitCode = previousExitCode;
    process.exit = previousExit;
    process.stdout.write = previousOut;
    process.stderr.write = previousErr;
  }
}

const invokedDirectly = process.argv[1] !== undefined &&
  fileURLToPath(import.meta.url) === resolve(process.argv[1]);
if (invokedDirectly) {
  const code = await main(process.argv.slice(2));
  if (code) process.exitCode = code;
}
