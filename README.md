# Prowider – Lead Generation & Automatic Distribution System

A full-stack automated lead generation and distribution platform built with **Next.js (App Router)**, **TypeScript**, **PostgreSQL**, and **Prisma ORM**.

> **Live Demo URL:** `https://YOUR-VERCEL-APP.vercel.app` *(update after deploying)*  
> **GitHub Repository:** https://github.com/AnujSix/prowider-lead-distribution  
> **Protected `/test-tools` Admin Key:** Share privately with evaluator (configured via `TEST_ADMIN_KEY` environment variable)

---

## Key Features Implemented

1. **Public Customer Enquiry Form (`/request-service`)**
   - Unselected service dropdown by default; validates Name, Mobile Number, City, Service Type (Service 1 / 2 / 3), and Description via **Zod** on both client and server.
   - Mobile numbers are normalized (e.g. `+91 99999-99999`, `09999999999`, and `9999999999` all map to `9999999999`).
   - Database-level duplicate prevention (`UNIQUE (mobile_number, service_id)`): same mobile + same service is rejected with **HTTP 409** even under simultaneous submissions; same mobile + different service is allowed.

2. **Automatic Lead Distribution Engine**
   - Routes every lead to **exactly 3 unique providers** atomically:
     - **Service 1:** Mandatory `Provider 1` + 2 rotated fairly from `Providers 2, 3, 4`
     - **Service 2:** Mandatory `Provider 5` + 2 rotated fairly from `Providers 6, 7, 8`
     - **Service 3:** Mandatory `Providers 1 & 4` + 1 rotated fairly from `Providers 2, 3, 5, 6, 7, 8`
   - Rotation cursor (`rotation_cursor`) and rules are persisted in **PostgreSQL** (`allocation_rules`), surviving restarts.
   - Monthly quota limit (**10 leads / provider**) enforced both transactionally and via a PostgreSQL `CHECK` constraint.
   - If a mandatory provider is inactive or exhausted, or fewer than 3 eligible unique providers exist, **zero partial assignments** are created and the lead is saved as `PENDING_ALLOCATION` with the exact reason recorded.

3. **Real-Time Provider Dashboard (`/dashboard`)**
   - Displays all 8 providers with services offered, monthly quota, total leads received (real DB count), remaining quota progress bar, active & subscription status, and received leads table.
   - Supports **search**, **service filtering**, and **pagination**.
   - **Automatic live updates without refreshing** via a hybrid **Server-Sent Events (`GET /api/events`)** stream (in-process `EventEmitter` + PostgreSQL state fingerprint polling for serverless reliability) with graceful polling fallback.

4. **Subscription & HMAC-SHA256 Payment Webhook Workflow**
   - `POST /api/subscribe` creates a `PENDING` payment record without activating the subscription or resetting quota.
   - `POST /api/webhook/payment-success` verifies the raw request body using **HMAC-SHA256** + `crypto.timingSafeEqual` against `WEBHOOK_SECRET`, handles `payment.succeeded` and `payment.failed`, blocks duplicate replays (`UNIQUE event_id` + row locking), logs every attempt in `payment_events`, and resets quota to **10** atomically on verified payment success.

5. **Protected Testing Panel (`/test-tools`)**
   - Locked behind `TEST_ADMIN_KEY` (HMAC-signed `HttpOnly` session cookie / `x-admin-key` header) so ordinary visitors cannot activate subscriptions or run admin operations.
   - `WEBHOOK_SECRET` stays **strictly server-side** and is never exposed to the browser.
   - Includes one-click tools for:
     - Generate 1 test lead (with optional simulated email failure)
     - Generate **10** or **20** simultaneous leads (`Promise.all` burst test)
     - **5× duplicate race test** (identical mobile + service simultaneously)
     - Create pending payment, simulate success/failed payment, trigger duplicate webhook replay, test invalid webhook signature
     - View & toggle provider active status / quotas
     - View persistent DB rotation cursors, pending allocations (+ **Retry Allocation**), failed notifications (+ **Retry** / **Retry All**), and full payment/webhook event history

6. **Error Handling & Notification Recovery**
   - Notifications dispatch strictly **after** the allocation transaction commits.
   - Simulated or real email failures record `status = FAILED`, `attempts`, and `last_error` in the `notifications` table while keeping the lead and all 3 assignments completely intact.
   - Retrying updates the existing notification record and **never creates duplicate lead assignments**.

