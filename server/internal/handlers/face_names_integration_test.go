package handlers

// Integration tests for face naming. They need a disposable PostgreSQL
// database with the pgvector extension available, for example:
//
//	PICKME_TEST_DATABASE_URL=postgres://postgres:<password>@localhost:55432/postgres?sslmode=disable go test ./...
//
// Each test creates and drops its own schema. Never point this at a shared or
// production database.

import (
	"context"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/feastyr69/pickme/server/internal/middleware"
	"github.com/feastyr69/pickme/server/internal/services"
	"github.com/feastyr69/pickme/server/internal/store"
	"github.com/golang-jwt/jwt/v5"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	pgvector "github.com/pgvector/pgvector-go"
	pgxvec "github.com/pgvector/pgvector-go/pgx"
)

const faceNamesMigration = "../../migrations/011_face_names.sql"
const faceNamesDownMigration = "../../migrations/011_face_names.down.sql"

type faceNameFixture struct {
	t        *testing.T
	ctx      context.Context
	pool     *pgxpool.Pool
	photos   *store.PhotoStore
	server   *httptest.Server
	key      *ecdsa.PrivateKey
	owner    string
	member   string
	outsider string
	group    string
	other    string
	// photoIDs[person] lists the photos containing that person in group.
	photoIDs  [][]string
	otherFace string
}

