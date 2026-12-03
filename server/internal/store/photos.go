package store

import (
	"context"
	"errors"
	"fmt"
	"math"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	pgvector "github.com/pgvector/pgvector-go"
)

var ErrPhotoNotFound = errors.New("photo not found")
var ErrFaceClusterSelectionInvalid = errors.New("invalid face cluster selection")
var ErrFaceClusterNotFound = errors.New("face cluster not found")
var ErrFaceClustersProcessing = errors.New("photos are still processing")

const (
	PhotoStatusPending     = "pending"
	PhotoStatusProcessing  = "processing"
	PhotoStatusProcessed   = "processed"
	PhotoStatusFailed      = "failed"
	PhotoStatusUnprocessed = "unprocessed"
)

type Photo struct {
	ID          string    `json:"id"`
	GroupID     string    `json:"group_id"`
	ThumbURL    string    `json:"thumb_url"`
	PreviewURL  string    `json:"preview_url"`
	OriginalKey string    `json:"original_key,omitempty"`
	Status      string    `json:"status"`
	CreatedAt   time.Time `json:"created_at"`
}

type PhotoUploadSession struct {
	PhotoID   string
	GroupID   string
	UserID    string
	Completed bool
}

type PhotoStore struct {
	Pool  *pgxpool.Pool
	Cache *MemoryCache
}

func (s *PhotoStore) GetOrCreateUploadSession(ctx context.Context, photoID, groupID, userID string) (*PhotoUploadSession, error) {
	_, err := s.Pool.Exec(ctx, `
		INSERT INTO photo_upload_sessions (photo_id, group_id, user_id)
		SELECT $1, $2, $3
		WHERE NOT EXISTS (SELECT 1 FROM photos WHERE id = $1)
		ON CONFLICT (photo_id) DO NOTHING
	`, photoID, groupID, userID)
	if err != nil {
		return nil, fmt.Errorf("create upload session: %w", err)
	}

	session := &PhotoUploadSession{}
	err = s.Pool.QueryRow(ctx, `
		SELECT photo_id, group_id, user_id, completed_at IS NOT NULL
		FROM photo_upload_sessions WHERE photo_id = $1
	`, photoID).Scan(&session.PhotoID, &session.GroupID, &session.UserID, &session.Completed)
	if err != nil {
		return nil, fmt.Errorf("get upload session: %w", err)
	}
	if session.GroupID != groupID || session.UserID != userID {
		return nil, errors.New("upload session belongs to another user or group")
	}
	return session, nil
}

func (s *PhotoStore) GetUploadSession(ctx context.Context, photoID, groupID, userID string) (*PhotoUploadSession, error) {
	session := &PhotoUploadSession{}
	err := s.Pool.QueryRow(ctx, `
		SELECT photo_id, group_id, user_id, completed_at IS NOT NULL
		FROM photo_upload_sessions WHERE photo_id = $1 AND group_id = $2 AND user_id = $3
	`, photoID, groupID, userID).Scan(&session.PhotoID, &session.GroupID, &session.UserID, &session.Completed)
	if err != nil {
		return nil, fmt.Errorf("get upload session: %w", err)
	}
	return session, nil
}

func (s *PhotoStore) MarkUploadSessionCompleted(ctx context.Context, photoID, groupID, userID string) error {
	result, err := s.Pool.Exec(ctx, `
		UPDATE photo_upload_sessions SET completed_at = COALESCE(completed_at, NOW())
		WHERE photo_id = $1 AND group_id = $2 AND user_id = $3
	`, photoID, groupID, userID)
	if err != nil {
		return fmt.Errorf("complete upload session: %w", err)
	}
	if result.RowsAffected() == 0 {
		return errors.New("upload session not found")
	}
	return nil
}

type FaceEmbedding struct {
	BBox      []int32
	Embedding []float32
}

type FaceGroup struct {
	ID         string    `json:"id"`
	Label      string    `json:"label"`
	PhotoCount int       `json:"photo_count"`
	PreviewURL string    `json:"preview_url"`
	BBox       []int32   `json:"bbox"`
	CreatedAt  time.Time `json:"created_at"`
}

type FaceGroupOverview struct {
	FaceGroups         []FaceGroup `json:"face_groups"`
	PhotoCount         int         `json:"photo_count"`
	NoFaceCount        int         `json:"no_face_count"`
	UnsureCount        int         `json:"unsure_count"`
	UnprocessedCount   int         `json:"unprocessed_count"`
	PendingPhotoIDs    []string    `json:"pending_photo_ids"`
	ProcessingPhotoIDs []string    `json:"processing_photo_ids"`
	FailedPhotoIDs     []string    `json:"failed_photo_ids"`
	ReclusterStatus    string      `json:"recluster_status"`
}

