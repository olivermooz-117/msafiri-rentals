# Msafiri Rentals

Full-stack car rental marketplace for the Kenyan market, in an advanced prototype stage. Supports vehicle discovery and search across Nairobi, Mombasa, and Kisumu; self-drive, chauffeur-driven, and airport transfer bookings; KYC submissions; host fleet management; administrative operations; booking inspections and digital hire agreements; M-Pesa payment workflows via Safaricom Daraja; and GPS telemetry. It runs end to end as a demo, but it is **not yet ready to handle real customer money**; see Project status below.

## Project status

**Prototype.** The booking, payment-verification, inspection and admin flows work end to end and are covered by automated tests. It is suitable for demos, pilots with trusted users and further development, not for unattended real-money use.

Not built yet:
- **Real payouts:** host payouts and deposit refunds are only *queued*. An administrator sends the money by M-Pesa and marks the payout paid. There is no automatic B2C payout.
- **Escrow or fund custody:** the app does not hold funds in escrow. Deposits are internal accounting only.
- **Card payments.**
- **Inspection photos and signatures:** inspections are tick-boxes and typed names; there is no photo upload or two-party signature.
- **KYC documents and verification:** no ID or licence upload, and no NTSA, immigration or KRA lookup.
- **Notifications:** no SMS, email or WhatsApp, and no password reset.
- **Availability** is by whole day only (no hour-level booking).

## Architecture

### Technology Stack
- **Frontend:** React 19, TypeScript, Vite, Tailwind CSS
- **Backend:** Express.js 4, Node.js, TypeScript (tsx)
- **Database:** PostgreSQL (replaces JSON-file persistence)
- **Authentication:** Server-side sessions with `express-session`, HTTP-only Secure SameSite cookies, CSRF protection, bcrypt password hashing
- **Authorization:** Role-based middleware (`super_admin`, `host`, `renter`)
- **Encryption:** AES-256-GCM authenticated encryption for KYC fields at rest
- **M-Pesa:** Safaricom Daraja OAuth + STK Push with callback verification
- **Testing:** Vitest + Supertest (see `npm test`; the demo tests need `DEMO_DATABASE_URL`)
- **Deployment:** Render (backend), Vercel (frontend)

### Directory Structure
```
msafiri-rentals/
├── server.ts              # Express app entry point
├── server/
│   ├── auth.ts            # Authentication routes (register, login, logout, setup-admin)
│   ├── crypto.ts          # AES-256-GCM encryption for KYC fields
│   ├── db.ts              # PostgreSQL connection pool & query helpers
│   ├── middleware.ts      # Auth, CSRF, validation, error-handling middleware
│   ├── migrate.ts         # Database migration runner
│   ├── mpesa.ts           # Safaricom Daraja client (OAuth, STK push, query, callbacks)
│   ├── store.ts           # PostgreSQL data access layer (replaces JSON store)
│   └── validation.ts      # Zod input validation schemas
├── server/migrations/
│   ├── 001_initial.sql    # PostgreSQL schema (users, vehicles, bookings, KYC, payments, etc.)
│   ├── 002_booking_delivery_fee.sql
│   ├── 003_validate_dropoff_city.sql
│   ├── 004_structured_inspection_damage.sql
│   └── 005_payouts_and_kyc_dates.sql  # payouts queue, KYC date of birth + licence expiry
├── src/
│   ├── App.tsx            # React frontend with auth state & protected routes
│   ├── components/        # React components (BookingModal, KycModal, AdminView, etc.)
│   ├── types/marketplace.ts # Shared TypeScript types
│   └── utils/format.ts    # Currency & date formatting
├── tests/                 # Vitest + Supertest integration tests
├── render.yaml            # Render backend service config
├── vercel.json            # Vercel frontend API proxy config
├── package.json
├── vitest.config.ts
└── .env.example           # Environment variable placeholders
```

## Local Development Setup

### Prerequisites
- Node.js 20+
- PostgreSQL 13+
- `openssl` (for generating secrets)

### 1. Install dependencies
```bash
npm install
```

