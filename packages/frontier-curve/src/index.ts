import { requireAssumption, requireDecision } from "@bark/frontier-gates/decisions";

import { profile } from "@bark/frontier-gates/profile";
import { flagEnabled } from "@bark/frontier-gates/flags";

export type { ProviderFillAdapter } from "./model.synthetic.js";
if (profile !== "test" || flagEnabled("F02") || flagEnabled("F01")) requireDecision(requireAssumption("DECISION-Q01-CURVE-R").question);
export type { EngineAdapter, EngineQuote, Crossing } from "./engine.js";
export type { RationalCurveState, ReservePolicy } from "./policy.js";
