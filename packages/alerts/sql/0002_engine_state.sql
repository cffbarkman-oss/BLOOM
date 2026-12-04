-- Reference shape of the existing in-memory engine and its bounded LRU
-- dedupe windows; not durable notifications or an exactly-once outbox.
-- Re-seeing event keys refreshes recency; first-touch membership does not.
-- mutable: alert_rule_state
-- mutable: alert_seen_windows
-- mutable: alert_seen_keys
BEGIN;

CREATE TABLE alert_rule_state (
    engine_id text NOT NULL,
    rule_id text NOT NULL,
    -- Immutable input configuration while an engine instance lives. The
    -- nullable minimum is canonical exact decimal bigint text, never a
    -- binary approximation; denomination can be absent in the input.
    rule_json text NOT NULL,
    min_quote_units text,
    quote_mint text,
    quote_decimals integer,
    last_fired_at_seconds numeric,
    PRIMARY KEY (engine_id, rule_id)
);

CREATE TABLE alert_seen_windows (
    window_id text PRIMARY KEY,
    -- Independent event and per-rule first-touch windows.
    engine_id text NOT NULL,
    window_kind text NOT NULL CHECK (window_kind IN ('event', 'first-touch')),
    rule_id text,
    -- Identity only for the single event window of each engine.
    event_window_engine_id text UNIQUE,
    capacity bigint NOT NULL CHECK (capacity > 0),
    evictions bigint NOT NULL CHECK (evictions >= 0),
    CHECK ((window_kind = 'event' AND rule_id IS NULL AND
            event_window_engine_id IS NOT NULL AND event_window_engine_id = engine_id) OR
           (window_kind = 'first-touch' AND rule_id IS NOT NULL AND event_window_engine_id IS NULL)),
    UNIQUE (engine_id, rule_id),
    FOREIGN KEY (engine_id, rule_id) REFERENCES alert_rule_state (engine_id, rule_id)
);

CREATE TABLE alert_seen_keys (
    window_id text NOT NULL REFERENCES alert_seen_windows (window_id),
    event_key text NOT NULL,
    recency_position bigint NOT NULL CHECK (recency_position > 0),
    PRIMARY KEY (window_id, event_key),
    UNIQUE (window_id, recency_position)
);

-- Maintain one event window per engine and one first-touch window per rule.
-- The adapter must keep capacity, evictions, ordering and decision state atomic.
-- Retained keys alone are unique. Evicted keys may fire again per current
-- behavior; neither these tables nor a fire decision proves delivery.
REVOKE ALL ON alert_rule_state FROM PUBLIC;
REVOKE ALL ON alert_seen_windows FROM PUBLIC;
REVOKE ALL ON alert_seen_keys FROM PUBLIC;
COMMIT;
