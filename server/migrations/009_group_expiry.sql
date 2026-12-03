BEGIN;

ALTER TABLE groups
    ADD COLUMN IF NOT EXISTS expires_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS deletion_requested_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS cleanup_attempted_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS groups_cleanup_deadline_idx
    ON groups (LEAST(expires_at, deletion_requested_at))
    WHERE expires_at IS NOT NULL OR deletion_requested_at IS NOT NULL;

COMMIT;
