package main

import (
	"context"
	"log"
	"math"
	"net/http"
	"os"
	"strconv"
	"strings"
	"time"

	"github.com/feastyr69/pickme/server/internal/handlers"
	"github.com/feastyr69/pickme/server/internal/middleware"
	"github.com/feastyr69/pickme/server/internal/services"
	"github.com/feastyr69/pickme/server/internal/storage"
	"github.com/feastyr69/pickme/server/internal/store"
	"github.com/joho/godotenv"
)

func main() {

	//db setup

	if err := godotenv.Load(); err != nil {
		log.Println("No .env file found, using system environment variables")
	}
	db, err := store.ConnectDB()
	if err != nil {
		log.Fatalf("Database connection failed: %v", err)
	}
	defer db.Close()
	log.Println("Connected to Supabase PostgreSQL")

	readCache := store.NewMemoryCache()
	groupStore := &store.GroupStore{Pool: db, Cache: readCache}
	photoStore := &store.PhotoStore{Pool: db, Cache: readCache}
	dualStorage, err := storage.NewDualStorage(context.Background())
	if err != nil {
		log.Fatalf("Storage setup failed: %v", err)
	}
	cleanupCtx, stopCleanup := context.WithCancel(context.Background())
	defer stopCleanup()
	go services.RunGroupCleanup(cleanupCtx, groupStore, dualStorage)
	go services.RunPhotoCleanup(cleanupCtx, photoStore, dualStorage)
	groupHandler := &handlers.GroupHandler{Store: groupStore}
	jwtVerifier, err := middleware.NewSupabaseJWTVerifier(os.Getenv("SUPABASE_URL"))
	if err != nil {
		log.Fatalf("JWT verifier setup failed: %v", err)
	}
	defer jwtVerifier.Close()

	//worker setup

	faceExtractor, err := services.NewFaceExtractorClient(os.Getenv("FACE_EXTRACTOR_URL"), os.Getenv("FACE_EXTRACTOR_API_KEY"))
	if err != nil {
		log.Fatalf("Face extractor setup failed: %v", err)
	}
	faceMatchThreshold := 0.50
	if configuredThreshold := strings.TrimSpace(os.Getenv("FACE_MATCH_THRESHOLD")); configuredThreshold != "" {
		faceMatchThreshold, err = strconv.ParseFloat(configuredThreshold, 64)
		if err != nil || math.IsNaN(faceMatchThreshold) || math.IsInf(faceMatchThreshold, 0) || faceMatchThreshold <= 0 || faceMatchThreshold > 1 {
			log.Fatal("FACE_MATCH_THRESHOLD must be greater than 0 and at most 1")
		}
	}
	photoProcessor := &services.PhotoProcessor{Extractor: faceExtractor, Photos: photoStore, Threshold: faceMatchThreshold}
	pool := services.NewWorkerPool(100, photoProcessor)
	pool.Start(5)
	pendingPhotos, err := photoStore.RecoverInterruptedPhotos(context.Background())
	if err != nil {
		log.Fatalf("Could not recover pending photo work: %v", err)
	}
	for _, photo := range pendingPhotos {
		pool.JobQueue <- services.ImageJob{GroupID: photo.GroupID, PhotoID: photo.ID, PreviewURL: photo.PreviewURL}
	}
	groupsNeedingRecluster, err := photoStore.ListGroupsNeedingRecluster(context.Background())
	if err != nil {
		log.Fatalf("Could not recover pending reclustering: %v", err)
	}
	for _, groupID := range groupsNeedingRecluster {
		pool.EnqueueRecluster(groupID)
	}

	uploadHandler := &handlers.UploadHandler{
		WorkerPool: pool,
		Groups:     groupStore,
		Photos:     photoStore,
		Storage:    dualStorage,
	}

	//http server setup
	mux := http.NewServeMux()

	mux.HandleFunc("GET /health", handlers.HandleHealthCheck)
	mux.Handle("POST /api/uploads/presign", jwtVerifier.Middleware(http.HandlerFunc(uploadHandler.PresignUploads)))
	mux.Handle("POST /api/uploads/complete", jwtVerifier.Middleware(http.HandlerFunc(uploadHandler.CompleteUpload)))
	mux.Handle("GET /api/groups/{id}/photos", jwtVerifier.Middleware(http.HandlerFunc(uploadHandler.ListGroupPhotos)))
	mux.Handle("POST /api/groups/{id}/photos/download-links", jwtVerifier.Middleware(http.HandlerFunc(uploadHandler.DownloadPhotoLinks)))
	mux.Handle("GET /api/groups/{id}/face-groups", jwtVerifier.Middleware(http.HandlerFunc(uploadHandler.ListFaceGroups)))
	mux.Handle("POST /api/groups/{id}/face-groups/merge", jwtVerifier.Middleware(http.HandlerFunc(uploadHandler.MergeFaceGroups)))
	mux.Handle("POST /api/groups/{id}/face-groups/remove", jwtVerifier.Middleware(http.HandlerFunc(uploadHandler.RemoveFaceGroups)))
	mux.Handle("POST /api/groups/{id}/recluster", jwtVerifier.Middleware(http.HandlerFunc(uploadHandler.ReclusterFaceGroups)))
	mux.Handle("GET /api/groups/{id}/face-groups/{clusterID}/photos", jwtVerifier.Middleware(http.HandlerFunc(uploadHandler.ListFaceClusterPhotos)))
	mux.Handle("PATCH /api/groups/{id}/face-groups/{clusterID}", jwtVerifier.Middleware(http.HandlerFunc(uploadHandler.SetFaceGroupName)))
	mux.Handle("DELETE /api/groups/{id}/face-groups/{clusterID}/name", jwtVerifier.Middleware(http.HandlerFunc(uploadHandler.ClearFaceGroupName)))
	mux.Handle("GET /api/groups/{id}/no-face-photos", jwtVerifier.Middleware(http.HandlerFunc(uploadHandler.ListNoFacePhotos)))
	mux.Handle("GET /api/groups/{id}/unsure-photos", jwtVerifier.Middleware(http.HandlerFunc(uploadHandler.ListUnsurePhotos)))
	mux.Handle("GET /api/groups/{id}/unprocessed-photos", jwtVerifier.Middleware(http.HandlerFunc(uploadHandler.ListUnprocessedPhotos)))
	mux.Handle("GET /api/photos/{id}/download", jwtVerifier.Middleware(http.HandlerFunc(uploadHandler.DownloadOriginal)))
	mux.Handle("DELETE /api/photos/{id}", jwtVerifier.Middleware(http.HandlerFunc(uploadHandler.DeletePhoto)))
	mux.Handle("POST /api/groups/{id}/photos/delete", jwtVerifier.Middleware(http.HandlerFunc(uploadHandler.DeletePhotos)))
	mux.Handle("POST /api/groups", jwtVerifier.Middleware(http.HandlerFunc(groupHandler.CreateGroup)))
	mux.Handle("GET /api/groups", jwtVerifier.Middleware(http.HandlerFunc(groupHandler.ListGroups)))
	mux.Handle("PATCH /api/groups/{id}", jwtVerifier.Middleware(http.HandlerFunc(groupHandler.RenameGroup)))
	mux.Handle("POST /api/groups/{id}/invites", jwtVerifier.Middleware(http.HandlerFunc(groupHandler.CreateGroupInvitation)))
	mux.Handle("GET /api/groups/{id}/members", jwtVerifier.Middleware(http.HandlerFunc(groupHandler.ListGroupMembers)))
	mux.Handle("DELETE /api/groups/{id}/members/{memberID}", jwtVerifier.Middleware(http.HandlerFunc(groupHandler.RemoveGroupMember)))
	mux.Handle("GET /api/invites/{token}", jwtVerifier.Middleware(http.HandlerFunc(groupHandler.GetInvitationDetails)))
	mux.Handle("POST /api/invites/{token}/accept", jwtVerifier.Middleware(http.HandlerFunc(groupHandler.AcceptInvitation)))
	mux.Handle("DELETE /api/groups/{id}", jwtVerifier.Middleware(http.HandlerFunc(groupHandler.DeleteGroup)))

	server := &http.Server{
		Addr:              ":8080",
		Handler:           middleware.BrowserCORS(mux),
		ReadHeaderTimeout: 5 * time.Second,
		ReadTimeout:       30 * time.Second,
		WriteTimeout:      30 * time.Second,
		IdleTimeout:       60 * time.Second,
	}
	log.Println("Starting server on :8080")
	if err := server.ListenAndServe(); err != nil {
		log.Fatalf("Server failed to start: %v", err)
	}
}
