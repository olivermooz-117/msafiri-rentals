import { randomBytes } from 'node:crypto';
import type { PoolClient } from 'pg';
import { normalizeMsisdn } from './mpesa.ts';
import { compare, hash } from 'bcryptjs';
import { encryptField, decryptField } from './crypto.ts';
import {
  query,
  queryOne,
  connectClient,
  withTransaction,
  getPool,
} from './db.ts';
import type {
  AuditLog,
  Booking,
  City,
  GpsTelemetryEvent,
  HubOption,
  InspectionChecklist,
  KycSubmission,
  MpesaTransaction,
  Payout,
  PlatformSettings,
  User,
  UserRole,
  Vehicle,
} from '../src/types/marketplace.ts';

const CITIES: City[] = ['Nairobi', 'Mombasa', 'Kisumu'];

function rowToUser(row: any): User {
  return {
    id: row.id,
    role: row.role,
    fullName: row.full_name,
    phone: row.phone,
    email: row.email,
    passwordHash: row.password_hash,
    emailVerified: row.email_verified,
    createdAt: row.created_at,
  };
}

function dateOnly(v: unknown): string | undefined {
  if (v === null || v === undefined || v === '') return undefined;
  if (v instanceof Date) {
    const y = v.getFullYear();
    const m = String(v.getMonth() + 1).padStart(2, '0');
    const d = String(v.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  return String(v).slice(0, 10);
}

function rowToKyc(row: any): KycSubmission {
  return {
    id: row.id,
    userId: row.user_id,
    userType: row.user_type,
    fullName: row.full_name,
    phone: row.phone,
    email: row.email,
    idOrPassportNumber: row.id_or_passport_number,
    licenseNumber: row.license_number,
    licenseIssueDate: dateOnly(row.license_issue_date) ?? '',
    licenseExpiryDate: dateOnly(row.license_expiry_date),
    dateOfBirth: dateOnly(row.date_of_birth),
    yearsExperience: row.years_experience,
    age: row.age ?? 0,
    kraPin: row.kra_pin,
    idpNumber: row.idp_number,
    status: row.status,
    submittedAt: row.submitted_at,
    notes: row.notes,
  };
}

function rowToHub(row: any): HubOption {
  return {
    id: row.id,
    city: row.city,
    name: row.name,
    code: row.code,
    type: row.hub_type,
    deliveryFeeKes: row.delivery_fee_kes,
  };
}

function rowToVehicle(row: any): Vehicle {
  return {
    id: row.id,
    hostId: row.host_id,
    make: row.make,
    model: row.model,
    year: row.year,
    plateNumber: row.plate_number,
    city: row.city,
    hub: row.hub,
    category: row.category,
    supportedModes: row.supported_modes ?? ['Self-Drive', 'Chauffeur-Driven'],
    dailyRateKes: row.daily_rate_kes,
    weeklyDiscountPct: row.weekly_discount_pct,
    chauffeurDailyKes: row.chauffeur_daily_kes,
    securityDepositKes: row.security_deposit_kes,
    minAge: row.min_age,
    minLicenseYears: row.min_license_years,
    seats: row.seats,
    transmission: row.transmission,
    fuelType: row.fuel_type,
    imageUrl: row.image_url,
    hostName: row.host_name,
    ntsaInspectionExpiry: String(row.ntsa_inspection_expiry),
    insuranceType: row.insurance_type,
    logbookVerified: row.logbook_verified,
    rating: row.rating,
    tripsCount: row.trips_count,
    blockedDates: [],
    gpsTrackerId: row.gps_tracker_id,
    lastTelemetry: {
      lat: 0,
      lng: 0,
      speedKmh: 0,
      geofenceStatus: 'Inside Corridor',
      updatedAt: new Date().toISOString(),
    },
  };
}

function rowToBooking(row: any): Booking {
  return {
    id: row.id,
    agreementCode: row.agreement_code,
    vehicleId: row.vehicle_id,
    renterId: row.renter_id ?? undefined,
    vehicleTitle: '',
    plateNumber: '',
    renterName: row.renter_name,
    renterPhone: row.renter_phone,
    kycId: row.kyc_id,
    city: row.city,
    dropoffCity: row.dropoff_city,
    pickupHub: row.pickup_hub,
    dropoffHub: row.dropoff_hub,
    isOneWay: row.is_one_way,
    relocationFeeKes: row.relocation_fee_kes,
    hireMode: row.hire_mode,
    startDate: String(row.start_date),
    endDate: String(row.end_date),
    days: row.days,
    baseSubtotalKes: row.base_subtotal_kes,
    chauffeurFeeKes: row.chauffeur_fee_kes,
    deliveryFeeKes: row.delivery_fee_kes ?? 0,
    depositKes: row.security_deposit_kes,
    platformCommissionKes: row.platform_commission_kes,
    totalChargedKes: row.total_charged_kes,
    depositStatus: row.deposit_status,
    depositDeductionKes: row.deposit_deduction_kes ?? 0,
    status: row.status,
    createdAt: row.created_at,
  };
}

async function attachInspections(booking: Booking): Promise<Booking> {
  const rows = await query<any>(
    `SELECT id, booking_id, stage, odometer_km, fuel_level_pct, spare_wheel_ok,
            tire_tread_ok, photo_urls, damage_notes, damage_reported,
            damage_category, damage_severity, renter_signature,
            host_signature, signed_at
     FROM inspection_checklists
     WHERE booking_id = $1`,
    [booking.id]
  );
  for (const row of rows) {
    const stage = row.stage === 'pre_trip' ? 'Pre-Trip' : 'Post-Trip';
    const checklist: InspectionChecklist = {
      id: row.id,
      bookingId: row.booking_id,
      stage,
      odometerKm: row.odometer_km,
      fuelLevelPct: row.fuel_level_pct,
      spareWheelOk: row.spare_wheel_ok,
      tireTreadOk: row.tire_tread_ok,
      photosChecked: (row.photo_urls as any) ?? {},
      damageReported: Boolean(row.damage_reported),
      damageCategory: row.damage_category ?? undefined,
      damageSeverity: row.damage_severity ?? undefined,
      damageNotes: row.damage_notes ?? '',
      renterSignature: row.renter_signature,
      hostSignature: row.host_signature,
      signedAt: String(row.signed_at),
    };
    if (stage === 'Pre-Trip') booking.preInspection = checklist;
    else booking.postInspection = checklist;
  }
  return booking;
}

function rowToTransaction(row: any): MpesaTransaction {
  return {
    id: row.id,
    bookingId: row.booking_id,
    phone: row.msisdn,
    amountKes: row.amount_kes,
    channel: row.channel,
    txType: row.tx_type,
    checkoutRequestId: row.checkout_request_id ?? null,
    merchantRequestId: row.merchant_request_id ?? null,
    mpesaReceiptNumber: row.mpesa_receipt_number ?? null,
    status: row.status,
    createdAt: row.created_at,
  };
}

function rowToSettings(row: any): PlatformSettings {
  return {
    commissionPct: row.commission_pct,
    nairobiMombasaRelocationKes: row.nairobi_mombasa_relocation_kes,
    nairobiKisumuRelocationKes: row.nairobi_kisumu_relocation_kes,
    mombasaKisumuRelocationKes: row.mombasa_kisumu_relocation_kes,
    minSelfDriveAgeEconomy: row.min_self_drive_age_economy,
    minSelfDriveAge4x4: row.min_self_drive_age_4x4,
    minLicenseYears: row.min_license_years,
  };
}

function rowToAuditLog(row: any): AuditLog {
  return {
    id: row.id,
    action: row.action,
    actorId: row.actor_id,
    actorRole: row.actor_role,
    targetType: row.target_type,
    targetId: row.target_id,
    details: row.details,
    createdAt: row.created_at,
  };
}

export async function getUserByPhone(phone: string): Promise<User | null> {
  const row = await queryOne<User>(
    'SELECT * FROM users WHERE phone = $1',
    [phone]
  );
  return row ? rowToUser(row) : null;
}

export async function getUserById(id: string): Promise<User | null> {
  const row = await queryOne<User>(
    'SELECT * FROM users WHERE id = $1',
    [id]
  );
  return row ? rowToUser(row) : null;
}

export async function createUser(
  input: { role: UserRole; fullName: string; phone: string; email: string; password: string }
): Promise<User> {
  const existing = await queryOne<{ id: string }>(
    'SELECT id FROM users WHERE phone = $1 OR email = $2',
    [input.phone, input.email]
  );
  if (existing) {
    throw new Error('USER_EXISTS');
  }
  const passwordHash = await hash(input.password, 12);
  const row = await queryOne<User>(
    `INSERT INTO users (role, full_name, phone, email, password_hash)
     VALUES ($1, $2, $3, $4, $5)
     RETURNING *`,
    [input.role, input.fullName.trim(), input.phone.trim(), input.email.trim().toLowerCase(), passwordHash]
  );
  return rowToUser(row!);
}

export async function countSuperAdmins(): Promise<number> {
  const row = await queryOne<{ count: string }>(
    'SELECT COUNT(*)::text AS count FROM users WHERE role = $1',
    ['super_admin']
  );
  return Number(row?.count ?? 0);
}

// ---------- KYC ----------

export async function createKyc(
  input: {
    userId: string;
    userType: 'Kenyan Resident' | 'International Tourist';
    fullName: string;
    phone: string;
    email: string;
    idOrPassportNumber: string;
    licenseNumber: string;
    licenseIssueDate: string;
    licenseExpiryDate?: string;
    dateOfBirth?: string;
    age: number;
    yearsExperience: number;
    kraPin?: string;
    idpNumber?: string;
  }
): Promise<KycSubmission> {
  const row = await queryOne<KycSubmission>(
    `INSERT INTO kyc_submissions
      (user_id, user_type, full_name, phone, email, id_or_passport_number,
       license_number, license_issue_date, age, years_experience, kra_pin, idp_number,
       license_expiry_date, date_of_birth)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
     RETURNING *`,
    [
      input.userId,
      input.userType,
      encryptField(input.fullName.trim()),
      encryptField(input.phone.trim()),
      encryptField(input.email.trim()),
      encryptField(input.idOrPassportNumber.trim().toUpperCase()),
      encryptField(input.licenseNumber.trim().toUpperCase()),
      input.licenseIssueDate,
      input.age,
      input.yearsExperience,
      input.kraPin ? encryptField(input.kraPin.trim().toUpperCase()) : null,
      input.idpNumber ? encryptField(input.idpNumber.trim().toUpperCase()) : null,
      input.licenseExpiryDate ?? null,
      input.dateOfBirth ?? null,
    ]
  );
  return rowToKyc(row!);
}

export async function getKycsByUser(userId: string): Promise<KycSubmission[]> {
  const rows = await query<KycSubmission>(
    'SELECT * FROM kyc_submissions WHERE user_id = $1 ORDER BY submitted_at DESC',
    [userId]
  );
  return rows.map(rowToKyc);
}

export async function getKycById(id: string): Promise<KycSubmission | null> {
  const row = await queryOne<KycSubmission>('SELECT * FROM kyc_submissions WHERE id = $1', [id]);
  return row ? rowToKyc(row) : null;
}

export async function getAllKycs(): Promise<KycSubmission[]> {
  const rows = await query<KycSubmission>('SELECT * FROM kyc_submissions ORDER BY submitted_at DESC');
  return rows.map(rowToKyc);
}

export async function decryptKyc(k: KycSubmission): Promise<KycSubmission> {
  return {
    ...k,
    fullName: decryptField(k.fullName),
    phone: decryptField(k.phone),
    email: decryptField(k.email),
    idOrPassportNumber: decryptField(k.idOrPassportNumber),
    licenseNumber: decryptField(k.licenseNumber),
    kraPin: k.kraPin ? decryptField(k.kraPin) : undefined,
    idpNumber: k.idpNumber ? decryptField(k.idpNumber) : undefined,
  };
}

export async function updateKycStatus(
  id: string,
  status: KycSubmission['status'],
  notes: string | undefined,
  actorId: string | undefined,
  actorRole: string | undefined
): Promise<KycSubmission> {
  const result = await withTransaction(async (client) => {
    const updateRow = await queryOne<KycSubmission>(
      `UPDATE kyc_submissions
       SET status = $1, notes = COALESCE($2, notes)
       WHERE id = $3
       RETURNING *`,
      [status, notes, id]
    );
    if (!updateRow) throw new Error('KYC_NOT_FOUND');
    await client.query(
      `INSERT INTO audit_logs (action, actor_id, actor_role, target_type, target_id, details)
       VALUES ($1,$2,$3,$4,$5,$6)`,
      [`kyc.${status}`, actorId, actorRole, 'kyc', id, notes]
    );
    return updateRow;
  });
  return rowToKyc(result!);
}

// ---------- Hubs ----------

export async function getHubs(): Promise<HubOption[]> {
  const rows = await query<HubOption>('SELECT * FROM hubs ORDER BY city, name');
  return rows.map(rowToHub);
}

// ---------- Vehicles ----------

/** Attach upcoming host-blocked dates so calendars and the host dashboard can show them. */
async function withBlockedDates(vehicles: Vehicle[]): Promise<Vehicle[]> {
  if (vehicles.length === 0) return vehicles;
  const blocks = await query<{ vehicle_id: string; d: string }>(
    `SELECT vehicle_id, to_char(blocked_date, 'YYYY-MM-DD') AS d
     FROM vehicle_availability_blocks
     WHERE vehicle_id = ANY($1::uuid[]) AND blocked_date >= CURRENT_DATE - 1
     ORDER BY blocked_date`,
    [vehicles.map((v) => v.id)]
  );
  for (const v of vehicles) v.blockedDates = blocks.filter((b) => b.vehicle_id === v.id).map((b) => b.d);
  return vehicles;
}

export async function getVehicles(): Promise<Vehicle[]> {
  const rows = await query<Vehicle>('SELECT * FROM vehicles WHERE is_active = TRUE ORDER BY city, make, model');
  return withBlockedDates(rows.map(rowToVehicle));
}

export async function getVehiclesByHost(hostId: string): Promise<Vehicle[]> {
  const rows = await query<Vehicle>(
    'SELECT * FROM vehicles WHERE host_id = $1 ORDER BY is_active DESC, created_at DESC',
    [hostId]
  );
  return withBlockedDates(rows.map(rowToVehicle));
}

export async function getVehicleById(id: string): Promise<Vehicle | null> {
  const row = await queryOne<Vehicle>('SELECT * FROM vehicles WHERE id = $1', [id]);
  if (!row) return null;
  const [v] = await withBlockedDates([rowToVehicle(row)]);
  return v;
}

export async function createVehicle(
  input: {
    make: string; model: string; year: number; plateNumber: string; city: City;
    hub: string; category: string; dailyRateKes: number; weeklyDiscountPct?: number;
    chauffeurDailyKes?: number; securityDepositKes: number; insuranceType?: 'Comprehensive' | 'PSV-Compliant';
    imageUrl?: string; ntsaInspectionExpiry?: string;
  },
  hostId: string
): Promise<Vehicle> {
  const category = input.category ?? 'Economy';
  const minAge = category === '4x4 Safari' ? 25 : 23;
  const minLicenseYears = category === '4x4 Safari' ? 3 : 2;
  const row = await queryOne<Vehicle>(
    `INSERT INTO vehicles
      (host_id, make, model, year, plate_number, city, hub, category,
       daily_rate_kes, weekly_discount_pct, chauffeur_daily_kes,
       security_deposit_kes, min_age, min_license_years, insurance_type, host_name,
       image_url, ntsa_inspection_expiry, logbook_verified)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19)
      RETURNING *`,
    [
      hostId, input.make.trim(), input.model.trim(), input.year,
      input.plateNumber.trim().toUpperCase(), input.city, input.hub, category,
      input.dailyRateKes, input.weeklyDiscountPct ?? 10,
      input.chauffeurDailyKes ?? 2800, input.securityDepositKes,
      minAge, minLicenseYears, input.insuranceType ?? 'Comprehensive',
      input.make.trim(),
      input.imageUrl ?? '/img/demio.jpg',
      input.ntsaInspectionExpiry ?? '2028-12-31',
      false,
    ]
  );
  return rowToVehicle(row!);
}

export async function updateVehicleAvailability(
  vehicleId: string,
  date: string,
  action: 'block' | 'unblock',
  hostId: string,
  isAdmin: boolean
): Promise<Vehicle | null> {
  const vehicle = await getVehicleById(vehicleId);
  if (!vehicle) return null;
  if (!isAdmin && vehicle.hostId !== hostId) {
    throw new Error('NOT_YOUR_VEHICLE');
  }
  if (action === 'unblock') {
    await query('DELETE FROM vehicle_availability_blocks WHERE vehicle_id = $1 AND blocked_date = $2', [vehicleId, date]);
  } else {
    await query(
      `INSERT INTO vehicle_availability_blocks (vehicle_id, blocked_date, source)
       VALUES ($1,$2,'walk_in_host')
       ON CONFLICT (vehicle_id, blocked_date) DO NOTHING`,
      [vehicleId, date]
    );
  }
  return getVehicleById(vehicleId);
}

// ---------- Bookings ----------

export async function createBooking(
  input: {
    vehicleId: string;
    renterId: string;
    renterName: string;
    renterPhone: string;
    kycId?: string;
    pickupHub: string;
    dropoffCity: City;
    dropoffHub: string;
    hireMode: 'Self-Drive' | 'Chauffeur-Driven' | 'Airport Transfer';
    startDate: string;
    endDate: string;
  },
  pricing: {
    days: number;
    baseSubtotalKes: number;
    chauffeurFeeKes: number;
    relocationFeeKes: number;
    deliveryFeeKes: number;
    depositKes: number;
    platformCommissionKes: number;
    totalChargedKes: number;
  },
  vehicle: { plateNumber: string; city: City; make: string; model: string; year: number }
): Promise<Booking> {
  return withTransaction(async (client) => {
    // Serialize concurrent booking attempts for the same vehicle so two
    // simultaneous requests cannot both reserve overlapping dates.
    await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1::text, 0))', [input.vehicleId]);

    const blockingStatuses = ['awaiting_payment', 'confirmed', 'active_trip', 'disputed'];
    const conflict = await client.query<{ id: string }>(
      `SELECT id FROM bookings
       WHERE vehicle_id = $1 AND status = ANY($2::text[])
         AND
           (CASE WHEN end_date = start_date
                 THEN end_date + 1
                 ELSE end_date
            END) > $3::date
         AND start_date <
           (CASE WHEN $4::date = $3::date
                 THEN $4::date + 1
                 ELSE $4::date
            END)
       LIMIT 1`,
      [input.vehicleId, blockingStatuses, input.startDate, input.endDate]
    );
    if (conflict.rows.length > 0) {
      throw new Error('BOOKING_OVERLAP');
    }

    const agreementYear = new Intl.DateTimeFormat('en', {
      timeZone: 'Africa/Nairobi',
      year: 'numeric',
    }).format(new Date());
    const agreementCode = `MSF-${agreementYear}-${randomBytes(16).toString('hex').toUpperCase()}`;
    const inserted = await client.query<Booking>(
      `INSERT INTO bookings
        (agreement_code, vehicle_id, renter_id, renter_name, renter_phone, kyc_id,
         city, dropoff_city, pickup_hub, dropoff_hub, is_one_way, hire_mode,
         start_date, end_date, days, base_subtotal_kes, chauffeur_fee_kes,
         delivery_fee_kes, relocation_fee_kes, security_deposit_kes,
         platform_commission_kes, total_charged_kes, status, deposit_status)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24)
       RETURNING *`,
      [
        agreementCode, input.vehicleId, input.renterId, input.renterName, input.renterPhone,
        input.kycId, vehicle.city, input.dropoffCity, input.pickupHub, input.dropoffHub,
        vehicle.city !== input.dropoffCity, input.hireMode,
        input.startDate, input.endDate, pricing.days, pricing.baseSubtotalKes,
        pricing.chauffeurFeeKes, pricing.deliveryFeeKes, pricing.relocationFeeKes,
        pricing.depositKes, pricing.platformCommissionKes, pricing.totalChargedKes,
        'awaiting_payment', pricing.depositKes > 0 ? 'pending' : 'released',
      ]
    );
    const row = inserted.rows[0];
    const booking = rowToBooking(row!);
    booking.vehicleTitle = `${vehicle.make} ${vehicle.model} (${vehicle.year})`;
    booking.plateNumber = vehicle.plateNumber;
    return booking;
  });
}