func newFaceNameFixture(t *testing.T) *faceNameFixture {
	t.Helper()
	databaseURL := os.Getenv("PICKME_TEST_DATABASE_URL")
	if databaseURL == "" {
		t.Skip("set PICKME_TEST_DATABASE_URL to run face naming integration tests")
	}
	ctx := context.Background()
	schema := "face_names_test_" + strings.ReplaceAll(uuid.NewString(), "-", "")

	admin, err := pgx.Connect(ctx, databaseURL)
	if err != nil {
		t.Fatalf("connect: %v", err)
	}
	defer admin.Close(ctx)
	if _, err := admin.Exec(ctx, `CREATE EXTENSION IF NOT EXISTS vector WITH SCHEMA public`); err != nil {
		t.Fatalf("create vector extension: %v", err)
	}
	if _, err := admin.Exec(ctx, `CREATE SCHEMA `+schema); err != nil {
		t.Fatalf("create schema: %v", err)
	}
	// Registered first, so it runs last: after the pool and servers close.
	t.Cleanup(func() {
		conn, err := pgx.Connect(context.Background(), databaseURL)
		if err != nil {
			t.Errorf("cleanup connect: %v", err)
			return
		}
		defer conn.Close(context.Background())
		if _, err := conn.Exec(context.Background(), `DROP SCHEMA `+schema+` CASCADE`); err != nil {
			t.Errorf("drop schema: %v", err)
		}
	})

	config, err := pgxpool.ParseConfig(databaseURL)
	if err != nil {
		t.Fatalf("parse database URL: %v", err)
	}
	// Test schema first so unqualified tables resolve to it; public second so
	// the pgvector type (installed there) still resolves.
	config.ConnConfig.RuntimeParams["search_path"] = schema + ",public"
	config.AfterConnect = func(ctx context.Context, conn *pgx.Conn) error {
		return pgxvec.RegisterTypes(ctx, conn)
	}
	pool, err := pgxpool.NewWithConfig(ctx, config)
	if err != nil {
		t.Fatalf("open pool: %v", err)
	}
	t.Cleanup(pool.Close)
	// Connect now so a pgvector registration failure surfaces here, clearly.
	if err := pool.Ping(ctx); err != nil {
		t.Fatalf("connect pool and register pgvector types: %v", err)
	}

	// Minimal copies of the columns the server uses from tables created by
	// migrations that are not part of this repository.
	if _, err := pool.Exec(ctx, `
		CREATE TABLE groups (
			id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
			owner_id UUID NOT NULL,
			name TEXT NOT NULL,
			created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
			expires_at TIMESTAMPTZ,
			deletion_requested_at TIMESTAMPTZ,
			cleanup_attempted_at TIMESTAMPTZ
		);
		CREATE TABLE group_members (
			group_id UUID NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
			user_id UUID NOT NULL,
			PRIMARY KEY (group_id, user_id)
		);
		CREATE TABLE photos (
			id UUID PRIMARY KEY,
			group_id UUID NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
			thumb_url TEXT NOT NULL,
			preview_url TEXT NOT NULL,
			original_key TEXT NOT NULL,
			status TEXT NOT NULL,
			created_at TIMESTAMPTZ NOT NULL DEFAULT now()
		);
		CREATE TABLE face_clusters (
			id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
			group_id UUID NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
			created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
			is_manual BOOLEAN NOT NULL DEFAULT FALSE
		);
		CREATE TABLE face_embeddings (
			id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
			photo_id UUID NOT NULL REFERENCES photos(id) ON DELETE CASCADE,
			group_id UUID NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
			bbox INTEGER[] NOT NULL,
			embedding vector(512) NOT NULL,
			cluster_id UUID REFERENCES face_clusters(id)
		);
	`); err != nil {
		t.Fatalf("create base schema: %v", err)
	}
	applyMigrationFile(t, pool, faceNamesMigration)

	key, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		t.Fatalf("generate key: %v", err)
	}
	publicKey, err := key.PublicKey.ECDH()
	if err != nil {
		t.Fatalf("encode public key: %v", err)
	}
	point := publicKey.Bytes() // 0x04 || X (32 bytes) || Y (32 bytes)
	jwks := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/auth/v1/.well-known/jwks.json" {
			http.NotFound(w, r)
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"keys": []map[string]string{{
			"kty": "EC", "crv": "P-256", "kid": "test", "alg": "ES256", "use": "sig",
			"x": base64.RawURLEncoding.EncodeToString(point[1:33]),
			"y": base64.RawURLEncoding.EncodeToString(point[33:65]),
		}}})
	}))
	t.Cleanup(jwks.Close)
	verifier, err := middleware.NewSupabaseJWTVerifier(jwks.URL)
	if err != nil {
		t.Fatalf("create verifier: %v", err)
	}
	t.Cleanup(verifier.Close)

	cache := store.NewMemoryCache()
	photos := &store.PhotoStore{Pool: pool, Cache: cache}
	handler := &UploadHandler{
		WorkerPool: services.NewWorkerPool(1, nil),
		Groups:     &store.GroupStore{Pool: pool, Cache: cache},
		Photos:     photos,
	}
	mux := http.NewServeMux()
	mux.Handle("GET /api/groups/{id}/face-groups", verifier.Middleware(http.HandlerFunc(handler.ListFaceGroups)))
	mux.Handle("POST /api/groups/{id}/face-groups/merge", verifier.Middleware(http.HandlerFunc(handler.MergeFaceGroups)))
	mux.Handle("GET /api/groups/{id}/face-groups/{clusterID}/photos", verifier.Middleware(http.HandlerFunc(handler.ListFaceClusterPhotos)))
	mux.Handle("PATCH /api/groups/{id}/face-groups/{clusterID}", verifier.Middleware(http.HandlerFunc(handler.SetFaceGroupName)))
	mux.Handle("DELETE /api/groups/{id}/face-groups/{clusterID}/name", verifier.Middleware(http.HandlerFunc(handler.ClearFaceGroupName)))
	server := httptest.NewServer(mux)
	t.Cleanup(server.Close)

	f := &faceNameFixture{
		t: t, ctx: ctx, pool: pool, photos: photos, server: server, key: key,
		owner: uuid.NewString(), member: uuid.NewString(), outsider: uuid.NewString(),
	}
	f.group = f.insertGroup(f.owner)
	f.other = f.insertGroup(f.outsider)
	f.exec(`INSERT INTO group_members (group_id, user_id) VALUES ($1, $2)`, f.group, f.member)

	// Three people, each in three photos of the main group.
	for person := 0; person < 3; person++ {
		ids := make([]string, 0, 3)
		for range 3 {
			ids = append(ids, f.insertFace(f.group, person))
		}
		f.photoIDs = append(f.photoIDs, ids)
	}
	// The outsider's group has its own clustered face.
	f.otherFace = f.insertFace(f.other, 0)
	f.insertFace(f.other, 0)
	f.recluster(f.group)
	f.recluster(f.other)
	return f
}

