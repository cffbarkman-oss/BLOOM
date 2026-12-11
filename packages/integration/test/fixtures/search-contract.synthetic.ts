/** The in-process search fixture binds an explicit synthetic viewer and a local visibility policy. */
import { SearchIndex, type SearchAudience, type SearchDocument } from "@bark/search";
import type { SearchOptions } from "@bark/server";

export function searchFixture(now: number) {
  const synthetic = true;
  const backend = new SearchIndex();
  const document: SearchDocument = {
    synthetic, kind: "project", id: "synthetic-search-project", title: "Aurora project", ticker: "AUR",
    text: "Synthetic description", address: null, ownerId: "synthetic-project-owner",
    visibility: "public", state: "visible", observedAt: now, barkLaunched: true, verifiedProject: true,
  };
  backend.upsert(document);
  backend.upsert({ ...document, kind: "token", id: "synthetic-search-token", title: "Aurora token", verifiedProject: null });
  backend.upsert({ ...document, id: "synthetic-search-private", title: "Aurora private", visibility: "private" });
  const binding: SearchAudience = {
    viewerId: "synthetic-search-viewer", canView: doc => doc.visibility === "public" && doc.state === "visible",
  };
  function options(credentialId: string): SearchOptions {
    return { synthetic, backend, bind: id => id === credentialId ? binding : null };
  }
  return { synthetic, backend, binding, options };
}
