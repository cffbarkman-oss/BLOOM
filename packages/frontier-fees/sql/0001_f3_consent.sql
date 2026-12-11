-- Driver-neutral reference text for the synthetic test profile, Q08 open.
-- Reviewed grants, budgets and source balances are provisioned by trusted setup.
-- mutable: f3_operation
CREATE TABLE f3_operation (
  op VARCHAR(160) PRIMARY KEY, version DECIMAL(38,0) NOT NULL,
  ordinal DECIMAL(38,0) NOT NULL, maximum_attempts DECIMAL(38,0) NOT NULL,
  state VARCHAR(16) NOT NULL
);
-- mutable: f3_resource
CREATE TABLE f3_resource (
  source_id VARCHAR(512) PRIMARY KEY, version DECIMAL(38,0) NOT NULL,
  available DECIMAL(38,0) NOT NULL CHECK (available >= 0)
);
-- mutable: f3_budget
CREATE TABLE f3_budget (
  op VARCHAR(160) REFERENCES f3_operation(op), source_id VARCHAR(512) REFERENCES f3_resource(source_id),
  cap DECIMAL(38,0) NOT NULL, spent DECIMAL(38,0) NOT NULL, held DECIMAL(38,0) NOT NULL,
  PRIMARY KEY (op, source_id), CHECK (cap >= 0 AND spent >= 0 AND held >= 0)
);
-- mutable: f3_grant
CREATE TABLE f3_grant (
  grant_id VARCHAR(160) PRIMARY KEY, op VARCHAR(160) NOT NULL REFERENCES f3_operation(op),
  account_id VARCHAR(160) NOT NULL, actor_role VARCHAR(160) NOT NULL, digest CHAR(64) NOT NULL,
  generation DECIMAL(38,0) NOT NULL, granted_at DECIMAL(38,0) NOT NULL,
  expires DECIMAL(38,0) NOT NULL, last_height DECIMAL(38,0) NOT NULL, consumed INTEGER NOT NULL CHECK (consumed IN (0,1))
);
-- append-only: f3_reviewed_gross
CREATE TABLE f3_reviewed_gross (
  grant_id VARCHAR(160) REFERENCES f3_grant(grant_id), source_id VARCHAR(512) REFERENCES f3_resource(source_id),
  gross DECIMAL(38,0) NOT NULL CHECK (gross >= 0), PRIMARY KEY (grant_id, source_id)
);
-- append-only: f3_result
CREATE TABLE f3_result (
  command_id VARCHAR(160) PRIMARY KEY, fingerprint CHAR(64) NOT NULL,
  grant_id VARCHAR(160) NOT NULL UNIQUE REFERENCES f3_grant(grant_id),
  op VARCHAR(160) NOT NULL REFERENCES f3_operation(op), ordinal DECIMAL(38,0) NOT NULL,
  synthetic INTEGER NOT NULL CHECK (synthetic = 1), profile VARCHAR(8) NOT NULL CHECK (profile = 'test'),
  UNIQUE(op, ordinal)
);
-- append-only: f3_hold
CREATE TABLE f3_hold (
  command_id VARCHAR(160) REFERENCES f3_result(command_id), source_id VARCHAR(512) REFERENCES f3_resource(source_id),
  gross DECIMAL(38,0) NOT NULL CHECK (gross >= 0), PRIMARY KEY(command_id, source_id)
);

-- PostgreSQL parity-DDL convention for immutable rows. An eventual driver must
-- install equivalent protections on its chosen database. Q08 remains open.
CREATE FUNCTION deny_f3_mutation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'immutable F3 record';
END;
$$;
REVOKE UPDATE, DELETE, TRUNCATE ON f3_result FROM PUBLIC;
CREATE TRIGGER f3_result_immutable BEFORE UPDATE OR DELETE ON f3_result
FOR EACH ROW EXECUTE FUNCTION deny_f3_mutation();
CREATE TRIGGER f3_result_no_truncate BEFORE TRUNCATE ON f3_result
FOR EACH STATEMENT EXECUTE FUNCTION deny_f3_mutation();
REVOKE UPDATE, DELETE, TRUNCATE ON f3_hold FROM PUBLIC;
CREATE TRIGGER f3_hold_immutable BEFORE UPDATE OR DELETE ON f3_hold
FOR EACH ROW EXECUTE FUNCTION deny_f3_mutation();
CREATE TRIGGER f3_hold_no_truncate BEFORE TRUNCATE ON f3_hold
FOR EACH STATEMENT EXECUTE FUNCTION deny_f3_mutation();
REVOKE UPDATE, DELETE, TRUNCATE ON f3_reviewed_gross FROM PUBLIC;
CREATE TRIGGER f3_reviewed_gross_immutable BEFORE UPDATE OR DELETE ON f3_reviewed_gross
FOR EACH ROW EXECUTE FUNCTION deny_f3_mutation();
CREATE TRIGGER f3_reviewed_gross_no_truncate BEFORE TRUNCATE ON f3_reviewed_gross
FOR EACH STATEMENT EXECUTE FUNCTION deny_f3_mutation();

-- Application transaction template. The schema migration itself is DDL only.
/*
START TRANSACTION ISOLATION LEVEL SERIALIZABLE;
SELECT fingerprint, op, ordinal FROM f3_result WHERE command_id = :key;
-- Existing matching fingerprint: commit read-only and return status. Mismatch: rollback.
-- Host checks current trusted clock, valid hash/context, generation, height and identity.
-- Every UPDATE/INSERT below MUST affect exactly one row, otherwise ROLLBACK.
UPDATE f3_grant SET consumed = 1 WHERE grant_id = :grant AND op = :op AND consumed = 0
  AND digest = :digest AND actor_role = :role AND account_id = :account AND generation = :generation
  AND granted_at <= :now AND expires > :now AND last_height >= :height;
UPDATE f3_operation SET ordinal = ordinal + 1, version = version + 1, state = 'held'
  WHERE op = :op AND version = :operation_version AND state = 'eligible' AND ordinal < maximum_attempts;
INSERT INTO f3_result(command_id,fingerprint,grant_id,op,ordinal,synthetic,profile)
  SELECT :key,:fingerprint,:grant,op,ordinal,1,'test' FROM f3_operation WHERE op = :op;

SELECT source_id, gross FROM f3_reviewed_gross WHERE grant_id = :grant ORDER BY source_id;
-- Require a nonempty exact match of stored source IDs and request version keys.
-- Repeat the next three statements for EVERY selected row. Bind :gross from that row.
UPDATE f3_resource SET available = available - :gross, version = version + 1
  WHERE source_id = :source AND version = :source_version AND available >= :gross;
UPDATE f3_budget SET held = held + :gross
  WHERE op = :op AND source_id = :source AND spent + held + :gross <= cap;
INSERT INTO f3_hold(command_id, source_id, gross) VALUES (:key, :source, :gross);
-- End loop. Recheck current trusted temporal evidence immediately before commit.
COMMIT;
-- On uniqueness/serialization failure rollback the entire transaction and look up
-- the original fingerprint/status in a fresh transaction. Never issue a replay permit.
*/