func applyMigrationFile(t *testing.T, pool *pgxpool.Pool, path string) {
	t.Helper()
	sql, err := os.ReadFile(path)
	if err != nil {
		t.Fatalf("read %s: %v", path, err)
	}
	if _, err := pool.Exec(context.Background(), string(sql)); err != nil {
		t.Fatalf("apply %s: %v", path, err)
	}
}

func (f *faceNameFixture) exec(sql string, args ...any) {
	f.t.Helper()
	if _, err := f.pool.Exec(f.ctx, sql, args...); err != nil {
		f.t.Fatalf("exec %q: %v", sql, err)
	}
}

func (f *faceNameFixture) insertGroup(owner string) string {
	f.t.Helper()
	var id string
	if err := f.pool.QueryRow(f.ctx, `INSERT INTO groups (owner_id, name) VALUES ($1, 'Event') RETURNING id::text`, owner).Scan(&id); err != nil {
		f.t.Fatalf("insert group: %v", err)
	}
	return id
}

// insertFace stores a processed photo with one face whose embedding is the
// unit vector for person, so different people never cluster together.
func (f *faceNameFixture) insertFace(groupID string, person int) string {
	f.t.Helper()
	photoID := uuid.NewString()
	f.exec(`INSERT INTO photos (id, group_id, thumb_url, preview_url, original_key, status) VALUES ($1, $2, 't', 'p', 'o', 'processed')`, photoID, groupID)
	embedding := make([]float32, 512)
	embedding[person] = 1
	f.exec(`INSERT INTO face_embeddings (photo_id, group_id, bbox, embedding) VALUES ($1, $2, $3, $4)`,
		photoID, groupID, []int32{1, 2, 3, 4}, pgvector.NewVector(embedding))
	return photoID
}

func (f *faceNameFixture) recluster(groupID string) {
	f.t.Helper()
	if err := f.photos.ReclusterGroup(f.ctx, groupID, 0.5); err != nil {
		f.t.Fatalf("recluster: %v", err)
	}
}

func (f *faceNameFixture) clusterOf(photoID string) string {
	f.t.Helper()
	var clusterID string
	if err := f.pool.QueryRow(f.ctx, `SELECT cluster_id::text FROM face_embeddings WHERE photo_id = $1`, photoID).Scan(&clusterID); err != nil {
		f.t.Fatalf("cluster of photo: %v", err)
	}
	return clusterID
}

func (f *faceNameFixture) token(userID string) string {
	f.t.Helper()
	token := jwt.NewWithClaims(jwt.SigningMethodES256, jwt.RegisteredClaims{
		Subject:   userID,
		Audience:  jwt.ClaimStrings{"authenticated"},
		ExpiresAt: jwt.NewNumericDate(time.Now().Add(time.Hour)),
	})
	token.Header["kid"] = "test"
	signed, err := token.SignedString(f.key)
	if err != nil {
		f.t.Fatalf("sign token: %v", err)
	}
	return signed
}

// send performs a request without touching testing.T, so it is safe to call
// from goroutines. An empty token sends no Authorization header.
func (f *faceNameFixture) send(method, path, token, body string) (int, string, error) {
	req, err := http.NewRequest(method, f.server.URL+path, strings.NewReader(body))
	if err != nil {
		return 0, "", err
	}
	if token != "" {
		req.Header.Set("Authorization", "Bearer "+token)
	}
	if body != "" {
		req.Header.Set("Content-Type", "application/json")
	}
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		return 0, "", err
	}
	defer resp.Body.Close()
	responseBody, err := io.ReadAll(resp.Body)
	if err != nil {
		return 0, "", err
	}
	return resp.StatusCode, string(responseBody), nil
}

