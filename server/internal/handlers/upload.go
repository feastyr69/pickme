package handlers

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/netip"
	"path"
	"strconv"
	"strings"
	"time"

	"github.com/feastyr69/pickme/server/internal/middleware"
	"github.com/feastyr69/pickme/server/internal/services"
	"github.com/feastyr69/pickme/server/internal/storage"
	"github.com/feastyr69/pickme/server/internal/store"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
)

const maxOriginalSize = 10 << 20

type UploadHandler struct {
	WorkerPool *services.WorkerPool
	Groups     *store.GroupStore
	Photos     *store.PhotoStore
	Storage    *storage.DualStorage
}

type presignRequest struct {
	GroupID             string `json:"group_id"`
	PhotoID             string `json:"photo_id"`
	OriginalContentType string `json:"original_content_type"`
	OriginalSize        int64  `json:"original_size"`
}

type presignResponse struct {
	PhotoID           string       `json:"photo_id"`
	ThumbUploadURL    string       `json:"thumb_upload_url"`
	PreviewUploadURL  string       `json:"preview_upload_url"`
	OriginalUploadURL string       `json:"original_upload_url"`
	ThumbURL          string       `json:"thumb_url"`
	PreviewURL        string       `json:"preview_url"`
	OriginalKey       string       `json:"original_key"`
	CompletedPhoto    *store.Photo `json:"completed_photo,omitempty"`
}

type completeRequest struct {
	PhotoID     string `json:"photo_id"`
	GroupID     string `json:"group_id"`
	ThumbURL    string `json:"thumb_url"`
	PreviewURL  string `json:"preview_url"`
	OriginalKey string `json:"original_key"`
}

type faceClusterSelectionRequest struct {
	ClusterIDs []string `json:"cluster_ids"`
}

type photoSelectionRequest struct {
	PhotoIDs []string `json:"photo_ids"`
}

type groupPhotoResponse struct {
	ID         string    `json:"id"`
	GroupID    string    `json:"group_id"`
	ThumbURL   string    `json:"thumb_url"`
	PreviewURL string    `json:"preview_url"`
	Status     string    `json:"status"`
	CreatedAt  time.Time `json:"created_at"`
}

