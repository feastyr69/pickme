BEGIN;

-- Person names are stored on individual face detections because face rows keep
-- their IDs across automatic reclustering, while non-manual cluster IDs do not.
-- A face group's displayed name is derived from its members at read time.
ALTER TABLE face_embeddings
    ADD COLUMN IF NOT EXISTS person_name TEXT;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'face_embeddings_person_name_length'
            AND conrelid = 'face_embeddings'::regclass
    ) THEN
        ALTER TABLE face_embeddings
            ADD CONSTRAINT face_embeddings_person_name_length
            CHECK (person_name IS NULL OR char_length(person_name) BETWEEN 1 AND 80) NOT VALID;
    END IF;
END;
$$;

COMMIT;

-- Validate separately so existing rows are checked without blocking writes.
ALTER TABLE face_embeddings VALIDATE CONSTRAINT face_embeddings_person_name_length;
