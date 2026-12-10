package store

import (
	"context"
	"errors"
	"os"
	"sync"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
)

func TestUploadQuotaPostgres(t *testing.T) {
	dsn := os.Getenv("PICKME_TEST_DATABASE_URL")
	if dsn == "" {
		t.Skip("PICKME_TEST_DATABASE_URL is unset")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()
	config, err := pgxpool.ParseConfig(dsn)
	if err != nil {
		t.Fatal(err)
	}
	schema := "quota_" + time.Now().UTC().Format("20060102150405_000000000")
	config.ConnConfig.RuntimeParams["search_path"] = schema
	pool, err := pgxpool.NewWithConfig(ctx, config)
	if err != nil {
		t.Fatal(err)
	}
	defer pool.Close()
	if _, err := pool.Exec(ctx, "CREATE SCHEMA "+schema); err != nil {
		t.Fatal(err)
	}
	defer pool.Exec(context.Background(), "DROP SCHEMA "+schema+" CASCADE")
	migration, err := os.ReadFile("../../migrations/011_photo_upload_quota.sql")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := pool.Exec(ctx, string(migration)); err != nil {
		t.Fatal(err)
	}
	day := time.Now().UTC().Truncate(24 * time.Hour)
	ip := "192.0.2.1"
	reserve := func(day time.Time, ip, photo string) error {
		tx, err := pool.Begin(ctx)
		if err != nil {
			return err
		}
		defer tx.Rollback(ctx)
		if err := reservePhotoUpload(ctx, tx, day, ip, photo); err != nil {
			return err
		}
		return tx.Commit(ctx)
	}
	first := uuid.NewString()
	if err := reserve(day, ip, first); err != nil {
		t.Fatal(err)
	}
	var wg sync.WaitGroup
	results := make(chan error, 100)
	for i := 0; i < cap(results); i++ {
		wg.Go(func() { results <- reserve(day, ip, uuid.NewString()) })
	}
	wg.Wait()
	close(results)
	rejected := 0
	for err := range results {
		switch {
		case errors.Is(err, ErrDailyUploadQuota):
			rejected++
		case err != nil:
			t.Fatal(err)
		}
	}
	if rejected != 1 {
		t.Fatalf("rejected %d uploads, want 1", rejected)
	}
	if err := reserve(day, ip, first); err != nil {
		t.Fatalf("same-photo retry: %v", err)
	}
	if err := reserve(day, "192.0.2.2", uuid.NewString()); err != nil {
		t.Fatalf("separate IP: %v", err)
	}
	if err := reserve(day.AddDate(0, 0, 1), ip, uuid.NewString()); err != nil {
		t.Fatalf("next day: %v", err)
	}
}
