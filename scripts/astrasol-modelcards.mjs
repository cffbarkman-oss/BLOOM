import { statSync } from "node:fs";
import {
  ASTRA_SOL_MODEL_CARDS, validateAstraSolModelCards,
} from "../packages/evidence/dist/src/astrasol-modelcard.js";

if (!validateAstraSolModelCards(ASTRA_SOL_MODEL_CARDS)) {
  throw new Error("AstraSol model-card registry does not satisfy the synthetic v1 contract");
}
for (const card of ASTRA_SOL_MODEL_CARDS) {
  if (!statSync(new URL("../" + card.evaluationSummary, import.meta.url)).isFile()) {
    throw new Error("AstraSol model-card evaluation summary missing");
  }
}
console.log("AstraSol model-card registry ok: " + ASTRA_SOL_MODEL_CARDS.length + " synthetic v1 cards; local evaluation summaries present");
