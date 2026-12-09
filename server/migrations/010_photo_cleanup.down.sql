BEGIN;

LOCK TABLE photo_cleanup_jobs IN ACCESS EXCLUSIVE MODE;
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM photo_cleanup_jobs) THEN
        RAISE EXCEPTION 'Drain the photo cleanup queue before rolling back';
    END IF;
END $$;

DROP TABLE photo_cleanup_jobs;

COMMIT;
