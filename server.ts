import 'dotenv/config';
import express from 'express';
import session from 'express-session';
import rateLimit from 'express-rate-limit';
import helmet from 'helmet';
import cors from 'cors';
import { validateEncryptionKey } from './server/crypto.ts';
import authRoutes from './server/auth.ts';
import { runMigrations } from './server/migrate.ts';
import { query, withTransaction } from './server/db.ts';
import { createRequire } from 'node:module';
import {
  darajaConfigured,
  darajaEnv,
  getAccessToken,
  normalizeMsisdn,
  parseCallback,
  mpesaReceiptFromCallback,
  stkPush,
  stkQuery,
  type StkPushResult,
} from './server/mpesa.ts';
import {
  errorHandler,
  notFound,
  requireAuth,
  requireAdmin,
  requireHost,
  requireRenter,
  requireCsrf,
  validationMiddleware,
  asyncHandler,
  AuthenticatedRequest,
} from './server/middleware.ts';
import {
  getUserByPhone,
  getUserById,
  createUser,
  countSuperAdmins,
  createKyc,
  getKycsByUser,
  getKycById,
  getAllKycs,
  decryptKyc,
  updateKycStatus,
  getHubs,
  getVehicles,
  getVehicleById,
  createVehicle,
  updateVehicleAvailability,
  createBooking,
  getBookingsByUser,
  getBookingById,
  createTransaction,
  getTransactionByCheckoutRequestId,
  updateTransactionStatus,
  getSettings,
  updateSettings,
  createTelemetryEvent,
  getTelemetryEvents,
  createAuditLog,
  getAuditLogs,
  closeDb,
  getDbPool,
  type User,
  type Booking,
  type KycSubmission,
  type MpesaTransaction,
  type Vehicle,
  type City,
  type HireMode,
  type InspectionChecklist,
  type GpsTelemetryEvent,
  type PlatformSettings,
} from './server/store.ts';
import {
  kycSubmissionSchema,
  kycDecisionSchema,
  vehicleSchema,
  availabilityPatchSchema,
  bookingSchema,
  inspectionSchema,
  settingsPatchSchema,
  mpesaStkPushSchema,
  gpsTelemetrySchema,
} from './server/validation.ts';

function enumerateDateRange(startDate: string, endDate: string): string[] {
  const start = new Date(`${startDate}T00:00:00Z`);
  const end = new Date(`${endDate}T00:00:00Z`);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end < start) {
    return [];
  }
  const dates: string[] = [];
  const cursor = new Date(start);
  while (cursor <= end && dates.length < 90) {
    dates.push(cursor.toISOString().slice(0, 10));
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return dates;
}

function getRelocationFee(
  pickupCity: City,
  dropoffCity: City,
  settings: PlatformSettings
): number {
  if (pickupCity === dropoffCity) return 0;
  const pair = [pickupCity, dropoffCity].sort().join('-');
  if (pair === 'Mombasa-Nairobi') return settings.nairobiMombasaRelocationKes;
  if (pair === 'Kisumu-Nairobi') return settings.nairobiKisumuRelocationKes;
  return settings.mombasaKisumuRelocationKes;
}

const PORT = Number(process.env.PORT ?? 3000);
const NODE_ENV = process.env.NODE_ENV ?? 'development';
const isProduction = NODE_ENV === 'production';
const APP_URL = process.env.APP_URL ?? 'http://localhost:5173';
const CORS_ORIGIN = process.env.CORS_ORIGIN ?? APP_URL;
const SESSION_SECRET = process.env.SESSION_SECRET;
if (!SESSION_SECRET || SESSION_SECRET.length < 32) {
  throw new Error('SESSION_SECRET must be set and at least 32 characters long.');
}
const DATABASE_URL = process.env.DATABASE_URL;
const usePostgres = Boolean(DATABASE_URL);
if (usePostgres) {
  validateEncryptionKey();
}

const app = express();
app.set('trust proxy', 1);