export async function getBookingsByUser(userId: string): Promise<Booking[]> {
  const rows = await query<any>(
    `SELECT b.*, v.make, v.model, v.year, v.plate_number
     FROM bookings b
     JOIN vehicles v ON v.id = b.vehicle_id
     WHERE b.renter_id = $1
     ORDER BY b.created_at DESC`,
    [userId]
  );
  return Promise.all(
    rows.map(async (row) => {
      const b = rowToBooking(row);
      b.vehicleTitle = `${row.make} ${row.model} (${row.year})`;
      b.plateNumber = row.plate_number;
      return attachInspections(b);
    })
  );
}

export async function getBookingsByHost(hostId: string): Promise<Booking[]> {
  const rows = await query<any>(
    `SELECT b.*, v.make, v.model, v.year, v.plate_number
     FROM bookings b
     JOIN vehicles v ON v.id = b.vehicle_id
     WHERE v.host_id = $1
     ORDER BY b.created_at DESC`,
    [hostId]
  );

  return Promise.all(
    rows.map(async (row) => {
      const booking = rowToBooking(row);
      booking.vehicleTitle = `${row.make} ${row.model} (${row.year})`;
      booking.plateNumber = row.plate_number;
      return attachInspections(booking);
    })
  );
}

export async function getAllBookings(): Promise<Booking[]> {
  const rows = await query<any>(
    `SELECT b.*, v.make, v.model, v.year, v.plate_number
     FROM bookings b
     JOIN vehicles v ON v.id = b.vehicle_id
     ORDER BY b.created_at DESC`
  );
  return Promise.all(
    rows.map(async (row) => {
      const booking = rowToBooking(row);
      booking.vehicleTitle = `${row.make} ${row.model} (${row.year})`;
      booking.plateNumber = row.plate_number;
      return attachInspections(booking);
    })
  );
}

