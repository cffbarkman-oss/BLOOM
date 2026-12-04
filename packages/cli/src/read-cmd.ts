/** Offline read tools. Legacy CLI and money-moving entrypoints are not imported. */
import { parseArgs, type ParseArgsConfig } from "node:util";
import { loadHarnessConfig, loadScenarios, openSeedReadModel, ReadDataError, runHarness, type SeedDataset } from "@bark/harness";
import { readFrontierRegistry } from "@bark/frontier";
import type { AssetIdentity, Amount } from "@bark/project";

export const READ_USAGE = [
  "Local read tools (synthetic seed data, no provider calls):",
  "  bark-recon project list [--limit <n>] [--data-dir <dir>] [--allow-real-data] [--json]",
  "  bark-recon project show <projectId> [--data-dir <dir>] [--allow-real-data] [--json]",
  "  bark-recon discovery list --group new|near-graduation|graduated [--limit <n>] [--data-dir <dir>] [--allow-real-data] [--json]",
  "  bark-recon evidence token <mint> [--data-dir <dir>] [--allow-real-data] [--json]",
  "  bark-recon evidence creator <address> [--data-dir <dir>] [--allow-real-data] [--json]",
  "  bark-recon ledger status <projectId> <beneficiary> [--data-dir <dir>] [--allow-real-data] [--json]",
  "  bark-recon support case <id> [--data-dir <dir>] [--allow-real-data] [--json]",
  "  bark-recon harness run [--scenario <id>] [--data-dir <dir>] [--allow-real-data] [--json]",
  "  bark-recon seed inspect [--data-dir <dir>] [--allow-real-data] [--json]",
  "  bark-recon frontier todos [--json]",
  "  Data directory defaults to BARK_DATA_DIR. Harness without a data directory uses bundled synthetic config.",
  "  Exit codes: 0 ok, 2 usage, 3 data unavailable, 4 integrity failure",
].join("\n");

class UsageError extends Error {}
const UNKNOWN = { status: "unknown" } as const;
const dataOptions = { "data-dir": { type: "string" }, "allow-real-data": { type: "boolean" } } as const;
const outputOptions = { json: { type: "boolean" }, help: { type: "boolean", short: "h" } } as const;
const subcommands = {
  "project list": { count: 0, options: { ...dataOptions, limit: { type: "string" } } },
  "project show": { count: 1, options: dataOptions },
  "discovery list": { count: 0, options: { ...dataOptions, group: { type: "string" }, limit: { type: "string" } } },
  "evidence token": { count: 1, options: dataOptions },
  "evidence creator": { count: 1, options: dataOptions },
  "ledger status": { count: 2, options: dataOptions },
  "support case": { count: 1, options: dataOptions },
  "harness run": { count: 0, options: { ...dataOptions, scenario: { type: "string" } } },
  "seed inspect": { count: 0, options: dataOptions },
  "frontier todos": { count: 0, options: {} },
} as const;
type Command = keyof typeof subcommands;

