#!/usr/bin/env node
// Keep the legacy money-moving command entrypoint unchanged. Route the new isolated read-only
// project commands here; all other commands retain legacy parsing, flags, and exit behavior.
const argv = process.argv.slice(2);
const command = argv[0];
if (command === "project-index" || command === "project-status") {
  const { runProjectCommand } = await import("./project-cmd.js");
  process.exitCode = runProjectCommand(command, argv.slice(1));
} else {
  await import("./main.js");
  if (argv.length === 0 || (argv.length === 1 && (command === "--help" || command === "-h" || command === "help"))) {
    const { PROJECT_USAGE } = await import("./project-cmd.js");
    process.stdout.write("\n" + PROJECT_USAGE + "\n");
  }
}