// request sends a request as userID; an empty userID sends no token.
func (f *faceNameFixture) request(method, path, userID, body string) (int, string) {
	f.t.Helper()
	token := ""
	if userID != "" {
		token = f.token(userID)
	}
	status, responseBody, err := f.send(method, path, token, body)
	if err != nil {
		f.t.Fatalf("%s %s: %v", method, path, err)
	}
	return status, responseBody
}

func namePath(groupID, clusterID string) string {
	return "/api/groups/" + url.PathEscape(groupID) + "/face-groups/" + url.PathEscape(clusterID)
}

func nameBody(name string) string {
	body, _ := json.Marshal(map[string]string{"name": name})
	return string(body)
}

// overviewNames maps each listed face group to its derived name ("" when unnamed).
func (f *faceNameFixture) overviewNames(groupID, userID string) map[string]string {
	f.t.Helper()
	status, body := f.request(http.MethodGet, "/api/groups/"+groupID+"/face-groups", userID, "")
	if status != http.StatusOK {
		f.t.Fatalf("overview status %d: %s", status, body)
	}
	var overview store.FaceGroupOverview
	if err := json.Unmarshal([]byte(body), &overview); err != nil {
		f.t.Fatalf("decode overview: %v", err)
	}
	names := make(map[string]string, len(overview.FaceGroups))
	for _, group := range overview.FaceGroups {
		name := ""
		if group.Name != nil {
			name = *group.Name
		}
		names[group.ID] = name
	}
	return names
}

func (f *faceNameFixture) manualClusterCount() int {
	f.t.Helper()
	var count int
	if err := f.pool.QueryRow(f.ctx, `SELECT COUNT(*) FROM face_clusters WHERE is_manual`).Scan(&count); err != nil {
		f.t.Fatalf("count manual clusters: %v", err)
	}
	return count
}

func (f *faceNameFixture) setName(groupID, clusterID, userID, name string) store.FaceGroupName {
	f.t.Helper()
	status, body := f.request(http.MethodPatch, namePath(groupID, clusterID), userID, nameBody(name))
	if status != http.StatusOK {
		f.t.Fatalf("set name status %d: %s", status, body)
	}
	var result store.FaceGroupName
	if err := json.Unmarshal([]byte(body), &result); err != nil {
		f.t.Fatalf("decode name response: %v", err)
	}
	return result
}

