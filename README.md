# Sahaj Kriyayoga Backend API

Node.js + Express + SQLite (`node:sqlite`) backend for **Brahmarishi Satyananda Sannyas Ashram**, with built-in **Home Lab Spring Boot External Storage Sync** and outage-tolerant queueing.

## Quick Start
```bash
npm install
npm run setup     # Optional: initializes data/ashram.db (also runs automatically on server start)
npm start         # Production server on http://localhost:5000
npm run dev       # Auto-reloading dev server
npm test          # Run API + Home Lab sync test suites
npm run test:api  # Run standalone API suite only
npm run test:sync # Run Home Lab sync / outage / cold-start tests only
```

## Home Lab Spring Boot Storage Sync (`SahajKriyayoga-Backend/.env`)

- `SPRING_BOOT_URL` *(e.g. `https://jagadanandakriyayoga.api.kaushikghorai.in` or `http://localhost:8080`)* — leave empty for standalone SQLite-only mode.
- `STORAGE_API_SECRET` — shared secret matching the Spring Boot server (`X-Storage-Secret`).
- `STORAGE_SYNC_TIMEOUT_MS` *(default `5000`)* — request timeout so slow/offline Home Lab connections fail fast without stalling visitors or admin edits.
- `SYNC_RETRY_INTERVAL_MS` *(default `30000`)* — background retry interval to flush queued edits (`sync_outbox`) when Home Lab reconnects.
- `DB_PATH` / `UPLOAD_DIR` *(optional)* — automatically fall back to OS `/tmp` on read-only serverless hosts (Vercel-like platforms).

## API Endpoints

### Public Read Endpoints (Served from fast local SQLite cache)
- `GET /api/health` — Public health check (`{ success: true, status: "ok", timestamp }`; hides internal DB/storage topology)
- `GET /api/bootstrap` — Full website dataset in a single request (auto-hydrates from Spring Boot on cold start)
- `GET /api/ashram-info` — Ashram profile & headquarters details
- `GET /api/notices` — Top ticker notices
- `GET /api/gallery?type=photo|video&category=...` — Gallery items
- `GET /api/events` — Events & camps
- `GET /api/branches` — Ashram branches
- `GET /api/youtube/videos`, `GET /api/youtube/channel`, `GET /api/youtube/discourses`
- `GET /api/guru-parampara` — Guru lineage biographies
- `GET /api/books`, `GET /api/testimonials`, `GET /api/faqs`

### Public Form Submissions (Rate-Limited, saved locally & synced to Home Lab)
- `POST /api/contact` — Contact inquiries
- `POST /api/registrations` — Event registrations
- `POST /api/visits` — Ashram visit requests
- `POST /api/book-orders` — Book order requests
- `POST /api/newsletter` — Newsletter email subscription

### Authentication
- `POST /api/auth/login` — Returns JWT token (`{ username, password }`)
- `GET /api/auth/me` — Verify current JWT token (Bearer header)
- `POST /api/auth/change-password` — Change admin username & password (Bearer header, syncs to Home Lab)

### Protected Admin CRUD & Sync Endpoints (`Authorization: Bearer <token>`)
- `PUT /api/ashram-info`
- `POST /api/notices`, `PUT /api/notices/:index`, `DELETE /api/notices/:index`, `PUT /api/notices` (reorder)
- `POST /api/gallery`, `POST /api/gallery/upload` (multipart `image` file), `PUT /api/gallery/:id`, `DELETE /api/gallery/:id`
- `POST /api/events`, `PUT /api/events/:id`, `DELETE /api/events/:id`
- `POST /api/branches`, `PUT /api/branches/:id`, `DELETE /api/branches/:id`
- `POST /api/youtube/videos`, `PUT /api/youtube/videos/:id`, `DELETE /api/youtube/videos/:id`, `PUT /api/youtube/channel`
- `POST /api/guru-parampara`, `PUT /api/guru-parampara/:id`
- `POST/PUT/DELETE` for `/api/books`, `/api/testimonials`, `/api/faqs`
- Admin Inbox: `GET/PUT/DELETE` for `/api/contact`, `/api/registrations`, `/api/visits`, `/api/book-orders`, `/api/newsletter`
- Backup & Restore: `GET /api/backup/export`, `POST /api/backup/import`
- Home Lab Sync Control:
  - `GET /api/storage/status` — Check Home Lab reachability and pending `sync_outbox` count
  - `POST /api/storage/push` — Push queued/all local data to Spring Boot Home Lab immediately
  - `POST /api/storage/pull` — Pull latest authoritative data from Spring Boot Home Lab

## Vercel-like Serverless Entrypoint
- `api/index.js` + `vercel.json` export the Express app directly for serverless Node.js platforms (`NODE_ENV >= 22.5`). Notice in pure ephemeral serverless invocations without a background daemon, cold starts hydrate from `SPRING_BOOT_URL` on first request, and writes push synchronously during the HTTP request lifecycle before responding.