app.use(
  helmet({
    contentSecurityPolicy: false,
    crossOriginEmbedderPolicy: false,
  })
);

app.use(
  cors({
    origin: CORS_ORIGIN,
    credentials: true,
    methods: ['GET', 'POST', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'X-CSRF-Token', 'X-Admin-Setup-Token', 'X-GPS-Webhook-Token'],
  })
);

app.use(express.json({ limit: '4mb' }));

let pgStore: any;
if (usePostgres) {
  const require = createRequire(import.meta.url);
  const pgSession = require('connect-pg-simple');
  const PGStore = pgSession(session);
  pgStore = new PGStore({
    pool: getDbPool(),
    tableName: 'sessions',
    createTableIfMissing: false,
  });
}

app.use(
  session({
    name: 'msafiri.sid',
    secret: SESSION_SECRET,
    store: pgStore,
    resave: false,
    saveUninitialized: false,
    cookie: {
      httpOnly: true,
      secure: isProduction,
      sameSite: isProduction ? 'none' : 'lax',
      maxAge: 1000 * 60 * 60 * 24,
      path: '/',
    },
  })
);

const apiLimiter = rateLimit({
  windowMs: 1000 * 60 * 10,
  max: process.env.NODE_ENV === 'test' ? 100000 : 300,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many requests. Please try again later.' },
});
const authLimiter = rateLimit({
  windowMs: 1000 * 60 * 15,
  max: process.env.NODE_ENV === 'test' ? 100000 : 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many authentication attempts. Please try again later.' },
});

app.use('/api', apiLimiter);
app.use('/api/auth/login', authLimiter);
app.use('/api/auth/register', authLimiter);

app.use('/api/auth', authRoutes);

// ---------- Public bootstrap (reference data only, no KYC/bookings/transactions/users) ----------
app.get(
  '/api/bootstrap',
  asyncHandler(async (_req, res) => {
    const [hubs, vehicles, settings] = await Promise.all([
      getHubs(),
      getVehicles(),
      getSettings(),
    ]);
    res.json({
      hubs,
      vehicles,
      settings: {
        commissionPct: settings.commissionPct,
        nairobiMombasaRelocationKes: settings.nairobiMombasaRelocationKes,
        nairobiKisumuRelocationKes: settings.nairobiKisumuRelocationKes,
        mombasaKisumuRelocationKes: settings.mombasaKisumuRelocationKes,
        minSelfDriveAgeEconomy: settings.minSelfDriveAgeEconomy,
        minSelfDriveAge4x4: settings.minSelfDriveAge4x4,
        minLicenseYears: settings.minLicenseYears,
      },
    });
  })
);

// ---------- KYC (authenticated) ----------
app.post(
  '/api/kyc',
  requireAuth,
  requireCsrf,
  validationMiddleware(kycSubmissionSchema),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const input = req.body as {
      userType: 'Kenyan Resident' | 'International Tourist';
      fullName: string;
      phone: string;
      email?: string;
      idOrPassportNumber: string;
      licenseNumber: string;
      licenseIssueDate: string;
      age: number;
      kraPin?: string;
      idpNumber?: string;
    };
    const settings = await getSettings();

    const issued = new Date(input.licenseIssueDate);
    const now = new Date();
    const yearsExperience = Math.max(
      0,
      Math.floor((now.getTime() - issued.getTime()) / (1000 * 60 * 60 * 24 * 365.25))
    );
    const parsedAge = Number(input.age ?? 25);

    if (yearsExperience < settings.minLicenseYears) {
      res.status(422).json({
        error: `NTSA compliance requires at least ${settings.minLicenseYears} years of active driving license history (found ${yearsExperience} yrs).`,
      });
      return;
    }
    if (parsedAge < settings.minSelfDriveAgeEconomy) {
      res.status(422).json({
        error: `Minimum self-drive age in Kenya is ${settings.minSelfDriveAgeEconomy} years.`,
      });
      return;
    }

    const submission = await createKyc({
      userId: req.session.userId!,
      userType: input.userType,
      fullName: input.fullName,
      phone: input.phone,
      email: input.email ?? '',
      idOrPassportNumber: input.idOrPassportNumber,
      licenseNumber: input.licenseNumber,
      licenseIssueDate: input.licenseIssueDate,
      age: parsedAge,
      yearsExperience,
      kraPin: input.kraPin,
      idpNumber: input.idpNumber,
    });
    res.status(201).json({
      id: submission.id,
      userType: submission.userType,
      status: submission.status,
      submittedAt: submission.submittedAt,
    });
  })
);

