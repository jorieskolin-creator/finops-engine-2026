BEGIN;
CREATE TABLE run_gap_recovery (
  run_id uuid PRIMARY KEY REFERENCES runs(run_id) ON DELETE CASCADE,
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  engine_build text CHECK (engine_build ~ '^[a-f0-9]{40}$'),
  snapshot jsonb NOT NULL CHECK (snapshot @> '{"schemaVersion":1}'::jsonb AND octet_length(snapshot::text) <= 8192)
);
CREATE INDEX IF NOT EXISTS runs_gap_recovery_history ON runs(created_at DESC, run_id DESC);
INSERT INTO schema_versions(version) VALUES (13);
COMMIT;
