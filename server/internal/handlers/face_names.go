package handlers

import (
	"errors"
	"net/http"

	"github.com/feastyr69/pickme/server/internal/store"
	"github.com/google/uuid"
)

type faceGroupNameRequest struct {
	Name *string `json:"name"`
}

// SetFaceGroupName assigns or replaces the person name of a face group.
func (h *UploadHandler) SetFaceGroupName(w http.ResponseWriter, r *http.Request) {
	groupID, clusterID, ok := h.accessibleFaceGroup(w, r)
	if !ok {
		return
	}
	var req faceGroupNameRequest
	if err := decodeJSON(w, r, &req); err != nil {
		http.Error(w, "Invalid JSON payload", http.StatusBadRequest)
		return
	}
	if req.Name == nil {
		http.Error(w, "name is required", http.StatusBadRequest)
		return
	}
	if _, err := store.NormalizeFaceName(*req.Name); err != nil {
		http.Error(w, "Enter a name between 1 and 80 characters", http.StatusBadRequest)
		return
	}
	h.writeFaceGroupName(w, r, groupID, clusterID, req.Name)
}

// ClearFaceGroupName removes a face group's person name without changing the
// group, its detections, or its photos.
func (h *UploadHandler) ClearFaceGroupName(w http.ResponseWriter, r *http.Request) {
	groupID, clusterID, ok := h.accessibleFaceGroup(w, r)
	if !ok {
		return
	}
	h.writeFaceGroupName(w, r, groupID, clusterID, nil)
}

func (h *UploadHandler) accessibleFaceGroup(w http.ResponseWriter, r *http.Request) (string, string, bool) {
	groupID, ok := h.accessibleGroup(w, r)
	if !ok {
		return "", "", false
	}
	clusterID, err := uuid.Parse(r.PathValue("clusterID"))
	if err != nil {
		http.Error(w, "Invalid face group ID", http.StatusBadRequest)
		return "", "", false
	}
	return groupID, clusterID.String(), true
}

func (h *UploadHandler) writeFaceGroupName(w http.ResponseWriter, r *http.Request, groupID, clusterID string, name *string) {
	updated, err := h.Photos.SetFaceClusterName(r.Context(), groupID, clusterID, name)
	switch {
	case errors.Is(err, store.ErrFaceNameInvalid):
		http.Error(w, "Enter a name between 1 and 80 characters", http.StatusBadRequest)
	case errors.Is(err, store.ErrFaceClusterNotFound):
		http.Error(w, "Face group not found", http.StatusNotFound)
	case err != nil:
		http.Error(w, "Failed to update face group name", http.StatusInternalServerError)
	default:
		writeJSON(w, http.StatusOK, updated)
	}
}
