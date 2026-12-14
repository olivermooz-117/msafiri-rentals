import 'dotenv/config';
import express from 'express';
import session from 'express-session';
import rateLimit from 'express-rate-limit';
import helmet from 'helmet';
import cors from 'cors';
import { randomBytes } from 'node:crypto';
import { validateEncryptionKey } from './server/crypto.ts';
import authRoutes, { safeEqual } from './server/auth.ts';
import { runMigrations } from './server/migrate.ts';
import { query, withTransaction } from './server/db.ts';
import { createRequire } from 'node:module';
import {
  darajaConfigured,
  normalizeMsisdn,
  parseCallback,
  stkPush,
  stkQuery,
} from './server/mpesa.ts';
import {
  AppError,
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
  queuePayout,
  finishTrip,
  resolveDispute,
  getPayouts,
  getPayoutsForRenter,
  updatePayoutStatus,
  expireUnpaidBookings,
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
  getBookingsByHost,
  getVehiclesByHost,
  getAllBookings,
  getBookingById,
  getSettings,
  updateSettings,
  createTelemetryEvent,
  getTelemetryEvents,
  getTelemetryEventsByHost,
  createAuditLog,
  getAuditLogs,
  closeDb,
  getDbPool,
  type User,
  type Booking,
  type KycSubmission,
  type Vehicle,
  type City,
  type HireMode,
  type InspectionChecklist,
  type GpsTelemetryEvent,
  type PlatformSettings,
} from './server/store.ts';
import { seedDemoDatabase } from './server/demoSeed.ts';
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
  disputeResolveSchema,
  payoutUpdateSchema,
} from './server/validation.ts';

const MAX_RENTAL_DAYS = 90;

function parseDateOnly(value: string): Date | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;

  const date = new Date(`${value}T00:00:00.000Z`);

  if (
    Number.isNaN(date.getTime()) ||
    date.toISOString().slice(0, 10) !== value
  ) {
    return null;
  }

  return date;
}

/** Whole years from one YYYY-MM-DD date to another (birthday-aware). */
function yearsBetween(fromIso: string, toIso: string): number {
  const f = parseDateOnly(fromIso);
  const t = parseDateOnly(toIso);
  if (!f || !t) return 0;
  let years = t.getUTCFullYear() - f.getUTCFullYear();
  if (t.getUTCMonth() < f.getUTCMonth() || (t.getUTCMonth() === f.getUTCMonth() && t.getUTCDate() < f.getUTCDate())) years -= 1;
  return Math.max(0, years);
}

function todayInNairobi(): string {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Africa/Nairobi',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date());

  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}

function getRentalDays(startDate: string, endDate: string): number | null {
  const start = parseDateOnly(startDate);
  const end = parseDateOnly(endDate);

  if (!start || !end || end < start) return null;

  const difference = Math.round(
    (end.getTime() - start.getTime()) / 86400000
  );

  return Math.max(1, difference);
}

/**
 * Occupied dates use the same convention as pricing:
 * start date inclusive, return date exclusive.
 * A same-day booking occupies that one calendar day.
 */
