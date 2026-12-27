import { serializeJson } from "./commands/shared.js";
import { createHash } from "node:crypto";
import { readFileSync, realpathSync } from "node:fs";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { EventSource } from "@bark/projection";
import type { EventEnvelope } from "@bark/stream";

export const PROJECT_USAGE = [
  "Project indexing (read-only; synthetic fixture projection):",
  "  bark-recon project-index --source fixtures|rpc --from <slot> --to <slot> --data-dir <dir> [--fixture <file.synthetic.json>] [--programs <file>] [--json]",
  "  bark-recon project-status <projectId> [--data-dir <dir>] [--programs <file>] [--json]",
].join("\n");

// Loaded on use: help and usage errors need none of its modules.
const projection = () => import("@bark/projection");

class UsageError extends Error {}

const DEFAULT_DATA_DIR = ".bark-data/project-index";
const DEFAULT_PROGRAMS = fileURLToPath(new URL("../../../../config/programs.json", import.meta.url));
const known = new Set(["--source", "--from", "--to", "--data-dir", "--fixture", "--programs", "--json"]);

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function flags(argv: readonly string[], allowed: ReadonlySet<string>): ReadonlyMap<string, string> {
  const values = new Map<string, string>();
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i]!;
    if (!known.has(flag) || !allowed.has(flag)) throw new UsageError("Unexpected option: " + flag);
    if (values.has(flag)) throw new UsageError("Duplicate option: " + flag);
    if (flag === "--json") {
      values.set(flag, "true");
      continue;
    }
    const value = argv[++i];
    if (value === undefined || !value.trim() || value.startsWith("--")) throw new UsageError("Missing value for " + flag);
    values.set(flag, value);
  }
  return values;
}

function slot(value: string | undefined, flag: string): number {
  if (value === undefined || !/^(0|[1-9][0-9]*)$/.test(value) || !Number.isSafeInteger(Number(value))) {
    throw new UsageError(flag + " requires a nonnegative safe integer slot");
  }
  return Number(value);
}

function json(path: string, kind: string): unknown {
  try { return JSON.parse(readFileSync(path, "utf8")); }
  catch { throw new UsageError("Cannot read " + kind + " as JSON"); }
}

async function programs(path: string) {
  const raw = json(path, "program registry");
  const { parseProgramRegistry } = await projection();
  try { return parseProgramRegistry(raw); }
  catch { throw new UsageError("Invalid program registry"); }
}

/** Preserve raw malformed payloads for quarantine; revive only exact decimal trade quantities. */
function restoreFixtureEvent(input: unknown): EventEnvelope {
  if (!record(input) || input.synthetic !== true) throw new UsageError("Every fixture event must be marked synthetic: true");
  const payload = input.payload;
  if (record(payload) && payload.type === "trade") {
    for (const key of ["baseSize", "quoteSize"]) {
      const value = payload[key];
      if (typeof value === "string" && /^(0|[1-9][0-9]*)$/.test(value)) payload[key] = BigInt(value);
    }
  }
  // Pipeline validation classifies decoder failures against the source's explicit metadata.
  return input as unknown as EventEnvelope;
}

function fixtureSource(path: string): { sourceId: string; source: EventSource<EventEnvelope, true> } {
  if (!basename(path).includes(".synthetic.")) throw new UsageError("Fixture filename must include .synthetic.");
  let canonical: string;
  try { canonical = realpathSync(path); }
  catch { throw new UsageError("Cannot resolve project fixture"); }
  if (!basename(canonical).includes(".synthetic.")) throw new UsageError("Fixture filename must include .synthetic.");
  const input = json(canonical, "fixture");
  const entries = record(input) && input.synthetic === true ? input.events : input;
  if (!Array.isArray(entries) || (entries.length === 0 && !record(input))) {
    throw new UsageError("Fixture must contain a synthetic event array");
  }
  const events = entries.map(restoreFixtureEvent);
  // Stable identity within one fixture location; aliases via symlinks do not change its scope.
  // The source identity does not expose the machine's filesystem path in the read model.
  const sourceId = "fixtures:" + createHash("sha256").update(canonical).digest("hex");
  return { sourceId, source: { synthetic: true, read: () => structuredClone(events) } };
}

