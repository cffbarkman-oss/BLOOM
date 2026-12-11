-- Reference for LiquidityWatch and withLockedLiquidityState. This is a mutable
-- baseline checkpoint map, NOT a historical observation journal. Reset deletes
-- baseline + cooldown. Missing readings leave existing baselines untouched.
-- mutable: alert_liquidity_baselines
BEGIN;

CREATE TABLE alert_liquidity_baselines (
    state_id text NOT NULL,
    mint text NOT NULL,
    -- Provider-reported USD display values, not token base units.
    usd numeric NOT NULL CHECK (usd >= 0),
    observed_at_seconds numeric NOT NULL CHECK (observed_at_seconds >= 0),
    peak_usd numeric NOT NULL CHECK (peak_usd >= usd),
    last_alert_at_seconds numeric CHECK (last_alert_at_seconds BETWEEN 0 AND observed_at_seconds),
    PRIMARY KEY (state_id, mint)
);

-- state_id is the host's equivalent of a distinct local snapshot file.
-- Replace each checkpoint atomically, under a single-writer transaction;
-- legacy absence of peak means usd, absent cooldown remains absent.
-- Unreadable persisted state must not silently become an empty baseline.
REVOKE ALL ON alert_liquidity_baselines FROM PUBLIC;
COMMIT;
