# pickME

> AI-powered biometric and semantic photo sharing for event groups.

![Go](https://img.shields.io/badge/Go-1.22%2B-00ADD8?logo=go&logoColor=white) ![Next.js](https://img.shields.io/badge/Next.js-TypeScript-000000?logo=next.js) ![Supabase](https://img.shields.io/badge/Supabase-PostgreSQL%20%2B%20Auth-3FCF8E?logo=supabase&logoColor=white)

pickME is designed for shared event photo groups, with photos clustered and filtered using face embeddings. The target architecture uses a free-tier cloud stack, a stateless Go API, and direct-to-storage uploads so image bytes do not pass through the API server.

> **Implementation status:** The Go API supports Supabase JWT authentication, shared groups with owner-managed invite links, direct-to-storage uploads, original downloads, asynchronous face extraction, group-scoped face clustering, and face/no-face galleries. Existing photos are kept in an Unprocessed collection; clustering applies to uploads processed after the migration.

## Architecture and upload flow

The client creates two WebP derivatives, uploads them to the public Supabase `media` bucket, and sends the full-resolution original directly to the private Backblaze B2 bucket. The Go API handles only metadata and presigned URLs.

```mermaid
sequenceDiagram
    participant C as Next.js client
    participant API as Go API
    participant B2 as Backblaze B2
    participant S as Supabase Storage
    participant W as Go worker pool
    participant AI as Python face extractor
    participant DB as Supabase PostgreSQL + pgvector
    C->>C: Resize image to WebP thumbnail
    C->>API: Request presigned upload URLs
    API-->>C: B2 original URL + Supabase thumbnail/preview URLs
    par Direct uploads
        C->>B2: Upload full-resolution original
        C->>S: Upload WebP thumbnail and preview
    end
    C->>API: Confirm upload
    API->>W: Enqueue image processing job
    W->>AI: POST preview URL to /extract
    AI->>S: Fetch preview image
    AI-->>W: Face bounding boxes + 512-value embeddings
    W->>W: Match faces conservatively within the group
    W->>DB: Store embeddings, cluster IDs, and photo status
    C->>API: Poll face-group overview
    API-->>C: Face collections + no-face/unprocessed counts
```

## Tech stack

| Layer | Technology | Purpose |
|---|---|---|
| Backend | Go 1.22+, `net/http`, `pgx/v5`, `godotenv` | HTTP API and PostgreSQL connection pooling |
| Async processing | Bounded Go worker pool and buffered channels | Process confirmed uploads outside request handling |
| Face extraction | Python, FastAPI, InsightFace | Detect faces and produce normalized 512-dimensional embeddings |
| Frontend | Next.js, TypeScript | Group and photo sharing UI; create WebP thumbnails client-side |
| Database and auth | Supabase PostgreSQL, `pgvector`, Supabase Auth | Group data, face embeddings, and Google Sign-In (`signInWithIdToken`) |
| Original image storage | Backblaze B2, S3-compatible presigned URLs | Store full-resolution photos |
| Thumbnail storage | Supabase Storage, presigned uploads | Serve lightweight WebP thumbnails in gallery grids |

## Project structure

Current and planned backend layout:

```text
server/
├── cmd/
│   └── api/main.go             # Entry point, dependency setup, route registration
├── migrations/
│   ├── 003_face_clusters.sql   # Cluster table and embedding link
│   └── 004_face_group_search_index.sql # Exact group-scoped face matching
└── internal/
    ├── handlers/               # health.go, groups.go, upload.go
    ├── middleware/             # auth.go (Supabase ES256 JWT verification)
    ├── services/               # worker.go, face_extractor.go, photo_processor.go
    ├── storage/                # clients.go (B2 and Supabase S3 presigning)
    ├── store/                  # db.go, groups.go, photos.go
```

## Local development

### Run with Docker Compose

Docker Compose runs the Next.js frontend in development mode with live reload, alongside the Go API and CPU face extractor. Supabase and Backblaze B2 remain external services.

1. Copy `.env.example` to `.env` and fill in the Supabase, database, and storage credentials. The `NEXT_PUBLIC_*` values are compiled into the frontend image, so rebuild it after changing them.
2. Start the stack with `docker compose up --build`. Frontend source changes under `frontend/` are picked up by the Next.js dev server.
3. Open <http://localhost:3000>. The API and extractor health endpoints are available at `http://localhost:8080/health` and `http://localhost:8000/health`.

The API reaches the extractor at `http://extractor:8000` on the Compose network. The extractor downloads its InsightFace model on first startup, so its initial health check can take a few minutes. Configure Supabase Auth redirect URLs and storage CORS for `http://localhost:3000` as described below. Stop the stack with `docker compose down`; no database or photo data is stored in Compose volumes. The named `frontend_dev_node_modules` volume holds frontend dependencies separately from the source bind mount.

### Prerequisites

- Go 1.22 or newer
- Node.js
- Supabase project
- Backblaze B2 account

The backend module currently declares Go 1.26.10 in `server/go.mod`.

### Configuration

Create `server/.env` for local development:

```dotenv
DATABASE_URL=postgresql://postgres:<password>@<host>:5432/postgres
SUPABASE_URL=https://<project-ref>.supabase.co
SUPABASE_ANON_KEY=<supabase-anon-key>
SUPABASE_S3_REGION=<supabase-s3-region>
SUPABASE_S3_ENDPOINT=https://<project-ref>.supabase.co/storage/v1/s3
SUPABASE_S3_KEY_ID=<supabase-s3-access-key-id>
SUPABASE_S3_SECRET=<supabase-s3-secret-access-key>
SUPABASE_BUCKET=media
B2_REGION=<b2-s3-region>
B2_ENDPOINT=https://s3.<region>.backblazeb2.com
B2_KEY_ID=<application-key-id>
B2_APP_KEY=<application-key>
B2_BUCKET=pickme-originals
FACE_EXTRACTOR_URL=http://localhost:8000
FACE_MATCH_THRESHOLD=0.50
```

The backend reads `DATABASE_URL`, `SUPABASE_URL`, the storage settings, and `FACE_EXTRACTOR_URL`. The face extractor must be reachable by the Go backend and able to fetch the public Supabase preview URL. `SUPABASE_URL` is used to verify ES256 access tokens through Supabase's JWKS endpoint. URL-encode special characters in database credentials; for example, encode `@` as `%40` in `DATABASE_URL`.

Create the public Supabase `media` bucket and configure browser CORS on both storage providers for the frontend origin. The storage credentials need permission to delete objects for group deletion. The embedding table must already exist with `photo_id`, `group_id`, `bbox integer[]`, and `embedding vector(512)` columns as described below. Apply `server/migrations/003_face_clusters.sql` after the `groups`, `photos`, and `face_embeddings` tables exist, then apply `server/migrations/004_face_group_search_index.sql`. Set `FACE_MATCH_THRESHOLD` between `0` and `1`; the default `0.50` may need tuning for the extractor/model and your photos.

Gallery ZIP downloads require the private B2 originals bucket to allow S3-compatible `GET` (`s3_get` in native B2 CORS rules) from the deployed frontend origin and `http://localhost:3000` for local development. Keep the existing upload rules. The browser retrieves the originals and builds the ZIP locally. Very large selections depend on available browser resources. Deploy the updated API and frontend together. Gallery tabs open during rollout may need a refresh.

Add the frontend origin and its `/invite/*` path to Supabase Auth's allowed redirect URLs so Google sign-in can return invitees to the invitation they opened.

### Database

Groups are created by an owner. Owners can copy the group's current seven-day invite link at any time; the backend reuses it until expiry, then creates a new link on the next invite request. Signed-in users can reuse a link to join until it expires. Members can view, upload, download, and delete any photo in their group. They can also merge and remove face groups. Only the owner can delete the group or manage members. Group access is always checked against the verified Supabase JWT identity.

The Go API caches read results in process for up to one minute and clears the cache after successful writes. Ownership and membership checks always query PostgreSQL; changes made outside the API may take up to one minute to appear in cached lists.

The existing Supabase `media` bucket is public, so group membership protects API access but does not make a known thumbnail or preview URL private. Private image access would require changing the bucket and issuing signed read URLs.

```sql
create table groups (
    id uuid primary key default gen_random_uuid(),
    owner_id uuid not null references auth.users(id),
    name text not null,
    created_at timestamptz not null default now()
);
```

Ensure the `groups` table includes the `owner_id` column before running the API.

After creating the existing `groups` table, apply `server/migrations/005_group_sharing.sql` to add group membership and expiring invitation-token storage, then apply `server/migrations/006_recoverable_invite_tokens.sql` and `server/migrations/007_photo_upload_sessions.sql`. The backend keeps a hash for invite validation and stores the active token in plaintext so owners can copy the same link again. Existing hash-only links remain valid until expiry but cannot be copied again. Existing groups remain owned by their current owners and need no backfill. The `005`, `006`, and `007` down migrations refuse to discard active data.

After the face-cluster schema from migrations `003` and `004` is installed, apply `server/migrations/008_manual_face_cluster_merges.sql`. It adds the manual-merge marker used to preserve manually merged face groups during later reclustering. Deploy the updated API to all instances and drain older workers before exposing the frontend actions; older reclustering code does not preserve manual merges. The down migration refuses to discard manual merge state.

The face worker writes one row per detected face to `face_embeddings` using `photo_id`, `group_id`, `bbox integer[]`, and `embedding vector(512)`. Migration `003_face_clusters.sql` adds its `cluster_id` link and creates `face_clusters`; migration `004_face_group_search_index.sql` supports exact nearest-face matching within each group. A processed photo with no embedding rows appears under **No faces**. Photos present before that migration are marked **Unprocessed** and are not automatically reprocessed. The extractor's detection score is not stored.

### Temporary groups

Apply `server/migrations/009_group_expiry.sql` before deploying the updated API and frontend. New groups require `duration_days` of 3, 5, or 7. Existing groups keep their current access and have no expiration. The server stops granting access at the deadline. The same cleanup queue handles manual group deletion.

Apply `server/migrations/010_photo_cleanup.sql` before deploying the new API, then deploy the frontend. Photo deletion removes photos from the gallery after the request commits. The API worker removes stored files after the upload URL grace period and retries storage failures. During rollback, keep a compatible cleanup worker running until all jobs drain before rolling back the migration.

The API checks for groups to clean up at startup and every minute. It waits at least five minutes after expiry or manual deletion to let previously issued upload URLs lapse. Cleanup needs permission to list and delete thumbnails and previews in Supabase Storage, and to list and delete object versions in Backblaze B2. Database deletion follows successful storage cleanup. Public preview and thumbnail URLs may remain reachable until storage cleanup finishes.

### Run the backend

```sh
cd server
go run cmd/api/main.go
```

The API listens on `:8080`. An `air` command is also possible if Air is installed and configured locally.

Run the face extractor separately with its Python dependencies installed:

```sh
uvicorn main:app --app-dir ai --host 0.0.0.0 --port 8000
```

Set `FACE_EXTRACTOR_API_KEY` to the same secret in both services before starting them. Generate a key with `openssl rand -hex 32` and store it in your runtime environment. For Compose, set it in the root `.env`. For standalone development, set it in the Go API environment and export it in the shell that starts Uvicorn. The API sends the key as a bearer token on `POST /extract`. Health probes can call `GET /health` without a key.

Set `FACE_EXTRACTOR_URL` to the extractor's base URL if it is not reachable at `http://localhost:8000`. Use an HTTPS URL for a hosted extractor and configure the key as a runtime secret on the hosting platform. Deploy the backend with the key first, then deploy the updated extractor with the same key. Rejected requests skip the image download and inference. Your hosting provider may still charge for requests that reach or wake the container.

### Photo upload quota

Apply `server/migrations/011_photo_upload_quota.sql` before deploying the API to all replicas. Each normalized public IP can authorize 100 photos per UTC calendar day, shared across accounts and groups. The API reserves a slot before issuing upload URLs, including for abandoned uploads. Retries with the same photo ID and IP reuse the slot on the same day. The limit resets at 00:00 UTC.

The quota uses the IP directly connected to the API. Visitors connecting through the same reverse proxy IP share one allowance.

## API endpoints

| Method | Path | Status | Purpose |
|---|---|---|---|
| `GET` | `/health` | Implemented | Health check |
| `POST` | `/api/groups` | Implemented | Create a group |
| `GET` | `/api/groups` | Implemented | List groups |
| `DELETE` | `/api/groups/{id}` | Implemented | Delete an owned group and its stored photos |
| `POST` | `/api/groups/{id}/invites` | Implemented | Return the active owner-only invite link or create one (reusable, expires after 7 days) |
| `GET` | `/api/groups/{id}/members` | Implemented | List the group owner and members |
| `DELETE` | `/api/groups/{id}/members/{memberID}` | Implemented | Remove a member as owner or leave as a member |
| `GET` | `/api/invites/{token}` | Implemented | View an invite link after signing in |
| `POST` | `/api/invites/{token}/accept` | Implemented | Accept a link and join a group |
| `POST` | `/api/uploads/presign` | Implemented | Request direct upload URLs for a group |
| `POST` | `/api/uploads/complete` | Implemented | Save uploaded photo metadata and enqueue processing |
| `GET` | `/api/groups/{id}/photos` | Implemented | List a group's photos |
| `GET` | `/api/groups/{id}/face-groups` | Implemented | List face collections, no-face/unprocessed counts, and active processing IDs |
| `POST` | `/api/groups/{id}/face-groups/merge` | Implemented | Merge selected face groups while retaining the first selected group |
| `POST` | `/api/groups/{id}/face-groups/remove` | Implemented | Remove selected face detections without deleting photos |
| `GET` | `/api/groups/{id}/face-groups/{clusterID}/photos` | Implemented | List photos containing a face in that group |
| `GET` | `/api/groups/{id}/no-face-photos` | Implemented | List processed photos without detected faces |
| `GET` | `/api/groups/{id}/unprocessed-photos` | Implemented | List photos not run through the new face grouping flow |
| `GET` | `/api/photos/{id}/download` | Implemented | Request a temporary original download URL |
| `POST` | `/api/groups/{id}/photos/download-links` | Implemented | Request temporary original download URLs for up to four selected photos |

## Roadmap

- [x] Health check
- [x] Supabase PostgreSQL connection pool
- [x] Groups API
- [x] Direct uploads for thumbnails, previews, and originals
- [x] Group-scoped photo downloads
- [x] Face extraction worker and `pgvector` embedding storage
- [x] Group-scoped face clustering and face/no-face collections for new uploads
- [x] Supabase Google Sign-In and JWT verification middleware
- [x] Presigned direct uploads to Backblaze B2 and Supabase Storage
- [x] Browser ZIP download for selected photos in a face collection
- [ ] WebSocket updates for processing and gallery changes
