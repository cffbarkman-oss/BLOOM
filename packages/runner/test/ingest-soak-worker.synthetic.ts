/** Fixture subprocess only: no network, provider, keys or signing. */
import { runWorker } from "./ingest-soak-harness.synthetic.js";

await runWorker(JSON.parse(process.argv[2] ?? "null"));
process.disconnect!();
