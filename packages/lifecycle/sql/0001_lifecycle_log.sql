-- Q08 standalone reference schema; records observations, never transitions.
BEGIN;

-- append-only: lifecycle_events
CREATE TABLE lifecycle_events (
    log_id TEXT NOT NULL,
    id TEXT NOT NULL CHECK (length(id) = 64),
    launch_id TEXT NOT NULL,
    idempotency_key TEXT NOT NULL,
    append_position BIGINT NOT NULL CHECK (append_position > 0),
    -- Offset and fractional precision of the original clock are significant.
    recorded_at TEXT NOT NULL,
    event_type TEXT NOT NULL,
    -- Validated lifecycle event codec with exact decimal TEXT base units and
    -- explicit evidence states; do not coerce nested quantities to Numbers.
    event_payload TEXT NOT NULL,
    PRIMARY KEY (log_id, id),
    UNIQUE (log_id, launch_id, idempotency_key),
    UNIQUE (log_id, append_position)
);

-- The adapter validates the domain codec and deterministic event ID, preserves
-- opaque identifier encoding, and checks semantic content on duplicate keys.
-- Exact replay returns the original entry without consuming another clock tick.
-- Replay orders by append_position, not recorded_at. Insert and key check are
-- atomic under the eventual SQL adapter's single-writer/transaction contract.
-- Runtime role must be a non-owner with only required read/insert grants.
REVOKE UPDATE, DELETE, TRUNCATE ON lifecycle_events FROM PUBLIC;

CREATE FUNCTION deny_lifecycle_event_mutation() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION 'lifecycle event log is append-only';
END;
$$;

CREATE TRIGGER lifecycle_events_no_update_delete
BEFORE UPDATE OR DELETE ON lifecycle_events
FOR EACH ROW EXECUTE FUNCTION deny_lifecycle_event_mutation();

CREATE TRIGGER lifecycle_events_no_truncate
BEFORE TRUNCATE ON lifecycle_events
FOR EACH STATEMENT EXECUTE FUNCTION deny_lifecycle_event_mutation();

COMMIT;