func TestFaceGroupNameAssignUpdateClearAndRetrieve(t *testing.T) {
	f := newFaceNameFixture(t)
	rahul := f.clusterOf(f.photoIDs[0][0])
	priya := f.clusterOf(f.photoIDs[1][0])

	names := f.overviewNames(f.group, f.owner)
	if len(names) != 3 || names[rahul] != "" || names[priya] != "" {
		t.Fatalf("expected three unnamed face groups, got %v", names)
	}

	result := f.setName(f.group, rahul, f.owner, "  Rahul  ")
	if result.ID != rahul || result.Name == nil || *result.Name != "Rahul" {
		t.Fatalf("unexpected assign response: %+v", result)
	}
	names = f.overviewNames(f.group, f.member)
	if names[rahul] != "Rahul" || names[priya] != "" {
		t.Fatalf("expected only Rahul to be named, got %v", names)
	}

	// Another group member renames the same person.
	f.setName(f.group, rahul, f.member, "Rahul K")
	if names = f.overviewNames(f.group, f.owner); names[rahul] != "Rahul K" {
		t.Fatalf("expected renamed face group, got %v", names)
	}
	if count := f.manualClusterCount(); count != 0 {
		t.Fatalf("naming must not mark clusters manual, found %d", count)
	}

	// Automatic reclustering replaces cluster IDs but keeps names on faces.
	f.recluster(f.group)
	reclustered := f.clusterOf(f.photoIDs[0][0])
	if reclustered == rahul {
		t.Fatalf("expected automatic recluster to assign a new cluster ID")
	}
	if names = f.overviewNames(f.group, f.owner); names[reclustered] != "Rahul K" {
		t.Fatalf("expected name to survive reclustering, got %v", names)
	}

	// New photos of the person join the group unnamed; the group keeps its name.
	f.insertFace(f.group, 0)
	f.recluster(f.group)
	reclustered = f.clusterOf(f.photoIDs[0][0])
	if names = f.overviewNames(f.group, f.owner); names[reclustered] != "Rahul K" {
		t.Fatalf("expected name to survive new photos, got %v", names)
	}

	status, body := f.request(http.MethodDelete, namePath(f.group, reclustered)+"/name", f.owner, "")
	if status != http.StatusOK {
		t.Fatalf("clear name: status %d body %s", status, body)
	}
	var cleared store.FaceGroupName
	if err := json.Unmarshal([]byte(body), &cleared); err != nil || cleared.ID != reclustered || cleared.Name != nil {
		t.Fatalf("unexpected clear response %s (%v)", body, err)
	}
	names = f.overviewNames(f.group, f.owner)
	if name, listed := names[reclustered]; !listed || name != "" {
		t.Fatalf("expected cleared face group to remain listed unnamed, got %v", names)
	}
	var faces int
	if err := f.pool.QueryRow(f.ctx, `SELECT COUNT(*) FROM face_embeddings WHERE group_id = $1`, f.group).Scan(&faces); err != nil {
		t.Fatal(err)
	}
	if faces != 10 {
		t.Fatalf("clearing a name must not delete detections, found %d", faces)
	}
	status, body = f.request(http.MethodGet, namePath(f.group, reclustered)+"/photos", f.owner, "")
	if status != http.StatusOK {
		t.Fatalf("face group photos: status %d body %s", status, body)
	}
	var clusterPhotos []groupPhotoResponse
	if err := json.Unmarshal([]byte(body), &clusterPhotos); err != nil || len(clusterPhotos) != 4 {
		t.Fatalf("expected 4 face group photos to remain, got %s (%v)", body, err)
	}
	if count := f.manualClusterCount(); count != 0 {
		t.Fatalf("clearing must not mark clusters manual, found %d", count)
	}
}

func TestFaceGroupNameValidation(t *testing.T) {
	f := newFaceNameFixture(t)
	cluster := f.clusterOf(f.photoIDs[0][0])
	otherCluster := f.clusterOf(f.otherFace)
	path := namePath(f.group, cluster)

	tests := []struct {
		name   string
		method string
		path   string
		body   string
		want   int
	}{
		{name: "empty name", method: http.MethodPatch, path: path, body: nameBody(""), want: http.StatusBadRequest},
		{name: "whitespace name", method: http.MethodPatch, path: path, body: nameBody("   "), want: http.StatusBadRequest},
		{name: "too long", method: http.MethodPatch, path: path, body: nameBody(strings.Repeat("a", 81)), want: http.StatusBadRequest},
		{name: "control character", method: http.MethodPatch, path: path, body: nameBody("a\u0007b"), want: http.StatusBadRequest},
		{name: "missing name", method: http.MethodPatch, path: path, body: `{}`, want: http.StatusBadRequest},
		{name: "null name", method: http.MethodPatch, path: path, body: `{"name":null}`, want: http.StatusBadRequest},
		{name: "unknown field", method: http.MethodPatch, path: path, body: `{"name":"A","x":1}`, want: http.StatusBadRequest},
		{name: "malformed JSON", method: http.MethodPatch, path: path, body: `{"name":`, want: http.StatusBadRequest},
		{name: "malformed face group ID", method: http.MethodPatch, path: namePath(f.group, "not-a-uuid"), body: nameBody("A"), want: http.StatusBadRequest},
		{name: "malformed group ID", method: http.MethodPatch, path: namePath("not-a-uuid", cluster), body: nameBody("A"), want: http.StatusBadRequest},
		{name: "nonexistent face group", method: http.MethodPatch, path: namePath(f.group, uuid.NewString()), body: nameBody("A"), want: http.StatusNotFound},
		{name: "clear nonexistent face group", method: http.MethodDelete, path: namePath(f.group, uuid.NewString()) + "/name", want: http.StatusNotFound},
		{name: "another group's face group", method: http.MethodPatch, path: namePath(f.group, otherCluster), body: nameBody("A"), want: http.StatusNotFound},
		{name: "clear another group's face group", method: http.MethodDelete, path: namePath(f.group, otherCluster) + "/name", want: http.StatusNotFound},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			if status, body := f.request(test.method, test.path, f.owner, test.body); status != test.want {
				t.Fatalf("status %d, want %d: %s", status, test.want, body)
			}
		})
	}
	if names := f.overviewNames(f.group, f.owner); names[cluster] != "" {
		t.Fatalf("rejected requests must not change names, got %v", names)
	}
	if names := f.overviewNames(f.other, f.outsider); names[otherCluster] != "" {
		t.Fatalf("other group's face group must stay unnamed, got %v", names)
	}
}