---

## Database Design (PostgreSQL + Prisma)

No SQLite, JSON files, or in-memory storage are used. All data lives in PostgreSQL.

```mermaid
erDiagram
    Service ||--o{ ProviderService : offered_by
    Provider ||--o{ ProviderService : offers
    Service ||--|| AllocationRule : has
    AllocationRule ||--o{ AllocationRuleMandatory : requires
    AllocationRule ||--o{ AllocationRuleRotation : rotates
    Provider ||--o{ AllocationRuleMandatory : mandatory_for
    Provider ||--o{ AllocationRuleRotation : pool_member
    Service ||--o{ Lead : categorizes
    Lead ||--o{ LeadAssignment : distributed_via
    Provider ||--o{ LeadAssignment : receives
    LeadAssignment ||--|| Notification : triggers
    Provider ||--o{ Payment : pays
    Payment ||--o{ PaymentEvent : audited_by
```

### Critical Database-Level Constraints
- `leads`: `UNIQUE (mobile_number, service_id)` — prevents duplicate enquiries even during concurrent bursts.
- `lead_assignments`: `UNIQUE (lead_id, provider_id)` — prevents duplicate provider assignments.
- `providers`: `CHECK (quota_used >= 0 AND quota_used <= monthly_quota)` and `CHECK (monthly_quota > 0)` — makes quota overruns impossible even at the DB engine level.
- `allocation_rules`: `CHECK (rotation_cursor >= -1)` — stores persistent round-robin state.
- `payment_events`: `UNIQUE (event_id)` — guarantees atomic idempotency for processed webhooks. Rejected invalid-signature attempts store `event_id = NULL` so attackers cannot poison valid gateway event IDs.

---

## How Lead Distribution & Concurrency Are Handled

Inside `src/lib/lead-distribution.ts`:
1. **Insert Lead First** inside a PostgreSQL transaction — concurrent identical `(mobile_number, service_id)` requests immediately hit unique constraint violation `P2002` and return `HTTP 409`.
2. **Deadlock-Free Pessimistic Locking:**
   - First lock ALL eligible provider rows for that service in **strictly ascending `id` order** (`SELECT ... FROM providers WHERE id = ANY($1) ORDER BY id ASC FOR UPDATE`).
   - Next lock the service's disjoint `allocation_rules` row (`SELECT ... FROM allocation_rules WHERE service_id = $1 FOR UPDATE`).
   - Because every service acquires provider locks in identical ascending order before locking its own rule row, circular waits (deadlocks) are mathematically prevented even when Service 1 and Service 3 share Providers 1 and 4.
3. **Lazy Monthly Rollover:** If `provider.quota_period !== currentUTCMonth`, `quota_used` resets to `0` atomically inside the locked transaction.
4. **Pure Deterministic Selection (`src/lib/allocation-engine.ts`):** Validates mandatory providers first, then scans the rotation pool starting at `(rotation_cursor + 1) % pool.length`. Rejects partial allocations cleanly (`PENDING_ALLOCATION` with recorded reason).
5. **Conditional Atomic Quota Increment:** `UPDATE providers SET quota_used = quota_used + 1 WHERE id = $1 AND is_active = true AND quota_used < monthly_quota`.
6. **Persist `rotation_cursor`** and commit all 3 `lead_assignments` + 3 `notifications` together.
7. **Post-Commit Notification Dispatch:** Email delivery runs outside the DB transaction so email errors never lose leads.

---

## Webhook Security & Duplicate Prevention

- **Raw Body HMAC-SHA256:** `POST /api/webhook/payment-success` calls `await request.text()` before parsing JSON so the HMAC covers the exact transmitted bytes.
- **Timing-Safe Verification:** Uses `crypto.timingSafeEqual` to compare hex digests (prevents timing side-channel attacks).
- **Replay Window Protection:** When `x-webhook-timestamp` is provided, rejects payloads older/newer than 5 minutes.
- **Idempotency & Double-Activation Prevention:**
  - `payments` and `providers` rows are locked with `FOR UPDATE`.
  - Valid processed events insert their unique `event_id` into `payment_events` inside the same transaction. Replaying the same `event_id` (even concurrently) hits `P2002` → rejected with **HTTP 409** and logged with `outcome = REJECTED_DUPLICATE`.
  - A secondary guard rejects quota resets if `payment.status === 'PAID'`, even if a different `event_id` is sent for the same `order_id`.
