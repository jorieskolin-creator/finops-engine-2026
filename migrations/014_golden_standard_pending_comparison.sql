BEGIN;
ALTER TABLE golden_standard_attempts
  ADD COLUMN pending_comparison jsonb,
  ADD CONSTRAINT golden_standard_pending_comparison_running
    CHECK (pending_comparison IS NULL OR state = 'running');
INSERT INTO schema_versions(version) VALUES (14);
COMMIT;
