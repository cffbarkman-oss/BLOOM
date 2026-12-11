import assert from "node:assert/strict";
import test from "node:test";
import type { DemoAccount, EventAccount, LiveAccount, Order, Fill } from "@bark/project";
import type { OrderRecord, SwapIntent, ObservedSwap } from "@bark/execution";
import type { Quote } from "@bark/orderentry";
import {
  referenceDisclosure, paperRank, type PaperAccount, type PaperOrder, type PaperFill,
  type PaperPerformance, type PaperLedger, type ReferenceSimulator, type UnassignedLeaderboard,
  type PaperQuoteInput,
} from "../src/index.js";

// This function is intentionally never invoked. If any separation disappears, an unused
// compiler suppression directive fails the build.
function modeSeparation(
  paper: PaperAccount, live: LiveAccount, demo: DemoAccount, event: EventAccount,
  order: PaperOrder, genericOrder: Order, executionOrder: OrderRecord,
  fill: PaperFill, genericFill: Fill, swap: ObservedSwap, performance: PaperPerformance,
): void {
  const acceptsPaper = (_value: PaperAccount): void => {};
  const acceptsLive = (_value: LiveAccount): void => {};
  const acceptsDemo = (_value: DemoAccount): void => {};
  const acceptsEvent = (_value: EventAccount): void => {};
  const acceptsOrder = (_value: PaperOrder): void => {};
  const acceptsFill = (_value: PaperFill): void => {};
  const acceptsSwapIntent = (_value: SwapIntent): void => {};
  const acceptsExecutionOrder = (_value: OrderRecord): void => {};
  const acceptsObservedSwap = (_value: ObservedSwap): void => {};
  acceptsPaper(paper);
  // @ts-expect-error live account is not paper
  acceptsPaper(live);
  // @ts-expect-error demo account is not paper
  acceptsPaper(demo);
  // @ts-expect-error event account is not paper
  acceptsPaper(event);
  // @ts-expect-error paper account is not live
  acceptsLive(paper);
  // @ts-expect-error paper account is not demo
  acceptsDemo(paper);
  // @ts-expect-error paper account is not event
  acceptsEvent(paper);
  // @ts-expect-error generic project order may not be paper
  acceptsOrder(genericOrder);
  // @ts-expect-error actual execution order is not paper
  acceptsOrder(executionOrder);
  // @ts-expect-error generic project fill may not be paper
  acceptsFill(genericFill);
  // @ts-expect-error real observed swap is not a paper fill
  acceptsFill(swap);
  // @ts-expect-error paper order is not a live swap intent
  acceptsSwapIntent(order);
  // @ts-expect-error paper order is not an execution order record
  acceptsExecutionOrder(order);
  // @ts-expect-error paper fill is not an observed swap
  acceptsObservedSwap(fill);
  // @ts-expect-error performance is not a live account
  acceptsLive(performance);
}

test("paper disclosure is explicit, reference-only and deterministic", () => {
  assert.deepEqual(referenceDisclosure(42), referenceDisclosure(42));
  assert.notDeepEqual(referenceDisclosure(42), referenceDisclosure(43));
  assert.equal(referenceDisclosure(42).verification, "not-verified");
  assert.throws(() => referenceDisclosure(-1), RangeError);
  assert.throws(() => referenceDisclosure(1.5), RangeError);
});

function publicBoundaryChecks(
  ledger: PaperLedger, simulator: ReferenceSimulator, leaderboard: UnassignedLeaderboard,
  paper: PaperAccount, live: LiveAccount, demo: DemoAccount, event: EventAccount,
  order: PaperOrder, genericOrder: Order, executionOrder: OrderRecord,
  fill: PaperFill, genericFill: Fill, quote: Quote, paperQuote: PaperQuoteInput,
): void {
  ledger.snapshot(paper.id);
  ledger.registerOrder(order);
  ledger.recordFill(fill);
  simulator.simulate(order, paperQuote);
  paperRank(paper, { status: "unknown" });
  leaderboard.list(paper);
  // @ts-expect-error live id is not a paper account id
  ledger.snapshot(live.id);
  // @ts-expect-error demo id is not a paper account id
  ledger.resetAccount(demo.id, 0);
  // @ts-expect-error event id is not a paper account id
  ledger.refill(event.id);
  // @ts-expect-error generic project order is not a paper order
  ledger.registerOrder(genericOrder);
  // @ts-expect-error generic project fill is not a paper fill
  ledger.recordFill(genericFill);
  // @ts-expect-error cannot pass an execution order to the simulator
  simulator.simulate(executionOrder, paperQuote);
  // @ts-expect-error a generic execution quote lacks explicit paper binding
  simulator.simulate(order, { status: "observed", value: quote });
  // @ts-expect-error live account is not paper
  paperRank(live, { status: "unknown" });
  // @ts-expect-error demo account is not paper
  paperRank(demo, { status: "unknown" });
  // @ts-expect-error event account is not paper
  paperRank(event, { status: "unknown" });
  // @ts-expect-error live account is not paper
  leaderboard.list(live);
  // @ts-expect-error demo account is not paper
  leaderboard.list(demo);
  // @ts-expect-error event account is not paper
  leaderboard.list(event);
}