### 2. Generate secrets
```bash
openssl rand -base64 32   # SESSION_SECRET (32 bytes)
openssl rand -base64 32   # KYC_ENCRYPTION_KEY (32 bytes)
```

### 3. Configure environment
Copy `.env.example` to `.env` and fill in values:
```bash
cp .env.example .env
```

Required variables:
| Variable | Description |
|----------|-------------|
| `DATABASE_URL` | PostgreSQL connection string |
| `SESSION_SECRET` | Session signing secret (min 32 chars) |
| `KYC_ENCRYPTION_KEY` | 32-byte base64-encoded encryption key |
| `ADMIN_SETUP_TOKEN` | One-time token to create first super_admin |
| `GPS_WEBHOOK_SECRET` | Secret for GPS telemetry webhook auth |
| `DARAJA_ENV` | `sandbox` or `production` |
| `DEMO_MODE` | Set to `true` to run the site in demonstration mode (isolated demo database) |
| `DEMO_DATABASE_URL` | Required when `DEMO_MODE=true`: PostgreSQL connection string for the dedicated demo database |
| `DARAJA_CONSUMER_KEY` | Safaricom Daraja consumer key |
| `DARAJA_CONSUMER_SECRET` | Safaricom Daraja consumer secret |
| `DARAJA_SHORTCODE` | Daraja paybill/shortcode |
| `DARAJA_PASSKEY` | Daraja passkey |
| `DARAJA_CALLBACK_URL` | Public HTTPS callback URL for M-Pesa |
| `CORS_ORIGIN` | Frontend origin (e.g. `https://your-app.vercel.app`) |

### 4. Set up PostgreSQL
```bash
createdb msafiri_dev
# Run migrations via the server startup (automatic)
```

### 5. Start the backend
```bash
npm run dev:api   # watches server.ts
# or
npm run start     # production start
```

### 6. Start the frontend
```bash
npm run dev       # Vite dev server on :5173
```

### 7. Create the first super_admin
```bash
curl -X POST http://localhost:3000/api/auth/setup-admin \
  -H "Content-Type: application/json" \
  -H "X-Admin-Setup-Token: <your ADMIN_SETUP_TOKEN>" \
  -d '{"fullName":"Admin One","phone":"254700000000","email":"admin@example.co.ke","password":"AdminPass123"}'
```
Then rotate `ADMIN_SETUP_TOKEN` immediately.

## Demonstration Mode

The site can be run in a controlled **demonstration mode** (`DEMO_MODE=true`) so visitors can explore the renter, host, and administrator workflows without real money, real identity verification, or live Safaricom/Daraja integration.

### How it works
- When `DEMO_MODE=true`, the backend connects exclusively to the database given by `DEMO_DATABASE_URL`. Demo data never touches the production/development database (`DATABASE_URL`).
- If `DEMO_MODE=true` but `DEMO_DATABASE_URL` is not set, the server refuses to start (it will not fall back to the production database).
- A deterministic set of demonstration accounts and sample data is seeded into the demo database on startup. The seed is idempotent: restarting the server does not duplicate data.
- A banner in the UI reads: **"DEMONSTRATION MODE — All bookings, payments, verification decisions, and tracking events are simulated. No real money or external verification is involved."**

### Running the demonstration
```bash
# 1. Create two DIFFERENT databases: a normal one and a dedicated demo one
#    (never point the demo one at production; the server refuses to start if both are the same)
createdb msafiri_dev
createdb msafiri_demo

# 2. Configure environment
cp .env.example .env
# Set these in .env:
# DEMO_MODE=true
# DATABASE_URL=postgresql://msafiri:msafiri_dev_password@localhost:5432/msafiri_dev
# DEMO_DATABASE_URL=postgresql://msafiri:msafiri_dev_password@localhost:5432/msafiri_demo

# 3. Run migrations against the demo database
DEMO_MODE=true DEMO_DATABASE_URL=... npx tsx server/migrate.ts
# (or start the server, which runs migrations + demo seed automatically)

# 4. Start the backend
DEMO_MODE=true DEMO_DATABASE_URL=... npm run start

# 5. Start the frontend (it proxies /api to http://localhost:3000)
npm run dev
```