func (h *UploadHandler) PresignUploads(w http.ResponseWriter, r *http.Request) {
	userID, ok := middleware.UserIDFromContext(r.Context())
	if !ok {
		http.Error(w, "Unauthorized", http.StatusUnauthorized)
		return
	}
	var req presignRequest
	if err := decodeJSON(w, r, &req); err != nil {
		http.Error(w, "Invalid JSON payload", http.StatusBadRequest)
		return
	}
	req.GroupID = strings.TrimSpace(req.GroupID)
	if groupID, err := uuid.Parse(req.GroupID); err != nil || req.OriginalSize <= 0 || req.OriginalSize > maxOriginalSize {
		http.Error(w, "Invalid group_id or original_size", http.StatusBadRequest)
		return
	} else {
		req.GroupID = groupID.String()
	}
	ext, ok := originalExtension(req.OriginalContentType)
	if !ok {
		http.Error(w, "Unsupported original_content_type", http.StatusUnsupportedMediaType)
		return
	}
	// Finish issuing uploads within the cleanup grace beyond the signed URL lifetime.
	ctx, cancel := context.WithTimeout(r.Context(), 45*time.Second)
	defer cancel()
	r = r.WithContext(ctx)
	owned, err := h.Groups.UserCanAccessGroup(r.Context(), userID, req.GroupID)
	if err != nil {
		http.Error(w, "Failed to verify group", http.StatusInternalServerError)
		return
	}
	if !owned {
		http.Error(w, "Group not found", http.StatusNotFound)
		return
	}
	photoID := uuid.NewString()
	if strings.TrimSpace(req.PhotoID) != "" {
		parsedPhotoID, err := uuid.Parse(strings.TrimSpace(req.PhotoID))
		if err != nil {
			http.Error(w, "Invalid photo_id", http.StatusBadRequest)
			return
		}
		photoID = parsedPhotoID.String()
	}
	peer, err := netip.ParseAddrPort(r.RemoteAddr)
	if err != nil {
		http.Error(w, "Could not determine client IP", http.StatusBadRequest)
		return
	}
	now := time.Now().UTC()
	day := now.Truncate(24 * time.Hour)
	session, err := h.Photos.GetOrCreateUploadSession(r.Context(), photoID, req.GroupID, userID, peer.Addr().WithZone("").Unmap().String(), day)
	if errors.Is(err, store.ErrDailyUploadQuota) {
		reset := day.Add(24 * time.Hour)
		w.Header().Set("Retry-After", strconv.FormatInt(max(1, int64((time.Until(reset)+time.Second-1)/time.Second)), 10))
		http.Error(w, "Daily upload limit reached: 100 photos per IP. Try again after 00:00 UTC.", http.StatusTooManyRequests)
		return
	}
	if errors.Is(err, store.ErrUploadSessionConflict) || errors.Is(err, store.ErrPhotoNotFound) {
		http.Error(w, "Upload ID cannot be reused", http.StatusConflict)
		return
	}
	if err != nil {
		http.Error(w, "Could not authorize photo upload", http.StatusInternalServerError)
		return
	}
	if session.Completed {
		photo, err := h.Photos.GetPhotoByID(r.Context(), photoID)
		if err != nil {
			http.Error(w, "Completed photo could not be found", http.StatusConflict)
			return
		}
		writeJSON(w, http.StatusOK, presignResponse{PhotoID: photoID, CompletedPhoto: photo})
		return
	}
	deadline, err := h.Groups.GroupDeadline(r.Context(), req.GroupID)
	if errors.Is(err, pgx.ErrNoRows) {
		http.NotFound(w, r)
		return
	}
	if err != nil {
		http.Error(w, "Could not verify group expiration", http.StatusInternalServerError)
		return
	}
	thumbPut, previewPut, originalPut, thumbURL, previewURL, originalKey, err := h.Storage.PresignImageUploads(r.Context(), req.GroupID, photoID, ext, req.OriginalContentType, req.OriginalSize, deadline)
	if err != nil || ctx.Err() != nil {
		http.Error(w, "Failed to create upload URLs", http.StatusInternalServerError)
		return
	}
	writeJSON(w, http.StatusOK, presignResponse{
		PhotoID: photoID, ThumbUploadURL: thumbPut, PreviewUploadURL: previewPut,
		OriginalUploadURL: originalPut, ThumbURL: thumbURL, PreviewURL: previewURL,
		OriginalKey: originalKey,
	})
}

func (h *UploadHandler) CompleteUpload(w http.ResponseWriter, r *http.Request) {
	userID, ok := middleware.UserIDFromContext(r.Context())
	if !ok {
		http.Error(w, "Unauthorized", http.StatusUnauthorized)
		return
	}
	var req completeRequest
	if err := decodeJSON(w, r, &req); err != nil {
		http.Error(w, "Invalid JSON payload", http.StatusBadRequest)
		return
	}
	groupID, groupErr := uuid.Parse(strings.TrimSpace(req.GroupID))
	photoID, photoErr := uuid.Parse(strings.TrimSpace(req.PhotoID))
	if groupErr != nil || photoErr != nil {
		http.Error(w, "Invalid group_id or photo_id", http.StatusBadRequest)
		return
	}
	owned, err := h.Groups.UserCanAccessGroup(r.Context(), userID, groupID.String())
	if err != nil {
		http.Error(w, "Failed to verify group", http.StatusInternalServerError)
		return
	}
	if !owned {
		http.Error(w, "Group not found", http.StatusNotFound)
		return
	}
	expectedThumb, expectedPreview := h.Storage.PublicImageURLs(groupID.String(), photoID.String())
	if req.ThumbURL != expectedThumb || req.PreviewURL != expectedPreview || !h.Storage.ValidOriginalKey(groupID.String(), photoID.String(), req.OriginalKey) {
		http.Error(w, "Upload metadata does not match photo_id and group_id", http.StatusBadRequest)
		return
	}
	session, err := h.Photos.GetUploadSession(r.Context(), photoID.String(), groupID.String(), userID)
	if err != nil {
		http.Error(w, "Upload session not found", http.StatusNotFound)
		return
	}
	if session.Completed {
		photo, err := h.Photos.GetPhotoByID(r.Context(), photoID.String())
		if err != nil {
			http.Error(w, "Completed photo could not be found", http.StatusNotFound)
			return
		}
		writeJSON(w, http.StatusAccepted, photo)
		return
	}
	photo, shouldEnqueue, err := h.Photos.CreatePhoto(r.Context(), store.Photo{ID: photoID.String(), GroupID: groupID.String(), ThumbURL: req.ThumbURL, PreviewURL: req.PreviewURL, OriginalKey: req.OriginalKey})
	if err != nil {
		http.Error(w, "Failed to save photo", http.StatusInternalServerError)
		return
	}
	if !shouldEnqueue {
		if err := h.Photos.MarkUploadSessionCompleted(r.Context(), photoID.String(), groupID.String(), userID); err != nil {
			http.Error(w, "Failed to finalize upload session", http.StatusInternalServerError)
			return
		}
		writeJSON(w, http.StatusAccepted, photo)
		return
	}
	job := services.ImageJob{GroupID: photo.GroupID, PhotoID: photo.ID, PreviewURL: photo.PreviewURL}
	select {
	case h.WorkerPool.JobQueue <- job:
		if err := h.Photos.MarkUploadSessionCompleted(r.Context(), photoID.String(), groupID.String(), userID); err != nil {
			http.Error(w, "Failed to finalize upload session", http.StatusInternalServerError)
			return
		}
		writeJSON(w, http.StatusAccepted, photo)
	default:
		if err := h.Photos.SetPhotoStatus(r.Context(), photo.ID, store.PhotoStatusFailed); err != nil {
			http.Error(w, "Server is busy and photo status could not be saved", http.StatusInternalServerError)
			return
		}
		http.Error(w, "Server is busy. Please try again later.", http.StatusServiceUnavailable)
	}
}