func (s *PhotoStore) CreatePhoto(ctx context.Context, photo Photo) (*Photo, bool, error) {
	const photoColumns = `id, group_id, thumb_url, preview_url, original_key, status, created_at`
	var saved Photo
	err := s.Pool.QueryRow(ctx, `
		INSERT INTO photos (id, group_id, thumb_url, preview_url, original_key, status)
		VALUES ($1, $2, $3, $4, $5, 'pending')
		ON CONFLICT (id) DO NOTHING
		RETURNING `+photoColumns,
		photo.ID, photo.GroupID, photo.ThumbURL, photo.PreviewURL, photo.OriginalKey,
	).Scan(&saved.ID, &saved.GroupID, &saved.ThumbURL, &saved.PreviewURL, &saved.OriginalKey, &saved.Status, &saved.CreatedAt)
	if err == nil {
		s.Cache.Clear()
		return &saved, true, nil
	}
	if !errors.Is(err, pgx.ErrNoRows) {
		return nil, false, fmt.Errorf("create photo: %w", err)
	}

	// A failed upload or processing attempt may be retried with the same photo ID.
	err = s.Pool.QueryRow(ctx, `
		UPDATE photos
		SET thumb_url = $3, preview_url = $4, original_key = $5, status = 'pending'
		WHERE id = $1 AND group_id = $2 AND status = 'failed'
		RETURNING `+photoColumns,
		photo.ID, photo.GroupID, photo.ThumbURL, photo.PreviewURL, photo.OriginalKey,
	).Scan(&saved.ID, &saved.GroupID, &saved.ThumbURL, &saved.PreviewURL, &saved.OriginalKey, &saved.Status, &saved.CreatedAt)
	if err == nil {
		s.Cache.Clear()
		return &saved, true, nil
	}
	if !errors.Is(err, pgx.ErrNoRows) {
		return nil, false, fmt.Errorf("retry photo: %w", err)
	}

	err = s.Pool.QueryRow(ctx, `SELECT `+photoColumns+` FROM photos WHERE id = $1`, photo.ID).
		Scan(&saved.ID, &saved.GroupID, &saved.ThumbURL, &saved.PreviewURL, &saved.OriginalKey, &saved.Status, &saved.CreatedAt)
	if err != nil {
		return nil, false, fmt.Errorf("get existing photo: %w", err)
	}
	if saved.GroupID != photo.GroupID {
		return nil, false, errors.New("photo ID belongs to another group")
	}
	return &saved, false, nil
}

func (s *PhotoStore) GetPhotoByID(ctx context.Context, id string) (*Photo, error) {
	cacheKey := "photos:by-id:" + id
	var cached Photo
	if s.Cache.Get(cacheKey, &cached) {
		return &cached, nil
	}
	photo, err := scanPhoto(s.Pool.QueryRow(ctx, `SELECT id, group_id, thumb_url, preview_url, original_key, status, created_at FROM photos WHERE id = $1`, id))
	if err != nil {
		return nil, err
	}
	s.Cache.Set(cacheKey, photo)
	return photo, nil
}

func (s *PhotoStore) GetPhotoByIDForUser(ctx context.Context, id, userID string) (*Photo, error) {
	return scanPhoto(s.Pool.QueryRow(ctx, `
		SELECT p.id, p.group_id, p.thumb_url, p.preview_url, p.original_key, p.status, p.created_at
		FROM photos p JOIN groups g ON g.id = p.group_id
		WHERE p.id = $1 AND g.owner_id = $2 AND g.deletion_requested_at IS NULL AND (g.expires_at IS NULL OR g.expires_at > now())
	`, id, userID))
}

func (s *PhotoStore) GetPhotoByIDForMember(ctx context.Context, id, userID string) (*Photo, error) {
	return scanPhoto(s.Pool.QueryRow(ctx, `
		SELECT p.id, p.group_id, p.thumb_url, p.preview_url, p.original_key, p.status, p.created_at
		FROM photos p JOIN groups g ON g.id = p.group_id
		WHERE p.id = $1 AND g.deletion_requested_at IS NULL AND (g.expires_at IS NULL OR g.expires_at > now()) AND (
			g.owner_id = $2 OR EXISTS (
				SELECT 1 FROM group_members gm WHERE gm.group_id = g.id AND gm.user_id = $2
			)
		)
	`, id, userID))
}

func (s *PhotoStore) ListPhotosByGroup(ctx context.Context, groupID string) ([]Photo, error) {
	return s.cachedListPhotos(ctx, "photos:group:"+groupID, `
		SELECT id, group_id, thumb_url, preview_url, original_key, status, created_at
		FROM photos
		WHERE group_id = $1
		ORDER BY created_at DESC, id DESC
	`, groupID)
}

