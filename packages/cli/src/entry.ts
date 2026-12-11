#!/usr/bin/env node
// Keep the legacy money-moving command entrypoint unchanged. Route the new isolated read-only
// project, inspection and offline backup commands here; all other commands retain legacy parsing, flags, and exit behavior.
const argv = process.argv.slice(2);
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
  process.exitCode = runProjectCommand(command, argv.slice(1));
} else if (command === "project" || command === "discovery" || command === "evidence" ||
    command === "ledger" || command === "support" || command === "harness" ||
    command === "seed" || command === "frontier" || command === "moderation") {
  const { runReadCommand } = await import("./read-cmd.js");
  process.exitCode = await runReadCommand(command, argv.slice(1));
} else {
  await import("./main.js");
  if (argv.length === 0 || (argv.length === 1 && (command === "--help" || command === "-h" || command === "help"))) {
    const { PROJECT_USAGE } = await import("./project-cmd.js");
    const { READ_USAGE } = await import("./read-cmd.js");
    const { REPLAY_USAGE } = await import("./replay-cmd.js");
    const { BACKUP_USAGE } = await import("./backup-cmd.js");
    const { OPERATOR_USAGE } = await import("./operator-cmd.js");
    process.stdout.write("\n" + PROJECT_USAGE + "\n\n" + READ_USAGE + "\n\n" + REPLAY_USAGE + "\n\n" + BACKUP_USAGE + "\n\n" + OPERATOR_USAGE + "\n");
  }
}
