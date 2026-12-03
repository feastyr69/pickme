package store

import (
	"context"
	"time"

	"github.com/jackc/pgx/v5"
)

func (s *GroupStore) GroupDeadline(ctx context.Context, groupID string) (*time.Time, error) {
	var deadline *time.Time
	err := s.Pool.QueryRow(ctx, `SELECT expires_at FROM groups
		WHERE id = $1 AND deletion_requested_at IS NULL AND (expires_at IS NULL OR expires_at > now())`, groupID).Scan(&deadline)
	return deadline, err
}

func (s *GroupStore) GroupsDueForCleanup(ctx context.Context) ([]string, error) {
	rows, err := s.Pool.Query(ctx, `SELECT id FROM groups
		WHERE LEAST(expires_at, deletion_requested_at) <= now() - interval '5 minutes'
		ORDER BY cleanup_attempted_at NULLS FIRST, LEAST(expires_at, deletion_requested_at), id LIMIT 10`)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, pgx.RowTo[string])
}

func (s *GroupStore) CleanupGroup(ctx context.Context, groupID string, removeObjects func(context.Context, string) error) error {
	tx, err := s.Pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(context.Background())
	var id string
	err = tx.QueryRow(ctx, `SELECT id FROM groups WHERE id = $1
		AND LEAST(expires_at, deletion_requested_at) <= now() - interval '5 minutes'
		FOR UPDATE SKIP LOCKED`, groupID).Scan(&id)
	if err == pgx.ErrNoRows {
		return nil
	}
	if err != nil {
		return err
	}
	storageCtx, cancel := context.WithTimeout(ctx, 15*time.Second)
	defer cancel()
	if err := removeObjects(storageCtx, id); err != nil {
		// Move a failed group behind unattempted groups for the next sweep.
		if _, updateErr := tx.Exec(ctx, `UPDATE groups SET cleanup_attempted_at = now() WHERE id = $1`, id); updateErr == nil {
			_ = tx.Commit(ctx)
		}
		return err
	}
	if _, err := tx.Exec(ctx, `DELETE FROM groups WHERE id = $1`, id); err != nil {
		return err
	}
	if err := tx.Commit(ctx); err != nil {
		return err
	}
	s.Cache.Clear()
	return nil
}
