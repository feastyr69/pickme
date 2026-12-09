package store

import (
	"context"
	"errors"
	"fmt"
	"time"

	"github.com/jackc/pgx/v5"
)

var ErrInvalidPhotoStorage = errors.New("photo has invalid storage metadata")

func lockPhotoDeletion(ctx context.Context, tx pgx.Tx, id string) error {
	_, err := tx.Exec(ctx, `SELECT pg_advisory_xact_lock(hashtextextended($1, 67))`, id)
	return err
}

func guardPhotoUpload(ctx context.Context, tx pgx.Tx, id string) error {
	if err := lockPhotoDeletion(ctx, tx, id); err != nil {
		return err
	}
	var pending bool
	if err := tx.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM photo_cleanup_jobs WHERE photo_id = $1)`, id).Scan(&pending); err != nil {
		return err
	}
	if pending {
		return ErrPhotoNotFound
	}
	return nil
}

func (s *PhotoStore) RequestPhotoDeletion(ctx context.Context, groupID, userID string, ids []string, validKey func(string, string, string) bool) error {
	tx, err := s.Pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(context.Background())

	if groupID == "" {
		err = tx.QueryRow(ctx, `
			SELECT group_id FROM photos WHERE id = $1
			UNION ALL SELECT group_id FROM photo_cleanup_jobs WHERE photo_id = $1
			LIMIT 1`, ids[0]).Scan(&groupID)
		if err != nil {
			return err
		}
	}

	var authorizedGroup string
	err = tx.QueryRow(ctx, `
		SELECT g.id FROM groups g
		WHERE g.id = $1 AND g.deletion_requested_at IS NULL
			AND (g.expires_at IS NULL OR g.expires_at > now())
			AND (g.owner_id = $2 OR EXISTS (
				SELECT 1 FROM group_members gm WHERE gm.group_id = g.id AND gm.user_id = $2
			))
		FOR NO KEY UPDATE OF g`, groupID, userID).Scan(&authorizedGroup)
	if err != nil {
		return err
	}

	// Acquire locks in the same order for overlapping batches.
	if _, err := tx.Exec(ctx, `
		SELECT pg_advisory_xact_lock(hashtextextended(id, 67))
		FROM (SELECT id FROM unnest($1::text[]) AS selected(id) ORDER BY id) ordered`, ids); err != nil {
		return err
	}
	rows, err := tx.Query(ctx, `
		SELECT id, original_key FROM photos WHERE group_id = $1 AND id = ANY(($2::text[])::uuid[])
		UNION ALL
		SELECT photo_id, original_key FROM photo_cleanup_jobs WHERE group_id = $1 AND photo_id = ANY(($2::text[])::uuid[])`,
		groupID, ids)
	if err != nil {
		return err
	}
	type target struct {
		ID  string
		Key string
	}
	targets, err := pgx.CollectRows(rows, pgx.RowToStructByPos[target])
	if err != nil {
		return err
	}
	if len(targets) != len(ids) {
		return pgx.ErrNoRows
	}
	for _, photo := range targets {
		if !validKey(groupID, photo.ID, photo.Key) {
			return ErrInvalidPhotoStorage
		}
	}
	if _, err := tx.Exec(ctx, `
		INSERT INTO photo_cleanup_jobs (photo_id, group_id, original_key)
		SELECT id, group_id, original_key FROM photos WHERE group_id = $1 AND id = ANY(($2::text[])::uuid[])
		ON CONFLICT (photo_id) DO NOTHING`, groupID, ids); err != nil {
		return err
	}
	if _, err := tx.Exec(ctx, `DELETE FROM photos WHERE group_id = $1 AND id = ANY(($2::text[])::uuid[])`, groupID, ids); err != nil {
		return err
	}
	if _, err := tx.Exec(ctx, `DELETE FROM photo_upload_sessions WHERE group_id = $1 AND photo_id = ANY(($2::text[])::uuid[])`, groupID, ids); err != nil {
		return err
	}
	if _, err := tx.Exec(ctx, `
		DELETE FROM face_clusters fc WHERE fc.group_id = $1
		AND NOT EXISTS (SELECT 1 FROM face_embeddings fe WHERE fe.cluster_id = fc.id)`, groupID); err != nil {
		return err
	}
	if err := tx.Commit(ctx); err != nil {
		return err
	}
	s.Cache.Clear()
	return nil
}

func (s *PhotoStore) CleanupNextPhoto(ctx context.Context, removeObjects func(context.Context, string, string, string) error) (bool, error) {
	tx, err := s.Pool.Begin(ctx)
	if err != nil {
		return false, err
	}
	defer tx.Rollback(context.Background())
	var id, groupID, key string
	err = tx.QueryRow(ctx, `
		SELECT photo_id, group_id, original_key FROM photo_cleanup_jobs
		WHERE next_attempt_at <= now() ORDER BY next_attempt_at, photo_id
		LIMIT 1 FOR UPDATE SKIP LOCKED`).Scan(&id, &groupID, &key)
	if errors.Is(err, pgx.ErrNoRows) {
		return false, nil
	}
	if err != nil {
		return false, err
	}

	storageCtx, cancel := context.WithTimeout(ctx, 15*time.Second)
	storageErr := removeObjects(storageCtx, groupID, id, key)
	cancel()
	if storageErr != nil {
		_, err = tx.Exec(ctx, `
			UPDATE photo_cleanup_jobs
			SET next_attempt_at = now() + interval '15 seconds' * power(2, LEAST(attempts, 6)),
				attempts = LEAST(attempts + 1, 6)
			WHERE photo_id = $1`, id)
	} else {
		_, err = tx.Exec(ctx, `DELETE FROM photo_cleanup_jobs WHERE photo_id = $1`, id)
	}
	if err != nil {
		return false, err
	}
	if err := tx.Commit(ctx); err != nil {
		return false, err
	}
	if storageErr != nil {
		return true, fmt.Errorf("photo %s: %w", id, storageErr)
	}
	return true, nil
}
