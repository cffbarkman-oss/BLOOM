import { spawnSync, type SpawnSyncReturns } from "node:child_process";
import { fileURLToPath } from "node:url";
import { main } from "../src/entry.js";

const ENTRY = fileURLToPath(new URL("../src/entry.js", import.meta.url));

export interface CliResult {
  status: number | null;
  stdout: string;
  stderr: string;
  signal: NodeJS.Signals | null;
  error?: Error;
}

function replaceEnv(next: NodeJS.ProcessEnv): () => void {
  const previous = { ...process.env };
  for (const key of Object.keys(process.env)) delete process.env[key];
  for (const [key, value] of Object.entries(next)) {
    if (value !== undefined) process.env[key] = value;
  }
  return () => {
    for (const key of Object.keys(process.env)) delete process.env[key];
    Object.assign(process.env, previous);
  };
}

export async function invokeCli(argv: string[], options: {
  env?: NodeJS.ProcessEnv;
  cwd?: string;
  timeout?: number;
} = {}): Promise<CliResult> {
  let stdout = "";
  let stderr = "";
  const previousCwd = process.cwd();
  const restoreEnv = options.env !== undefined ? replaceEnv(options.env) : () => {};
  if (options.cwd !== undefined) process.chdir(options.cwd);
  try {
    const status = await main(argv, {
      stdout: { write(chunk) { stdout += chunk; } },
      stderr: { write(chunk) { stderr += chunk; } },
    });
    return { status, stdout, stderr, signal: null };
  } finally {
    restoreEnv();
    if (options.cwd !== undefined) process.chdir(previousCwd);
  }
}

export function spawnCli(argv: string[], options: {
  env?: NodeJS.ProcessEnv;
  cwd?: string;
  timeout?: number;
  execArgv?: string[];
} = {}): SpawnSyncReturns<string> {
  return spawnSync(process.execPath, [...(options.execArgv ?? []), ENTRY, ...argv], {
    cwd: options.cwd,
    encoding: "utf8",
    env: options.env,
    timeout: options.timeout ?? 20_000,
  });
}