app.get(
  '/api/kyc/me',
  requireAuth,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const mine = await getKycsByUser(req.session.userId!);
    res.json(
      mine.map((k) => ({
        id: k.id,
        userType: k.userType,
        status: k.status,
        submittedAt: k.submittedAt,
        notes: k.notes,
      }))
    );
  })
);

// Admin: list all KYC submissions with decrypted identity fields (admin only).
app.get(
  '/api/kyc',
  requireAdmin,
  asyncHandler(async (_req, res) => {
    const all = await getAllKycs();
    const decrypted = await Promise.all(all.map(decryptKyc));
    res.json(decrypted);
  })
);

// Admin: review / approve / reject KYC.
app.patch(
  '/api/kyc/:id',
  requireAdmin,
  requireCsrf,
  validationMiddleware(kycDecisionSchema),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const { status, notes } = req.body as { status: string; notes?: string };
    const updated = await updateKycStatus(
      req.params.id,
      status as KycSubmission['status'],
      notes,
      req.session.userId,
      req.session.role
    );
    res.json({ id: updated.id, status: updated.status });
  })
);

// ---------- Vehicles ----------
app.get(
  '/api/vehicles',
  asyncHandler(async (_req, res) => {
    res.json(await getVehicles());
  })
);

app.post(
  '/api/vehicles',
  requireHost,
  requireCsrf,
  validationMiddleware(vehicleSchema),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const vehicle = await createVehicle(req.body as any, req.user!.id);
    res.status(201).json(vehicle);
  })
);

app.patch(
  '/api/vehicles/:id/availability',
  requireHost,
  requireCsrf,
  validationMiddleware(availabilityPatchSchema),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const { date, action } = req.body as { date: string; action: 'block' | 'unblock' };
    const vehicle = await updateVehicleAvailability(
      req.params.id,
      date,
      action,
      req.user!.id,
      req.user!.role === 'super_admin'
    );
    if (!vehicle) {
      res.status(404).json({ error: 'Vehicle not found.' });
      return;
    }
    res.json(vehicle);
  })
);

// ---------- Bookings ----------
app.get(
  '/api/bookings',
  requireAuth,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    res.json(await getBookingsByUser(req.session.userId!));
  })
);

