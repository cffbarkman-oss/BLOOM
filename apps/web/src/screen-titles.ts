import { releaseTwoTitles } from "./release-two.js";

export const titles = {
  ...releaseTwoTitles,
  register: "Launchpad", studio: "Launch studio", project: "Curve terminal", review: "Quote review",
  activity: "Activity and receipts", lifecycle: "Lifecycle and migration", claims: "Claims ledger",
  account: "Account and recovery", community: "Project community", support: "Support inbox",
  reference: "Reference",
} as const;
export type Page = keyof typeof titles;