func (s *PhotoStore) ListPhotosByIDsForGroup(ctx context.Context, groupID string, photoIDs []string) ([]Photo, error) {
	if len(photoIDs) == 0 {
		return []Photo{}, nil
	}
	args := make([]any, 0, len(photoIDs)+1)
	args = append(args, groupID)
	placeholders := make([]string, 0, len(photoIDs))
	for i, photoID := range photoIDs {
		args = append(args, photoID)
		placeholders = append(placeholders, fmt.Sprintf("$%d", i+2))
	}
	query := fmt.Sprintf(`
		SELECT id, group_id, thumb_url, preview_url, original_key, status, created_at
		FROM photos
		WHERE group_id = $1 AND id IN (%s)
	`, strings.Join(placeholders, ", "))
	return s.listPhotos(ctx, query, args...)
}

// ListPhotosByGroupFresh bypasses the read cache for destructive cleanup paths.
func (s *PhotoStore) ListPhotosByGroupFresh(ctx context.Context, groupID string) ([]Photo, error) {
	return s.listPhotos(ctx, `
		SELECT id, group_id, thumb_url, preview_url, original_key, status, created_at
		FROM photos
		WHERE group_id = $1
		ORDER BY created_at DESC, id DESC
	`, groupID)
}

func (s *PhotoStore) cachedListPhotos(ctx context.Context, cacheKey, query string, args ...any) ([]Photo, error) {
	var cached []Photo
	if s.Cache.Get(cacheKey, &cached) {
		return cached, nil
	}
	photos, err := s.listPhotos(ctx, query, args...)
	if err != nil {
		return nil, err
	}
	s.Cache.Set(cacheKey, photos)
	return photos, nil
}

func (s *PhotoStore) SetPhotoStatus(ctx context.Context, photoID, status string) error {
	result, err := s.Pool.Exec(ctx, `UPDATE photos SET status = $2 WHERE id = $1`, photoID, status)
	if err != nil {
		return fmt.Errorf("update photo status: %w", err)
	}
	if result.RowsAffected() == 0 {
		return ErrPhotoNotFound
	}
	s.Cache.Clear()
	return nil
}

func (s *PhotoStore) DeletePhotoForUser(ctx context.Context, photoID, userID string) (bool, error) {
	tx, err := s.Pool.Begin(ctx)
	if err != nil {
		return false, fmt.Errorf("begin photo deletion: %w", err)
	}
	defer tx.Rollback(ctx)

	var groupID string
	err = tx.QueryRow(ctx, `
		DELETE FROM photos p
		USING groups g
		WHERE p.id = $1 AND p.group_id = g.id AND g.owner_id = $2
		RETURNING p.group_id
	`, photoID, userID).Scan(&groupID)
	if errors.Is(err, pgx.ErrNoRows) {
		return false, nil
	}
	if err != nil {
		return false, fmt.Errorf("delete photo: %w", err)
	}
	if _, err := tx.Exec(ctx, `DELETE FROM photo_upload_sessions WHERE photo_id = $1`, photoID); err != nil {
		return false, fmt.Errorf("delete photo upload session: %w", err)
	}
	if _, err := tx.Exec(ctx, `
		DELETE FROM face_clusters fc
		WHERE fc.group_id = $1
			AND NOT EXISTS (SELECT 1 FROM face_embeddings fe WHERE fe.cluster_id = fc.id)
	`, groupID); err != nil {
		return false, fmt.Errorf("remove empty face clusters: %w", err)
	}
	if err := tx.Commit(ctx); err != nil {
		return false, fmt.Errorf("commit photo deletion: %w", err)
	}
	s.Cache.Clear()
	return true, nil
}

func (s *PhotoStore) MergeFaceClusters(ctx context.Context, groupID string, clusterIDs []string) error {
	if err := validateFaceClusterSelection(clusterIDs, 2); err != nil {
		return err
	}
	tx, err := s.Pool.Begin(ctx)
	if err != nil {
		return fmt.Errorf("begin face cluster merge: %w", err)
	}
	defer tx.Rollback(ctx)
	if err := lockFaceClusterMutation(ctx, tx, groupID); err != nil {
		return err
	}
	if err := validateFaceClustersInGroup(ctx, tx, groupID, clusterIDs); err != nil {
		return err
	}

	targetID := clusterIDs[0]
	if _, err := tx.Exec(ctx, `UPDATE face_clusters SET is_manual = TRUE WHERE group_id = $1 AND id::text = $2`, groupID, targetID); err != nil {
		return fmt.Errorf("mark merged face cluster as manual: %w", err)
	}
	if _, err := tx.Exec(ctx, `
		UPDATE face_embeddings
		SET cluster_id = $2
		WHERE group_id = $1 AND cluster_id::text = ANY($3::text[])
	`, groupID, targetID, clusterIDs[1:]); err != nil {
		return fmt.Errorf("move face detections into merged cluster: %w", err)
	}
	if _, err := tx.Exec(ctx, `
		DELETE FROM face_clusters
		WHERE group_id = $1 AND id::text = ANY($2::text[])
	`, groupID, clusterIDs[1:]); err != nil {
		return fmt.Errorf("remove merged source clusters: %w", err)
	}
	if err := tx.Commit(ctx); err != nil {
		return fmt.Errorf("commit face cluster merge: %w", err)
	}
	s.Cache.Clear()
	return nil
}

