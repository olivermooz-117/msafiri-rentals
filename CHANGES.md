# Msafiri patch: review fixes + fully clickable demo

Apply over your repo (HEAD 7afec00) with `unzip -o`. No new npm packages; `package.json` and the lockfile are unchanged.

## Review findings fixed
| # | Finding | Fix |
|---|---------|-----|
| 1 | `server/mpesa.ts` imported `undici`, which is only a dev dependency, so production boot could fail | Uses Node's built-in `fetch`; a test guards against re-adding it |
| 2 | Payments could stay `pending_stk` forever | `GET /api/bookings/:id/payment-status` and a 60 s background sweep ask Safaricom (STK Query) and settle or close the attempt; the UI polls it |
| 3 | Money never left: no payouts, no refunds, `disputed` was a dead end | New `payouts` table (migration 005). Completed trips queue a host payout and a deposit refund; late or mismatched payments queue a payment refund; admin resolves disputes (with a deduction) and marks payouts paid. Idempotent via a unique index |
| 4 | Self-declared age, no licence expiry, admin age/licence floors not applied | KYC now takes date of birth and licence expiry; age and experience are computed; booking uses the stricter of vehicle rule and platform setting; licence must be valid through the trip end |
| 5 | Post-trip odometer could be lower than pre-trip; handover allowed before start date | 400 on lower odometer; 409 before start date (demo mode and `ALLOW_EARLY_HANDOVER=true` skip this) |
| 6 | GPS secret compared with `!==` | Constant-time compare |
| 7 | Demo STK push returned 503 without Daraja credentials | Demo mode now reaches the simulated flow |
| 8 | Vite dev server had no `/api` proxy | Proxy added (`VITE_API_PROXY` to change) |
| 9 | Host dashboard never showed blocked dates; `/api/host/vehicles` was demo-only | Blocked dates are returned with vehicles; host route works in all modes |
| 10 | Duplicate plate returned a raw 500 | 409 with a clear message |
| 11 | Admin KYC queue was always empty; Create account form had two phone fields | Both fixed |

## Follow-up fixes (after review)
- Demo payment completion is now one transaction that locks the booking and payment rows and only changes a payment that is still `pending_stk`, so simultaneous success and failure requests cannot disagree (test added).
- `req.session.save()` and `req.session.destroy()` errors are no longer ignored: if the session store fails, register, login and logout return an error instead of a false success (test added).
- README: removed the hard-coded test count, described queued payouts and refunds accurately (an administrator sends the money), listed migrations 001 to 005.
- Existing KYC records: `GET /api/kyc/me` now flags `needsUpdate` for records without date of birth or licence expiry (or with an expired licence). The booking window tells the renter to submit KYC again; the date itself is never sent to the browser. Decision made: existing renters must resubmit KYC once.

## Interactive demo
Sign-in box has one-click **Renter / Host / Admin** buttons in demo mode. Six demo cars across Nairobi, Mombasa and Kisumu so search and filters have something to find.
Renter: search, book, pay (simulated), handover, return, see the refund status.
Host: onboard a vehicle, block and unblock dates, see payouts.
Admin: approve or reject KYC, resolve disputes, mark payouts paid, rates, tracker ping.

## Run the demo
```
cd ~/msafiri-rentals
unzip -o ~/Downloads/msafiri-patch.zip
npm ci
createdb msafiri_dev && createdb msafiri_demo   # two DIFFERENT databases: demo mode refuses to start otherwise
export DEMO_MODE=true
export DATABASE_URL=postgresql://USER:PASS@localhost:5432/msafiri_dev
export DEMO_DATABASE_URL=postgresql://USER:PASS@localhost:5432/msafiri_demo
export SESSION_SECRET=$(openssl rand -hex 24) KYC_ENCRYPTION_KEY=$(openssl rand -base64 32)
npm run dev:api     # terminal 1
npm run dev         # terminal 2, then open http://localhost:5173
```
Demo logins (password `DemoPass123`): renter 254700000001, host 254700000002, admin 254700000003.

## Not covered (still prototype-level)
Real B2C payouts (money is queued; an admin sends it by M-Pesa and marks it paid), custody or escrow of funds, card payments, real photo upload and two-party signatures (inspections are tick-boxes and typed names), KYC document upload and NTSA lookup, SMS/WhatsApp, hour-level availability.

## Tests
`npx vitest run` with `DEMO_DATABASE_URL` pointing at a separate empty database: all tests pass (the demo tests are skipped or fail without `DEMO_DATABASE_URL`).