export async function getBookingById(id: string): Promise<Booking | null> {
  const row = await queryOne<any>(
    `SELECT b.*, v.make, v.model, v.year, v.plate_number
     FROM bookings b
     JOIN vehicles v ON v.id = b.vehicle_id
     WHERE b.id = $1`,
    [id]
  );
  if (!row) return null;
  const b = rowToBooking(row);
  b.vehicleTitle = `${row.make} ${row.model} (${row.year})`;
  b.plateNumber = row.plate_number;
  return attachInspections(b);
}

// ---------- M-Pesa transactions ----------

export async function createTransaction(input: {
  bookingId: string; phone: string; amountKes: number;
  channel: 'M-Pesa Express' | 'International Card';
  txType: 'Booking Payment' | 'Security Deposit Escrow' | 'Deposit Release' | 'Host Payout B2C';
  checkoutRequestId: string;
}): Promise<MpesaTransaction> {
  const row = await queryOne<MpesaTransaction>(
    `INSERT INTO mpesa_transactions
      (booking_id, msisdn, amount_kes, channel, tx_type, checkout_request_id, status)
     VALUES ($1,$2,$3,$4,$5,$6,'pending_stk')
     RETURNING *`,
    [input.bookingId, input.phone, input.amountKes, input.channel, input.txType, input.checkoutRequestId]
  );
  return rowToTransaction(row!);
}