func (h *UploadHandler) ListFaceGroups(w http.ResponseWriter, r *http.Request) {
	groupID, ok := h.accessibleGroup(w, r)
	if !ok {
		return
	}
	overview, err := h.Photos.FaceGroupOverview(r.Context(), groupID)
	if err != nil {
		http.Error(w, "Failed to fetch face groups", http.StatusInternalServerError)
		return
	}
	overview.ReclusterStatus = h.WorkerPool.ReclusterStatus(groupID)
	writeJSON(w, http.StatusOK, overview)
}

func (h *UploadHandler) ReclusterFaceGroups(w http.ResponseWriter, r *http.Request) {
	groupID, ok := h.accessibleGroup(w, r)
	if !ok {
		return
	}
	if !h.WorkerPool.EnqueueRecluster(groupID) {
		http.Error(w, "Recluster queue is busy. Try again shortly.", http.StatusServiceUnavailable)
		return
	}
	writeJSON(w, http.StatusAccepted, map[string]string{"status": h.WorkerPool.ReclusterStatus(groupID)})
}

func (h *UploadHandler) MergeFaceGroups(w http.ResponseWriter, r *http.Request) {
	h.mutateFaceGroups(w, r, true)
}

func (h *UploadHandler) RemoveFaceGroups(w http.ResponseWriter, r *http.Request) {
	h.mutateFaceGroups(w, r, false)
}