function parse(command: string, argv: readonly string[]) {
  if (argv.length === 1 && (argv[0] === "--help" || argv[0] === "-h")) return null;
  const key = command + " " + argv[0];
  if (!Object.hasOwn(subcommands, key)) throw new UsageError("Unknown or missing subcommand");
  const spec = subcommands[key as Command];
  let parsed;
  try {
    parsed = parseArgs({ args: argv.slice(1), strict: true, allowPositionals: true, tokens: true,
      options: { ...outputOptions, ...spec.options } as NonNullable<ParseArgsConfig["options"]> });
  } catch { throw new UsageError("Invalid or unknown option"); }
  const seen = new Set<string>();
  for (const token of parsed.tokens) {
    if (token.kind === "option") {
      if (seen.has(token.name)) throw new UsageError("Duplicate option");
      seen.add(token.name);
      if (typeof token.value === "string" && (!token.value.trim() || token.value.startsWith("-"))) {
        throw new UsageError("Missing or invalid option value");
      }
    } else if (token.kind === "option-terminator") throw new UsageError("Unexpected option terminator");
  }
  if (parsed.values.help && parsed.tokens.length === 1) return null;
  if (parsed.values.help || parsed.positionals.length !== spec.count ||
      parsed.positionals.some(id => !id.trim() || id.startsWith("-") || /[\u0000-\u001f\u007f]/.test(id))) {
    throw new UsageError("Invalid positional arguments");
  }
  const values = parsed.values as Record<string, string | boolean | undefined>;
  const limit = values.limit;
  if (limit !== undefined && (typeof limit !== "string" || !/^[1-9]\d*$/.test(limit) ||
      !Number.isSafeInteger(Number(limit)) || Number(limit) > 1000)) {
    throw new UsageError("--limit must be an integer from 1 to 1000");
  }
  if (key === "discovery list" && !["new", "near-graduation", "graduated"].includes(String(values.group))) {
    throw new UsageError("--group must be new, near-graduation or graduated");
  }
  return { key: key as Command, values, ids: parsed.positionals, limit: limit === undefined ? undefined : Number(limit) };
}