export async function getTransactionByCheckoutRequestId(checkoutRequestId: string): Promise<MpesaTransaction | null> {
  const row = await queryOne<MpesaTransaction>(
    'SELECT * FROM mpesa_transactions WHERE checkout_request_id = $1',
    [checkoutRequestId]
  );
  return row ? rowToTransaction(row) : null;
}

export async function updateTransactionStatus(
  checkoutRequestId: string,
  status: MpesaTransaction['status'],
  updates: { mpesaReceiptNumber?: string; resultCode?: number; resultDesc?: string }
): Promise<void> {
  await query(
    `UPDATE mpesa_transactions
     SET status = $1, mpesa_receipt_number = COALESCE($2, mpesa_receipt_number),
         result_code = COALESCE($3, result_code), result_desc = COALESCE($4, result_desc),
         updated_at = NOW()
     WHERE checkout_request_id = $5`,
    [status, updates.mpesaReceiptNumber, updates.resultCode, updates.resultDesc, checkoutRequestId]
  );
}

// ---------- Settings ----------

export async function getSettings(): Promise<PlatformSettings> {
  let row = await queryOne<PlatformSettings>('SELECT * FROM platform_settings WHERE id = 1');
  if (!row) {
    row = await queryOne<PlatformSettings>(
      `INSERT INTO platform_settings (commission_pct, nairobi_mombasa_relocation_kes,
        nairobi_kisumu_relocation_kes, mombasa_kisumu_relocation_kes,
        min_self_drive_age_economy, min_self_drive_age_4x4, min_license_years)
       VALUES (15, 18000, 14500, 24000, 23, 25, 2)
       RETURNING *`
    );
  }
  return rowToSettings(row!);
}

