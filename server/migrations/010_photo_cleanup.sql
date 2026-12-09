BEGIN;

CREATE TABLE photo_cleanup_jobs (
    photo_id UUID PRIMARY KEY,
    group_id UUID NOT NULL,
    original_key TEXT NOT NULL,
    next_attempt_at TIMESTAMPTZ NOT NULL DEFAULT now() + interval '6 minutes',
    attempts INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX photo_cleanup_due_idx ON photo_cleanup_jobs (next_attempt_at, photo_id);

COMMIT;
