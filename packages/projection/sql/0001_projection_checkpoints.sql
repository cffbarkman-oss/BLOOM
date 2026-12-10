-- Q08 standalone reference schema for one whole replacement snapshot per store.
-- The PipelineStore port itself allows replacement of a valid snapshot; it does
-- not promise immutable records or monotonic checkpoints across arbitrary saves.
-- runPipeline has the stronger event-before-checkpoint ordering requirement.
BEGIN;

-- mutable: projection_snapshots
CREATE TABLE projection_snapshots (
    store_id TEXT PRIMARY KEY,
    version INTEGER NOT NULL CHECK (version = 1),
    -- NULL = no bound registry. Empty registry is an encoded empty list.
    programs TEXT
);

-- mutable: projection_records
CREATE TABLE projection_records (
    store_id TEXT NOT NULL REFERENCES projection_snapshots (store_id),
    source_id TEXT NOT NULL,
    chain TEXT NOT NULL,
    commitment TEXT NOT NULL CHECK (commitment IN ('confirmed', 'finalized')),
    event_id TEXT NOT NULL,
    program_id TEXT NOT NULL,
    slot BIGINT NOT NULL CHECK (slot BETWEEN 0 AND 9007199254740991),
    record_position BIGINT NOT NULL CHECK (record_position >= 0),
    status TEXT NOT NULL CHECK (status IN ('decoded', 'quarantined', 'unknown-program', 'disabled-program')),
    reason TEXT,
    -- A lossless tagged TEXT representation of FixtureObservation, including
    -- bigint decimal strings and raw quarantined payloads. Codec choice open.
    event_payload TEXT NOT NULL,
    PRIMARY KEY (store_id, source_id, chain, commitment, event_id),
    UNIQUE (store_id, record_position),
    CHECK ((status = 'quarantined' AND reason IS NOT NULL) OR
           (status <> 'quarantined' AND reason IS NULL))
);

-- mutable: projection_checkpoints
CREATE TABLE projection_checkpoints (
    store_id TEXT NOT NULL REFERENCES projection_snapshots (store_id),
    source_id TEXT NOT NULL,
    chain TEXT NOT NULL,
    program_id TEXT NOT NULL,
    last_finalized_slot BIGINT NOT NULL CHECK (last_finalized_slot BETWEEN 0 AND 9007199254740991),
    checkpoint_position BIGINT NOT NULL CHECK (checkpoint_position >= 0),
    PRIMARY KEY (store_id, source_id, chain, program_id),
    UNIQUE (store_id, checkpoint_position)
);

-- mutable: projection_windows
CREATE TABLE projection_windows (
    store_id TEXT NOT NULL REFERENCES projection_snapshots (store_id),
    source_id TEXT NOT NULL,
    from_slot BIGINT NOT NULL CHECK (from_slot BETWEEN 0 AND 9007199254740991),
    to_slot BIGINT NOT NULL CHECK (to_slot BETWEEN 0 AND 9007199254740991),
    scope TEXT NOT NULL CHECK (scope = 'synthetic-fixture-snapshot'),
    window_position BIGINT NOT NULL CHECK (window_position >= 0),
    PRIMARY KEY (store_id, source_id, from_slot, to_slot),
    UNIQUE (store_id, window_position),
    CHECK (from_slot <= to_slot)
);

-- On save, validate the complete PipelineState, then replace the complete
-- snapshot in one transaction. Preserve array order using the positions.
-- On load, read consistently and revalidate, in particular checkpoint backing
-- by an existing finalized record at its source/chain/program/slot, canonical
-- windows, decoder registry, and conflicting finalized observations. A checkpoint
-- does not imply chain completeness; an absent snapshot is not a healthy store.
-- Keep the runPipeline two-save boundary (records/window then checkpoint).
-- Runtime permissions, locking, codec and crash/restore qualification remain Q08.
COMMIT;