func (s *PhotoStore) RemoveFaceClusters(ctx context.Context, groupID string, clusterIDs []string) error {
	if err := validateFaceClusterSelection(clusterIDs, 1); err != nil {
		return err
	}
	tx, err := s.Pool.Begin(ctx)
	if err != nil {
		return fmt.Errorf("begin face cluster removal: %w", err)
	}
	defer tx.Rollback(ctx)
	if err := lockFaceClusterMutation(ctx, tx, groupID); err != nil {
		return err
	}
	if err := validateFaceClustersInGroup(ctx, tx, groupID, clusterIDs); err != nil {
		return err
	}
	if _, err := tx.Exec(ctx, `
		DELETE FROM face_embeddings
		WHERE group_id = $1 AND cluster_id::text = ANY($2::text[])
	`, groupID, clusterIDs); err != nil {
		return fmt.Errorf("remove face detections: %w", err)
	}
	if _, err := tx.Exec(ctx, `
		DELETE FROM face_clusters
		WHERE group_id = $1 AND id::text = ANY($2::text[])
	`, groupID, clusterIDs); err != nil {
		return fmt.Errorf("remove face clusters: %w", err)
	}
	if err := tx.Commit(ctx); err != nil {
		return fmt.Errorf("commit face cluster removal: %w", err)
	}
	s.Cache.Clear()
	return nil
}

func validateFaceClusterSelection(clusterIDs []string, minimum int) error {
	if len(clusterIDs) < minimum {
		return ErrFaceClusterSelectionInvalid
	}
	seen := make(map[string]struct{}, len(clusterIDs))
	for _, clusterID := range clusterIDs {
		if clusterID == "" {
			return ErrFaceClusterSelectionInvalid
		}
		if _, exists := seen[clusterID]; exists {
			return ErrFaceClusterSelectionInvalid
		}
		seen[clusterID] = struct{}{}
	}
	return nil
}

func lockFaceClusterMutation(ctx context.Context, tx pgx.Tx, groupID string) error {
	if _, err := tx.Exec(ctx, `SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`, groupID); err != nil {
		return fmt.Errorf("lock group face clusters: %w", err)
	}
	var active bool
	if err := tx.QueryRow(ctx, `
		SELECT EXISTS (
			SELECT 1 FROM photos WHERE group_id = $1 AND status IN ($2, $3)
		)
	`, groupID, PhotoStatusPending, PhotoStatusProcessing).Scan(&active); err != nil {
		return fmt.Errorf("check group photo processing: %w", err)
	}
	if active {
		return ErrFaceClustersProcessing
	}
	return nil
}

func validateFaceClustersInGroup(ctx context.Context, tx pgx.Tx, groupID string, clusterIDs []string) error {
	rows, err := tx.Query(ctx, `
		SELECT id::text FROM face_clusters
		WHERE group_id = $1 AND id::text = ANY($2::text[])
		FOR UPDATE
	`, groupID, clusterIDs)
	if err != nil {
		return fmt.Errorf("validate selected face clusters: %w", err)
	}
	defer rows.Close()
	count := 0
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			return fmt.Errorf("scan selected face cluster: %w", err)
		}
		count++
	}
	if err := rows.Err(); err != nil {
		return fmt.Errorf("iterate selected face clusters: %w", err)
	}
	rows.Close()
	if count != len(clusterIDs) {
		return ErrFaceClusterNotFound
	}
	return nil
}