function enumerateOccupiedDates(startDate: string, days: number): string[] {
  const start = parseDateOnly(startDate);
  if (!start || days < 1 || days > MAX_RENTAL_DAYS) return [];

  const dates: string[] = [];
  const cursor = new Date(start);

  for (let i = 0; i < days; i++) {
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
const DEMO_MODE = process.env.DEMO_MODE === 'true';
const DEMO_DATABASE_URL = process.env.DEMO_DATABASE_URL;
if (DEMO_MODE && !DEMO_DATABASE_URL) {
  throw new Error('DEMO_MODE=true requires a dedicated DEMO_DATABASE_URL (do not fall back to the production database).');
}

function postgresDatabaseIdentity(connectionString: string, variableName: string): string {
  let parsed: URL;

  try {
    parsed = new URL(connectionString);
  } catch {
    throw new Error(`${variableName} must be a valid PostgreSQL URL when DEMO_MODE=true.`);
  }

  if (
    parsed.protocol !== 'postgres:' &&
    parsed.protocol !== 'postgresql:'
  ) {
    throw new Error(`${variableName} must use the postgres:// or postgresql:// protocol.`);
  }

  const databaseName = decodeURIComponent(parsed.pathname.replace(/^\/+/, ''));

  if (!parsed.hostname || !databaseName) {
    throw new Error(`${variableName} must identify a PostgreSQL host and database.`);
  }

  return `${parsed.hostname.toLowerCase()}:${parsed.port || '5432'}/${databaseName}`;
}

if (DEMO_MODE && process.env.DATABASE_URL && DEMO_DATABASE_URL) {
  const productionIdentity = postgresDatabaseIdentity(
    process.env.DATABASE_URL,
    'DATABASE_URL'
  );
  const demoIdentity = postgresDatabaseIdentity(
    DEMO_DATABASE_URL,
    'DEMO_DATABASE_URL'
  );

  if (productionIdentity === demoIdentity) {
    throw new Error(
      'DEMO_MODE=true requires DEMO_DATABASE_URL to identify a different PostgreSQL database from DATABASE_URL.'
    );
  }
}

// In demonstration mode the application runs exclusively against a dedicated
// demo database so demo data never touches production data. Override the
// connection string before the pool is created so every store query targets
// the demo database only.
const DATABASE_URL = DEMO_MODE ? DEMO_DATABASE_URL : process.env.DATABASE_URL;
if (DEMO_MODE) {
  process.env.DATABASE_URL = DATABASE_URL;
}
const usePostgres = Boolean(DATABASE_URL);
if (usePostgres) {
  validateEncryptionKey();
}

const isDemo = DEMO_MODE;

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
      licenseExpiryDate: string;
      dateOfBirth: string;
      kraPin?: string;
      idpNumber?: string;
    };
    const settings = await getSettings();
    const today = todayInNairobi();

    // Age and experience are derived from real dates, never typed in by the user.
    const age = yearsBetween(input.dateOfBirth, today);
    const yearsExperience = yearsBetween(input.licenseIssueDate, today);

    if (input.dateOfBirth > today || age > 100) {
      res.status(422).json({ error: 'Date of birth is not valid.' });
      return;
    }
    if (age < 18) {
      res.status(422).json({ error: 'You must be at least 18 to use Msafiri.' });
      return;
    }
    if (input.licenseIssueDate > today) {
      res.status(422).json({ error: 'License issue date cannot be in the future.' });
      return;
    }
    if (input.licenseExpiryDate < today) {
      res.status(422).json({ error: 'Your driving license has expired.' });
      return;
    }
    if (yearsExperience < settings.minLicenseYears) {
      res.status(422).json({
        error: `NTSA compliance requires at least ${settings.minLicenseYears} years of active driving license history (found ${yearsExperience} yrs).`,
      });
      return;
    }
    if (age < settings.minSelfDriveAgeEconomy) {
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
      licenseExpiryDate: input.licenseExpiryDate,
      dateOfBirth: input.dateOfBirth,
      age,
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
        // True when this record predates the date-of-birth / licence-expiry checks
        // or its licence has expired. The renter must submit KYC again.
        needsUpdate:
          !k.dateOfBirth || !k.licenseExpiryDate || k.licenseExpiryDate < todayInNairobi(),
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
    try {
      const vehicle = await createVehicle(req.body as any, req.user!.id);
      res.status(201).json(vehicle);
    } catch (err) {
      if ((err as { code?: string }).code === '23505') {
        res.status(409).json({ error: 'A vehicle with that plate number is already registered.' });
        return;
      }
      throw err;
    }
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

app.get(
  '/api/host/bookings',
  requireHost,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    res.json(await getBookingsByHost(req.session.userId!));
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

    const days = getRentalDays(startDate, endDate);

    if (days === null) {
      res.status(400).json({
        error: 'Enter valid dates and ensure the return date is not before pickup.',
      });
      return;
    }

    if (startDate < todayInNairobi()) {
      res.status(400).json({
        error: 'Bookings cannot start in the past.',
      });
      return;
    }

    if (days > MAX_RENTAL_DAYS) {
      res.status(400).json({
        error: `Rental period cannot exceed ${MAX_RENTAL_DAYS} days.`,
      });
      return;
    }

    const requestedDates = enumerateOccupiedDates(startDate, days);

    if (requestedDates.length !== days) {
      res.status(400).json({ error: 'Unable to validate the requested dates.' });
      return;
    }

    // Validate both selected hubs against their actual cities.
    const hubs = await getHubs();
    const pickupHubRecord = hubs.find(
      (hub) => hub.name === pickupHub && hub.city === vehicle.city
    );
    const dropoffHubRecord = hubs.find(
      (hub) => hub.name === dropoffHub && hub.city === dropoffCity
    );

    if (!pickupHubRecord || !dropoffHubRecord) {
      res.status(400).json({
        error: 'Select valid pickup and drop-off hubs for the selected cities.',
      });
      return;
    }

    // The same physical hub is charged once; distinct handover hubs
    // each contribute their configured delivery fee.
    const deliveryFeeKes =
      pickupHubRecord.id === dropoffHubRecord.id
        ? pickupHubRecord.deliveryFeeKes
        : pickupHubRecord.deliveryFeeKes + dropoffHubRecord.deliveryFeeKes;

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
      if (kyc.userId !== req.session.userId) {
        res.status(403).json({
          error: 'You can only use your own KYC verification.',
        });
        return;
      }
      if (kyc.status !== 'verified') {
        res.status(422).json({ error: 'Self-Drive requires a Verified KYC record.' });
        return;
      }
      if (!kyc.dateOfBirth || !kyc.licenseExpiryDate) {
        res.status(422).json({ error: 'Your KYC record is missing date of birth or licence expiry. Please submit it again.' });
        return;
      }
      // The stricter of the vehicle's own rule and the platform floor applies.
      const categoryFloor = vehicle.category === '4x4 Safari' ? settings.minSelfDriveAge4x4 : settings.minSelfDriveAgeEconomy;
      const requiredAge = Math.max(vehicle.minAge, categoryFloor);
      const requiredYears = Math.max(vehicle.minLicenseYears, settings.minLicenseYears);
      if (yearsBetween(kyc.dateOfBirth, startDate) < requiredAge) {
        res.status(422).json({ error: `${vehicle.model} requires minimum renter age ${requiredAge} for Self-Drive.` });
        return;
      }
      if (yearsBetween(kyc.licenseIssueDate, startDate) < requiredYears) {
        res.status(422).json({ error: `${vehicle.model} requires at least ${requiredYears} years licensed driving experience.` });
        return;
      }
      if (kyc.licenseExpiryDate < endDate) {
        res.status(422).json({ error: 'Your driving licence expires before the end of the rental.' });
        return;
      }
    }

    // Server-side pricing (frontend totals are never trusted).
    const discountMultiplier = days >= 7 ? 1 - vehicle.weeklyDiscountPct / 100 : 1;
    const baseSubtotalKes = Math.round(days * vehicle.dailyRateKes * discountMultiplier);
    const chauffeurFeeKes = hireMode === 'Chauffeur-Driven' ? days * vehicle.chauffeurDailyKes : 0;
    const targetDropCity = dropoffCity ?? vehicle.city;
    const isOneWay = targetDropCity !== vehicle.city;
    const relocationFeeKes = getRelocationFee(vehicle.city, targetDropCity, settings);
    const depositKes = hireMode === 'Airport Transfer' ? 0 : vehicle.securityDepositKes;
    const rentalGross = baseSubtotalKes + chauffeurFeeKes + relocationFeeKes;
    const platformCommissionKes = Math.round(rentalGross * (settings.commissionPct / 100));
    const totalChargedKes = rentalGross + deliveryFeeKes + depositKes;

    const authenticatedRenter = await getUserById(req.session.userId!);

    if (!authenticatedRenter) {
      res.status(401).json({ error: 'Authenticated renter account not found.' });
      return;
    }

    let booking;
    try {
      booking = await createBooking(
        {
          vehicleId,
          renterId: req.session.userId!,
          renterName: authenticatedRenter.fullName,
          renterPhone: authenticatedRenter.phone,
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
          deliveryFeeKes,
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



// ---------- Payment verification (shared by the callback and the status poll) ----------
// A payment is only ever settled after Safaricom itself confirms it via STK Query.
const TERMINAL_FAILURE_CODES = new Set(['1', '1032', '1037', '2001']);
const UNCONFIRMED_PUSH_GRACE_MS = 3 * 60 * 1000;

async function verifyAndSettle(transaction: {
  id: string;
  booking_id: string;
  amount_kes: number;
  merchant_request_id: string | null;
  checkout_request_id: string | null;
}): Promise<{ httpStatus: number; body: Record<string, unknown> }> {
  const checkoutRequestId = transaction.checkout_request_id!;
  let verification;
  try {
    verification = await stkQuery(checkoutRequestId);
  } catch {
    // Cannot verify right now: keep it pending, never settle on the callback alone.
    return {
      httpStatus: 503,
      body: { error: 'Safaricom payment verification is temporarily unavailable. Payment remains pending.' },
    };
  }

  if (
    verification.checkoutRequestId !== checkoutRequestId ||
    verification.merchantRequestId !== transaction.merchant_request_id
  ) {
    return { httpStatus: 403, body: { error: 'Independent Safaricom verification did not match the transaction.' } };
  }

  const resultCode = verification.resultCode;
  if (resultCode !== '0') {
    if (!TERMINAL_FAILURE_CODES.has(resultCode)) {
      return { httpStatus: 202, body: { received: true, verified: false, status: 'pending', resultCode } };
    }
    await query(
      `UPDATE mpesa_transactions
       SET status = 'failed', result_code = $1, result_desc = $2, updated_at = NOW()
       WHERE id = $3 AND status = 'pending_stk'`,
      [Number(resultCode), verification.resultDescription, transaction.id]
    );
    return { httpStatus: 200, body: { received: true, success: false, status: 'failed', resultCode } };
  }

  const settlement = await withTransaction(async (client) => {
    const lockedTransaction = await client.query('SELECT * FROM mpesa_transactions WHERE id = $1 FOR UPDATE', [transaction.id]);
    const tx = lockedTransaction.rows[0];
    if (!tx) return { confirmed: false, duplicate: true, reason: 'transaction_missing' };
    if (tx.status !== 'pending_stk') return { confirmed: false, duplicate: true, reason: 'already_processed' };

    const lockedBooking = await client.query('SELECT * FROM bookings WHERE id = $1 FOR UPDATE', [tx.booking_id]);
    if (!lockedBooking.rows.length) throw new Error('PAYMENT_BOOKING_NOT_FOUND');
    const booking = lockedBooking.rows[0];

    await client.query(
      `UPDATE mpesa_transactions SET status = 'settled', result_code = 0, result_desc = $1, updated_at = NOW() WHERE id = $2`,
      [verification.resultDescription, tx.id]
    );

    const amountMatches = Number(tx.amount_kes) === Number(booking.total_charged_kes);
    if (!amountMatches || booking.status !== 'awaiting_payment') {
      // Money arrived but cannot be applied to this booking: queue it for refund.
      await queuePayout(client, {
        bookingId: booking.id, kind: 'payment_refund', phone: tx.msisdn, amountKes: tx.amount_kes,
        sourceTxId: tx.id,
        note: !amountMatches ? 'Paid amount did not match booking total' : 'Payment arrived after the booking expired or was cancelled',
      });
      await client.query(
        `INSERT INTO audit_logs (action, target_type, target_id, details) VALUES ($1,'booking',$2,$3)`,
        ['mpesa.payment.refund_queued', booking.id, !amountMatches ? 'Verified payment amount does not match booking total.' : 'Verified payment arrived after booking state changed.']
      );
      return { confirmed: false, duplicate: false, reason: !amountMatches ? 'amount_mismatch' : 'booking_state_changed' };
    }

    // The deposit is NOT labelled "held in escrow": no custody integration exists. It stays 'pending'
    // until the trip ends, when a refund (or deduction) is queued for an admin to pay out.
    await client.query(
      `UPDATE bookings SET status = 'confirmed',
         deposit_status = CASE WHEN security_deposit_kes > 0 THEN 'pending' ELSE 'released' END
       WHERE id = $1`,
      [booking.id]
    );
    await client.query(
      `INSERT INTO audit_logs (action, target_type, target_id, details) VALUES ('booking.confirmed','booking',$1,$2)`,
      [booking.id, `Independently verified Safaricom payment ${checkoutRequestId}`]
    );
    return { confirmed: true, duplicate: false, reason: 'verified' };
  });

  return {
    httpStatus: 200,
    body: { received: true, success: settlement.confirmed, duplicate: settlement.duplicate, reason: settlement.reason, checkoutRequestId },
  };
}

/**
 * Bring a booking's pending payment attempts up to date: ask Safaricom about each one, and give up on
 * attempts whose push was never confirmed (so the renter is not locked out of retrying).
 */
async function reconcileBookingPayments(bookingId: string): Promise<void> {
  const pending = await query<any>(
    `SELECT id, booking_id, amount_kes, merchant_request_id, checkout_request_id,
            EXTRACT(EPOCH FROM (NOW() - created_at)) * 1000 AS age_ms
     FROM mpesa_transactions WHERE booking_id = $1 AND status = 'pending_stk'`,
    [bookingId]
  );
  for (const tx of pending) {
    if (!tx.checkout_request_id) {
      if (Number(tx.age_ms) > UNCONFIRMED_PUSH_GRACE_MS) {
        await query(
          `UPDATE mpesa_transactions SET status = 'failed', result_desc = 'STK push was never confirmed; attempt closed.', updated_at = NOW()
           WHERE id = $1 AND status = 'pending_stk'`,
          [tx.id]
        );
      }
      continue;
    }
    if (isDemo || !darajaConfigured()) continue; // demo payments are completed explicitly
    await verifyAndSettle(tx);
  }
}

// ---------- M-Pesa STK push ----------
app.post(
  '/api/mpesa/stk-push',
  requireAuth,
  requireCsrf,
  validationMiddleware(mpesaStkPushSchema),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const { bookingId, phone, channel } = req.body as {
      bookingId: string;
      phone?: string;
      channel: 'M-Pesa Express' | 'International Card';
    };

    if (channel !== 'M-Pesa Express') {
      res.status(400).json({
        error: 'International card payments are not implemented yet.',
      });
      return;
    }

    if (!isDemo && !darajaConfigured()) {
      res.status(503).json({
        error: 'M-Pesa payments are not currently configured.',
      });
      return;
    }

    const booking = await getBookingById(bookingId);

    if (!booking) {
      res.status(404).json({ error: 'Booking not found.' });
      return;
    }

    const owner = await queryOne<{ renter_id: string }>(
      'SELECT renter_id FROM bookings WHERE id = $1',
      [booking.id]
    );

    if (!owner || owner.renter_id !== req.session.userId) {
      res.status(403).json({ error: 'Not your booking.' });
      return;
    }

    if (booking.status !== 'awaiting_payment') {
      res.status(400).json({
        error: 'Booking is not awaiting payment.',
      });
      return;
    }

    const normalizedPhone = normalizeMsisdn(
      phone ?? booking.renterPhone
    );

    if (!/^2547\d{8}$/.test(normalizedPhone)) {
      res.status(400).json({
        error: 'Enter a valid Kenyan mobile number.',
      });
      return;
    }

    const amountKes = booking.totalChargedKes;

    // Settle or close stale attempts first so a lost callback never locks the renter out.
    await reconcileBookingPayments(booking.id);
    const refreshed = await getBookingById(booking.id);
    if (refreshed && refreshed.status !== 'awaiting_payment') {
      res.status(409).json({ error: 'This booking has already been paid or is no longer payable.', booking: refreshed });
      return;
    }

    // Reserve one payment attempt per booking before contacting Safaricom.
    // The database transaction prevents simultaneous STK requests.
    let paymentIntentId: string;

    try {
      paymentIntentId = await withTransaction(async (client) => {
        const lockedBooking = await client.query(
          `SELECT id, status
           FROM bookings
           WHERE id = $1
           FOR UPDATE`,
          [booking.id]
        );

        if (
          !lockedBooking.rows.length ||
          lockedBooking.rows[0].status !== 'awaiting_payment'
        ) {
          throw new Error('BOOKING_NOT_PAYABLE');
        }

        const existing = await client.query(
          `SELECT id
           FROM mpesa_transactions
           WHERE booking_id = $1
             AND status = 'pending_stk'
           LIMIT 1`,
          [booking.id]
        );

        if (existing.rows.length > 0) {
          throw new Error('PAYMENT_ALREADY_PENDING');
        }

        const inserted = await client.query(
          `INSERT INTO mpesa_transactions
            (booking_id, msisdn, amount_kes, channel, tx_type,
             checkout_request_id, status)
           VALUES ($1, $2, $3, 'M-Pesa Express', 'Booking Payment',
                   NULL, 'pending_stk')
           RETURNING id`,
          [booking.id, normalizedPhone, amountKes]
        );

        return inserted.rows[0].id as string;
      });
    } catch (error) {
      if (error instanceof Error &&
          error.message === 'PAYMENT_ALREADY_PENDING') {
        res.status(409).json({
          error: 'A payment attempt is already pending for this booking. Do not send another STK push.',
        });
        return;
      }

      if (error instanceof Error &&
          error.message === 'BOOKING_NOT_PAYABLE') {
        res.status(409).json({
          error: 'This booking is no longer available for payment.',
        });
        return;
      }

      throw error;
    }

    let checkoutRequestId: string | null = null;
    let merchantRequestId: string | null = null;
    let darajaResult: any = null;

    if (isDemo) {
      // Demonstration mode: do not call Safaricom. Simulate an accepted STK push
      // with a deterministic checkout request id so the renter can then complete
      // a simulated payment via /api/mpesa/demo/complete-payment.
      checkoutRequestId = `ws_CO_demo_${booking.id}`;
      merchantRequestId = `ws_MR_demo_${booking.id}`;
      darajaResult = {
        MerchantRequestID: merchantRequestId,
        CheckoutRequestID: checkoutRequestId,
        ResponseCode: '0',
        ResponseDescription: 'Demo: STK push accepted (simulated).',
      };
      await query(
        `UPDATE mpesa_transactions
         SET merchant_request_id = $1, checkout_request_id = $2,
             result_desc = $3, updated_at = NOW()
         WHERE id = $4 AND status = 'pending_stk'`,
        [merchantRequestId, checkoutRequestId, darajaResult.ResponseDescription, paymentIntentId]
      );
    } else {
      let result;
      try {
        result = await stkPush({
          phone: normalizedPhone,
          amountKes,
          accountReference: booking.agreementCode,
          transactionDesc: `Msafiri booking ${booking.agreementCode}`,
        });
      } catch (error) {
        // A network failure can happen after Safaricom accepted the request.
        // Do not mark the attempt failed or allow an immediate duplicate charge.
        await query(
          `UPDATE mpesa_transactions
           SET result_desc = $1, updated_at = NOW()
           WHERE id = $2 AND status = 'pending_stk'`,
          [
            'STK initiation outcome is unknown. Manual reconciliation is required before retrying.',
            paymentIntentId,
          ]
        );

        console.error('M-Pesa STK initiation could not be confirmed.');

        res.status(502).json({
          error: 'We could not confirm the STK request outcome. Do not retry yet; the payment attempt requires reconciliation.',
        });
        return;
      }

      darajaResult = result;
      checkoutRequestId = result.checkoutRequestId;
      merchantRequestId = result.merchantRequestId;

      const saved = await query(
        `UPDATE mpesa_transactions
         SET merchant_request_id = $1,
             checkout_request_id = $2,
             result_desc = $3,
             updated_at = NOW()
         WHERE id = $4
           AND status = 'pending_stk'
         RETURNING id`,
        [
          result.merchantRequestId,
          result.checkoutRequestId,
          result.responseDescription,
          paymentIntentId,
        ]
      );

      if (!saved.length) {
        console.error('Could not persist Safaricom payment identifiers.');

        res.status(500).json({
          error: 'Safaricom accepted the payment request, but its identifiers could not be saved. Contact support before retrying.',
        });
        return;
      }
    }

    const bookingPayload = await getBookingById(booking.id);
    res.status(202).json({
      booking: bookingPayload ?? booking,
      bookingId: booking.id,
      paymentTransactionId: paymentIntentId,
      checkoutRequestId,
      merchantRequestId,
      darajaConfigured: isDemo ? true : darajaConfigured(),
      demoSimulated: isDemo,
      darajaResult: isDemo ? undefined : darajaResult,
      message: isDemo
        ? 'Demo: STK push accepted (simulated). Complete the payment using the demo payment buttons.'
        : 'STK push accepted. The booking remains awaiting payment until Safaricom status verification succeeds.',
    });
  })
);

// ---------- Demo: simulated payment completion ----------
app.post(
  '/api/mpesa/demo/complete-payment',
  requireAuth,
  requireCsrf,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    if (!isDemo) {
      res.status(404).json({ error: 'Not available outside demonstration mode.' });
      return;
    }
    const { bookingId, outcome } = req.body as {
      bookingId: string;
      outcome: 'success' | 'failure';
    };
    if (outcome !== 'success' && outcome !== 'failure') {
      res.status(400).json({ error: 'outcome must be "success" or "failure".' });
      return;
    }

    const receiptNumber = outcome === 'success' ? `DEMO-${randomBytes(6).toString('hex').toUpperCase()}` : null;

    // Every check and both writes happen inside one transaction with the
    // booking and payment rows locked, so two simultaneous requests cannot both
    // pass the checks or leave the booking and payment disagreeing.
    await withTransaction(async (client) => {
      const b = await client.query(
        `SELECT id, renter_id, status FROM bookings WHERE id = $1 FOR UPDATE`,
        [bookingId]
      );
      if (b.rows.length === 0) throw new AppError('Booking not found.', 404);
      if (b.rows[0].renter_id !== req.session.userId) throw new AppError('Not your booking.', 403);
      if (b.rows[0].status !== 'awaiting_payment') {
        throw new AppError('This booking is not awaiting payment.', 409);
      }
      const t = await client.query(
        `SELECT id, status FROM mpesa_transactions
         WHERE booking_id = $1 AND tx_type = 'Booking Payment'
         ORDER BY created_at DESC LIMIT 1
         FOR UPDATE`,
        [bookingId]
      );
      if (t.rows.length === 0) {
        throw new AppError('No pending payment attempt found for this booking.', 404);
      }
      if (t.rows[0].status !== 'pending_stk') {
        throw new AppError(`Payment already ${t.rows[0].status}. Duplicate completion is not allowed.`, 409);
      }
      const upd = await client.query(
        `UPDATE mpesa_transactions
          SET status = $1, mpesa_receipt_number = $2,
              result_desc = $3, updated_at = NOW()
          WHERE id = $4 AND status = 'pending_stk'`,
        [
          outcome === 'success' ? 'settled' : 'failed',
          receiptNumber,
          outcome === 'success' ? 'Demo: simulated payment settled.' : 'Demo: simulated payment failed.',
          t.rows[0].id,
        ]
      );
      if (upd.rowCount !== 1) throw new AppError('Payment was already completed.', 409);
      if (outcome === 'success') {
        await client.query(
          `UPDATE bookings SET status = 'confirmed', deposit_status = 'pending'
           WHERE id = $1 AND status = 'awaiting_payment'`,
          [bookingId]
        );
      }
    });

    const updated = await getBookingById(bookingId);
    res.json({
      booking: updated,
      outcome,
      receiptNumber,
      message: outcome === 'success'
        ? 'Demo: payment simulated as successful. Booking is now confirmed.'
        : 'Demo: payment simulated as failed. Booking remains awaiting payment.',
    });
  })
);

// ---------- Demo: admin view of all bookings ----------
app.get(
  '/api/admin/bookings',
  requireAuth,
  requireAdmin,
  asyncHandler(async (_req, res) => {
    if (!isDemo) {
      res.status(404).json({ error: 'Not available outside demonstration mode.' });
      return;
    }
    const bookings = await getAllBookings();
    res.json(bookings);
  })
);

// ---------- Demo: host's own vehicles ----------
app.get(
  '/api/host/vehicles',
  requireAuth,
  requireHost,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const vehicles = await getVehiclesByHost(req.session.userId!);
    res.json(vehicles);
  })
);

