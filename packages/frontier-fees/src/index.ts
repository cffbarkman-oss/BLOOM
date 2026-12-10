import { flagEnabled } from "@bark/frontier-gates/flags";
import { profile } from "@bark/frontier-gates/profile";
import { requireDecision } from "@bark/frontier-gates/decisions";

// G3 and Q03 remain release gates. Only internal test composition is available.
export type { ConsentReservationStore } from "./store.js";
if (profile !== "test" || flagEnabled("F03")) requireDecision("Q03");