- **Invalid Signatures:** Rejected with **HTTP 401** and logged with `signature_valid = false` and `event_id = NULL`.

---

## Real-Time Architecture (Works on Serverless)

`GET /api/events` combines:
1. Instant in-process `EventEmitter` wake-ups (sub-50ms on single-node servers).
2. Lightweight PostgreSQL state fingerprint polling every 1.5s (`count` + `max(updated_at)` across key tables) so updates propagate reliably even across **Vercel multi-lambda serverless instances** where in-memory emitters are isolated.
3. Graceful 50s close (automatic `EventSource` reconnect) + client-side polling fallback if SSE disconnects.

---

## Local Setup & Installation

### 1. Prerequisites
- Node.js `>= 20` (tested on Node `22.19`)
- A **PostgreSQL** database (e.g. [Neon](https://neon.tech), [Supabase](https://supabase.com), [Railway](https://railway.app), or local PostgreSQL)

### 2. Install Dependencies
```bash
npm install
```

### 3. Configure Environment Variables
Copy `.env.example` to `.env`:
```bash
cp .env.example .env
```
Fill in:
```env
DATABASE_URL="postgresql://USER:PASSWORD@HOST:5432/prowider?sslmode=require"
DIRECT_URL="postgresql://USER:PASSWORD@HOST:5432/prowider?sslmode=require"
WEBHOOK_SECRET="<64-char-hex-secret>"
TEST_ADMIN_KEY="<strong-reviewer-key>"
SESSION_SECRET="<64-char-hex-secret>"
```
Generate strong secrets with:
```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

### 4. Run Database Migrations & Seed
```bash
npm run db:migrate:deploy
npm run db:seed
```
*(This creates all tables, unique indexes, CHECK constraints, 3 services, 8 providers with quota 10, and persistent allocation rules. Re-running `db:seed` is idempotent and preserves live data.)*

### 5. Run Locally
```bash
npm run dev
```
Open:
- `http://localhost:3000` — Overview
- `http://localhost:3000/request-service` — Customer Enquiry Form
- `http://localhost:3000/dashboard` — Real-Time Provider Dashboard
- `http://localhost:3000/test-tools` — Protected Testing Panel

### 6. Run Tests
```bash
# Pure unit tests (allocation rules, round-robin fairness, HMAC security, validation)
npm test

# Type check & lint & production build
npm run typecheck && npm run lint && npm run build

# End-to-end live verification against a running deployment with PostgreSQL
BASE_URL=http://localhost:3000 TEST_ADMIN_KEY=your-key node scripts/verify-live.mjs
```

---

## Deployment Guide (Vercel + Neon PostgreSQL)

1. **Create PostgreSQL DB on [Neon](https://neon.tech)** (free tier works great):
   - Copy the **pooled** connection string → `DATABASE_URL`
   - Copy the **direct** (unpooled) connection string → `DIRECT_URL`
2. **Apply Migration & Seed against Production DB** from your machine:
   ```bash
   # Ensure .env points to your Neon URLs
   npm run db:migrate:deploy
   npm run db:seed
   ```
3. **Push repository to GitHub** (make sure `.env` is ignored — it is in `.gitignore`).
4. **Import project into [Vercel](https://vercel.com)** and set Environment Variables:
   - `DATABASE_URL`
   - `DIRECT_URL`
   - `WEBHOOK_SECRET`
   - `TEST_ADMIN_KEY`
   - `SESSION_SECRET`
5. **Deploy** (Build Command defaults to `npm run build`, which runs `prisma generate && next build`).
6. **Verify live URL** using `GET /api/health` and `scripts/verify-live.mjs`.

---

## API Documentation

### Public Endpoints

| Method | Endpoint | Description | Status Codes |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/health` | Verifies PostgreSQL connectivity | `200`, `503` |
| `GET` | `/api/services` | Lists Services 1–3 and allocation rule metadata | `200` |
| `POST` | `/api/leads` | Validates, stores, and distributes a new enquiry | `201`, `400`, `404`, `409` |
| `GET` | `/api/dashboard` | Paginated, searchable, filterable data for all 8 providers (`?search=&serviceId=&page=&pageSize=`) | `200` |
| `GET` | `/api/events` | SSE real-time update stream | `200` |
| `POST` | `/api/subscribe` | Creates a `PENDING` payment order (does NOT activate) | `201`, `400`, `404` |
| `POST` | `/api/webhook/payment-success` | HMAC-SHA256 verified webhook handler (`payment.succeeded` / `payment.failed`) | `200`, `400`, `401`, `404`, `409` |

#### `POST /api/leads` Example
```json
{
  "customerName": "Aarav Sharma",
  "mobileNumber": "9999999999",
  "city": "Bengaluru",
  "serviceId": 1,
  "description": "Need full website redesign and lead funnel setup."
}
```
Response (`201 Created`):
```json
{
  "ok": true,
  "code": "ALLOCATED",
  "message": "Enquiry #1 submitted and automatically distributed to 3 providers.",
  "lead": { "id": 1, "status": "ALLOCATED", "serviceName": "Service 1", ... },
  "assignments": [
    { "providerId": 1, "providerName": "Provider 1", "allocationType": "MANDATORY" },
    { "providerId": 2, "providerName": "Provider 2", "allocationType": "ROTATION" },
    { "providerId": 3, "providerName": "Provider 3", "allocationType": "ROTATION" }
  ]
}
```

#### `POST /api/webhook/payment-success` Example
Required headers:
- `Content-Type: application/json`
- `x-webhook-signature: <hex HMAC-SHA256 of rawBody or "timestamp.rawBody">`
- `x-webhook-timestamp: <unix seconds>` *(optional, enables 5-min replay check)*

```json
{
  "eventId": "evt_m4x9k1_ab12cd34ef56",
  "eventType": "payment.succeeded",
  "orderId": "ord_m4x9k0_12ab34cd56ef",
  "amountCents": 99900,
  "currency": "INR"
}
```

### Protected Endpoints (Require Admin Session Cookie or `x-admin-key` Header)

| Method | Endpoint | Description |
| :--- | :--- | :--- |
| `GET/POST/DELETE` | `/api/admin/auth` | Check status, unlock with `TEST_ADMIN_KEY`, or sign out |
| `GET` | `/api/test/overview` | Quotas, rotation cursors, pending leads, failed emails, payments & webhook events |
| `POST` | `/api/test/bulk-leads` | Run 1 / 10 / 20 simultaneous leads or 5× duplicate race test |
| `POST` | `/api/test/simulate-webhook` | Server-side signed simulator (`payment_succeeded`, `payment_failed`, `duplicate_last_event`, `invalid_signature`) |
| `POST` | `/api/test/toggle-provider` | Toggle provider active/inactive status |
| `POST` | `/api/leads/:id/retry-allocation` | Idempotently retry a `PENDING_ALLOCATION` lead |
| `POST` | `/api/notifications/retry` | Retry single failed notification or `retryAll: true` without duplicating assignments |

---

## Project Structure

```
prisma/
  schema.prisma                     # PostgreSQL schema with unique constraints
  migrations/20261222000000_init/   # SQL migration + CHECK constraints
  seed.ts                           # Idempotent setup (3 services, 8 providers, rules)
src/
  lib/
    allocation-engine.ts            # Pure deterministic round-robin selection
    lead-distribution.ts            # Locked PostgreSQL tx orchestrator
    notification-service.ts         # Post-commit delivery & idempotent retry
    webhook-security.ts             # HMAC-SHA256 & timing-safe verification
    webhook-service.ts              # Idempotent payment webhook processor
    auth.ts                         # Protected /test-tools session & key guard
    realtime.ts                     # Hybrid SSE + DB fingerprint broadcaster
    validation.ts                   # Shared Zod schemas
    utils.ts                        # Normalization & formatting helpers
    prisma.ts                       # Singleton PrismaClient
  app/
    page.tsx                        # Overview & allocation matrix
    request-service/page.tsx        # Feature 1: Public enquiry form
    dashboard/page.tsx              # Features 3 & 4: Live 8-provider dashboard
    test-tools/page.tsx             # Features 5–8: Protected testing panel
    api/...                         # All REST & SSE route handlers
  components/                       # Clean modular React client components
tests/                              # Node built-in unit tests (allocation, HMAC, auth)
scripts/verify-live.mjs             # Live E2E verifier for deployed URL
```