func TestFaceGroupNameAuthorization(t *testing.T) {
	f := newFaceNameFixture(t)
	cluster := f.clusterOf(f.photoIDs[0][0])
	f.setName(f.group, cluster, f.owner, "Rahul")
	path := namePath(f.group, cluster)

	if status, _ := f.request(http.MethodPatch, path, "", nameBody("Mallory")); status != http.StatusUnauthorized {
		t.Fatalf("missing token: status %d", status)
	}
	if status, _ := f.request(http.MethodDelete, path+"/name", "", ""); status != http.StatusUnauthorized {
		t.Fatalf("missing token on clear: status %d", status)
	}
	if status, _ := f.request(http.MethodPatch, path, f.outsider, nameBody("Mallory")); status != http.StatusNotFound {
		t.Fatalf("non-member rename: status %d", status)
	}
	if status, _ := f.request(http.MethodDelete, path+"/name", f.outsider, ""); status != http.StatusNotFound {
		t.Fatalf("non-member clear: status %d", status)
	}
	// A member of another group cannot reach this cluster through their own group.
	if status, _ := f.request(http.MethodPatch, namePath(f.other, cluster), f.outsider, nameBody("Mallory")); status != http.StatusNotFound {
		t.Fatalf("cross-group rename: status %d", status)
	}
	if names := f.overviewNames(f.group, f.owner); names[cluster] != "Rahul" {
		t.Fatalf("unauthorized requests changed the name: %v", names)
	}
	// Deleted groups are no longer accessible, matching other endpoints.
	f.exec(`UPDATE groups SET deletion_requested_at = now() WHERE id = $1`, f.group)
	if status, _ := f.request(http.MethodPatch, path, f.owner, nameBody("Late")); status != http.StatusNotFound {
		t.Fatalf("deleted group rename: status %d", status)
	}
}

