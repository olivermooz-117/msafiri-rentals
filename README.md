# Msafiri Rentals

Production-ready full-stack car rental platform for the Kenyan market. Supports vehicle discovery and search across Nairobi, Mombasa, and Kisumu; self-drive, chauffeur-driven, and airport transfer bookings; KYC submissions; host fleet management; administrative operations; booking inspections and digital hire agreements; M-Pesa payment workflows via Safaricom Daraja; and GPS telemetry.

## Architecture

### Technology Stack
- **Frontend:** React 19, TypeScript, Vite, Tailwind CSS
- **Backend:** Express.js 4, Node.js, TypeScript (tsx)
- **Database:** PostgreSQL (replaces JSON-file persistence)
- **Authentication:** Server-side sessions with `express-session`, HTTP-only Secure SameSite cookies, CSRF protection, bcrypt password hashing
- **Authorization:** Role-based middleware (`super_admin`, `host`, `renter`)
- **Encryption:** AES-256-GCM authenticated encryption for KYC fields at rest
- **M-Pesa:** Safaricom Daraja OAuth + STK Push with callback verification
- **Testing:** Vitest + Supertest (30 tests)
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
│   └── 001_initial.sql    # PostgreSQL schema (users, vehicles, bookings, KYC, payments, etc.)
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

## Database Migrations

Schema is defined in `server/migrations/001_initial.sql`. Migrations run automatically on server startup via `runMigrations()`. A `schema_migrations` table tracks applied migrations.

Tables: `users`, `hubs`, `vehicles`, `vehicle_availability_blocks`, `bookings`, `kyc_submissions`, `mpesa_transactions`, `inspection_checklists`, `gps_telemetry_events`, `platform_settings`, `audit_logs`, `sessions`, `schema_migrations`.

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
- Security deposits tracked as internal accounting (`held_in_escrow`); no third-party escrow claimed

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
2. **No third-party escrow:** Security deposits are tracked as internal accounting (`held_in_escrow` / `released` / `claimed`), not actual custodial escrow.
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
- [ ] `npm test` passes (30 tests)
- [ ] No secrets in `.env`, `.env*` not committed (see `.gitignore`)
- [ ] `.env.example` contains only placeholder values
