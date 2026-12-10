package store

import (
	"context"
	"errors"
	"time"

	"github.com/jackc/pgx/v5"
)

var ErrDailyUploadQuota = errors.New("daily photo upload quota reached")

func reservePhotoUpload(ctx context.Context, tx pgx.Tx, day time.Time, ip, photoID string) error {
	// Serialize reservations for this IP and day across API replicas.
	key := "photo-upload:" + day.Format(time.DateOnly) + ":" + ip
	if _, err := tx.Exec(ctx, "SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", key); err != nil {
		return err
	}
	result, err := tx.Exec(ctx, `
		INSERT INTO photo_upload_reservations (upload_day, client_ip, photo_id)
		SELECT $1, $2::text::inet, $3
		WHERE (SELECT count(*) FROM photo_upload_reservations
		       WHERE upload_day = $1 AND client_ip = $2::text::inet) < 100
		ON CONFLICT DO NOTHING
	`, day, ip, photoID)
	if err != nil || result.RowsAffected() == 1 {
		return err
	}
	var reserved bool
	err = tx.QueryRow(ctx, `
		SELECT EXISTS (SELECT 1 FROM photo_upload_reservations
		               WHERE upload_day = $1 AND client_ip = $2::text::inet AND photo_id = $3)
	`, day, ip, photoID).Scan(&reserved)
	if err == nil && !reserved {
		return ErrDailyUploadQuota
	}
	return err
}

func (s *PhotoStore) PruneUploadReservations(ctx context.Context) error {
	_, err := s.Pool.Exec(ctx, `
		DELETE FROM photo_upload_reservations
		WHERE upload_day < (now() AT TIME ZONE 'UTC')::date - 1
	`)
	return err
}