function output(value: unknown): void {
  process.stdout.write(serializeJson(value));
}

function rpcProjectionUnavailable(): never {
  // TODO(frontier: F4): raw RPC transaction/account observations cannot establish a project
  // identity, authoritative finality or migration linkage; Q09 provider admission is open.
  // Fail before refreshing the RPC source or opening a store for writes.
  throw new Error("RPC project projection unavailable: raw observations are not admitted project evidence (F4/Q09); no RPC read or checkpoint attempted");
}

/** Entry point for the separately guarded read-only commands; the legacy CLI is untouched. */
export async function runProjectCommand(command: "project-index" | "project-status", argv: readonly string[]): Promise<number> {
  try {
    if (argv.length === 1 && (argv[0] === "--help" || argv[0] === "-h")) {
      process.stdout.write(PROJECT_USAGE + "\n");
      return 0;
    }
    if (command === "project-index") {
      const options = flags(argv, known);
      const sourceType = options.get("--source");
      if (sourceType !== "fixtures" && sourceType !== "rpc") throw new UsageError("--source must be fixtures or rpc");
      const from = slot(options.get("--from"), "--from");
      const to = slot(options.get("--to"), "--to");
      if (to < from) throw new UsageError("--to must not precede --from");
      const dataDir = options.get("--data-dir");
      if (dataDir === undefined) throw new UsageError("--data-dir is required for project-index");
      if (sourceType === "rpc") {
        if (options.has("--fixture")) throw new UsageError("--fixture is only supported for --source fixtures");
        rpcProjectionUnavailable();
      }
      const registry = await programs(options.get("--programs") ?? DEFAULT_PROGRAMS);
      const { source, sourceId } = fixtureSource(options.get("--fixture") ?? join(dataDir, "events.synthetic.json"));
      const { FilePipelineStore, runPipeline } = await projection();
      const result = runPipeline(source, new FilePipelineStore(dataDir), registry, { sourceId, from, to });
      output({ synthetic: true, sourceId, checkpoints: result.checkpoints, records: result.records,
        coverage: [...result.coverage].map(([projectId, evidence]) => ({ projectId, evidence })),
        unknownPrograms: result.unknownPrograms, disabledPrograms: result.disabledPrograms,
        discovery: result.discovery, lifecycleFinality: result.lifecycleFinality });
    } else {
      const [projectId, ...rest] = argv;
      if (projectId === undefined || !projectId.trim() || projectId.startsWith("--")) throw new UsageError("A project id is required");
      const options = flags(rest, new Set(["--data-dir", "--programs", "--json"]));
      const registry = await programs(options.get("--programs") ?? DEFAULT_PROGRAMS);
      const { FilePipelineStore, readPipeline } = await projection();
      const result = readPipeline(new FilePipelineStore(options.get("--data-dir") ?? DEFAULT_DATA_DIR), registry);
      const coverage = result.coverage.get(projectId) ?? null;
      const confirmed = result.discovery.confirmed.find(row => row.id === projectId) ?? null;
      const finalized = result.discovery.finalized.find(row => row.id === projectId) ?? null;
      if (coverage === null && confirmed === null && finalized === null) {
        process.stderr.write("Project not found in the read model; status unknown\n");
        return 1;
      }
      output({ synthetic: true, projectId, confirmed, finalized, coverage, lifecycleFinality: result.lifecycleFinality });
    }
    return 0;
  } catch (error) {
    const message = error instanceof Error ? error.message : "project command failed";
    process.stderr.write(message + "\n");
    if (error instanceof UsageError) {
      process.stderr.write(PROJECT_USAGE + "\n");
      return 2;
    }
    return 1;
  }
}
