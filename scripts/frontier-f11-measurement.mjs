// Fixed offline dataset. There is no data collection or transport in this runner.
import { researchReport, serializeReport } from "../packages/frontier-solana/dist/src/measurement.js";
import { window, trades, intents } from "../packages/frontier-solana/dist/test/fixtures/opening.synthetic.js";

if (process.argv.length !== 2) throw Error("Run without arguments to replay the F11 synthetic fixture");
console.log(serializeReport(researchReport(window, trades, intents)));
