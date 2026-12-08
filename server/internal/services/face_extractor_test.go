package services

import (
	"context"
	"errors"
	"sync/atomic"
	"time"

	"github.com/feastyr69/pickme/server/internal/store"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestFaceExtractorAuthentication(t *testing.T) {
	if _, err := NewFaceExtractorClient("", " "); err == nil {
		t.Fatal("blank key was accepted")
	}

	const key = "test-extractor-key"
	mux := http.NewServeMux()
	mux.HandleFunc("/extract", func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer "+key {
			t.Error("request did not include the expected bearer token")
		}
		w.Write([]byte(`{"faces":[]}`))
	})
	mux.HandleFunc("/redirect/extract", func(w http.ResponseWriter, r *http.Request) {
		http.Redirect(w, r, "/extract", http.StatusTemporaryRedirect)
	})
	server := httptest.NewServer(mux)
	defer server.Close()

	client, err := NewFaceExtractorClient(server.URL, key)
	if err != nil {
		t.Fatal(err)
	}
	if faces, err := client.Extract(context.Background(), "https://example.com/image"); err != nil || len(faces) != 0 {
		t.Fatalf("expected empty extraction result, got %v, %v", faces, err)
	}

	client, err = NewFaceExtractorClient(server.URL+"/redirect", key)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := client.Extract(context.Background(), "https://example.com/image"); err == nil || !strings.Contains(err.Error(), "307") {
		t.Fatalf("expected redirect to be rejected, got %v", err)
	}
}

func TestFaceExtractorRetry(t *testing.T) {
	for _, test := range []struct {
		name     string
		status   int
		recover  bool
		attempts int32
	}{
		{"recovery", http.StatusServiceUnavailable, true, 2},
		{"exhaustion", http.StatusBadGateway, false, 3},
		{"permanent failure", http.StatusUnauthorized, false, 1},
	} {
		t.Run(test.name, func(t *testing.T) {
			var calls atomic.Int32
			server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				if calls.Add(1) > 1 && test.recover {
					w.Write([]byte(`{"faces":[]}`))
					return
				}
				w.WriteHeader(test.status)
			}))
			defer server.Close()

			client, err := NewFaceExtractorClient(server.URL, "test-key")
			if err != nil {
				t.Fatal(err)
			}
			photos := &retryTestPhotoWriter{}
			processor := PhotoProcessor{Extractor: retryTestExtractor{client}, Photos: photos, Threshold: 0.5}
			err = processor.Process(context.Background(), ImageJob{PreviewURL: "https://example.com/image"})
			if got := calls.Load(); got != test.attempts {
				t.Fatalf("got %d attempts, want %d", got, test.attempts)
			}
			if test.recover {
				if err != nil || photos.saves != 1 || photos.status != store.PhotoStatusProcessed {
					t.Fatalf("recovery: error %v, saves %d, status %s", err, photos.saves, photos.status)
				}
			} else if err == nil || photos.saves != 0 || photos.status != store.PhotoStatusFailed {
				t.Fatalf("failure: error %v, saves %d, status %s", err, photos.saves, photos.status)
			}
		})
	}
}

func TestFaceExtractorCancellationStopsRetries(t *testing.T) {
	var calls atomic.Int32
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls.Add(1)
		w.WriteHeader(http.StatusServiceUnavailable)
	}))
	defer server.Close()

	client, err := NewFaceExtractorClient(server.URL, "test-key")
	if err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithTimeout(context.Background(), time.Second)
	defer cancel()
	_, err = client.extractWithRetry(ctx, "https://example.com/image", time.Hour)
	if !errors.Is(err, context.DeadlineExceeded) || calls.Load() != 1 {
		t.Fatalf("got error %v after %d attempts", err, calls.Load())
	}
}

type retryTestExtractor struct {
	client *FaceExtractorClient
}

func (e retryTestExtractor) Extract(ctx context.Context, url string) ([]DetectedFace, error) {
	return e.client.extractWithRetry(ctx, url, time.Millisecond)
}

type retryTestPhotoWriter struct {
	FaceEmbeddingWriter
	status string
	saves  int
}

func (w *retryTestPhotoWriter) SetPhotoStatus(_ context.Context, _, status string) error {
	w.status = status
	return nil
}

func (w *retryTestPhotoWriter) ReplaceFaceEmbeddings(context.Context, string, string, []store.FaceEmbedding, float64) error {
	w.saves++
	w.status = store.PhotoStatusProcessed
	return nil
}
