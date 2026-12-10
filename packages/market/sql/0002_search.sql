-- Q08 reference alternative to the existing migrations/*.sql, not a follow-on.
-- MarketSearchStore is a derived checkpoint only. Equivalent canonical document
-- sets append no revision; changed sets (including empty) append one revision.
-- Search lookup cannot establish admission.
-- append-only: market_search_revisions
BEGIN;

CREATE TABLE market_search_revisions (
    entity_id text NOT NULL CHECK (length(entity_id) > 0),
    version bigint NOT NULL CHECK (version BETWEEN 1 AND 9007199254740991),
    revision_id text NOT NULL UNIQUE,
    append_position bigint NOT NULL UNIQUE CHECK (append_position > 0),
    recorded_at text NOT NULL,
    -- Canonical project tagged JSON, preserving nested bigint as decimal text.
    value text NOT NULL,
    previous_version bigint,
    PRIMARY KEY (entity_id, version),
    CHECK ((version = 1 AND previous_version IS NULL) OR
           (version > 1 AND previous_version IS NOT NULL AND previous_version = version - 1)),
    FOREIGN KEY (entity_id, previous_version) REFERENCES market_search_revisions (entity_id, version)
);

-- The adapter must atomically compare expectedVersion, derive the revision id
-- as [entity_id, version], and allocate an append position with the insert.
-- Retried expectedVersion conflicts; higher-level domain no-ops add no rows.
-- Revoke UPDATE, DELETE and TRUNCATE from the non-owner application role as
-- well as PUBLIC when reviewed role grants are provisioned under Q08.
REVOKE ALL ON market_search_revisions FROM PUBLIC;
REVOKE UPDATE, DELETE, TRUNCATE ON market_search_revisions FROM PUBLIC;
CREATE FUNCTION deny_market_search_revisions_mutation() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION 'market_search_revisions is append-only';
END;
$$;
CREATE TRIGGER market_search_revisions_no_update_delete
BEFORE UPDATE OR DELETE ON market_search_revisions
FOR EACH ROW EXECUTE FUNCTION deny_market_search_revisions_mutation();
CREATE TRIGGER market_search_revisions_no_truncate
BEFORE TRUNCATE ON market_search_revisions
FOR EACH STATEMENT EXECUTE FUNCTION deny_market_search_revisions_mutation();

COMMIT;
