/**
 * @bark/orders - conditional orders as one entity with a trigger discriminant.
 *
 * Four trigger types from the competitor documentation (F52, F53), one evaluator, and a trailing
 * stop whose state lives with the keeper rather than inside the order.
 */

export * from "./orders.js";
export * from "./keeper.js";
export * from "./order-summary.js";
export * as hlOrder from "./hl-order-lifecycle.js";