Open http://localhost:5173, click **Sign in**, and use the one-click **Renter / Host / Admin** buttons
(demo accounts: phones `254700000001` / `254700000002` / `254700000003`, password `DemoPass123`).

### Demonstration accounts
All accounts below exist only in the demo database and use the password `DemoPass123`.

| Role | Phone | Email | Purpose |
|------|-------|-------|---------|
| Renter | `254700000001` | `renter.demo@msafiri.example` | Browse fleet, book, simulate payment, trips & inspections |
| Host | `254700000002` | `host.demo@msafiri.example` | View own vehicles, register a demo vehicle, block dates |
| Super Administrator | `254700000003` | `admin.demo@msafiri.example` | Review KYC, update settings, send demo telemetry, view all bookings |

### What is simulated
- M-Pesa payments: the STK push is accepted without calling Safaricom; a separate "complete payment" action simulates success or failure. No money moves and no receipt represents a real transaction.
- KYC verification: admin approval/rejection produces a simulated status, not a real-world identity verification.
- GPS telemetry: the admin "Send Demo Tracker Ping" records a simulated event; no real tracking hardware is involved.
- Deposits and payouts: when a trip is completed the app queues a host payout and a deposit refund (reduced by any deduction an admin sets when resolving a dispute). **No money is actually sent.** In the real product an administrator pays the amount by M-Pesa and then marks the payout paid; the deposit shows as released only after the refund is marked paid.

### What is NOT part of the demonstration
- Real Safaricom Daraja / M-Pesa transactions (STK push, callbacks, B2C payouts) — kept separate behind the production Daraja integration.
- Real escrow or automatic (B2C) refunds and host payouts. Payouts are only queued; an administrator sends the money by hand.
- Real NTSA, immigration, or KRA identity verification.
- Real GPS tracking hardware.
- Inspection photo uploads / cloud storage (the checklist is a demonstration record with six photo-evidence checkboxes).

### Demo-mode API endpoints
| Method | Path | Description (demo only) |
|--------|------|-------------------------|
| GET | `/api/demo/status` | Returns `{ demoMode: true }` |
| POST | `/api/mpesa/demo/complete-payment` | Simulate payment success/failure for an awaiting-payment booking |
| GET | `/api/admin/bookings` | All demo bookings (super admin) |
| POST | `/api/demo/telemetry` | Record a simulated tracker event (super admin) |

Outside demonstration mode (`DEMO_MODE` not `true`), all of the above return `404`, confirming demo functionality is isolated.

## Database Migrations

Schema is defined by the numbered files in `server/migrations/` (001 to 005). Migrations run automatically on server startup via `runMigrations()`. A `schema_migrations` table tracks applied migrations.

Tables: `users`, `hubs`, `vehicles`, `vehicle_availability_blocks`, `bookings`, `kyc_submissions`, `mpesa_transactions`, `inspection_checklists`, `gps_telemetry_events`, `payouts`, `platform_settings`, `audit_logs`, `sessions`, `schema_migrations`.

## Authentication Architecture

- Sessions stored in PostgreSQL (`connect-pg-simple`)
- Session cookie: `msafiri.sid`, HTTP-only, Secure (production), SameSite=Lax (dev) / None (prod)
- Session TTL: 24 hours
- CSRF token issued on login/register, required on all state-changing requests via `X-CSRF-Token` header
- Rate limiting: 10 auth attempts per 15 min per IP; 300 API requests per 10 min per IP
- Roles: `renter`, `host`, `super_admin`
- First `super_admin` created via protected `/api/auth/setup-admin` with `X-Admin-Setup-Token`
- Passwords hashed with bcrypt (cost 12)

## API Endpoints

