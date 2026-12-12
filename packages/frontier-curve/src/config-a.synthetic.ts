import type { CurveParams } from "@bark/curve";
import { createTestEngine, type Crossing } from "./engine.js";
import { ExactRationalPolicy } from "./policy.js";

export function createConfigAEngine(params: CurveParams, crossing: Crossing) {
  return createTestEngine(params, ExactRationalPolicy, crossing);
}