func (h *UploadHandler) mutateFaceGroups(w http.ResponseWriter, r *http.Request, merge bool) {
	groupID, ok := h.accessibleGroup(w, r)
	if !ok {
		return
	}

	var req faceClusterSelectionRequest
	if err := decodeJSON(w, r, &req); err != nil {
		http.Error(w, "Invalid JSON payload", http.StatusBadRequest)
		return
	}
	minimum := 1
	if merge {
		minimum = 2
	}
	if len(req.ClusterIDs) < minimum {
		http.Error(w, "Invalid face cluster selection", http.StatusBadRequest)
		return
	}
	clusterIDs := make([]string, len(req.ClusterIDs))
	seen := make(map[string]struct{}, len(req.ClusterIDs))
	for index, rawID := range req.ClusterIDs {
		clusterID, err := uuid.Parse(rawID)
		if err != nil {
			http.Error(w, "Invalid face cluster ID", http.StatusBadRequest)
			return
		}
		clusterIDs[index] = clusterID.String()
		if _, exists := seen[clusterIDs[index]]; exists {
			http.Error(w, "Face cluster IDs must be unique", http.StatusBadRequest)
			return
		}
		seen[clusterIDs[index]] = struct{}{}
	}

	var err error
	if merge {
		err = h.Photos.MergeFaceClusters(r.Context(), groupID, clusterIDs)
	} else {
		err = h.Photos.RemoveFaceClusters(r.Context(), groupID, clusterIDs)
	}
	if err != nil {
		switch {
		case errors.Is(err, store.ErrFaceClusterSelectionInvalid):
			http.Error(w, "Invalid face cluster selection", http.StatusBadRequest)
		case errors.Is(err, store.ErrFaceClusterNotFound):
			http.Error(w, "One or more face groups could not be found", http.StatusNotFound)
		case errors.Is(err, store.ErrFaceClustersProcessing):
			http.Error(w, "Wait for photo processing to finish before editing face groups", http.StatusConflict)
		default:
			action := "remove"
			if merge {
				action = "merge"
			}
			http.Error(w, "Failed to "+action+" face groups", http.StatusInternalServerError)
		}
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (h *UploadHandler) ListFaceClusterPhotos(w http.ResponseWriter, r *http.Request) {
	groupID, ok := h.accessibleGroup(w, r)
	if !ok {
		return
	}
	clusterID, err := uuid.Parse(r.PathValue("clusterID"))
	if err != nil {
		http.Error(w, "Invalid face group ID", http.StatusBadRequest)
		return
	}
	photos, err := h.Photos.ListPhotosByFaceCluster(r.Context(), groupID, clusterID.String())
	if err != nil {
		http.Error(w, "Failed to fetch face group photos", http.StatusInternalServerError)
		return
	}
	writeJSON(w, http.StatusOK, photoResponses(photos))
}

func (h *UploadHandler) ListNoFacePhotos(w http.ResponseWriter, r *http.Request) {
	groupID, ok := h.accessibleGroup(w, r)
	if !ok {
		return
	}
	photos, err := h.Photos.ListNoFacePhotos(r.Context(), groupID)
	if err != nil {
		http.Error(w, "Failed to fetch photos without faces", http.StatusInternalServerError)
		return
	}
	writeJSON(w, http.StatusOK, photoResponses(photos))
}

func (h *UploadHandler) ListUnprocessedPhotos(w http.ResponseWriter, r *http.Request) {
	groupID, ok := h.accessibleGroup(w, r)
	if !ok {
		return
	}
	photos, err := h.Photos.ListUnprocessedPhotos(r.Context(), groupID)
	if err != nil {
		http.Error(w, "Failed to fetch unprocessed photos", http.StatusInternalServerError)
		return
	}
	writeJSON(w, http.StatusOK, photoResponses(photos))
}

func (h *UploadHandler) ListUnsurePhotos(w http.ResponseWriter, r *http.Request) {
	groupID, ok := h.accessibleGroup(w, r)
	if !ok {
		return
	}
	photos, err := h.Photos.ListUnsurePhotos(r.Context(), groupID)
	if err != nil {
		http.Error(w, "Failed to fetch unsure photos", http.StatusInternalServerError)
		return
	}
	writeJSON(w, http.StatusOK, photoResponses(photos))
}

func (h *UploadHandler) accessibleGroup(w http.ResponseWriter, r *http.Request) (string, bool) {
	userID, ok := middleware.UserIDFromContext(r.Context())
	if !ok {
		http.Error(w, "Unauthorized", http.StatusUnauthorized)
		return "", false
	}
	groupID, err := uuid.Parse(r.PathValue("id"))
	if err != nil {
		http.Error(w, "Invalid group ID", http.StatusBadRequest)
		return "", false
	}
	owned, err := h.Groups.UserCanAccessGroup(r.Context(), userID, groupID.String())
	if err != nil {
		http.Error(w, "Failed to verify group", http.StatusInternalServerError)
		return "", false
	}
	if !owned {
		http.NotFound(w, r)
		return "", false
	}
	return groupID.String(), true
}

func photoResponses(photos []store.Photo) []groupPhotoResponse {
	response := make([]groupPhotoResponse, 0, len(photos))
	for _, photo := range photos {
		response = append(response, groupPhotoResponse{
			ID: photo.ID, GroupID: photo.GroupID, ThumbURL: photo.ThumbURL,
			PreviewURL: photo.PreviewURL, Status: photo.Status, CreatedAt: photo.CreatedAt,
		})
	}
	return response
}

func (h *UploadHandler) ListGroupPhotos(w http.ResponseWriter, r *http.Request) {
	userID, ok := middleware.UserIDFromContext(r.Context())
	if !ok {
		http.Error(w, "Unauthorized", http.StatusUnauthorized)
		return
	}
	groupID, err := uuid.Parse(r.PathValue("id"))
	if err != nil {
		http.Error(w, "Invalid group ID", http.StatusBadRequest)
		return
	}
	owned, err := h.Groups.UserCanAccessGroup(r.Context(), userID, groupID.String())
	if err != nil {
		http.Error(w, "Failed to verify group", http.StatusInternalServerError)
		return
	}
	if !owned {
		http.NotFound(w, r)
		return
	}

	photos, err := h.Photos.ListPhotosByGroup(r.Context(), groupID.String())
	if err != nil {
		http.Error(w, "Failed to fetch group photos", http.StatusInternalServerError)
		return
	}

	response := make([]groupPhotoResponse, 0, len(photos))
	for _, photo := range photos {
		response = append(response, groupPhotoResponse{
			ID:         photo.ID,
			GroupID:    photo.GroupID,
			ThumbURL:   photo.ThumbURL,
			PreviewURL: photo.PreviewURL,
			Status:     photo.Status,
			CreatedAt:  photo.CreatedAt,
		})
	}
	writeJSON(w, http.StatusOK, response)
}

func (h *UploadHandler) DownloadOriginal(w http.ResponseWriter, r *http.Request) {
	userID, ok := middleware.UserIDFromContext(r.Context())
	if !ok {
		http.Error(w, "Unauthorized", http.StatusUnauthorized)
		return
	}
	photoID, err := uuid.Parse(r.PathValue("id"))
	if err != nil {
		http.Error(w, "Invalid photo ID", http.StatusBadRequest)
		return
	}
	photo, err := h.Photos.GetPhotoByIDForMember(r.Context(), photoID.String(), userID)
	if errors.Is(err, pgx.ErrNoRows) {
		http.NotFound(w, r)
		return
	}
	if err != nil {
		http.Error(w, "Failed to fetch photo", http.StatusInternalServerError)
		return
	}
	deadline, err := h.Groups.GroupDeadline(r.Context(), photo.GroupID)
	if errors.Is(err, pgx.ErrNoRows) {
		http.NotFound(w, r)
		return
	}
	if err != nil {
		http.Error(w, "Could not verify group expiration", http.StatusInternalServerError)
		return
	}
	url, err := h.Storage.PresignOriginalDownload(r.Context(), photo.OriginalKey, photo.ID, deadline)
	if err != nil {
		http.Error(w, "Failed to create download URL", http.StatusInternalServerError)
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"download_url": url})
}

func (h *UploadHandler) DownloadPhotoLinks(w http.ResponseWriter, r *http.Request) {
	userID, ok := middleware.UserIDFromContext(r.Context())
	if !ok {
		http.Error(w, "Unauthorized", http.StatusUnauthorized)
		return
	}
	groupID, err := uuid.Parse(r.PathValue("id"))
	if err != nil {
		http.Error(w, "Invalid group ID", http.StatusBadRequest)
		return
	}
	var req photoSelectionRequest
	if err := decodeJSON(w, r, &req); err != nil || len(req.PhotoIDs) < 1 || len(req.PhotoIDs) > 4 {
		http.Error(w, "Select one to four photos", http.StatusBadRequest)
		return
	}

	photoIDs := make([]string, 0, len(req.PhotoIDs))
	seen := make(map[string]struct{}, len(req.PhotoIDs))
	for _, rawID := range req.PhotoIDs {
		photoID, err := uuid.Parse(rawID)
		if err != nil {
			http.Error(w, "Invalid photo ID", http.StatusBadRequest)
			return
		}
		id := photoID.String()
		if _, exists := seen[id]; exists {
			http.Error(w, "Duplicate photo ID", http.StatusBadRequest)
			return
		}
		seen[id] = struct{}{}
		photoIDs = append(photoIDs, id)
	}

	allowed, err := h.Groups.UserCanAccessGroup(r.Context(), userID, groupID.String())
	if err != nil {
		http.Error(w, "Failed to verify group access", http.StatusInternalServerError)
		return
	}
	if !allowed {
		http.NotFound(w, r)
		return
	}
	photos, err := h.Photos.ListPhotosByIDsForGroup(r.Context(), groupID.String(), photoIDs)
	if err != nil {
		http.Error(w, "Failed to fetch selected photos", http.StatusInternalServerError)
		return
	}
	if len(photos) != len(photoIDs) {
		http.NotFound(w, r)
		return
	}
	for _, photo := range photos {
		if !h.Storage.ValidOriginalKey(groupID.String(), photo.ID, photo.OriginalKey) {
			http.Error(w, "A selected photo has invalid storage metadata", http.StatusInternalServerError)
			return
		}
	}

	deadline, err := h.Groups.GroupDeadline(r.Context(), groupID.String())
	if errors.Is(err, pgx.ErrNoRows) {
		http.NotFound(w, r)
		return
	}
	if err != nil {
		http.Error(w, "Could not verify group expiration", http.StatusInternalServerError)
		return
	}

	type downloadFile struct {
		PhotoID  string `json:"photo_id"`
		Filename string `json:"filename"`
		URL      string `json:"download_url"`
	}
	keys := make(map[string]string, len(photos))
	for _, photo := range photos {
		keys[photo.ID] = photo.OriginalKey
	}
	files := make([]downloadFile, 0, len(photos))
	for _, id := range photoIDs {
		key := keys[id]
		url, err := h.Storage.PresignOriginalDownload(r.Context(), key, id, deadline)
		if err != nil {
			http.Error(w, "Failed to create download URL", http.StatusInternalServerError)
			return
		}
		files = append(files, downloadFile{PhotoID: id, Filename: fmt.Sprintf("pickme-%s%s", id, path.Ext(key)), URL: url})
	}
	w.Header().Set("Cache-Control", "no-store")
	writeJSON(w, http.StatusOK, map[string][]downloadFile{"files": files})
}

func (h *UploadHandler) DeletePhoto(w http.ResponseWriter, r *http.Request) {
	userID, ok := middleware.UserIDFromContext(r.Context())
	if !ok {
		http.Error(w, "Unauthorized", http.StatusUnauthorized)
		return
	}
	photoID, err := uuid.Parse(r.PathValue("id"))
	if err != nil {
		http.Error(w, "Invalid photo ID", http.StatusBadRequest)
		return
	}
	h.requestPhotoDeletion(w, r, "", userID, []string{photoID.String()})
}

func (h *UploadHandler) DeletePhotos(w http.ResponseWriter, r *http.Request) {
	userID, ok := middleware.UserIDFromContext(r.Context())
	if !ok {
		http.Error(w, "Unauthorized", http.StatusUnauthorized)
		return
	}
	groupID, err := uuid.Parse(r.PathValue("id"))
	if err != nil {
		http.Error(w, "Invalid group ID", http.StatusBadRequest)
		return
	}
	var req photoSelectionRequest
	if err := decodeJSON(w, r, &req); err != nil || len(req.PhotoIDs) == 0 {
		http.Error(w, "Select at least one photo", http.StatusBadRequest)
		return
	}
	seen := make(map[string]bool, len(req.PhotoIDs))
	ids := make([]string, 0, len(req.PhotoIDs))
	for _, raw := range req.PhotoIDs {
		id, err := uuid.Parse(raw)
		if err != nil {
			http.Error(w, "Invalid photo ID", http.StatusBadRequest)
			return
		}
		if !seen[id.String()] {
			ids = append(ids, id.String())
			seen[id.String()] = true
		}
	}
	h.requestPhotoDeletion(w, r, groupID.String(), userID, ids)
}

func (h *UploadHandler) requestPhotoDeletion(w http.ResponseWriter, r *http.Request, groupID, userID string, ids []string) {
	err := h.Photos.RequestPhotoDeletion(r.Context(), groupID, userID, ids, h.Storage.ValidOriginalKey)
	switch {
	case errors.Is(err, pgx.ErrNoRows):
		http.NotFound(w, r)
	case errors.Is(err, store.ErrInvalidPhotoStorage):
		http.Error(w, "A selected photo has invalid storage metadata", http.StatusInternalServerError)
	case err != nil:
		http.Error(w, "Could not request photo deletion", http.StatusInternalServerError)
	default:
		w.WriteHeader(http.StatusAccepted)
	}
}

func originalExtension(contentType string) (string, bool) {
	switch contentType {
	case "image/jpeg":
		return "jpg", true
	case "image/png":
		return "png", true
	case "image/webp":
		return "webp", true
	default:
		return "", false
	}
}

func decodeJSON(w http.ResponseWriter, r *http.Request, dst any) error {
	r.Body = http.MaxBytesReader(w, r.Body, 1<<20)
	decoder := json.NewDecoder(r.Body)
	decoder.DisallowUnknownFields()
	return decoder.Decode(dst)
}

func writeJSON(w http.ResponseWriter, status int, value any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(value)
}
