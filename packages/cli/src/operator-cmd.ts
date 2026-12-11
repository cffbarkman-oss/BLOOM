import { inspectDoctor } from "./operator-doctor.js";
import { inspectStatus } from "./operator-status.js";

export const OPERATOR_USAGE = [
  "  bark-recon doctor [--json] [--synthetic]   inspect local environment readiness",
  "  bark-recon status [--json] [--synthetic]   summarize local repository records",
].join("\n");

// Only these commands use this parser. No legacy RPC, data-directory,
// execution or profile options are accepted.
export function runOperatorCommand(command: "doctor" | "status", argv: string[]): number {
  if (argv.length === 1 && (argv[0] === "--help" || argv[0] === "-h")) {
    process.stdout.write(OPERATOR_USAGE + "\nRun from the repository root. Offline; no release or gate approval.\n");
    return 0;
  }
  const known = new Set(["--json", "--synthetic"]);
  if (new Set(argv).size !== argv.length || argv.some(flag => !known.has(flag))) {
    process.stderr.write("Invalid operator command options.\n" + OPERATOR_USAGE + "\n");
    return 2;
  }
  const synthetic = argv.includes("--synthetic");
  const json = argv.includes("--json");
  if (command === "doctor") {
    const report = inspectDoctor(process.cwd(), { synthetic });
    process.stdout.write(json ? JSON.stringify(report, null, 2) + "\n" : [
      "Bark doctor — " + (report.synthetic ? "synthetic environment" : "local environment") + "; not release approval",
      ...report.checks.map(check => `${check.state}  ${check.id}: ${check.detail} (hint: ${check.hint})`),
    ].join("\n") + "\n");
    return report.checks.some(check => check.state === "fail") ? 1 : 0;
  }
  const report = inspectStatus(process.cwd(), { synthetic });
  // Render only typed metadata, with compact per-prompt rows for the operator.
  const counts = (values: Record<string, number>) =>
    Object.entries(values).map(([key, value]) => key + "=" + value).join(", ");
  const lines = [
    "Bark status — " + (report.synthetic ? "synthetic repository" : "local repository") + "; recorded evidence, not gate approval",
    "Gates: " + (report.gates ? report.gates.total + " recorded (" + counts(report.gates.byStatus) + ")" : "unknown"),
    "Frontier prompts: " + (report.frontier ? report.frontier.total + " recorded (" + counts(report.frontier.byResult) + ")" : "unknown"),
    "Unresolved audit: " + (report.audit ? report.audit.unresolved + " (" + counts(report.audit.bySeverity) + ")" : "unknown"),
    "Unresolved R3 findings: " + (report.r3 ? report.r3.unresolved + " of " + report.r3.total + " (" + counts(report.r3.byStatus) + ")" : "unknown"),
    "Skip records: " + (report.skips?.total ?? "unknown"),
    ...(report.skips?.entries.map(row => `  ${row.prompt}: ${row.causeClass} (${row.provenance})`) ?? []),
    "Latest handoffs: " + (report.handoffs?.total ?? "unknown"),
    ...(report.handoffs?.entries.map(row =>
      `  ${row.prompt}: ${row.disposition ?? "unknown"}; ${row.date ?? "unknown date"}; ${row.pending ? "pending runner commit" : row.commit ?? "unknown commit"}; ${row.handoff}`) ?? []),
    ...(report.unavailable.length === 0 ? [] : ["Unavailable records: " + report.unavailable.join(", ")]),
  ];
  process.stdout.write(json ? JSON.stringify(report, null, 2) + "\n" : lines.join("\n") + "\n");
  return report.unavailable.length > 0 ? 1 : 0;
}
