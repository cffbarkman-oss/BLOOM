-- PostgreSQL-flavoured reference schema only; TODO(Q08): production database/hosting.
-- Each record kind is an independent Repository<T> namespace.
BEGIN;

CREATE TABLE launchpad_records (
    record_kind text NOT NULL CHECK (record_kind IN (
        'project', 'creator', 'paperAccount', 'demoAccount', 'liveAccount', 'eventAccount',
        'order', 'fill', 'balance', 'obligation', 'receipt', 'beneficiaryInstruction', 'evidence'
    )),
    entity_id text NOT NULL CHECK (length(btrim(entity_id)) > 0),
    version bigint NOT NULL CHECK (version BETWEEN 1 AND 9007199254740991),
    revision_id text NOT NULL CHECK (length(revision_id) > 0),
    recorded_at timestamptz NOT NULL,
    -- Lossless JSON-compatible representation, not floating-point monetary columns.
    -- Future drivers must use the repository codec/contract and validate payloads.
    value jsonb NOT NULL CHECK (jsonb_typeof(value) <> 'null'),
    previous_version bigint GENERATED ALWAYS AS (
        CASE WHEN version > 1 THEN version - 1 ELSE NULL END
    ) STORED,
    PRIMARY KEY (record_kind, entity_id, version),
    UNIQUE (record_kind, revision_id),
    FOREIGN KEY (record_kind, entity_id, previous_version)
        REFERENCES launchpad_records (record_kind, entity_id, version)
);

COMMENT ON TABLE launchpad_records IS
    'Append-only version history; stable entity_id, token and pool identities are recorded facts.';
COMMENT ON COLUMN launchpad_records.revision_id IS
    'Repository-supplied deterministic JSON tuple of entity_id and version.';
COMMENT ON COLUMN launchpad_records.value IS
    'Encoded domain value: exact bigint base units with asset identity; evidence states retained.';

COMMIT;