func (s *PhotoStore) FaceGroupOverview(ctx context.Context, groupID string) (*FaceGroupOverview, error) {
	cacheKey := "photos:overview:" + groupID
	var cached FaceGroupOverview
	if s.Cache.Get(cacheKey, &cached) {
		return &cached, nil
	}
	overview := &FaceGroupOverview{
		FaceGroups:         make([]FaceGroup, 0),
		PendingPhotoIDs:    make([]string, 0),
		ProcessingPhotoIDs: make([]string, 0),
		FailedPhotoIDs:     make([]string, 0),
	}
	rows, err := s.Pool.Query(ctx, `
		SELECT fc.id, fc.created_at, COUNT(DISTINCT fe.photo_id), representative.preview_url, representative.bbox
		FROM face_clusters fc
		JOIN face_embeddings fe ON fe.cluster_id = fc.id
		JOIN LATERAL (
			SELECT p.preview_url, fe2.bbox
			FROM face_embeddings fe2
			JOIN photos p ON p.id = fe2.photo_id
			WHERE fe2.cluster_id = fc.id
			ORDER BY p.created_at, p.id, fe2.id
			LIMIT 1
		) representative ON TRUE
		WHERE fc.group_id = $1
		GROUP BY fc.id, fc.created_at, representative.preview_url, representative.bbox
		HAVING COUNT(DISTINCT fe.photo_id) > 1
		ORDER BY fc.created_at, fc.id
	`, groupID)
	if err != nil {
		return nil, fmt.Errorf("list face groups: %w", err)
	}
	for rows.Next() {
		var faceGroup FaceGroup
		if err := rows.Scan(&faceGroup.ID, &faceGroup.CreatedAt, &faceGroup.PhotoCount, &faceGroup.PreviewURL, &faceGroup.BBox); err != nil {
			rows.Close()
			return nil, fmt.Errorf("scan face group: %w", err)
		}
		faceGroup.Label = fmt.Sprintf("Face %d", len(overview.FaceGroups)+1)
		overview.FaceGroups = append(overview.FaceGroups, faceGroup)
	}
	if err := rows.Err(); err != nil {
		rows.Close()
		return nil, fmt.Errorf("iterate face groups: %w", err)
	}
	rows.Close()

	err = s.Pool.QueryRow(ctx, `
		SELECT
			COUNT(*) FILTER (WHERE p.status = $2 AND NOT EXISTS (
				SELECT 1 FROM face_embeddings fe WHERE fe.photo_id = p.id
			)),
			COUNT(*) FILTER (WHERE p.status = $3),
			COUNT(DISTINCT p.id) FILTER (WHERE EXISTS (
				SELECT 1 FROM face_embeddings fe
				JOIN face_clusters fc ON fc.id = fe.cluster_id
				WHERE fe.photo_id = p.id
					AND (SELECT COUNT(DISTINCT member.photo_id)
						FROM face_embeddings member
						WHERE member.cluster_id = fc.id) = 1
			))
		FROM photos p
		WHERE p.group_id = $1
	`, groupID, PhotoStatusProcessed, PhotoStatusUnprocessed).Scan(&overview.NoFaceCount, &overview.UnprocessedCount, &overview.UnsureCount)
	if err != nil {
		return nil, fmt.Errorf("count unclassified photos: %w", err)
	}
	if err := s.Pool.QueryRow(ctx, `SELECT COUNT(*) FROM photos WHERE group_id = $1`, groupID).Scan(&overview.PhotoCount); err != nil {
		return nil, fmt.Errorf("count group photos: %w", err)
	}

	statusRows, err := s.Pool.Query(ctx, `
		SELECT id, status FROM photos
		WHERE group_id = $1 AND status IN ($2, $3, $4)
	`, groupID, PhotoStatusPending, PhotoStatusProcessing, PhotoStatusFailed)
	if err != nil {
		return nil, fmt.Errorf("list photo processing states: %w", err)
	}
	defer statusRows.Close()
	for statusRows.Next() {
		var id, status string
		if err := statusRows.Scan(&id, &status); err != nil {
			return nil, fmt.Errorf("scan photo processing state: %w", err)
		}
		switch status {
		case PhotoStatusPending:
			overview.PendingPhotoIDs = append(overview.PendingPhotoIDs, id)
		case PhotoStatusProcessing:
			overview.ProcessingPhotoIDs = append(overview.ProcessingPhotoIDs, id)
		case PhotoStatusFailed:
			overview.FailedPhotoIDs = append(overview.FailedPhotoIDs, id)
		}
	}
	if err := statusRows.Err(); err != nil {
		return nil, fmt.Errorf("iterate photo processing states: %w", err)
	}
	s.Cache.Set(cacheKey, overview)
	return overview, nil
}

func (s *PhotoStore) ListPhotosByFaceCluster(ctx context.Context, groupID, clusterID string) ([]Photo, error) {
	return s.cachedListPhotos(ctx, "photos:face-cluster:"+groupID+":"+clusterID, `
		SELECT DISTINCT p.id, p.group_id, p.thumb_url, p.preview_url, p.original_key, p.status, p.created_at
		FROM photos p
		JOIN face_embeddings fe ON fe.photo_id = p.id
		JOIN face_clusters fc ON fc.id = fe.cluster_id
		WHERE p.group_id = $1 AND fc.group_id = $1 AND fc.id = $2
		ORDER BY p.created_at DESC, p.id DESC
	`, groupID, clusterID)
}

