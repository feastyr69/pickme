package store

import (
	"errors"
	"testing"
)

func TestValidateFaceClusterSelection(t *testing.T) {
	tests := []struct {
		name      string
		ids       []string
		minimum   int
		wantError bool
	}{
		{name: "merge requires at least two", ids: []string{"one"}, minimum: 2, wantError: true},
		{name: "remove accepts one", ids: []string{"one"}, minimum: 1},
		{name: "duplicates are rejected", ids: []string{"one", "one"}, minimum: 2, wantError: true},
		{name: "blank ids are rejected", ids: []string{"one", ""}, minimum: 2, wantError: true},
		{name: "merge accepts distinct ids", ids: []string{"one", "two"}, minimum: 2},
	}

	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			err := validateFaceClusterSelection(test.ids, test.minimum)
			if test.wantError && !errors.Is(err, ErrFaceClusterSelectionInvalid) {
				t.Fatalf("expected selection error, got %v", err)
			}
			if !test.wantError && err != nil {
				t.Fatalf("unexpected error: %v", err)
			}
		})
	}
}

func TestDeterministicFaceClustersPreservesManualMerges(t *testing.T) {
	faces := []storedFace{
		{id: "manual-1", photoID: "photo-1", clusterID: "merged", manual: true, embedding: []float32{1, 0}},
		{id: "manual-2", photoID: "photo-2", clusterID: "merged", manual: true, embedding: []float32{1, 0}},
		{id: "new-match", photoID: "photo-3", embedding: []float32{0.99, 0.1}},
		{id: "unrelated", photoID: "photo-4", embedding: []float32{-1, 0}},
	}

	clusters := deterministicFaceClusters(faces, 0.8)
	if len(clusters) != 2 {
		t.Fatalf("expected a preserved manual cluster and one automatic cluster, got %d", len(clusters))
	}
	if clusters[0].id != "merged" || !clusters[0].manual {
		t.Fatalf("expected first cluster to preserve the manual merge, got %#v", clusters[0])
	}
	if len(clusters[0].faceIndexes) != 3 {
		t.Fatalf("expected matching new detection to join manual cluster, got %d members", len(clusters[0].faceIndexes))
	}
	if clusters[1].id != "" || clusters[1].manual || len(clusters[1].faceIndexes) != 1 {
		t.Fatalf("expected unrelated detection to form an automatic cluster, got %#v", clusters[1])
	}
}

func TestDeterministicFaceClustersKeepsManualClustersSeparate(t *testing.T) {
	faces := []storedFace{
		{id: "first", photoID: "photo-1", clusterID: "first-cluster", manual: true, embedding: []float32{1, 0}},
		{id: "second", photoID: "photo-2", clusterID: "second-cluster", manual: true, embedding: []float32{1, 0}},
	}

	clusters := deterministicFaceClusters(faces, 0.8)
	if len(clusters) != 2 {
		t.Fatalf("expected manual clusters to remain separate, got %d", len(clusters))
	}
	if clusters[0].id != "first-cluster" || clusters[1].id != "second-cluster" {
		t.Fatalf("manual cluster IDs changed: %#v", clusters)
	}
}
