package store

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"unicode"
	"unicode/utf8"

	"github.com/jackc/pgx/v5"
)

var ErrFaceNameInvalid = errors.New("invalid face name")

// MaxFaceNameLength matches the face_embeddings_person_name_length constraint
// (char_length counts characters, as utf8.RuneCountInString does).
const MaxFaceNameLength = 80

// faceClusterNameSQL derives a face cluster's display name from its member
// detections: the most common non-null person_name, ties broken
// alphabetically. Embed it only where the outer face_clusters alias is fc.
const faceClusterNameSQL = `(
	SELECT named.person_name
	FROM face_embeddings named
	WHERE named.cluster_id = fc.id AND named.person_name IS NOT NULL
	GROUP BY named.person_name
	ORDER BY COUNT(*) DESC, named.person_name
	LIMIT 1
)`

type FaceGroupName struct {
	ID   string  `json:"id"`
	Name *string `json:"name"`
}

// NormalizeFaceName trims surrounding whitespace and rejects names that are
// empty, too long, not valid UTF-8, or contain control characters.
func NormalizeFaceName(raw string) (string, error) {
	name := strings.TrimSpace(raw)
	if name == "" || !utf8.ValidString(name) || utf8.RuneCountInString(name) > MaxFaceNameLength {
		return "", ErrFaceNameInvalid
	}
	for _, r := range name {
		if unicode.IsControl(r) {
			return "", ErrFaceNameInvalid
		}
	}
	return name, nil
}

// lockGroupFaceClusters takes the same per-group advisory lock as
// ReclusterGroup and lockFaceClusterMutation, without the processing check:
// names live on face rows, which reclustering preserves.
func lockGroupFaceClusters(ctx context.Context, tx pgx.Tx, groupID string) error {
	if _, err := tx.Exec(ctx, `SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`, groupID); err != nil {
		return fmt.Errorf("lock group face clusters: %w", err)
	}
	return nil
}

// SetFaceClusterName names every detection currently in the cluster, or clears
// their names when name is nil. Only person_name changes: cluster membership
// and is_manual are never modified, so clustering is unaffected.
func (s *PhotoStore) SetFaceClusterName(ctx context.Context, groupID, clusterID string, name *string) (*FaceGroupName, error) {
	if name != nil {
		normalized, err := NormalizeFaceName(*name)
		if err != nil {
			return nil, err
		}
		name = &normalized
	}
	tx, err := s.Pool.Begin(ctx)
	if err != nil {
		return nil, fmt.Errorf("begin face name update: %w", err)
	}
	defer tx.Rollback(ctx)
	if err := lockGroupFaceClusters(ctx, tx, groupID); err != nil {
		return nil, err
	}
	result, err := tx.Exec(ctx, `
		UPDATE face_embeddings fe
		SET person_name = $3
		FROM face_clusters fc
		WHERE fc.id = fe.cluster_id
			AND fc.group_id = $1
			AND fe.group_id = $1
			AND fc.id::text = $2
	`, groupID, clusterID, name)
	if err != nil {
		return nil, fmt.Errorf("update face name: %w", err)
	}
	if result.RowsAffected() == 0 {
		return nil, ErrFaceClusterNotFound
	}
	if err := tx.Commit(ctx); err != nil {
		return nil, fmt.Errorf("commit face name update: %w", err)
	}
	s.Cache.Clear()
	return &FaceGroupName{ID: clusterID, Name: name}, nil
}

// mergedFaceClusterName applies the merge naming precedence: the first
// selected cluster's name, otherwise the first named cluster in selection
// order. ok is false when no selected cluster is named.
func mergedFaceClusterName(clusterIDs []string, names map[string]string) (string, bool) {
	for _, clusterID := range clusterIDs {
		if name := names[clusterID]; name != "" {
			return name, true
		}
	}
	return "", false
}

// loadFaceClusterNames returns the derived display name of each selected
// cluster that has one. Call it after validateFaceClustersInGroup has locked
// the selection.
func loadFaceClusterNames(ctx context.Context, tx pgx.Tx, groupID string, clusterIDs []string) (map[string]string, error) {
	rows, err := tx.Query(ctx, `
		SELECT fc.id::text, `+faceClusterNameSQL+`
		FROM face_clusters fc
		WHERE fc.group_id = $1 AND fc.id::text = ANY($2::text[])
	`, groupID, clusterIDs)
	if err != nil {
		return nil, fmt.Errorf("load face cluster names: %w", err)
	}
	defer rows.Close()
	names := make(map[string]string, len(clusterIDs))
	for rows.Next() {
		var id string
		var name *string
		if err := rows.Scan(&id, &name); err != nil {
			return nil, fmt.Errorf("scan face cluster name: %w", err)
		}
		if name != nil {
			names[id] = *name
		}
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate face cluster names: %w", err)
	}
	return names, nil
}

// applyMergedFaceClusterName gives every detection in the merged target
// cluster the name chosen by mergedFaceClusterName. Call it after detections
// have moved into targetID. When no selected cluster was named, every merged
// detection is already unnamed and nothing changes.
func applyMergedFaceClusterName(ctx context.Context, tx pgx.Tx, groupID, targetID string, names map[string]string, clusterIDs []string) error {
	name, ok := mergedFaceClusterName(clusterIDs, names)
	if !ok {
		return nil
	}
	if _, err := tx.Exec(ctx, `
		UPDATE face_embeddings
		SET person_name = $3
		WHERE group_id = $1 AND cluster_id::text = $2
	`, groupID, targetID, name); err != nil {
		return fmt.Errorf("apply merged face name: %w", err)
	}
	return nil
}