export async function updateSettings(updates: Partial<PlatformSettings>): Promise<PlatformSettings> {
  const fields: string[] = [];
  const values: unknown[] = [];
  let i = 1;
  const map: Record<string, string> = {
    commissionPct: 'commission_pct',
    nairobiMombasaRelocationKes: 'nairobi_mombasa_relocation_kes',
    nairobiKisumuRelocationKes: 'nairobi_kisumu_relocation_kes',
    mombasaKisumuRelocationKes: 'mombasa_kisumu_relocation_kes',
    minSelfDriveAgeEconomy: 'min_self_drive_age_economy',
    minSelfDriveAge4x4: 'min_self_drive_age_4x4',
    minLicenseYears: 'min_license_years',
  };
  for (const [key, col] of Object.entries(map)) {
    const val = (updates as any)[key];
    if (val !== undefined) {
      fields.push(`${col} = $${i++}`);
      values.push(val);
    }
  }
  if (fields.length === 0) return getSettings();
  fields.push(`updated_at = NOW()`);
  values.push(1);
  await query(
    `UPDATE platform_settings SET ${fields.join(', ')} WHERE id = $${i}`,
    values
  );
  return getSettings();
}

// ---------- Telemetry ----------

export async function createTelemetryEvent(input: {
  vehicleId: string; lat: number; lng: number; speedKmh: number;
  geofenceStatus: 'Inside Corridor' | 'Border Alert' | 'Speed Alert';
  recordedAt?: string;
}): Promise<GpsTelemetryEvent> {
  const row = await queryOne<any>(
    `INSERT INTO gps_telemetry_events
      (vehicle_id, lat, lng, speed_kmh, geofence_status, recorded_at)
     VALUES ($1,$2,$3,$4,$5, COALESCE($6, NOW()))
     RETURNING *`,
    [input.vehicleId, input.lat, input.lng, input.speedKmh, input.geofenceStatus, input.recordedAt]
  );
  return {
    id: row.id,
    vehicleId: row.vehicle_id,
    plateNumber: '',
    city: '' as City,
    lat: row.lat,
    lng: row.lng,
    speedKmh: Number(row.speed_kmh),
    geofenceStatus: row.geofence_status,
    timestamp: row.recorded_at,
  };
}

