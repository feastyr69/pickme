BEGIN;

LOCK TABLE face_embeddings IN ACCESS EXCLUSIVE MODE;
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM face_embeddings WHERE person_name IS NOT NULL) THEN
        RAISE EXCEPTION 'Refusing to remove assigned face names; clear them before rolling back';
    END IF;
END;
$$;

ALTER TABLE face_embeddings DROP CONSTRAINT IF EXISTS face_embeddings_person_name_length;
ALTER TABLE face_embeddings DROP COLUMN IF EXISTS person_name;

COMMIT;
