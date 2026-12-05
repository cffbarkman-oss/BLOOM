// Fixed offline dataset. There is no data collection or transport in this runner.
import { researchReport } from "../packages/frontier-solana/dist/src/measurement.js";
import { window, trades, intents } from "../packages/frontier-solana/dist/test/fixtures/opening.synthetic.js";

if (process.argv.length !== 2) throw Error("Run without arguments to replay the F11 synthetic fixture");
console.log(JSON.stringify(researchReport(window, trades, intents),
  (_, value) => typeof value === "bigint" ? value.toString() : value, 2));