// ---------- Demo: public demo-mode status ----------
app.get(
  '/api/demo/status',
  asyncHandler(async (_req, res) => {
    res.json({ demoMode: isDemo });
  })
);

// ---------- Demo: simulated telemetry event ----------
app.post(
  '/api/demo/telemetry',
  requireAuth,
  requireCsrf,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    if (!isDemo) {
      res.status(404).json({ error: 'Not available outside demonstration mode.' });
      return;
    }
    const { vehicleId } = req.body as { vehicleId?: string };
    if (!vehicleId) {
      res.status(400).json({ error: 'vehicleId is required.' });
      return;
    }
    // Demonstration telemetry may only be triggered by a super administrator.
    if (req.session.role !== 'super_admin') {
      res.status(403).json({ error: 'Only a super administrator can simulate telemetry.' });
      return;
    }
    const vehicle = await getVehicleById(vehicleId);
    if (!vehicle) {
      res.status(400).json({ error: 'Unknown vehicle ID.' });
      return;
    }
    const event = await createTelemetryEvent({
      vehicleId,
      lat: -1.286389 + Math.random() * 0.01,
      lng: 36.817223 + Math.random() * 0.01,
      speedKmh: 25 + Math.round(Math.random() * 50),
      geofenceStatus: 'Inside Corridor',
    });
    await createAuditLog({
      action: 'demo.telemetry_simulated',
      targetType: 'vehicle',
      targetId: vehicleId,
      details: `speed=${event.speedKmh}km/h geofence=${event.geofenceStatus}`,
    });
    res.status(201).json({ id: event.id, receivedAt: event.timestamp });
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
    const access = await queryOne<{
      renter_id: string | null;
      host_id: string;
    }>(
      `SELECT b.renter_id, v.host_id
       FROM bookings b
       JOIN vehicles v ON v.id = b.vehicle_id
       WHERE b.id = $1`,
      [booking.id]
    );

    const isRenterOwner = access?.renter_id === req.session.userId;
    const isVehicleHost = req.session.role === 'host' && access?.host_id === req.session.userId;
    const isAdmin = req.session.role === 'super_admin';

    if (!access || (!isRenterOwner && !isVehicleHost && !isAdmin)) {
      res.status(403).json({ error: 'You are not authorized to inspect this booking.' });
      return;
    }

    const payload = req.body as {
      stage: 'Pre-Trip' | 'Post-Trip';
      odometerKm: number;
      fuelLevelPct: number;
      spareWheelOk: boolean;
      tireTreadOk: boolean;
      photosChecked: InspectionChecklist['photosChecked'];
      damageReported: boolean;
      damageCategory?: string;
      damageSeverity?: string;
      damageNotes: string;
      renterSignature: string;
      hostSignature: string;
    };

    const stageDb = payload.stage === 'Pre-Trip' ? 'pre_trip' : 'post_trip';

    await withTransaction(async (client) => {
      // Lock the booking row to serialize concurrent inspection submissions.
      const lockedBooking = await client.query(
        `SELECT * FROM bookings WHERE id = $1 FOR UPDATE`,
        [booking.id]
      );
      if (!lockedBooking.rows.length) {
        throw new AppError('Booking not found.', 404);
      }
      const currentBooking = lockedBooking.rows[0];

      // Each stage may only be submitted once.
      const existing = await client.query<{ id: string }>(
        `SELECT id FROM inspection_checklists WHERE booking_id = $1 AND stage = $2`,
        [booking.id, stageDb]
      );
      if (existing.rows.length > 0) {
        throw new AppError(
          `A ${payload.stage} inspection has already been submitted for this booking.`,
          409
        );
      }

      // Prerequisite checks.
      if (stageDb === 'pre_trip') {
        if (currentBooking.status !== 'confirmed') {
          throw new AppError('A pre-trip inspection requires a confirmed booking.', 422);
        }
        // Handover opens on the start date (demo mode and ALLOW_EARLY_HANDOVER=true skip this).
        if (!isDemo && process.env.ALLOW_EARLY_HANDOVER !== 'true' && todayInNairobi() < String(currentBooking.start_date).slice(0, 10)) {
          throw new AppError(`The trip starts on ${String(currentBooking.start_date).slice(0, 10)}; handover opens that day.`, 409);
        }
      } else {
        // post_trip: must be active_trip and have a pre_trip inspection.
        if (currentBooking.status !== 'active_trip') {
          throw new AppError(
            'A post-trip inspection requires an active trip (complete pre-trip inspection first).',
            422
          );
        }
        const preTrip = await client.query<{ id: string; odometer_km: number }>(
          `SELECT id, odometer_km FROM inspection_checklists WHERE booking_id = $1 AND stage = 'pre_trip'`,
          [booking.id]
        );
        if (preTrip.rows.length === 0) {
          throw new AppError('A post-trip inspection requires a prior pre-trip inspection record.', 422);
        }
        if (payload.odometerKm < preTrip.rows[0].odometer_km) {
          throw new AppError('Return odometer cannot be lower than the starting odometer.', 400);
        }
      }

      const damageReported = Boolean(payload.damageReported);
      const damageCategory = payload.damageCategory ?? null;
      const damageSeverity = payload.damageSeverity ?? null;
      const damageNotes = payload.damageNotes.trim();

      await client.query(
        `INSERT INTO inspection_checklists
          (booking_id, stage, odometer_km, fuel_level_pct, spare_wheel_ok, tire_tread_ok,
           photo_urls, damage_notes, damage_reported, damage_category, damage_severity,
           renter_signature, host_signature)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
        [
          booking.id, stageDb, payload.odometerKm, payload.fuelLevelPct,
          payload.spareWheelOk, payload.tireTreadOk, JSON.stringify(payload.photosChecked),
          damageNotes, damageReported, damageCategory, damageSeverity,
          payload.renterSignature.trim(), payload.hostSignature.trim(),
        ]
      );

      const actor = { id: req.session.userId!, role: req.session.role! };
      if (stageDb === 'pre_trip') {
        await client.query(`UPDATE bookings SET status = 'active_trip' WHERE id = $1`, [booking.id]);
        await client.query(
          `INSERT INTO audit_logs (action, actor_id, actor_role, target_type, target_id) VALUES ('trip.started',$1,$2,'booking',$3)`,
          [actor.id, actor.role, booking.id]
        );
      } else if (damageReported) {
        // Only the explicit damage flag opens a dispute; free text never decides anything.
        await client.query(`UPDATE bookings SET status = 'disputed' WHERE id = $1`, [booking.id]);
        await client.query(
          `INSERT INTO audit_logs (action, actor_id, actor_role, target_type, target_id, details) VALUES ('trip.disputed',$1,$2,'booking',$3,$4)`,
          [actor.id, actor.role, booking.id, damageNotes]
        );
      } else {
        // Clean return: queue the deposit refund and the host's earnings (idempotent).
        await finishTrip(client, currentBooking, 0, actor, 'trip.completed');
      }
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
//
// This endpoint is publicly reachable because Safaricom calls it.
// The callback body is NOT treated as proof of payment.
// Every successful settlement requires an independent authenticated
// STK Query response from Safaricom.

app.post(
  '/api/mpesa/callback',
  asyncHandler(async (req, res) => {
    const callback = parseCallback(req.body);

    const checkoutRequestId = callback.CheckoutRequestID;
    const merchantRequestId = callback.MerchantRequestID;

    if (!checkoutRequestId || !merchantRequestId) {
      res.status(400).json({
        error: 'Missing Safaricom payment identifiers.',
      });
      return;
    }

    const transaction = await queryOne<{
      id: string;
      booking_id: string;
      amount_kes: number;
      merchant_request_id: string | null;
      checkout_request_id: string | null;
      status: string;
    }>(
      `SELECT id, booking_id, amount_kes, merchant_request_id,
              checkout_request_id, status
       FROM mpesa_transactions
       WHERE checkout_request_id = $1`,
      [checkoutRequestId]
    );

    if (!transaction) {
      // The STK response may not yet have been persisted.
      // Return a retryable response rather than accepting an unknown payment.
      res.status(503).json({
        error: 'Payment identifiers are not yet available. Retry callback processing.',
      });
      return;
    }

    if (
      transaction.checkout_request_id !== checkoutRequestId ||
      transaction.merchant_request_id !== merchantRequestId
    ) {
      res.status(403).json({
        error: 'Payment identifiers do not match the recorded transaction.',
      });
      return;
    }

    if (transaction.status !== 'pending_stk') {
      res.json({
        received: true,
        duplicate: true,
        status: transaction.status,
      });
      return;
    }

    const outcome = await verifyAndSettle(transaction);
    res.status(outcome.httpStatus).json(outcome.body);
  })
);


// Renter polls this after the STK push: it asks Safaricom directly, so payment is confirmed
// even if the callback never reaches the server.
app.get(
  '/api/bookings/:id/payment-status',
  requireAuth,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const booking = await getBookingById(req.params.id);
    const owner = booking
      ? await queryOne<{ renter_id: string }>('SELECT renter_id FROM bookings WHERE id = $1', [booking.id])
      : null;
    if (!booking || !owner || owner.renter_id !== req.session.userId) {
      res.status(404).json({ error: 'Booking not found.' });
      return;
    }
    await reconcileBookingPayments(booking.id);
    const fresh = (await getBookingById(booking.id))!;
    const pending = await queryOne<{ id: string }>(
      `SELECT id FROM mpesa_transactions WHERE booking_id = $1 AND status = 'pending_stk' LIMIT 1`,
      [booking.id]
    );
    res.json({ bookingId: fresh.id, status: fresh.status, depositStatus: fresh.depositStatus, paymentPending: Boolean(pending) });
  })
);

app.get('/api/host/payouts', requireHost, asyncHandler(async (req: AuthenticatedRequest, res) => {
  res.json(await getPayouts({ hostId: req.session.userId! }));
}));

app.get('/api/payouts/me', requireAuth, asyncHandler(async (req: AuthenticatedRequest, res) => {
  res.json(await getPayoutsForRenter(req.session.userId!));
}));

app.get('/api/admin/payouts', requireAdmin, asyncHandler(async (_req, res) => {
  res.json(await getPayouts());
}));

// Msafiri QUEUES money to pay out; it does not send it. After paying (M-Pesa/bank), an admin marks it paid.
app.patch(
  '/api/admin/payouts/:id',
  requireAdmin,
  requireCsrf,
  validationMiddleware(payoutUpdateSchema),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const { status, reference } = req.body as { status: 'paid' | 'failed' | 'cancelled'; reference?: string };
    const updated = await updatePayoutStatus(req.params.id, status, reference, { id: req.session.userId!, role: req.session.role! });
    if (!updated) {
      res.status(404).json({ error: 'Payout not found or already processed.' });
      return;
    }
    res.json(updated);
  })
);

app.post(
  '/api/admin/bookings/:id/resolve-dispute',
  requireAdmin,
  requireCsrf,
  validationMiddleware(disputeResolveSchema),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const { deductionKes, notes } = req.body as { deductionKes: number; notes: string };
    try {
      await resolveDispute(req.params.id, deductionKes, notes, { id: req.session.userId!, role: req.session.role! });
    } catch (err: any) {
      if (err?.message === 'BOOKING_NOT_FOUND' || err?.code === '22P02') { res.status(404).json({ error: 'Booking not found.' }); return; }
      if (err?.message === 'WRONG_STATE') { res.status(409).json({ error: 'Only disputed bookings can be resolved.' }); return; }
      if (err?.message === 'BAD_DEDUCTION') { res.status(400).json({ error: 'Deduction must be between 0 and the security deposit.' }); return; }
      throw err;
    }
    res.json(await getBookingById(req.params.id));
  })
);

// Cancel bookings left in awaiting_payment beyond the payment timeout,
// releasing their date locks. Callable by admins or on a schedule.
app.post(
  '/api/admin/expire-pending-payments',
  requireAdmin,
  requireCsrf,
  asyncHandler(async (_req, res) => {
    const cancelled = await expireUnpaidBookings(Number(process.env.PAYMENT_TIMEOUT_MINUTES ?? 30));
    res.json({ cancelled: cancelled.length });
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
    if (!safeEqual(token, secret)) {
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

// ---------- Telemetry read (admin/host only) ----------
app.get(
  '/api/telemetry',
  requireHost,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const vehicleId = (req.query.vehicleId as string) || undefined;

    if (req.session.role === 'super_admin') {
      res.json(await getTelemetryEvents(vehicleId));
      return;
    }

    // Hosts can only access telemetry for vehicles they own.
    const events = await getTelemetryEventsByHost(
      req.session.userId!,
      vehicleId
    );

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
    if (isDemo) {
      await seedDemoDatabase();
    }
  }
  const server = app.listen(PORT, '0.0.0.0', () => {
    console.log(`Msafiri server running on http://0.0.0.0:${PORT} (pg=${usePostgres})`);
  });

  // Free the dates of bookings that were never paid for, and close stuck payment attempts.
  const sweepTimer = setInterval(() => {
    void (async () => {
      try {
        await expireUnpaidBookings(Number(process.env.PAYMENT_TIMEOUT_MINUTES ?? 30));
        const stuck = await query<{ booking_id: string }>(
          `SELECT DISTINCT booking_id FROM mpesa_transactions
           WHERE status = 'pending_stk' AND created_at < NOW() - interval '1 minute'`
        );
        for (const row of stuck) await reconcileBookingPayments(row.booking_id);
      } catch (err) {
        console.error('Background sweep failed:', err instanceof Error ? err.message : err);
      }
    })();
  }, 60_000);
  sweepTimer.unref();

  function shutdown() {
    console.log('Shutting down...');
    clearInterval(sweepTimer);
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
