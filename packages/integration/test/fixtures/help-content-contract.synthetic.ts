import { HelpContentStore, type HelpContentActor } from "@bark/community";
import type { HelpContentOptions } from "@bark/server";
import { token } from "./launchpad.synthetic.js";

const prefix = "/v1/help-content";
export const helpAuthor: HelpContentActor = { id: "synthetic-help-author", role: "author" };
export const helpReviewer: HelpContentActor = { id: "synthetic-help-reviewer", role: "reviewer" };
export const helpReader: HelpContentActor = { id: "synthetic-help-reader", role: "reader" };
export const helpKey = { slug: "synthetic-help-discovery", locale: "en" };

export const helpCases: { path: string; query: Record<string, string>; params?: Record<string, string>; token: string }[] = [
  { path: prefix, query: { locale: "en" }, token },
  { path: prefix + "/search", query: { locale: "en", q: "discovery" }, token },
  { path: prefix + "/:slug", params: { slug: helpKey.slug }, query: { locale: "en" }, token },
  { path: prefix + "/editor", query: { locale: "en" }, token },
  { path: prefix + "/editor/:slug", params: { slug: helpKey.slug }, query: { locale: "en" }, token },
];

export function helpFixture() {
  const backend = new HelpContentStore();
  const draft = backend.create(helpAuthor, { ...helpKey, kind: "article", title: "Synthetic discovery",
    body: "An observed discovery view." });
  const review = backend.submit(helpAuthor, helpKey, draft.version);
  backend.publish(helpReviewer, helpKey, review.version);
  return {
    synthetic: true as const,
    backend,
    options(credentialId: string, actor: HelpContentActor | null = helpAuthor): HelpContentOptions {
      return { synthetic: true, backend, bind: id => id === credentialId ? actor : null };
    },
  };
}