func (s *PhotoStore) ListNoFacePhotos(ctx context.Context, groupID string) ([]Photo, error) {
	return s.cachedListPhotos(ctx, "photos:no-face:"+groupID, `
		SELECT p.id, p.group_id, p.thumb_url, p.preview_url, p.original_key, p.status, p.created_at
		FROM photos p
		WHERE p.group_id = $1 AND p.status = $2
			AND NOT EXISTS (SELECT 1 FROM face_embeddings fe WHERE fe.photo_id = p.id)
		ORDER BY p.created_at DESC, p.id DESC
	`, groupID, PhotoStatusProcessed)
}

func (s *PhotoStore) ListUnprocessedPhotos(ctx context.Context, groupID string) ([]Photo, error) {
	return s.cachedListPhotos(ctx, "photos:unprocessed:"+groupID, `
		SELECT id, group_id, thumb_url, preview_url, original_key, status, created_at
		FROM photos WHERE group_id = $1 AND status = $2
		ORDER BY created_at DESC, id DESC
	`, groupID, PhotoStatusUnprocessed)
}

func (s *PhotoStore) ListUnsurePhotos(ctx context.Context, groupID string) ([]Photo, error) {
	return s.cachedListPhotos(ctx, "photos:unsure:"+groupID, `
		SELECT DISTINCT p.id, p.group_id, p.thumb_url, p.preview_url, p.original_key, p.status, p.created_at
		FROM photos p
		JOIN face_embeddings fe ON fe.photo_id = p.id
		JOIN face_clusters fc ON fc.id = fe.cluster_id
		WHERE p.group_id = $1
			AND fc.group_id = $1
			AND NOT EXISTS (
				SELECT 1 FROM face_embeddings singleton
				WHERE singleton.cluster_id = fc.id
				GROUP BY singleton.cluster_id
				HAVING COUNT(DISTINCT singleton.photo_id) > 1
			)
		ORDER BY p.created_at DESC, p.id DESC
	`, groupID)
}

func (s *PhotoStore) ListPendingPhotos(ctx context.Context) ([]Photo, error) {
	return s.listPhotos(ctx, `
		SELECT id, group_id, thumb_url, preview_url, original_key, status, created_at
		FROM photos WHERE status = $1 ORDER BY created_at, id
	`, PhotoStatusPending)
}

func (s *PhotoStore) RecoverInterruptedPhotos(ctx context.Context) ([]Photo, error) {
	if _, err := s.Pool.Exec(ctx, `UPDATE photos SET status = $1 WHERE status = $2`, PhotoStatusPending, PhotoStatusProcessing); err != nil {
		return nil, fmt.Errorf("reset interrupted photo processing: %w", err)
	}
	s.Cache.Clear()
	return s.ListPendingPhotos(ctx)
}

func (s *PhotoStore) ListGroupsNeedingRecluster(ctx context.Context) ([]string, error) {
	rows, err := s.Pool.Query(ctx, `
		SELECT group_id::text FROM face_embeddings WHERE cluster_id IS NULL
		UNION
		SELECT group_id::text FROM photos WHERE status IN ($1, $2)
		ORDER BY 1
	`, PhotoStatusPending, PhotoStatusProcessing)
	if err != nil {
		return nil, fmt.Errorf("list groups with unclustered faces: %w", err)
	}
	defer rows.Close()
	groupIDs := make([]string, 0)
	for rows.Next() {
		var groupID string
		if err := rows.Scan(&groupID); err != nil {
			return nil, fmt.Errorf("scan group needing recluster: %w", err)
		}
		groupIDs = append(groupIDs, groupID)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate groups needing recluster: %w", err)
	}
	return groupIDs, nil
}

func (s *PhotoStore) GroupHasActivePhotos(ctx context.Context, groupID string) (bool, error) {
	var active bool
	err := s.Pool.QueryRow(ctx, `
		SELECT EXISTS (
			SELECT 1 FROM photos
			WHERE group_id = $1 AND status IN ($2, $3)
		)
	`, groupID, PhotoStatusPending, PhotoStatusProcessing).Scan(&active)
	return active, err
}

