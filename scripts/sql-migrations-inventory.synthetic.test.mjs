import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

const root = fileURLToPath(new URL("../", import.meta.url));
const sources = [
  "packages/alerts/sql/0001_liquidity_state.sql",
  "packages/alerts/sql/0002_engine_state.sql",
  "packages/alerts/sql/0003_delivery_log.sql",
  "packages/community/sql/0001_community_journal.sql",
  "packages/community/sql/0002_preferences.sql",
  "packages/community/sql/0003_social_domain.sql",
  "packages/community/sql/0004_social_moderation.sql",
  "packages/community/sql/0005_social_consent.sql",
  "packages/evidence/sql/0001_evidence_snapshot.sql",
  "packages/ledger/sql/0001_ledger_records.sql",
  "packages/lifecycle/sql/0001_lifecycle_log.sql",
  "packages/market/sql/0001_listing.sql",
  "packages/market/sql/0002_search.sql",
  "packages/market/sql/0003_private_watchlists.sql",
  "packages/market/sql/0004_legacy_watchlists.sql",
  "packages/messaging/sql/0001_messaging_domain.sql",
  "packages/messaging/sql/0002_messaging_moderation.sql",
  "packages/paper/sql/0001_paper_receipts.sql",
  "packages/project/sql/0001_project.sql",
  "packages/projection/sql/0001_projection_checkpoints.sql",
  "packages/server/sql/0001_launchpad_idempotency.sql",
  "packages/support/sql/0001_case_journal.sql",
];

const expectedTables = [
  "alert_liquidity_baselines",
  "alert_rule_state",
  "alert_seen_windows",
  "alert_seen_keys",
  "alert_delivery_rows",
  "community_journal",
  "community_preference_revisions",
  "social_journal",
  "social_moderation_journal",
  "social_consent_journal",
  "evidence_bundle_receipts",
  "ledger_records",
  "lifecycle_events",
  "market_listing_revisions",
  "market_search_revisions",
  "market_private_watchlist_revisions",
  "market_legacy_watchlists",
  "messaging_journal",
  "messaging_moderation_journal",
  "paper_receipts",
  "launchpad_records",
  "projection_snapshots",
  "projection_records",
  "projection_checkpoints",
  "projection_windows",
  "launchpad_idempotency_reservations",
  "launchpad_idempotency_completions",
  "support_case_revisions",
];

test("recon reference inventory pins every wave-3 package SQL path", () => {
  // The original references remain package-local and separately linted.
  // Discover additional references as well as pinning the existing inventory,
  // so neither deletion nor a newly omitted package schema is silent.
  const actualSources = readdirSync(join(root, "packages"), { withFileTypes: true })
    .filter(entry => entry.isDirectory() && !entry.name.startsWith("frontier-"))
    .flatMap(entry => {
      const dir = join(root, "packages", entry.name);
      if (!readdirSync(dir).includes("sql")) return [];
      return readdirSync(join(dir, "sql"))
        .filter(name => name.endsWith(".sql"))
        .map(name => "packages/" + entry.name + "/sql/" + name);
    }).sort();
  assert.deepEqual(actualSources, sources);

});

test("recon package SQL inventory contains all 28 reference tables once", () => {
  // This only examines the committed package references. Root migration
  // ordering, headers and exact-body parity remain deferred by the scope guard.
  const tables = sources.flatMap(source =>
    Array.from(readFileSync(join(root, source), "utf8").matchAll(/^CREATE TABLE ([a-z0-9_]+) \(/gm), match => match[1]));
  assert.deepEqual(tables, expectedTables);
  assert.equal(new Set(tables).size, tables.length);
});
