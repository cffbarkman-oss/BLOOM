// Offline comparison adapters for the independent V1 lifecycle truth sheet.
// Membership and stage/path admission candidacy are not effect authorization.
const { canTransition } = await import("../packages/lifecycle/dist/src/transition.js");
const { LIFECYCLE_STATES } = await import("../packages/lifecycle/dist/src/states.js");

// The V1 steps this adapter may answer with a boolean. admissible has no case
// for the two migration steps: its false there is the recorded coverage gap
// R4-ORACLE-009, so they stay listed and that finding stays in the report.
const ADMISSION_STEPS = [
  "initial-funding", "funding-continuation", "publish-curve",
  "create-direct-pool-and-deposit", "ordinary-buy", "ordinary-sell",
  "final-fill", "migration-entry", "migration-continuation",
];

export function compareLifecycleImplementation({ state, event }) {
  // canTransition is deliberately path-independent; native proof and
  // guarded-transition facts are outside this narrow membership comparison.
  return canTransition(state, event);
}

// Closed map: a path without its own case has no route tag, never a default one.
function routeTag(path) {
  switch (path) {
    // Representative synthetic route tag for the generic curve path. No route
    // claim or native qualification.
    case "curve": return "dbc-damm-v2";
    case "direct": return "direct-pool";
    default: return undefined;
  }
}

export async function compareLifecycleAdmissionImplementation({ state, path, step }) {
  const { profile } = await import("../packages/frontier-gates/dist/src/profile.js");
  if (profile !== "test") throw new Error("F4 synthetic differential requires test profile");
  const route = routeTag(path);
  if (route === undefined) {
    return { unavailable: "path not represented by the synthetic frontier admission API" };
  }
  // admissible answers false for names it does not know. The oracle denies them
  // too, so passing that on would record agreement about an unchecked cell.
  if (!LIFECYCLE_STATES.includes(state)) {
    return { unavailable: "state not in the lifecycle vocabulary" };
  }
  if (!ADMISSION_STEPS.includes(step)) {
    return { unavailable: "step not in the V1 admission vocabulary" };
  }
  const { admissible } = await import("../packages/frontier-reconcile/dist/src/guards.synthetic.js");
  // admissible has no witness/consent inputs, so compare only ordinary
  // candidate cells with complete abstract proofs.
  return admissible(state, route, step);
}
