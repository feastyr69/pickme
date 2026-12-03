package services

import (
	"context"
	"log"
	"time"

	"github.com/feastyr69/pickme/server/internal/storage"
	"github.com/feastyr69/pickme/server/internal/store"
)

func RunGroupCleanup(ctx context.Context, groups *store.GroupStore, objects *storage.DualStorage) {
	ticker := time.NewTicker(time.Minute)
	defer ticker.Stop()
	for {
		sweepCtx, cancel := context.WithTimeout(ctx, 50*time.Second)
		ids, err := groups.GroupsDueForCleanup(sweepCtx)
		if err != nil {
			log.Printf("List groups due for removal: %v", err)
		}
		for _, id := range ids {
			if sweepCtx.Err() != nil {
				break
			}
			groupCtx, finish := context.WithTimeout(sweepCtx, 20*time.Second)
			err := groups.CleanupGroup(groupCtx, id, objects.DeleteGroupObjects)
			finish()
			if err != nil {
				log.Printf("Group cleanup %s: %v", id, err)
			}
		}
		cancel()
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
		}
	}
}