### Public
| Method | Path | Description |
|--------|------|-------------|
| GET | `/api/health` | Health check |
| GET | `/api/bootstrap` | Public reference data (hubs, vehicles, settings) — no KYC/bookings/users |
| POST | `/api/auth/register` | Register renter or host |
| POST | `/api/auth/login` | Login (phone + password) |
| POST | `/api/auth/logout` | Logout (requires session + CSRF) |
| GET | `/api/auth/me` | Current session user (requires session) |
| GET | `/api/auth/csrf-token` | Get CSRF token (requires session) |
| POST | `/api/auth/setup-admin` | Create first super_admin (one-time, token-protected) |

### Authenticated (any role)
| Method | Path | Description |
|--------|------|-------------|
| GET | `/api/vehicles` | List active vehicles |
| GET | `/api/bookings` | Current user's bookings |
| POST | `/api/bookings` | Create booking (requires verified KYC for self-drive) |
| POST | `/api/kyc` | Submit KYC (sensitive fields encrypted at rest) |
| GET | `/api/kyc/me` | Current user's KYC submissions (safe summary only) |
| POST | `/api/mpesa/stk-push` | Initiate M-Pesa STK push (pending until callback) |
| POST | `/api/bookings/:id/inspections` | Submit pre/post-trip inspection |

### Admin only (`super_admin`)
| Method | Path | Description |
|--------|------|-------------|
| GET | `/api/kyc` | List all KYC submissions (decrypted identity fields) |
| PATCH | `/api/kyc/:id` | Approve/reject KYC (audit logged) |
| POST | `/api/vehicles` | Add vehicle to fleet |
| PATCH | `/api/vehicles/:id/availability` | Block/unblock vehicle dates |
| PATCH | `/api/admin/settings` | Update platform settings |
| GET | `/api/admin/audit-logs` | View audit log |
| POST | `/api/admin/expire-pending-payments` | Cancel timed-out pending payments |

### Webhooks
| Method | Path | Auth | Description |
|--------|------|------|-------------|
| POST | `/api/mpesa/callback` | None (idempotent by checkout_request_id) | Safaricom Daraja payment callback |
| POST | `/api/webhooks/gps-telemetry` | `X-GPS-Webhook-Token` header | GPS telemetry from authenticated trackers |

## KYC Data Protection

- Sensitive fields (full name, phone, email, ID/passport, license, KRA PIN, IDP) encrypted at rest with AES-256-GCM
- Encryption key from `KYC_ENCRYPTION_KEY` env var, validated at startup (must be 32 bytes)
- Decrypted fields never returned to non-admin clients
- Only `super_admin` can view/approve/reject KYC
- All KYC decisions audit-logged with actor, action, and target
- Self-drive bookings require a `verified` KYC record with eligible age and license experience

## Booking Logic (Server-Side)

- All pricing calculated server-side; frontend totals never trusted
- Overlapping reservations prevented via `pg_advisory_xact_lock` + row-level overlap check inside a transaction
- Concurrent booking attempts: exactly one succeeds, others receive 409
- Blocked dates (maintenance/walk-in) enforced
- Self-drive requires verified KYC + minimum age + minimum license years
- Chauffeur fees, weekly discounts, relocation fees, security deposits computed server-side
- Booking statuses: `awaiting_payment`, `confirmed`, `active_trip`, `completed`, `disputed`, `cancelled`
- Only non-cancelling statuses block availability

## M-Pesa Daraja Integration

- Sandbox by default (`DARAJA_ENV=sandbox`); set `production` for live
- OAuth access token cached with expiry refresh
- STK Push creates `pending_stk` transactions; no receipt generated, no status marked settled
- Booking confirmed **only** after verified successful callback (`ResultCode: 0`)
- Callbacks idempotent: duplicate/delayed callbacks acknowledged without re-applying
- Failed callbacks mark transaction `failed`; booking remains `awaiting_payment`
- STK Query available for reconciliation
- Payment timeout: pending bookings auto-cancelled after `PAYMENT_TIMEOUT_MINUTES` (default 30)
- Security deposits are collected with the booking and tracked as internal accounting (`pending` / `claimed` / `released`); no third-party escrow is claimed. Refunds and host payouts are queued for an administrator to send