func TestFaceGroupNameMergePrecedence(t *testing.T) {
	f := newFaceNameFixture(t)
	first := f.clusterOf(f.photoIDs[0][0])
	second := f.clusterOf(f.photoIDs[1][0])
	third := f.clusterOf(f.photoIDs[2][0])
	f.setName(f.group, first, f.owner, "Rahul")
	f.setName(f.group, second, f.owner, "Priya")

	merge := func(ids ...string) {
		t.Helper()
		body, _ := json.Marshal(map[string][]string{"cluster_ids": ids})
		if status, response := f.request(http.MethodPost, "/api/groups/"+f.group+"/face-groups/merge", f.owner, string(body)); status != http.StatusNoContent {
			t.Fatalf("merge status %d: %s", status, response)
		}
	}

	// Unnamed first selection takes the first named group in selection order.
	merge(third, second)
	if names := f.overviewNames(f.group, f.owner); names[third] != "Priya" || names[first] != "Rahul" {
		t.Fatalf("named + unnamed merge: %v", names)
	}
	// Two named groups: the first selected name wins for every merged face.
	merge(first, third)
	names := f.overviewNames(f.group, f.owner)
	if len(names) != 1 || names[first] != "Rahul" {
		t.Fatalf("named + named merge: %v", names)
	}
	var distinct, unnamed int
	if err := f.pool.QueryRow(f.ctx, `
		SELECT COUNT(DISTINCT person_name), COUNT(*) FILTER (WHERE person_name IS NULL)
		FROM face_embeddings WHERE cluster_id = $1
	`, first).Scan(&distinct, &unnamed); err != nil {
		t.Fatal(err)
	}
	if distinct != 1 || unnamed != 0 {
		t.Fatalf("merged faces should share one name, found %d distinct and %d unnamed", distinct, unnamed)
	}
	// The merge pins the cluster as before; reclustering keeps the name.
	f.recluster(f.group)
	if names := f.overviewNames(f.group, f.owner); names[first] != "Rahul" {
		t.Fatalf("merged name lost after recluster: %v", names)
	}
}

func TestFaceGroupNameDerivation(t *testing.T) {
	f := newFaceNameFixture(t)
	cluster := f.clusterOf(f.photoIDs[0][0])
	label := func(photoID, name string) {
		f.exec(`UPDATE face_embeddings SET person_name = $2 WHERE photo_id = $1`, photoID, name)
	}
	label(f.photoIDs[0][0], "Zed")
	label(f.photoIDs[0][1], "Zed")
	label(f.photoIDs[0][2], "Amy")
	f.photos.Cache.Clear()
	if names := f.overviewNames(f.group, f.owner); names[cluster] != "Zed" {
		t.Fatalf("expected most common name, got %v", names)
	}
	f.exec(`UPDATE face_embeddings SET person_name = NULL WHERE photo_id = $1`, f.photoIDs[0][1])
	f.photos.Cache.Clear()
	if names := f.overviewNames(f.group, f.owner); names[cluster] != "Amy" {
		t.Fatalf("expected alphabetical tie-break, got %v", names)
	}
}

func TestFaceGroupNameConcurrentRenames(t *testing.T) {
	f := newFaceNameFixture(t)
	cluster := f.clusterOf(f.photoIDs[0][0])
	path := namePath(f.group, cluster)
	// Sign tokens up front: the goroutines must not call testing.T.
	tokens := []string{f.token(f.owner), f.token(f.member)}

	type outcome struct {
		status int
		body   string
		err    error
	}
	outcomes := make([]outcome, len(tokens))
	var wg sync.WaitGroup
	for index, token := range tokens {
		wg.Add(1)
		go func() {
			defer wg.Done()
			status, body, err := f.send(http.MethodPatch, path, token, nameBody(fmt.Sprintf("Name %d", index)))
			outcomes[index] = outcome{status: status, body: body, err: err}
		}()
	}
	wg.Wait()

	for index, result := range outcomes {
		if result.err != nil {
			t.Fatalf("rename %d failed: %v", index, result.err)
		}
		if result.status != http.StatusOK {
			t.Fatalf("rename %d: status %d body %s", index, result.status, result.body)
		}
		var response store.FaceGroupName
		if err := json.Unmarshal([]byte(result.body), &response); err != nil {
			t.Fatalf("decode rename %d response: %v", index, err)
		}
		// Each response echoes the name that request committed; the competing
		// request cannot change it, so this holds in either lock order.
		if want := fmt.Sprintf("Name %d", index); response.ID != cluster || response.Name == nil || *response.Name != want {
			t.Fatalf("rename %d response %+v, want name %q", index, response, want)
		}
	}

	// The updates are serialized, so every detection ends with the same name.
	var faces, distinct, unnamed int
	if err := f.pool.QueryRow(f.ctx, `
		SELECT COUNT(*), COUNT(DISTINCT person_name), COUNT(*) FILTER (WHERE person_name IS NULL)
		FROM face_embeddings WHERE cluster_id = $1
	`, cluster).Scan(&faces, &distinct, &unnamed); err != nil {
		t.Fatal(err)
	}
	if faces != 3 || distinct != 1 || unnamed != 0 {
		t.Fatalf("partial update: %d detections, %d distinct names, %d unnamed", faces, distinct, unnamed)
	}
	// Either request may acquire the lock last.
	if names := f.overviewNames(f.group, f.owner); names[cluster] != "Name 0" && names[cluster] != "Name 1" {
		t.Fatalf("unexpected final name: %v", names)
	}
}

