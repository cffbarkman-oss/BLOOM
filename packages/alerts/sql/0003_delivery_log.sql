-- Local fileChannel appends one line per send call. It deliberately has no
-- event/receipt idempotency identity: duplicate lines are legal observations
-- of distinct calls. (log_id, append_position) identifies a physical row,
-- not a retry token. No network/delivery authority is introduced.
-- append-only: alert_delivery_rows
BEGIN;

CREATE TABLE alert_delivery_rows (
    log_id text NOT NULL,
    append_position bigint NOT NULL CHECK (append_position > 0),
    rule_id text NOT NULL,
    mint text NOT NULL,
    channels_json text NOT NULL,
    channel text NOT NULL CHECK (channel IN ('app', 'telegram', 'discord', 'webhook')),
    message text NOT NULL,
    at_seconds numeric NOT NULL,
    PRIMARY KEY (log_id, append_position)
);

-- Revoke UPDATE, DELETE and TRUNCATE from the non-owner application role
-- as well as PUBLIC when reviewed grants are provisioned under Q08.
REVOKE ALL ON alert_delivery_rows FROM PUBLIC;
REVOKE UPDATE, DELETE, TRUNCATE ON alert_delivery_rows FROM PUBLIC;
CREATE FUNCTION deny_alert_delivery_mutation() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION 'alert delivery rows are append-only';
END;
$$;
CREATE TRIGGER alert_delivery_rows_no_update_delete
BEFORE UPDATE OR DELETE ON alert_delivery_rows
FOR EACH ROW EXECUTE FUNCTION deny_alert_delivery_mutation();
CREATE TRIGGER alert_delivery_rows_no_truncate
BEFORE TRUNCATE ON alert_delivery_rows
FOR EACH STATEMENT EXECUTE FUNCTION deny_alert_delivery_mutation();
COMMIT;
