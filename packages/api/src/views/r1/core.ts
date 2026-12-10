export * from "./common.js";
export * from "./discovery.js";
export * from "./studio.js";
export * from "./project.js";
export * from "./quote.js";
export * from "./activity.js";
export * from "./lifecycle.js";
export * from "./receipts.js";
export * from "./claims.js";
import { discoverySchema } from "./discovery.js";
import { studioSchema } from "./studio.js";
import { projectSchema } from "./project.js";
import { quoteSchema } from "./quote.js";
import { activitySchema } from "./activity.js";
import { lifecycleSchema } from "./lifecycle.js";
import { claimsSchema } from "./claims.js";

export const r1CoreSchemas = {
  R1Discovery: discoverySchema,
  R1Studio: studioSchema,
  R1Project: projectSchema,
  R1Quote: quoteSchema,
  R1Activity: activitySchema,
  R1Lifecycle: lifecycleSchema,
  R1Claims: claimsSchema,
};
