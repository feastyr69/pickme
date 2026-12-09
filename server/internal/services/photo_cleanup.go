package services

import (
	"context"
	"log"
	"time"

	"github.com/feastyr69/pickme/server/internal/storage"
	"github.com/feastyr69/pickme/server/internal/store"
)

func RunPhotoCleanup(ctx context.Context, photos *store.PhotoStore, objects *storage.DualStorage) {
	ticker := time.NewTicker(15 * time.Second)
	defer ticker.Stop()
	for {
		for i := 0; i < 20 && ctx.Err() == nil; i++ {
			jobCtx, cancel := context.WithTimeout(ctx, 20*time.Second)
			processed, err := photos.CleanupNextPhoto(jobCtx, objects.DeletePhotoObjects)
			cancel()
			if err != nil && ctx.Err() == nil {
				log.Printf("Photo cleanup: %v", err)
			}
			if !processed {
				break
			}
		}
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
		}
	}
}
