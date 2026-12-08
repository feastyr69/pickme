package services

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"strings"
	"syscall"
	"time"
)

const maxExtractorResponseSize = 8 << 20

type DetectedFace struct {
	BBox      []int     `json:"bbox"`
	DetScore  float64   `json:"det_score"`
	Embedding []float32 `json:"embedding"`
}

type FaceExtractor interface {
	Extract(context.Context, string) ([]DetectedFace, error)
}

type FaceExtractorClient struct {
	endpoint string
	apiKey   string
	client   *http.Client
}

func NewFaceExtractorClient(baseURL, apiKey string) (*FaceExtractorClient, error) {
	apiKey = strings.TrimSpace(apiKey)
	if apiKey == "" {
		return nil, fmt.Errorf("FACE_EXTRACTOR_API_KEY must be set")
	}
	baseURL = strings.TrimRight(strings.TrimSpace(baseURL), "/")
	if baseURL == "" {
		baseURL = "http://localhost:8000"
	}
	parsed, err := url.Parse(baseURL)
	if err != nil || parsed.Host == "" || (parsed.Scheme != "http" && parsed.Scheme != "https") {
		return nil, fmt.Errorf("invalid face extractor URL %q", baseURL)
	}
	return &FaceExtractorClient{
		endpoint: baseURL + "/extract",
		apiKey:   apiKey,
		client: &http.Client{
			Timeout: 90 * time.Second,
			CheckRedirect: func(*http.Request, []*http.Request) error {
				return http.ErrUseLastResponse
			},
		},
	}, nil
}

func (c *FaceExtractorClient) Extract(ctx context.Context, imageURL string) ([]DetectedFace, error) {
	return c.extractWithRetry(ctx, imageURL, 500*time.Millisecond)
}

func (c *FaceExtractorClient) extractWithRetry(ctx context.Context, imageURL string, backoff time.Duration) ([]DetectedFace, error) {
	for attempt := 1; ; attempt++ {
		if err := ctx.Err(); err != nil {
			return nil, err
		}
		faces, retryable, err := c.extractOnce(ctx, imageURL)
		if !retryable || attempt == 3 {
			return faces, err
		}
		timer := time.NewTimer(backoff)
		select {
		case <-ctx.Done():
			timer.Stop()
			return nil, ctx.Err()
		case <-timer.C:
		}
		backoff *= 2
	}
}

func (c *FaceExtractorClient) extractOnce(ctx context.Context, imageURL string) ([]DetectedFace, bool, error) {
	body, err := json.Marshal(struct {
		ImageURL string `json:"image_url"`
	}{ImageURL: imageURL})
	if err != nil {
		return nil, false, fmt.Errorf("encode face extraction request: %w", err)
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, c.endpoint, bytes.NewReader(body))
	if err != nil {
		return nil, false, fmt.Errorf("create face extraction request: %w", err)
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Authorization", "Bearer "+c.apiKey)

	resp, err := c.client.Do(req)
	if err != nil {
		return nil, isTemporaryExtractorError(err), fmt.Errorf("call face extractor: %w", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode < http.StatusOK || resp.StatusCode >= http.StatusMultipleChoices {
		message, _ := io.ReadAll(io.LimitReader(resp.Body, 2048))
		return nil, isRetryableExtractorStatus(resp.StatusCode), fmt.Errorf("face extractor returned %s: %s", resp.Status, strings.TrimSpace(string(message)))
	}

	var result struct {
		Faces *[]DetectedFace `json:"faces"`
	}
	decoder := json.NewDecoder(io.LimitReader(resp.Body, maxExtractorResponseSize))
	if err := decoder.Decode(&result); err != nil {
		return nil, isTemporaryExtractorError(err), fmt.Errorf("decode face extractor response: %w", err)
	}
	if result.Faces == nil {
		return nil, false, fmt.Errorf("face extractor response is missing faces")
	}
	return *result.Faces, false, nil
}

func isTemporaryExtractorError(err error) bool {
	var networkErr net.Error
	return (errors.As(err, &networkErr) && networkErr.Timeout()) ||
		errors.Is(err, io.EOF) || errors.Is(err, syscall.ECONNRESET) ||
		errors.Is(err, syscall.ECONNREFUSED) || errors.Is(err, syscall.EPIPE)
}

func isRetryableExtractorStatus(status int) bool {
	switch status {
	case http.StatusRequestTimeout, http.StatusTooManyRequests, http.StatusInternalServerError,
		http.StatusBadGateway, http.StatusServiceUnavailable, http.StatusGatewayTimeout:
		return true
	default:
		return false
	}
}