app.post(
  '/api/bookings',
  requireAuth,
  requireCsrf,
  validationMiddleware(bookingSchema),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const {
      vehicleId, renterName, renterPhone, kycId, pickupHub, dropoffCity,
      dropoffHub, hireMode, startDate, endDate,
    } = req.body as {
      vehicleId: string; renterName: string; renterPhone: string; kycId?: string;
      pickupHub: string; dropoffCity: City; dropoffHub: string;
      hireMode: HireMode; startDate: string; endDate: string;
    };

    const settings = await getSettings();
    const vehicle = await getVehicleById(vehicleId);
    if (!vehicle) {
      res.status(404).json({ error: 'Selected vehicle not found.' });
      return;
    }

    if (!vehicle.supportedModes.includes(hireMode)) {
      res.status(400).json({ error: 'Selected hire mode is not supported by this vehicle.' });
      return;
    }

    const requestedDates = enumerateDateRange(startDate, endDate);
    if (requestedDates.length === 0) {
      res.status(400).json({ error: 'End date must be on or after start date.' });
      return;
    }
    if (requestedDates.length > 90) {
      res.status(400).json({ error: 'Rental period cannot exceed 90 days.' });
      return;
    }

    // Host-blocked / maintenance dates.
    const blockedConflict = await queryOne<{ blocked_date: string }>(
      `SELECT blocked_date FROM vehicle_availability_blocks
       WHERE vehicle_id = $1 AND blocked_date = ANY($2::date[])
       LIMIT 1`,
      [vehicleId, requestedDates]
    );
    if (blockedConflict) {
      res.status(409).json({
        error: `Vehicle ${vehicle.plateNumber} is unavailable on ${blockedConflict.blocked_date}.`,
      });
      return;
    }

    // Self-drive requires verified + eligible KYC.
    if (hireMode === 'Self-Drive') {
      if (!kycId) {
        res.status(422).json({ error: 'A verified KYC record is required for Self-Drive rentals.' });
        return;
      }
      const kyc = await getKycById(kycId);
      if (!kyc) {
        res.status(404).json({ error: 'KYC record not found.' });
        return;
      }
      if (kyc.status !== 'verified') {
        res.status(422).json({ error: 'Self-Drive requires a Verified KYC record.' });
        return;
      }
      if (kyc.age < vehicle.minAge) {
        res.status(422).json({ error: `${vehicle.model} requires minimum renter age ${vehicle.minAge} for Self-Drive.` });
        return;
      }
      if (kyc.yearsExperience < vehicle.minLicenseYears) {
        res.status(422).json({ error: `${vehicle.model} requires at least ${vehicle.minLicenseYears} years licensed driving experience.` });
        return;
      }
    }

    // Server-side pricing (frontend totals are never trusted).
    const days = Math.max(1, requestedDates.length - 1 || 1);
    const discountMultiplier = days >= 7 ? 1 - vehicle.weeklyDiscountPct / 100 : 1;
    const baseSubtotalKes = Math.round(days * vehicle.dailyRateKes * discountMultiplier);
    const chauffeurFeeKes = hireMode === 'Chauffeur-Driven' ? days * vehicle.chauffeurDailyKes : 0;
    const targetDropCity = dropoffCity ?? vehicle.city;
    const isOneWay = targetDropCity !== vehicle.city;
    const relocationFeeKes = getRelocationFee(vehicle.city, targetDropCity, settings);
    const depositKes = hireMode === 'Airport Transfer' ? 0 : vehicle.securityDepositKes;
    const rentalGross = baseSubtotalKes + chauffeurFeeKes + relocationFeeKes;
    const platformCommissionKes = Math.round(rentalGross * (settings.commissionPct / 100));
    const totalChargedKes = rentalGross + depositKes;

    let booking;
    try {
      booking = await createBooking(
        {
          vehicleId,
          renterId: req.session.userId!,
          renterName,
          renterPhone,
          kycId: hireMode === 'Self-Drive' ? kycId : undefined,
          pickupHub,
          dropoffCity,
          dropoffHub,
          hireMode,
          startDate,
          endDate,
        },
        {
          days,
          baseSubtotalKes,
          chauffeurFeeKes,
          relocationFeeKes,
          depositKes,
          platformCommissionKes,
          totalChargedKes,
        },
        {
          plateNumber: vehicle.plateNumber,
          city: vehicle.city,
          make: vehicle.make,
          model: vehicle.model,
          year: vehicle.year,
        }
      );
    } catch (err) {
      if (err instanceof Error && err.message === 'BOOKING_OVERLAP') {
        res.status(409).json({
          error: `Vehicle ${vehicle.plateNumber} is already reserved for overlapping dates.`,
        });
        return;
      }
      throw err;
    }
    res.status(201).json(booking);
  })
);

function queryOne<T = unknown>(sql: string, params: unknown[] = []): Promise<T | null> {
  return (async () => {
    const rows = await query<T>(sql, params);
    return rows.length ? rows[0] : null;
  })();
}

