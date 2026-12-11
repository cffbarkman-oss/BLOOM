-- Q08 reference alternative to the existing migrations/*.sql, not a follow-on.
-- Listing decisions and the embedded audit entry are revisions, not editable current
-- state. Delisting is terminal; the adapter validates the entire history.
-- No grant to list or trade can be inferred from this schema.
-- append-only: market_listing_revisions
BEGIN;

CREATE TABLE market_listing_revisions (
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
    FOREIGN KEY (entity_id, previous_version) REFERENCES market_listing_revisions (entity_id, version)
);

-- The adapter must atomically compare expectedVersion, derive the revision id
-- as [entity_id, version], and allocate an append position with the insert.
-- Retried expectedVersion conflicts; higher-level domain no-ops add no rows.
-- Revoke UPDATE, DELETE and TRUNCATE from the non-owner application role as
-- well as PUBLIC when reviewed role grants are provisioned under Q08.
REVOKE ALL ON market_listing_revisions FROM PUBLIC;
REVOKE UPDATE, DELETE, TRUNCATE ON market_listing_revisions FROM PUBLIC;
CREATE FUNCTION deny_market_listing_revisions_mutation() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION 'market_listing_revisions is append-only';
END;
$$;
CREATE TRIGGER market_listing_revisions_no_update_delete
BEFORE UPDATE OR DELETE ON market_listing_revisions
FOR EACH ROW EXECUTE FUNCTION deny_market_listing_revisions_mutation();
CREATE TRIGGER market_listing_revisions_no_truncate
BEFORE TRUNCATE ON market_listing_revisions
FOR EACH STATEMENT EXECUTE FUNCTION deny_market_listing_revisions_mutation();

COMMIT;