func TestFaceGroupNameRemovedWithDetections(t *testing.T) {
	f := newFaceNameFixture(t)
	removed := f.clusterOf(f.photoIDs[0][0])
	kept := f.clusterOf(f.photoIDs[1][0])
	f.setName(f.group, removed, f.owner, "Rahul")
	f.setName(f.group, kept, f.owner, "Priya")

	if err := f.photos.RemoveFaceClusters(f.ctx, f.group, []string{removed}); err != nil {
		t.Fatalf("remove face cluster: %v", err)
	}
	names := f.overviewNames(f.group, f.owner)
	if _, listed := names[removed]; listed || names[kept] != "Priya" {
		t.Fatalf("expected removed group gone and other names intact, got %v", names)
	}
	if status, _ := f.request(http.MethodPatch, namePath(f.group, removed), f.owner, nameBody("Ghost")); status != http.StatusNotFound {
		t.Fatalf("naming a removed face group should be not found, got %d", status)
	}
}

func TestFaceNamesDownMigrationProtectsNames(t *testing.T) {
	f := newFaceNameFixture(t)
	cluster := f.clusterOf(f.photoIDs[0][0])
	f.setName(f.group, cluster, f.owner, "Rahul")

	sql, err := os.ReadFile(faceNamesDownMigration)
	if err != nil {
		t.Fatal(err)
	}
	// Use a dedicated connection and roll back explicitly, so the refused
	// migration's aborted transaction and table lock cannot leak into the pool.
	conn, err := f.pool.Acquire(f.ctx)
	if err != nil {
		t.Fatal(err)
	}
	_, downErr := conn.Exec(f.ctx, string(sql))
	_, rollbackErr := conn.Exec(f.ctx, `ROLLBACK`)
	conn.Release()
	if downErr == nil || !strings.Contains(downErr.Error(), "Refusing to remove assigned face names") {
		t.Fatalf("down migration should refuse while names exist, got %v", downErr)
	}
	if rollbackErr != nil {
		t.Fatalf("rollback refused migration: %v", rollbackErr)
	}
	var columns, named int
	if err := f.pool.QueryRow(f.ctx, `
		SELECT COUNT(*) FROM information_schema.columns
		WHERE table_schema = current_schema() AND table_name = 'face_embeddings' AND column_name = 'person_name'
	`).Scan(&columns); err != nil {
		t.Fatal(err)
	}
	if err := f.pool.QueryRow(f.ctx, `SELECT COUNT(*) FROM face_embeddings WHERE person_name = 'Rahul'`).Scan(&named); err != nil {
		t.Fatal(err)
	}
	if columns != 1 || named != 3 {
		t.Fatalf("refused down migration must keep names: column=%d named=%d", columns, named)
	}

	f.exec(`UPDATE face_embeddings SET person_name = NULL`)
	applyMigrationFile(t, f.pool, faceNamesDownMigration)
	// The up migration can be re-applied, and is safe to run twice.
	applyMigrationFile(t, f.pool, faceNamesMigration)
	applyMigrationFile(t, f.pool, faceNamesMigration)
	if _, err := f.pool.Exec(f.ctx, `UPDATE face_embeddings SET person_name = $1`, strings.Repeat("a", 81)); err == nil {
		t.Fatalf("database constraint should reject names over 80 characters")
	}
}