func (s *PhotoStore) listPhotos(ctx context.Context, query string, args ...any) ([]Photo, error) {
	rows, err := s.Pool.Query(ctx, query, args...)
	if err != nil {
		return nil, fmt.Errorf("list photos: %w", err)
	}
	defer rows.Close()

	photos := make([]Photo, 0)
	for rows.Next() {
		var photo Photo
		if err := rows.Scan(&photo.ID, &photo.GroupID, &photo.ThumbURL, &photo.PreviewURL, &photo.OriginalKey, &photo.Status, &photo.CreatedAt); err != nil {
			return nil, fmt.Errorf("scan photo: %w", err)
		}
		photos = append(photos, photo)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate photos: %w", err)
	}
	return photos, nil
}

func (s *PhotoStore) ReplaceFaceEmbeddings(ctx context.Context, photoID, groupID string, faces []FaceEmbedding, _ float64) error {
	tx, err := s.Pool.Begin(ctx)
	if err != nil {
		return fmt.Errorf("begin face embedding transaction: %w", err)
	}
	defer tx.Rollback(ctx)

	var photoExists bool
	if err := tx.QueryRow(ctx, `SELECT TRUE FROM photos WHERE id = $1 AND group_id = $2 FOR UPDATE`, photoID, groupID).Scan(&photoExists); err != nil {
		return fmt.Errorf("lock photo for face embeddings: %w", err)
	}
	if _, err := tx.Exec(ctx, `DELETE FROM face_embeddings WHERE photo_id = $1`, photoID); err != nil {
		return fmt.Errorf("replace face embeddings: delete existing rows: %w", err)
	}
	for _, face := range faces {
		if len(face.BBox) != 4 || len(face.Embedding) != 512 {
			return fmt.Errorf("invalid face embedding shape: bbox=%d embedding=%d", len(face.BBox), len(face.Embedding))
		}
		vector := pgvector.NewVector(face.Embedding)
		_, err = tx.Exec(ctx, `
			INSERT INTO face_embeddings (photo_id, group_id, bbox, embedding, cluster_id)
			VALUES ($1, $2, $3, $4, NULL)
		`, photoID, groupID, face.BBox, vector)
		if err != nil {
			return fmt.Errorf("insert face embedding: %w", err)
		}
	}
	if _, err := tx.Exec(ctx, `UPDATE photos SET status = $2 WHERE id = $1`, photoID, PhotoStatusProcessed); err != nil {
		return fmt.Errorf("mark photo processed: %w", err)
	}
	if err := tx.Commit(ctx); err != nil {
		return fmt.Errorf("commit face embeddings: %w", err)
	}
	s.Cache.Clear()
	return nil
}

type storedFace struct {
	id        string
	photoID   string
	clusterID string
	manual    bool
	bbox      []int32
	embedding []float32
}

type rebuiltCluster struct {
	id          string
	manual      bool
	faceIndexes []int
	photoIDs    map[string]struct{}
}

