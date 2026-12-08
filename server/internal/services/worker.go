package services

import (
	"context"
	"log"
	"sync"
	"time"
)

type ImageJob struct {
	GroupID    string
	PhotoID    string
	PreviewURL string
}

type ImageProcessor interface {
	Process(context.Context, ImageJob) error
}

type WorkerPool struct {
	JobQueue       chan ImageJob
	ReclusterQueue chan string
	processor      ImageProcessor
	recluster      ReclusterProcessor
	mu             sync.RWMutex
	reclusterState map[string]string
	reclusterAgain map[string]bool
}

type ReclusterProcessor interface {
	Recluster(context.Context, string) error
}

func NewWorkerPool(queueSize int, processor ImageProcessor) *WorkerPool {
	recluster, _ := processor.(ReclusterProcessor)
	return &WorkerPool{
		JobQueue:       make(chan ImageJob, queueSize),
		ReclusterQueue: make(chan string, 100),
		processor:      processor,
		recluster:      recluster,
		reclusterState: make(map[string]string),
		reclusterAgain: make(map[string]bool),
	}
}

func (wp *WorkerPool) EnqueueRecluster(groupID string) bool {
	if wp.recluster == nil {
		return false
	}
	wp.mu.Lock()
	defer wp.mu.Unlock()
	if state := wp.reclusterState[groupID]; state == "running" {
		wp.reclusterAgain[groupID] = true
		return true
	} else if state == "queued" {
		return true
	}
	select {
	case wp.ReclusterQueue <- groupID:
		wp.reclusterState[groupID] = "queued"
		return true
	default:
		return false
	}
}

func (wp *WorkerPool) ReclusterStatus(groupID string) string {
	wp.mu.RLock()
	defer wp.mu.RUnlock()
	if status := wp.reclusterState[groupID]; status != "" {
		return status
	}
	return "idle"
}

func (wp *WorkerPool) worker(id int) {
	for job := range wp.JobQueue {
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Minute)
		err := wp.processor.Process(ctx, job)
		cancel()
		if err != nil {
			log.Printf("[Worker %d] Failed to process photo %s: %v", id, job.PhotoID, err)
			continue
		}
		log.Printf("[Worker %d] Processed photo %s", id, job.PhotoID)
	}
}

func (wp *WorkerPool) Start(numWorkers int) {
	for i := 0; i < numWorkers; i++ {
		go wp.worker(i)
	}
	go wp.reclusterWorker()
}

func (wp *WorkerPool) reclusterWorker() {
	for groupID := range wp.ReclusterQueue {
		for {
			wp.setReclusterStatus(groupID, "running")
			ctx, cancel := context.WithTimeout(context.Background(), 30*time.Minute)
			err := wp.recluster.Recluster(ctx, groupID)
			cancel()
			wp.mu.Lock()
			runAgain := wp.reclusterAgain[groupID]
			delete(wp.reclusterAgain, groupID)
			if err != nil && !runAgain {
				wp.reclusterState[groupID] = "failed"
				wp.mu.Unlock()
				log.Printf("[Recluster] Failed to rebuild face groups for %s: %v", groupID, err)
				break
			}
			if runAgain {
				wp.reclusterState[groupID] = "running"
				wp.mu.Unlock()
				continue
			}
			wp.reclusterState[groupID] = "complete"
			wp.mu.Unlock()
			break
		}
	}
}

func (wp *WorkerPool) setReclusterStatus(groupID, status string) {
	wp.mu.Lock()
	defer wp.mu.Unlock()
	wp.reclusterState[groupID] = status
}