export async function getTelemetryEvents(vehicleId?: string): Promise<GpsTelemetryEvent[]> {
  if (vehicleId) {
    const rows = await query<any>(
      'SELECT * FROM gps_telemetry_events WHERE vehicle_id = $1 ORDER BY recorded_at DESC LIMIT 50',
      [vehicleId]
    );
    return rows.map((r) => ({
      id: r.id, vehicleId: r.vehicle_id, plateNumber: '', city: '' as City,
      lat: r.lat, lng: r.lng, speedKmh: Number(r.speed_kmh),
      geofenceStatus: r.geofence_status, timestamp: r.recorded_at,
    }));
  }
  const rows = await query<any>(
    'SELECT * FROM gps_telemetry_events ORDER BY recorded_at DESC LIMIT 50'
  );
  return rows.map((r) => ({
    id: r.id, vehicleId: r.vehicle_id, plateNumber: '', city: '' as City,
    lat: r.lat, lng: r.lng, speedKmh: Number(r.speed_kmh),
    geofenceStatus: r.geofence_status, timestamp: r.recorded_at,
  }));
}

export async function getTelemetryEventsByHost(
  hostId: string,
  vehicleId?: string
): Promise<GpsTelemetryEvent[]> {
  const params: unknown[] = [hostId];

  let sql = `
    SELECT e.*
    FROM gps_telemetry_events e
    JOIN vehicles v ON v.id = e.vehicle_id
    WHERE v.host_id = $1
  `;

  if (vehicleId) {
    params.push(vehicleId);
    sql += ` AND e.vehicle_id = $2`;
  }

  sql += ` ORDER BY e.recorded_at DESC LIMIT 50`;

  const rows = await query<any>(sql, params);

  return rows.map((row) => ({
    id: row.id,
    vehicleId: row.vehicle_id,
    plateNumber: '',
    city: '' as City,
    lat: row.lat,
    lng: row.lng,
    speedKmh: Number(row.speed_kmh),
    geofenceStatus: row.geofence_status,
    timestamp: row.recorded_at,
  }));
}

