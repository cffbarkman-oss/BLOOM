import "./cli-snapshot-globals.synthetic.mjs";

// Invoked as a launcher for each child (also usable as a clock preload in the
// harness parent). Pin only telemetry correlation context using its public
// scoping helper; leave the platform's cryptographic randomness untouched.
const { fileURLToPath, pathToFileURL } = await import("node:url");
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  process.argv.splice(1, 1);
  const { withRequestId } = await import("@bark/telemetry");
  await withRequestId("req-" + "0".repeat(24), () => import(pathToFileURL(process.argv[1]).href));
}