// ---------- M-Pesa STK push ----------
app.post(
  '/api/mpesa/stk-push',
  requireAuth,
  requireCsrf,
  validationMiddleware(mpesaStkPushSchema),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const { bookingId, phone, channel } = req.body as {
      bookingId: string; phone?: string; channel: 'M-Pesa Express' | 'International Card';
    };
    const booking = await getBookingById(bookingId);
    if (!booking) {
      res.status(404).json({ error: 'Booking not found.' });
      return;
    }
    const user = await getUserById(req.session.userId!);
    if (booking.renterPhone !== (user?.phone ?? '')) {
      res.status(403).json({ error: 'Not your booking.' });
      return;
    }
    if (booking.status !== 'awaiting_payment') {
      res.status(400).json({ error: 'Booking is not awaiting payment.' });
      return;
    }

    const normalizedPhone = normalizeMsisdn(phone ?? booking.renterPhone);
    if (normalizedPhone.length < 12 && channel !== 'International Card') {
      res.status(400).json({ error: 'Enter a valid Kenyan Safaricom number.' });
      return;
    }

    // Server-side amount validation: the amount pushed must equal the
    // booking's server-computed total. Frontend totals are never trusted.
    const pushAmount = booking.totalChargedKes;
    const txChannel = channel ?? 'M-Pesa Express';
    const checkoutRequestId = `ws_CO_${Date.now()}_${Math.floor(100 + Math.random() * 900)}`;

    const rentalTx = await createTransaction({
      bookingId: booking.id,
      phone: normalizedPhone,
      amountKes: pushAmount - booking.depositKes,
      channel: txChannel,
      txType: 'Booking Payment',
      checkoutRequestId,
    });

    let depositTx: MpesaTransaction | undefined;
    if (booking.depositKes > 0) {
      depositTx = await createTransaction({
        bookingId: booking.id,
        phone: normalizedPhone,
        amountKes: booking.depositKes,
        channel: txChannel,
        txType: 'Security Deposit Escrow',
        checkoutRequestId: `${checkoutRequestId}_DEP`,
      });
    }

    let darajaResult: StkPushResult | null = null;
    let darajaError: string | null = null;
    if (darajaConfigured()) {
      try {
        darajaResult = await stkPush({
          phone: normalizedPhone,
          amountKes: pushAmount,
          checkoutRequestId,
          accountReference: booking.agreementCode,
          transactionDesc: `Msafiri booking ${booking.agreementCode}`,
        });
      } catch (err) {
        darajaError = err instanceof Error ? err.message : 'Daraja STK push failed.';
      }
    } else {
      darajaError =
        'Daraja credentials not configured. Transaction recorded as pending; configure DARAJA_* env vars to send the live STK push.';
    }

    res.json({
      bookingId: booking.id,
      checkoutRequestId,
      darajaConfigured: darajaConfigured(),
      darajaResult,
      darajaError,
      rentalTransaction: rentalTx,
      depositTransaction: depositTx,
      message: 'STK Push initiated. Awaiting Safaricom callback confirmation.',
    });
  })
);