// ReclusterGroup makes clustering deterministic for the full set of stored
// embeddings and publishes the replacement clusters atomically.
func (s *PhotoStore) ReclusterGroup(ctx context.Context, groupID string, threshold float64) error {
	tx, err := s.Pool.Begin(ctx)
	if err != nil {
		return fmt.Errorf("begin recluster transaction: %w", err)
	}
	defer tx.Rollback(ctx)
	if _, err := tx.Exec(ctx, `SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`, groupID); err != nil {
		return fmt.Errorf("lock group for reclustering: %w", err)
	}
	var active bool
	if err := tx.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM photos WHERE group_id = $1 AND status IN ($2, $3))`, groupID, PhotoStatusPending, PhotoStatusProcessing).Scan(&active); err != nil {
		return fmt.Errorf("check group processing state: %w", err)
	}
	if active {
		return errors.New("photos are still processing")
	}
	rows, err := tx.Query(ctx, `
		SELECT fe.id::text, fe.photo_id::text, COALESCE(fe.cluster_id::text, ''),
			COALESCE(fc.is_manual, FALSE), fe.bbox, fe.embedding
		FROM face_embeddings fe
		LEFT JOIN face_clusters fc ON fc.id = fe.cluster_id
		WHERE fe.group_id = $1
		ORDER BY fe.photo_id, fe.bbox[1], fe.bbox[2], fe.bbox[3], fe.bbox[4], fe.id
	`, groupID)
	if err != nil {
		return fmt.Errorf("load face embeddings: %w", err)
	}
	faces := make([]storedFace, 0)
	for rows.Next() {
		var face storedFace
		var vector pgvector.Vector
		if err := rows.Scan(&face.id, &face.photoID, &face.clusterID, &face.manual, &face.bbox, &vector); err != nil {
			rows.Close()
			return fmt.Errorf("scan face embedding: %w", err)
		}
		face.embedding = vector.Slice()
		faces = append(faces, face)
	}
	if err := rows.Err(); err != nil {
		rows.Close()
		return fmt.Errorf("iterate face embeddings: %w", err)
	}
	rows.Close()

	clusters := deterministicFaceClusters(faces, threshold)
	if _, err := tx.Exec(ctx, `
		UPDATE face_embeddings fe SET cluster_id = NULL
		FROM face_clusters fc
		WHERE fe.group_id = $1 AND fc.id = fe.cluster_id AND NOT fc.is_manual
	`, groupID); err != nil {
		return fmt.Errorf("detach old face clusters: %w", err)
	}
	if _, err := tx.Exec(ctx, `DELETE FROM face_clusters WHERE group_id = $1 AND NOT is_manual`, groupID); err != nil {
		return fmt.Errorf("remove old face clusters: %w", err)
	}
	for _, cluster := range clusters {
		clusterID := cluster.id
		if clusterID == "" {
			if err := tx.QueryRow(ctx, `
				INSERT INTO face_clusters (group_id, is_manual) VALUES ($1, FALSE) RETURNING id::text
			`, groupID).Scan(&clusterID); err != nil {
				return fmt.Errorf("create rebuilt face cluster: %w", err)
			}
		}
		for _, faceIndex := range cluster.faceIndexes {
			if _, err := tx.Exec(ctx, `UPDATE face_embeddings SET cluster_id = $2 WHERE id = $1`, faces[faceIndex].id, clusterID); err != nil {
				return fmt.Errorf("assign face to rebuilt cluster: %w", err)
			}
		}
	}
	if err := tx.Commit(ctx); err != nil {
		return fmt.Errorf("commit recluster: %w", err)
	}
	s.Cache.Clear()
	return nil
}

func deterministicFaceClusters(faces []storedFace, threshold float64) []rebuiltCluster {
	clusters := make([]rebuiltCluster, 0, len(faces))
	manualClusterIndexes := make(map[string]int)
	for faceIndex, face := range faces {
		if !face.manual || face.clusterID == "" {
			continue
		}
		clusterIndex, exists := manualClusterIndexes[face.clusterID]
		if !exists {
			clusterIndex = len(clusters)
			manualClusterIndexes[face.clusterID] = clusterIndex
			clusters = append(clusters, rebuiltCluster{
				id: face.clusterID, manual: true, photoIDs: make(map[string]struct{}),
			})
		}
		clusters[clusterIndex].faceIndexes = append(clusters[clusterIndex].faceIndexes, faceIndex)
		clusters[clusterIndex].photoIDs[face.photoID] = struct{}{}
	}
	for faceIndex, face := range faces {
		if face.manual && face.clusterID != "" {
			continue
		}
		bestCluster := -1
		bestScore := -1.0
		for clusterIndex, cluster := range clusters {
			if _, alreadyInPhoto := cluster.photoIDs[face.photoID]; alreadyInPhoto {
				continue
			}
			minimumSimilarity := 1.0
			for _, memberIndex := range cluster.faceIndexes {
				similarity := cosineSimilarity(face.embedding, faces[memberIndex].embedding)
				if similarity < minimumSimilarity {
					minimumSimilarity = similarity
				}
			}
			if minimumSimilarity >= threshold && minimumSimilarity > bestScore {
				bestCluster = clusterIndex
				bestScore = minimumSimilarity
			}
		}
		if bestCluster < 0 {
			clusters = append(clusters, rebuiltCluster{faceIndexes: []int{faceIndex}, photoIDs: map[string]struct{}{face.photoID: {}}})
			continue
		}
		clusters[bestCluster].faceIndexes = append(clusters[bestCluster].faceIndexes, faceIndex)
		clusters[bestCluster].photoIDs[face.photoID] = struct{}{}
	}
	return clusters
}

func cosineSimilarity(left, right []float32) float64 {
	if len(left) != len(right) || len(left) == 0 {
		return -1
	}
	var dot, leftNorm, rightNorm float64
	for index := range left {
		dot += float64(left[index] * right[index])
		leftNorm += float64(left[index] * left[index])
		rightNorm += float64(right[index] * right[index])
	}
	if leftNorm == 0 || rightNorm == 0 || math.IsNaN(dot) {
		return -1
	}
	return dot / math.Sqrt(leftNorm*rightNorm)
}

type rowScanner interface{ Scan(dest ...any) error }

func scanPhoto(row rowScanner) (*Photo, error) {
	var photo Photo
	err := row.Scan(&photo.ID, &photo.GroupID, &photo.ThumbURL, &photo.PreviewURL, &photo.OriginalKey, &photo.Status, &photo.CreatedAt)
	if err != nil {
		return nil, fmt.Errorf("fetch photo: %w", err)
	}
	return &photo, nil
}