// ---------- Audit ----------

export async function createAuditLog(input: {
  action: string; actorId?: string; actorRole?: string;
  targetType: string; targetId: string; details?: string;
}): Promise<AuditLog> {
  const row = await queryOne<AuditLog>(
    `INSERT INTO audit_logs (action, actor_id, actor_role, target_type, target_id, details)
     VALUES ($1,$2,$3,$4,$5,$6)
     RETURNING *`,
    [input.action, input.actorId, input.actorRole, input.targetType, input.targetId, input.details]
  );
  return rowToAuditLog(row!);
}

export async function getAuditLogs(limitCount = 100): Promise<AuditLog[]> {
  const rows = await query<AuditLog>(
    'SELECT * FROM audit_logs ORDER BY created_at DESC LIMIT $1',
    [limitCount]
  );
  return rows.map(rowToAuditLog);
}

// ---------- Lifecycle ----------

export async function closeDb(): Promise<void> {
  await getPool().end();
}

export function getDbPool() {
  return getPool();
}

export type {
  User,
  Booking,
  KycSubmission,
  MpesaTransaction,
  Vehicle,
  City,
  HireMode,
  InspectionChecklist,
  GpsTelemetryEvent,
  PlatformSettings,
} from '../src/types/marketplace.ts';


// ---------- Money lifecycle: payouts, refunds, trip completion ----------

function rowToPayout(r: any): Payout {
  return {
    id: r.id, bookingId: r.booking_id, kind: r.kind, payeePhone: r.payee_phone,
    amountKes: r.amount_kes, status: r.status, reference: r.reference ?? undefined,
    note: r.note ?? undefined, createdAt: r.created_at,
  };
}

/** Queue money owed to someone. Idempotent: a second identical call does nothing. */
export async function queuePayout(
  client: PoolClient,
  p: { bookingId: string; kind: Payout['kind']; phone: string; amountKes: number; sourceTxId?: string; note?: string }
): Promise<void> {
  if (p.amountKes <= 0) return;
  await client.query(
    `INSERT INTO payouts (booking_id, kind, source_tx_id, payee_phone, amount_kes, note)
     VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING`,
    [p.bookingId, p.kind, p.sourceTxId ?? null, normalizeMsisdn(p.phone), p.amountKes, p.note ?? null]
  );
}

async function auditIn(client: PoolClient, action: string, targetId: string, details?: string, actorId?: string, actorRole?: string) {
  await client.query(
    `INSERT INTO audit_logs (action, actor_id, actor_role, target_type, target_id, details)
     VALUES ($1,$2,$3,'booking',$4,$5)`,
    [action, actorId ?? null, actorRole ?? null, targetId, details ?? null]
  );
}

/**
 * Close a trip: queue the host's earnings and the renter's deposit refund, and mark the
 * booking completed. `deductionKes` (from a resolved dispute) moves from the deposit to the host.
 */
