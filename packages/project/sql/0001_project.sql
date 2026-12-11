-- Standalone Q08 reference alternative to migrations/001_* and 002_*.
-- Deploying both alternatives would conflict; neither has been executed.
-- Each repository instance has its own namespace. Store encoded identifiers
-- losslessly (including any characters not representable in database text).
BEGIN;

-- append-only: launchpad_records
CREATE TABLE launchpad_records (
    repository_id TEXT NOT NULL,
    entity_id TEXT NOT NULL,
    version BIGINT NOT NULL CHECK (version BETWEEN 1 AND 9007199254740991),
    revision_id TEXT NOT NULL,
    append_position BIGINT NOT NULL CHECK (append_position > 0),
    -- Preserve the supplied timestamp spelling rather than normalizing an offset.
    recorded_at TEXT NOT NULL,
    -- Lossless tagged repository encoding: bigint quantities use canonical
    -- decimal TEXT at every nesting depth, including asset identity.
    value TEXT NOT NULL,
    previous_version BIGINT,
    PRIMARY KEY (repository_id, entity_id, version),
    UNIQUE (repository_id, revision_id),
    UNIQUE (repository_id, append_position),
    CHECK ((version = 1 AND previous_version IS NULL) OR
           (version > 1 AND previous_version IS NOT NULL AND previous_version = version - 1)),
    FOREIGN KEY (repository_id, entity_id, previous_version)
        REFERENCES launchpad_records (repository_id, entity_id, version)
);

-- Future adapter must serialize expected-version check and append_position
-- assignment with insertion, use the supplied clock and deterministic
-- revision ID, and validate tagged values. history() sorts by version;
-- all() chooses latest version ordered by each entity's first append.
-- Runtime role must be a non-owner with only required read/insert grants.
REVOKE UPDATE, DELETE, TRUNCATE ON launchpad_records FROM PUBLIC;

CREATE FUNCTION deny_launchpad_record_mutation() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION 'launchpad record history is append-only';
END;
$$;

CREATE TRIGGER launchpad_records_no_update_delete
BEFORE UPDATE OR DELETE ON launchpad_records
FOR EACH ROW EXECUTE FUNCTION deny_launchpad_record_mutation();

CREATE TRIGGER launchpad_records_no_truncate
BEFORE TRUNCATE ON launchpad_records
FOR EACH STATEMENT EXECUTE FUNCTION deny_launchpad_record_mutation();

COMMIT;
