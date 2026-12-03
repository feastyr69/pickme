BEGIN;

LOCK TABLE groups IN ACCESS EXCLUSIVE MODE;
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM groups WHERE expires_at IS NOT NULL OR deletion_requested_at IS NOT NULL) THEN
        RAISE EXCEPTION 'Cannot roll back while groups have scheduled deletion';
    END IF;
END;
$$;
DROP INDEX IF EXISTS groups_cleanup_deadline_idx;
ALTER TABLE groups DROP COLUMN IF EXISTS expires_at, DROP COLUMN IF EXISTS deletion_requested_at, DROP COLUMN IF EXISTS cleanup_attempted_at;

COMMIT;