**If Daraja credentials are unavailable:** STK push is recorded as pending with a `darajaConfigured: false` response. Configure `DARAJA_CONSUMER_KEY`, `DARAJA_CONSUMER_SECRET`, `DARAJA_SHORTCODE`, `DARAJA_PASSKEY`, and `DARAJA_CALLBACK_URL` to enable live STK push.

## GPS Telemetry

- Webhook authenticated via `X-GPS-Webhook-Token` header matching `GPS_WEBHOOK_SECRET`
- Input validation: lat (-90 to 90), lng (-180 to 180), speed (0 to 300 km/h), vehicle ID must exist
- Rate limited (60/min)
- All events audit-logged
- Simulated/test data is clearly identified; no live tracker integration claimed unless configured

## Deployment

### Backend (Render)
See `render.yaml`. Required Render environment variables: `NODE_ENV=production`, `DATABASE_URL`, `SESSION_SECRET`, `KYC_ENCRYPTION_KEY`, `ADMIN_SETUP_TOKEN`, `GPS_WEBHOOK_SECRET`, `CORS_ORIGIN`, `DARAJA_*`, `GPS_WEBHOOK_SECRET`. Health check: `GET /health`.

### Frontend (Vercel)
See `vercel.json`. API routes proxied to Render backend. Set `CORS_ORIGIN` on backend to your Vercel URL.

**Do not** place backend secrets in Vercel frontend environment variables.

### Build & Start
```bash
npm run build     # Vite production build (output: dist/)
npm run start     # tsx server.ts
npm run lint      # TypeScript typecheck (tsc --noEmit)
npm test          # Vitest test suite
```

## Testing

```bash
npm test
```

Test coverage: authentication (login, invalid creds, logout, role-based access), KYC (valid/invalid/encrypted/admin review/self-drive rejection), bookings (valid/invalid dates/overlap/concurrent/blocked/pricing), payments (callback success/failure/duplicate/invalid/pre-settlement), database (persistence/rollback/referential integrity/connection failure).

## Known Limitations

1. **Single-instance sessions:** `connect-pg-simple` stores sessions in PostgreSQL, safe for multiple instances behind a load balancer with sticky sessions or shared session table.
2. **No escrow and no automatic payouts:** Security deposits are tracked as internal accounting (`pending` / `claimed` / `released`), not custodial escrow. Host payouts and refunds are queued in the `payouts` table; an administrator must send the money and mark it paid.
6. **Existing KYC records need resubmitting:** records created before migration 005 have no date of birth or licence expiry. Such renters see a message in the booking window and must submit KYC again; an admin then re-verifies it.
3. **M-Pesa sandbox only:** Live Daraja requires credentials and a public HTTPS callback URL.
4. **No live GPS tracker:** GPS webhook accepts simulated/test data from authenticated sources only.
5. **File uploads not implemented:** Inspection photos are stored as boolean flags, not actual file uploads.

## Production Launch Checklist

- [ ] `DATABASE_URL` points to managed PostgreSQL (not localhost)
- [ ] `SESSION_SECRET` and `KYC_ENCRYPTION_KEY` generated with `openssl rand -base64 32`
- [ ] `ADMIN_SETUP_TOKEN` used once to create super_admin, then rotated/removed
- [ ] `DARAJA_ENV=production` with real credentials (or clearly document sandbox-only)
- [ ] `DARAJA_CALLBACK_URL` is a public HTTPS URL
- [ ] `CORS_ORIGIN` set to production frontend URL
- [ ] `GPS_WEBHOOK_SECRET` set to a strong random value
- [ ] `NODE_ENV=production`
- [ ] Backend deployed to Render, frontend to Vercel
- [ ] `vercel.json` points to actual Render backend (not placeholder)
- [ ] `npm run build` passes
- [ ] `npm run lint` passes
- [ ] `npm test` passes (set `DEMO_DATABASE_URL` to a separate empty database)
- [ ] No secrets in `.env`, `.env*` not committed (see `.gitignore`)
- [ ] `.env.example` contains only placeholder values
