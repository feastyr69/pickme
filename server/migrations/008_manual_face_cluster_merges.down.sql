BEGIN;

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM face_clusters WHERE is_manual) THEN
        RAISE EXCEPTION 'Refusing to remove manual face cluster state; automatic reclustering would split merged groups';
    END IF;
END;
$$;

ALTER TABLE face_clusters DROP COLUMN IF EXISTS is_manual;

COMMIT;
