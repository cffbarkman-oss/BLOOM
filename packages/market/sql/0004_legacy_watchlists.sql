-- Legacy unscoped WatchlistStore is explicitly mutable and memory-only.
-- This reference shape preserves set/replace/delete and first-occurrence ordering.
-- Not the private, account-scoped watchlist journal; no public or network transport.
-- mutable: market_legacy_watchlists
BEGIN;

CREATE TABLE market_legacy_watchlists (
    watchlist_id text PRIMARY KEY,
    -- Ordered canonical JSON array of distinct project ids.
    project_ids text NOT NULL
);

REVOKE ALL ON market_legacy_watchlists FROM PUBLIC;
COMMIT;