// ---------- Inspections ----------
app.post(
  '/api/bookings/:id/inspections',
  requireAuth,
  requireCsrf,
  validationMiddleware(inspectionSchema),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const booking = await getBookingById(req.params.id);
    if (!booking) {
      res.status(404).json({ error: 'Booking not found.' });
      return;
    }
    const user = await getUserById(req.session.userId!);
    if (booking.renterPhone !== (user?.phone ?? '')) {
      res.status(403).json({ error: 'Not your booking.' });
      return;
    }

    const payload = req.body as {
      stage: 'Pre-Trip' | 'Post-Trip';
      odometerKm: number;
      fuelLevelPct: number;
      spareWheelOk: boolean;
      tireTreadOk: boolean;
      photosChecked: InspectionChecklist['photosChecked'];
      damageNotes: string;
      renterSignature: string;
      hostSignature: string;
    };

    await withTransaction(async (client) => {
      await client.query(
        `INSERT INTO inspection_checklists
          (booking_id, stage, odometer_km, fuel_level_pct, spare_wheel_ok, tire_tread_ok,
           photo_urls, damage_notes, renter_signature, host_signature)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
        [
          booking.id, payload.stage, payload.odometerKm, payload.fuelLevelPct,
          payload.spareWheelOk, payload.tireTreadOk, JSON.stringify(payload.photosChecked),
          payload.damageNotes.trim(), payload.renterSignature.trim(), payload.hostSignature.trim(),
        ]
      );

      const hasClaim = payload.damageNotes.toLowerCase().includes('damage');
      const newStatus = payload.stage === 'Pre-Trip' ? 'Active Trip' : hasClaim ? 'Disputed' : 'Completed';
      const newDeposit = payload.stage === 'Pre-Trip' ? booking.depositStatus : hasClaim ? 'claimed' : 'released';

      await client.query(
        'UPDATE bookings SET status = $1, deposit_status = $2 WHERE id = $3',
        [newStatus, newDeposit, booking.id]
      );
    });

    const updated = await getBookingById(booking.id);
    res.json(updated ?? booking);
  })
);

// ---------- Admin settings ----------
app.patch(
  '/api/admin/settings',
  requireAdmin,
  requireCsrf,
  validationMiddleware(settingsPatchSchema),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const settings = await updateSettings(req.body as Partial<PlatformSettings>);
    res.json(settings);
  })
);

// ---------- Audit logs (admin) ----------
app.get(
  '/api/admin/audit-logs',
  requireAdmin,
  asyncHandler(async (_req, res) => {
    res.json(await getAuditLogs());
  })
);

// ---------- M-Pesa callback (Safaricom Daraja webhook) ----------
// No session auth: this is invoked by Safaricom. Idempotency is enforced by
// checking the transaction's current status so duplicate/delayed callbacks
// cannot double-credit or double-confirm a booking.
app.post(
  '/api/mpesa/callback',
  asyncHandler(async (req, res) => {
    const cb = parseCallback(req.body);
    const checkoutRequestID = cb.CheckoutRequestID;
    if (!checkoutRequestID) {
      res.status(400).json({ error: 'Missing CheckoutRequestID.' });
      return;
    }

    const tx = await getTransactionByCheckoutRequestId(checkoutRequestID);
    if (!tx) {
      res.status(404).json({ error: 'Transaction not found.' });
      return;
    }

    // Idempotency: already processed callbacks are acknowledged but not reapplied.
    if (tx.status !== 'pending_stk') {
      res.json({ received: true, duplicate: true, status: tx.status });
      return;
    }

    const resultCode = cb.ResultCode;
    const success = resultCode === 0;
    const receipt = mpesaReceiptFromCallback(cb);

    await withTransaction(async (client) => {
      await client.query(
        `UPDATE mpesa_transactions
         SET status = $1, mpesa_receipt_number = COALESCE($2, mpesa_receipt_number),
             result_code = COALESCE($3, result_code), result_desc = COALESCE($4, result_desc),
             updated_at = NOW()
         WHERE checkout_request_id = $5`,
        [success ? 'settled' : 'failed', receipt, resultCode, cb.ResultDesc, checkoutRequestID]
      );

      await client.query(
        `INSERT INTO audit_logs (action, actor_id, actor_role, target_type, target_id, details)
         VALUES ($1,$2,$3,$4,$5,$6)`,
        [success ? 'mpesa.payment.settled' : 'mpesa.payment.failed', undefined, undefined, 'mpesa_transaction', tx.id, cb.ResultDesc]
      );

      if (success) {
        const booking = await getBookingById(tx.bookingId);
        if (booking && booking.status === 'awaiting_payment') {
          await client.query(
            'UPDATE bookings SET status = $1, deposit_status = $2 WHERE id = $3',
            ['confirmed', 'held_in_escrow', booking.id]
          );
          await client.query(
            `INSERT INTO audit_logs (action, actor_id, actor_role, target_type, target_id, details)
             VALUES ($1,$2,$3,$4,$5,$6)`,
            ['booking.confirmed', undefined, undefined, 'booking', booking.id, `Paid via callback ${checkoutRequestID}`]
          );
        }
      }
    });

    res.json({ received: true, success, checkoutRequestID });
  })
);

// Cancel bookings left in awaiting_payment beyond the payment timeout,
// releasing their date locks. Callable by admins or on a schedule.
app.post(
  '/api/admin/expire-pending-payments',
  requireAdmin,
  requireCsrf,
  asyncHandler(async (_req, res) => {
    const timeoutMinutes = Number(process.env.PAYMENT_TIMEOUT_MINUTES ?? 30);
    const cutoff = new Date(Date.now() - timeoutMinutes * 60000)
      .toISOString()
      .slice(0, 19)
      .replace('T', ' ');
    const rows = await query<{ id: string }>(
      `UPDATE bookings
       SET status = 'cancelled', deposit_status = 'released'
       WHERE status = 'awaiting_payment' AND created_at < $1
       RETURNING id`,
      [cutoff]
    );
    for (const row of rows) {
      await createAuditLog({
        action: 'booking.payment_timeout_cancelled',
        targetType: 'booking',
        targetId: row.id,
        details: `Pending payment older than ${timeoutMinutes} minutes`,
      });
    }
    res.json({ cancelled: rows.length });
  })
);

const gpsLimiter = rateLimit({
  windowMs: 1000 * 60,
  max: process.env.NODE_ENV === 'test' ? 100000 : 60,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many GPS telemetry reports.' },
});

// ---------- GPS telemetry webhook (authenticated by secret) ----------
app.post(
  '/api/webhooks/gps-telemetry',
  gpsLimiter,
  validationMiddleware(gpsTelemetrySchema),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const token = req.headers['x-gps-webhook-token'] as string | undefined;
    const secret = process.env.GPS_WEBHOOK_SECRET;
    if (!secret) {
      res.status(500).json({ error: 'GPS webhook is not configured.' });
      return;
    }
    if (!token || token !== secret) {
      res.status(401).json({ error: 'Unauthorized GPS webhook.' });
      return;
    }
    const input = req.body as {
      vehicleId: string;
      lat: number;
      lng: number;
      speedKmh: number;
      geofenceStatus: 'Inside Corridor' | 'Border Alert' | 'Speed Alert';
      timestamp?: string;
    };
    // Validate the vehicle exists before accepting telemetry.
    const vehicle = await getVehicleById(input.vehicleId);
    if (!vehicle) {
      res.status(400).json({ error: 'Unknown vehicle ID.' });
      return;
    }
    const event = await createTelemetryEvent({
      vehicleId: input.vehicleId,
      lat: input.lat,
      lng: input.lng,
      speedKmh: input.speedKmh,
      geofenceStatus: input.geofenceStatus,
      recordedAt: input.timestamp,
    });
    await createAuditLog({
      action: 'gps.telemetry_received',
      targetType: 'vehicle',
      targetId: input.vehicleId,
      details: `lat=${input.lat} lng=${input.lng} speed=${input.speedKmh}km/h`,
    });
    res.status(201).json({ id: event.id, receivedAt: event.timestamp });
  })
);

// ---------- Telemetry read (admin/host) ----------
app.get(
  '/api/telemetry',
  requireAuth,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const vehicleId = (req.query.vehicleId as string) || undefined;
    const events = await getTelemetryEvents(vehicleId);
    res.json(events);
  })
);

app.get('/health', (_req, res) => {
  res.status(200).json({ status: 'ok' });
});

app.use(notFound);
app.use(errorHandler);

export { app };

async function startServer(): Promise<void> {
  if (usePostgres) {
    await runMigrations();
  }
  const server = app.listen(PORT, '0.0.0.0', () => {
    console.log(`Msafiri server running on http://0.0.0.0:${PORT} (pg=${usePostgres})`);
  });

  function shutdown() {
    console.log('Shutting down...');
    server.close(async () => {
      console.log('Server closed.');
      if (usePostgres) await closeDb();
      process.exit(0);
    });
  }
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

if (process.env.NODE_ENV !== 'test') {
  void startServer();
}