type SeedProject = SeedDataset["projects"][number];
function mintFor(asset: AssetIdentity, dataset: SeedDataset): string | null {
  // A chain asset identifier is opaque and need not be a token mint.
  if (asset.kind === "chainAsset") return null;
  const token = dataset.projects.find(project => project.id === asset.projectId && project.chain === asset.chain)?.tokenId;
  return token?.status === "observed" && token.value.chain === asset.chain ? token.value.address : null;
}
function amount(value: Amount, dataset: SeedDataset) {
  return { units: value.units.toString(), mint: mintFor(value.asset, dataset), decimals: value.asset.decimals, asset: value.asset };
}
function projectRow(project: SeedProject, dataset: SeedDataset) {
  return { id: project.id, name: project.identity.name, creatorId: project.creatorId, chain: project.chain,
    stageLabel: project.stage, actualStage: project.actualStage, finality: project.finality, tokenId: project.tokenId,
    fixedSupply: amount(project.supply.fixedSupply, dataset), supplyBasis: "requested fixture configuration", fundingBalances: project.fundingBalances,
    evidence: project.evidence, coverage: UNKNOWN };
}
function discoveryGroup(project: SeedProject): string {
  // Group canned presentation labels only; no confirmed/finalized observation is created.
  switch (project.stage) {
    case "published": case "curve-trading": return "new";
    case "graduation-pending": case "migrating": return "near-graduation";
    case "graduated": return "graduated";
    default: return "unknown";
  }
}
type Cell = string | number | null | undefined;
type Table = readonly (readonly Cell[])[];
function cell(value: Cell): string {
  const text = String(value ?? "unknown").replace(/[\u0000-\u001f\u007f-\u009f]/g, " ");
  // No assurance language, even when it appears in an imported record identifier.
  return /safe|verified/i.test(text.normalize("NFKC")) ? "[omitted]" : text;
}
function printTable(rows: Table): void {
  const sanitized = rows.map(row => row.map(cell));
  const widths = Array.from({ length: Math.max(...sanitized.map(row => row.length)) }, (_, i) =>
    sanitized.reduce((width, row) => Math.max(width, row[i]?.length ?? 0), 0));
  process.stdout.write(sanitized.map(row => row.map((value, i) => value.padEnd(widths[i]!)).join("  ").trimEnd()).join("\n") + "\n");
}
function emit(json: boolean, payload: unknown, table: Table, code = 0): number {
  if (json) process.stdout.write(JSON.stringify(payload, (_, value) => typeof value === "bigint" ? value.toString() : value, 2) + "\n");
  else printTable(table);
  return code;
}
function projectTable(rows: ReturnType<typeof projectRow>[]): Table {
  return [["Project", "Fixture stage", "Actual stage", "Finality", "Mint", "Requested supply (base units)", "Decimals", "Coverage"],
    ...rows.map(row => [row.id, row.stageLabel, row.actualStage.status, row.finality.status,
      row.fixedSupply.mint, row.fixedSupply.units, row.fixedSupply.decimals, row.coverage.status])];
}
export async function runReadCommand(command: string, argv: readonly string[]): Promise<number> {
  try {
    const args = parse(command, argv);
    if (args === null) { process.stdout.write(READ_USAGE + "\n"); return 0; }
    const { key, values, ids, limit } = args;
    const json = values.json === true;
    if (key === "frontier todos") {
      const rows = readFrontierRegistry();
      return emit(json, { count: rows.length, rows }, [["Site", "Item", "Title", "Questions"],
        ...rows.map(row => [row.site, row.item, row.title, row.questions])]);
    }
    const dir = typeof values["data-dir"] === "string" ? values["data-dir"] : process.env.BARK_DATA_DIR;
    const model = dir?.trim() ? openSeedReadModel(dir, values["allow-real-data"] === true) : undefined;
    if (key === "harness run") {
      if (!model && (dir !== undefined || values["allow-real-data"])) throw new ReadDataError(3, "Data directory unavailable");
      const scenarios = loadScenarios();
      const selected = values.scenario === undefined ? scenarios : scenarios.filter(s => s.id === values.scenario);
      if (selected.length === 0) throw new UsageError("Unknown harness scenario");
      const report = await runHarness(model?.dataset.config ?? loadHarnessConfig(), selected);
      return emit(json, report, [["Scenario", "Status", "Assertions", "Remaining frontier actions"],
        ...report.results.map(result => [result.id, result.status, result.assertions.length,
          result.notCovered.map(step => step.action).join(", ") || "none"]),
        [report.label, "synthetic", report.checkedAssertions, "not-covered: " + report.notCovered.length],
        ["Scenario", "Assertion", "Field", "Observed"],
        ...report.results.flatMap(result => result.assertions.flatMap(assertion => {
          const observed = assertion.observed;
          return typeof observed === "object" && observed !== null && !Array.isArray(observed)
            ? Object.entries(observed).map(([field, value]) => [result.id, assertion.action, field,
              value === null ? null : typeof value === "string" ? value : JSON.stringify(value)])
            : [[result.id, assertion.action, "value", observed === null ? null : JSON.stringify(observed)]];
        })),
        ["Scenario", "Frontier action", "Reason"],
        ...report.notCovered.flatMap(result => result.steps.map(step => [result.id, step.action, step.reason]))]);
    }
    if (!model) throw new ReadDataError(3, "Data directory unavailable; set --data-dir or BARK_DATA_DIR");
    const dataset = model.dataset;
    const base = { synthetic: true, asOf: dataset.asOf, coverage: UNKNOWN };
    const project = dataset.projects.find(p => p.id === ids[0]);
    switch (key) {
      case "project list": {
        const rows = dataset.projects.slice(0, limit).map(p => projectRow(p, dataset));
        return emit(json, { ...base, total: dataset.projects.length, rows }, projectTable(rows));
      }
      case "project show": {
        if (!project) throw new ReadDataError(3, "Project unavailable; actual stage unknown");
        const row = projectRow(project, dataset);
        return emit(json, { ...base, project: { ...row, identity: project.identity,
          templateVersion: project.templateVersion, warnings: project.warnings, authority: project.authority,
          fees: project.fees, path: project.path, beneficiaryInstruction: project.beneficiaryInstruction,
          claimReceiptReference: project.claimReceiptReference } }, projectTable([row]));
      }
      case "discovery list": {
        const group = String(values.group);
        const matching = dataset.projects.filter(p => discoveryGroup(p) === group);
        const rows = matching.slice(0, limit).map(p => projectRow(p, dataset));
        return emit(json, { ...base, group, basis: "synthetic stage label only", total: matching.length, rows },
          [["Group", "Basis", "Coverage"], [group, "synthetic stage label only", "unknown"], ...projectTable(rows)]);
      }
      case "evidence token":
      case "evidence creator": {
        const subject = key === "evidence token" ? { kind: "token", mint: ids[0]! } : { kind: "developer", wallet: ids[0]! };
        const bundles = [...dataset.evidenceBundles, ...(dataset.creatorEvidenceBundles ?? [])].filter(bundle =>
          (bundle.subject.kind === "token" && subject.kind === "token" && bundle.subject.mint === subject.mint) ||
          (bundle.subject.kind === "developer" && subject.kind === "developer" && bundle.subject.wallet === subject.wallet));
        const states = bundles.flatMap(bundle => bundle.entries.map(entry => entry.state));
        const status = states.includes("observed") ? "observed" :
          states.includes("unknown") || states.length === 0 ? "unknown" : "unavailable";
        return emit(json, { ...base, subject, status, bundles }, [["Subject", "State", "Method", "Examined", "Total"],
          ...(bundles.length ? bundles.flatMap(bundle => bundle.entries.map(entry =>
            [ids[0], entry.state, entry.method, entry.coverage.examined, entry.coverage.total])) : [[ids[0], "unknown", null, null, null]])],
          bundles.length ? 0 : 3);
      }
      case "ledger status": {
        const status = model.claimStatus(ids[0]!, ids[1]!);
        const facts = status.status === "observed" ? status.facts.map(fact => ({
          ...fact, amount: amount({ units: fact.amount, asset: fact.asset }, dataset),
        })) : [];
        return emit(json, { ...base, projectId: ids[0], beneficiary: ids[1], basis: "supplied record presence only", status: status.status,
          ...(status.status === "unavailable" ? { reason: status.reason } : {}), facts },
          [["Project", "Beneficiary", "Record status", "Kind", "Evidence", "Units", "Mint", "Decimals"],
            ...(facts.length ? facts.map(f => [f.projectId, ids[1], status.status, f.kind, f.evidence.status,
              f.amount.units, f.amount.mint, f.amount.decimals]) : [[ids[0], ids[1], status.status, null, null, null, null, null]])],
          status.status === "unavailable" ? 3 : 0);
      }
      case "support case": {
        const supportCase = dataset.supportCases.find(c => c.id === ids[0]);
        if (!supportCase) throw new ReadDataError(3, "Support case unavailable");
        return emit(json, { ...base, case: supportCase }, [["Case", "Status", "Financial impact", "Coverage"],
          [supportCase.id, supportCase.status, supportCase.financialImpact, "unknown"],
          ["Entry", "Type", "Role", "Recorded at"], ...supportCase.entries.map(entry => [entry.id, entry.type, entry.role, entry.at])]);
      }
      case "seed inspect": {
        const counts = { projects: dataset.projects.length, holders: dataset.holders.length, trades: dataset.trades.length,
          announcements: dataset.announcements.length, supportCases: dataset.supportCases.length, evidenceBundles: dataset.evidenceBundles.length, creatorEvidenceBundles: dataset.creatorEvidenceBundles?.length ?? null,
          ledgerRecords: dataset.ledgerRecords?.length ?? null };
        return emit(json, { ...base, schemaVersion: dataset.schemaVersion, name: dataset.name, seed: dataset.config.seed, counts },
          [["Collection", "Stored records", "Coverage"], ...Object.entries(counts).map(([name, count]) => [name, count, "unknown"])]);
      }
    }
  } catch (error) {
    if (error instanceof UsageError) { process.stderr.write(error.message + "\n" + READ_USAGE + "\n"); return 2; }
    if (error instanceof ReadDataError) { process.stderr.write(error.message + "\n"); return error.exitCode; }
    if (["ENOENT", "EACCES", "ENOTDIR"].includes((error as NodeJS.ErrnoException)?.code ?? "")) {
      process.stderr.write("Read data unavailable\n"); return 3;
    }
    process.stderr.write("Read tool integrity failure\n");
    return 4;
  }
}
