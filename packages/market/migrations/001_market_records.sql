-- PostgreSQL-flavoured reference schema; TODO(Q08): datastore and host selection.
-- Independent versioned Repository namespaces. A future adapter must validate
-- the domain record, provenance and revision contract. No public raw-row access.
BEGIN;

CREATE TABLE market_records (
    record_kind text NOT NULL CHECK (record_kind IN ('listing', 'searchIndex')),
    entity_id text NOT NULL CHECK (length(btrim(entity_id)) > 0),
    version bigint NOT NULL CHECK (version BETWEEN 1 AND 9007199254740991),
    revision_id text NOT NULL CHECK (length(revision_id) > 0),
    recorded_at timestamptz NOT NULL,
    -- Tagged JSON-compatible repository payload, including admission decisions,
    -- audit entries, or derived search documents with their evidence metadata.
    value jsonb NOT NULL CHECK (jsonb_typeof(value) = 'array'),
    previous_version bigint GENERATED ALWAYS AS (
        CASE WHEN version > 1 THEN version - 1 ELSE NULL END
    ) STORED,
    PRIMARY KEY (record_kind, entity_id, version),
    UNIQUE (record_kind, revision_id),
    FOREIGN KEY (record_kind, entity_id, previous_version)
        REFERENCES market_records (record_kind, entity_id, version)
);

COMMENT ON TABLE market_records IS
    'Internal listing and derived search revision histories; only listing decisions determine listing visibility.';
COMMENT ON COLUMN market_records.entity_id IS
    'Project id for listing; stable host-supplied source and commitment namespace for searchIndex.';
COMMENT ON COLUMN market_records.revision_id IS
    'Repository-supplied deterministic JSON tuple of entity_id and version.';

CREATE TABLE market_private_watchlist_records (
    entity_id text NOT NULL CHECK (length(btrim(entity_id)) > 0),
    version bigint NOT NULL CHECK (version BETWEEN 1 AND 9007199254740991),
    revision_id text NOT NULL UNIQUE CHECK (length(revision_id) > 0),
    recorded_at timestamptz NOT NULL,
    value jsonb NOT NULL CHECK (jsonb_typeof(value) = 'array'),
    previous_version bigint GENERATED ALWAYS AS (
        CASE WHEN version > 1 THEN version - 1 ELSE NULL END
    ) STORED,
    PRIMARY KEY (entity_id, version),
    FOREIGN KEY (entity_id, previous_version)
        REFERENCES market_private_watchlist_records (entity_id, version)
);

COMMENT ON TABLE market_private_watchlist_records IS
    'Private account-scoped watchlist revisions; not part of search, listing, or public audit responses.';
COMMENT ON COLUMN market_private_watchlist_records.entity_id IS
    'Canonical [mode, accountId, eventId-or-null, watchlistId] tuple.';

REVOKE ALL ON market_private_watchlist_records FROM PUBLIC;
REVOKE ALL ON market_records FROM PUBLIC;

COMMIT;
