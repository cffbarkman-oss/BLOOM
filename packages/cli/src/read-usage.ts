/** Usage text of read-cmd.ts. No imports: `bark --help` prints it without loading the read tools. */
export const READ_USAGE = [
  "Local read tools (synthetic data, no provider calls):",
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
  "  bark-recon moderation verify <journal-file> [--expected-count <n> --expected-head <sha256>] [--json]",
  "  Data directory defaults to BARK_DATA_DIR. Harness without a data directory uses bundled synthetic config.",
  "  Exit codes: 0 ok, 2 usage, 3 data unavailable, 4 integrity failure",
].join("\n");
