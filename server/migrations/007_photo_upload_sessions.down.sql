BEGIN;

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM photo_upload_sessions) THEN
        RAISE EXCEPTION 'Refusing to remove photo upload session data; export or remove sessions first';
    END IF;
END;
$$;

DROP TABLE IF EXISTS photo_upload_sessions;

COMMIT;
