import { requireDecision } from "@bark/frontier-gates/decisions";

import { profile } from "@bark/frontier-gates/profile";
import { flagEnabled } from "@bark/frontier-gates/flags";

export type { ProviderFillAdapter } from "./model.synthetic.js";
if (profile !== "test" || flagEnabled("F02")) requireDecision("Q01");
