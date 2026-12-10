import { launchpadWire } from "../../wire-launchpad.js";
import { ref, type WireRoute } from "../../wire-schema.js";
import { r1CoreSchemas } from "./core.js";
import { accountSchema } from "./account.js";
import { communitySchema } from "./community.js";
import { supportSchema } from "./support.js";

export const r1Schemas = {
  ...r1CoreSchemas, R1Account: accountSchema, R1Community: communitySchema, R1Support: supportSchema,
};
const modeQuery = launchpadWire["/launchpad/projects/:projectId"]!.query;
const receiptQuery = launchpadWire["/launchpad/projects/:projectId/receipts"]!.query;
export const r1Wire: Record<string, WireRoute> = {
  "/v1/views/r1/discovery": { query: launchpadWire["/launchpad/discovery"]!.query, response: ref("R1Discovery") },
  "/v1/views/r1/studio/:projectId": { query: modeQuery, response: ref("R1Studio") },
  "/v1/views/r1/project/:projectId": { query: modeQuery, response: ref("R1Project") },
  "/v1/views/r1/quote-review/:projectId": { query: modeQuery, response: ref("R1Quote") },
  "/v1/views/r1/activity/:projectId": { query: receiptQuery, response: ref("R1Activity") },
  "/v1/views/r1/lifecycle/:projectId": { query: modeQuery, response: ref("R1Lifecycle") },
  "/v1/views/r1/claims/:projectId": { query: receiptQuery, response: ref("R1Claims") },
  "/v1/views/r1/account": { query: modeQuery, response: ref("R1Account") },
  "/v1/views/r1/community/:projectId": { query: modeQuery, response: ref("R1Community") },
  "/v1/views/r1/support": { query: modeQuery, response: ref("R1Support") },
};