export async function finishTrip(
  client: PoolClient,
  b: any,
  deductionKes: number,
  actor: { id: string; role: string },
  action: string
): Promise<void> {
  const host = await client.query('SELECT u.phone FROM users u JOIN vehicles v ON v.host_id = u.id WHERE v.id = $1', [b.vehicle_id]);
  const rentalGross = b.base_subtotal_kes + b.chauffeur_fee_kes + b.relocation_fee_kes + (b.delivery_fee_kes ?? 0);
  const hostNet = rentalGross - b.platform_commission_kes + deductionKes;
  const refund = b.security_deposit_kes - deductionKes;
  if (host.rows[0]?.phone) {
    await queuePayout(client, { bookingId: b.id, kind: 'host_payout', phone: host.rows[0].phone, amountKes: hostNet });
  }
  await queuePayout(client, { bookingId: b.id, kind: 'deposit_refund', phone: b.renter_phone, amountKes: refund });
  await client.query(
    `UPDATE bookings SET status = 'completed', completed_at = NOW(), deposit_deduction_kes = $2, deposit_status = $3 WHERE id = $1`,
    [b.id, deductionKes, deductionKes > 0 ? 'claimed' : 'pending']
  );
  await auditIn(client, action, b.id, deductionKes ? `deduction ${deductionKes}` : undefined, actor.id, actor.role);
}

export async function resolveDispute(
  bookingId: string, deductionKes: number, notes: string, actor: { id: string; role: string }
): Promise<void> {
  await withTransaction(async (client) => {
    const r = await client.query('SELECT * FROM bookings WHERE id = $1 FOR UPDATE', [bookingId]);
    const b = r.rows[0];
    if (!b) throw new Error('BOOKING_NOT_FOUND');
    if (b.status !== 'disputed') throw new Error('WRONG_STATE');
    if (deductionKes < 0 || deductionKes > b.security_deposit_kes) throw new Error('BAD_DEDUCTION');
    await finishTrip(client, b, deductionKes, actor, 'dispute.resolved');
    if (notes) await auditIn(client, 'dispute.notes', bookingId, notes, actor.id, actor.role);
  });
}

export async function getPayouts(filter: { hostId?: string } = {}): Promise<Payout[]> {
  if (filter.hostId) {
    const rows = await query<any>(
      `SELECT p.* FROM payouts p JOIN bookings b ON b.id = p.booking_id JOIN vehicles v ON v.id = b.vehicle_id
       WHERE v.host_id = $1 AND p.kind = 'host_payout' ORDER BY p.created_at DESC`,
      [filter.hostId]
    );
    return rows.map(rowToPayout);
  }
  return (await query<any>('SELECT * FROM payouts ORDER BY created_at DESC LIMIT 500')).map(rowToPayout);
}

export async function getPayoutsForRenter(renterId: string): Promise<Payout[]> {
  const rows = await query<any>(
    `SELECT p.* FROM payouts p JOIN bookings b ON b.id = p.booking_id
     WHERE b.renter_id = $1 AND p.kind IN ('deposit_refund','payment_refund') ORDER BY p.created_at DESC`,
    [renterId]
  );
  return rows.map(rowToPayout);
}

export async function updatePayoutStatus(
  id: string, status: 'paid' | 'failed' | 'cancelled', reference: string | undefined, actor: { id: string; role: string }
): Promise<Payout | null> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const row = await queryOne<any>(
    `UPDATE payouts SET status = $2, reference = COALESCE($3, reference), updated_at = NOW()
     WHERE id = $1 AND status = 'queued' RETURNING *`,
    [id, status, reference ?? null]
  );
  if (row && status === 'paid' && row.kind === 'deposit_refund') {
    // Money has actually been sent back: only now is the deposit released.
    await query(
      `UPDATE bookings SET deposit_status = 'released' WHERE id = $1 AND deposit_status = 'pending'`,
      [row.booking_id]
    );
  }
  if (row) {
    await createAuditLog({ action: `payout.${status}`, actorId: actor.id, actorRole: actor.role, targetType: 'payout', targetId: id, details: reference });
  }
  return row ? rowToPayout(row) : null;
}

/** Cancel bookings that were never paid for, freeing their dates. */
export async function expireUnpaidBookings(timeoutMinutes: number): Promise<string[]> {
  const rows = await query<{ id: string }>(
    `UPDATE bookings SET status = 'cancelled', deposit_status = 'released'
     WHERE status = 'awaiting_payment' AND created_at < NOW() - make_interval(mins => $1::int)
     RETURNING id`,
    [Math.max(1, Math.floor(timeoutMinutes))]
  );
  for (const row of rows) {
    await createAuditLog({
      action: 'booking.payment_timeout_cancelled', targetType: 'booking', targetId: row.id,
      details: `Pending payment older than ${timeoutMinutes} minutes`,
    });
  }
  return rows.map((r) => r.id);
}
