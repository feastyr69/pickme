package services

import (
	"context"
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
