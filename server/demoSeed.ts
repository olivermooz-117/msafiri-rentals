import { hash } from 'bcryptjs';
import { query, queryOne } from './db.ts';
import { createUser, createKyc } from './store.ts';

const DEMO_PASSWORD = 'DemoPass123';

const DEMO_USERS = [
  {
    role: 'renter' as const,
    fullName: 'Demo Renter',
    phone: '254700000001',
    email: 'renter.demo@msafiri.example',
  },
  {
    role: 'host' as const,
    fullName: 'Demo Host',
    phone: '254700000002',
    email: 'host.demo@msafiri.example',
  },
  {
    role: 'super_admin' as const,
    fullName: 'Demo Super Admin',
    phone: '254700000003',
    email: 'admin.demo@msafiri.example',
  },
] as const;

const DEMO_VEHICLES = [
  {
    make: 'Toyota',
    model: 'Demio',
    year: 2020,
    plateNumber: 'KDN 812Q',
    city: 'Nairobi' as const,
    hub: 'Westlands Sarit Hub',
    category: 'Economy' as const,
    dailyRateKes: 4800,
    securityDepositKes: 12000,
    imageUrl: '/img/demio.jpg',
  },
  {
    make: 'Toyota',
    model: 'Rav4',
    year: 2022,
    plateNumber: 'KCA 447M',
    city: 'Nairobi' as const,
    hub: 'Westlands Sarit Hub',
    category: '4x4 Safari' as const,
    dailyRateKes: 8500,
    securityDepositKes: 20000,
    imageUrl: '/img/car_toyota_rav4_1796819601101.jpg',
  },
  {
    make: 'Toyota',
    model: 'Hiace Van',
    year: 2019,
    plateNumber: 'KCE 102P',
    city: 'Mombasa' as const,
    hub: 'Moi International Airport',
    category: 'Van & Minibus' as const,
    dailyRateKes: 7500,
    securityDepositKes: 15000,
    imageUrl: '/img/car_toyota_hiace_van_1796819601488.jpg',
  },
  {
    make: 'Toyota',
    model: 'Land Cruiser Prado',
    year: 2021,
    plateNumber: 'KDD 305T',
    city: 'Nairobi' as const,
    hub: 'Jomo Kenyatta Airport',
    category: '4x4 Safari' as const,
    dailyRateKes: 15000,
    securityDepositKes: 40000,
    imageUrl: '/img/car_land_cruiser_safari_1796819601459.jpg',
  },
  {
    make: 'Toyota',
    model: 'Axio',
    year: 2019,
    plateNumber: 'KCX 218L',
    city: 'Kisumu' as const,
    hub: 'Kisumu International Airport',
    category: 'Economy' as const,
    dailyRateKes: 4200,
    securityDepositKes: 10000,
    imageUrl: '/img/car_toyota_axio_1796819601141.jpg',
  },
  {
    make: 'Toyota',
    model: 'Axio Hybrid',
    year: 2021,
    plateNumber: 'KDG 640R',
    city: 'Mombasa' as const,
    hub: 'Moi International Airport',
    category: 'Economy' as const,
    dailyRateKes: 5200,
    securityDepositKes: 12000,
    imageUrl: '/img/car_toyota_axio_1796819601141.jpg',
  },
] as const;

async function ensureUser(input: (typeof DEMO_USERS)[number]): Promise<string> {
  const existing = await queryOne<{ id: string }>(
    'SELECT id FROM users WHERE phone = $1 OR email = $2',
    [input.phone, input.email]
  );
  if (existing) return existing.id;
  const user = await createUser({
    role: input.role,
    fullName: input.fullName,
    phone: input.phone,
    email: input.email,
    password: DEMO_PASSWORD,
  });
  return user.id;
}

async function ensureHubs(): Promise<void> {
  await query(
    `INSERT INTO hubs (city, name, code, hub_type, delivery_fee_kes) VALUES
     ('Nairobi','Westlands Sarit Hub','NBO-WST','City Hub',0),
     ('Nairobi','Jomo Kenyatta Airport','NBO-JKIA','Airport',1500),
     ('Mombasa','Moi International Airport','MBA-MIA','Airport',1200),
     ('Kisumu','Kisumu International Airport','KIS-KIA','Airport',1400)
     ON CONFLICT (code) DO NOTHING`
  );
}

async function ensureVehicles(hostId: string): Promise<void> {
  for (const v of DEMO_VEHICLES) {
    await query(
      `INSERT INTO vehicles
        (host_id, make, model, year, plate_number, city, hub, category,
         supported_modes, daily_rate_kes, weekly_discount_pct,
         chauffeur_daily_kes, security_deposit_kes, min_age,
         min_license_years, insurance_type, host_name,
         image_url, ntsa_inspection_expiry, logbook_verified)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20)
       ON CONFLICT (plate_number) DO NOTHING`,
      [
        hostId, v.make, v.model, v.year, v.plateNumber, v.city, v.hub, v.category,
        '{Self-Drive,Chauffeur-Driven}', v.dailyRateKes, 10,
        2800, v.securityDepositKes,
        v.category === '4x4 Safari' ? 25 : 23,
        v.category === '4x4 Safari' ? 3 : 2,
        'Comprehensive', v.make,
        v.imageUrl, '2028-12-31', false,
      ]
    );
  }
}

async function ensureRenterKyc(renterId: string): Promise<string> {
  const existing = await queryOne<{ id: string }>(
    'SELECT id FROM kyc_submissions WHERE user_id = $1 ORDER BY submitted_at DESC LIMIT 1',
    [renterId]
  );
  if (existing) return existing.id;
  const kyc = await createKyc({
    userId: renterId,
    userType: 'Kenyan Resident',
    fullName: 'Demo Renter',
    phone: '254700000001',
    email: 'renter.demo@msafiri.example',
    idOrPassportNumber: '32984120',
    licenseNumber: 'NTSA-DL-994182',
    licenseIssueDate: '2019-06-14',
    licenseExpiryDate: '2035-06-14',
    dateOfBirth: '1994-03-02',
    age: 32,
    yearsExperience: 7,
  });
  await query(
    `UPDATE kyc_submissions SET status = 'verified' WHERE id = $1`,
    [kyc.id]
  );
  await query(
    `INSERT INTO audit_logs (action, actor_id, actor_role, target_type, target_id, details)
     VALUES ($1,$2,$3,$4,$5,$6)`,
    ['kyc.verified', null, 'demo_seed', 'kyc', kyc.id, 'Demo KYC pre-verified for renter workflow.']
  );
  return kyc.id;
}

async function ensureAdminReviewKyc(renterId: string): Promise<string> {
  // A second KYC record left in pending_review so the admin can demonstrate approval/rejection.
  const existing = await queryOne<{ id: string }>(
    `SELECT id FROM kyc_submissions
     WHERE user_id = $1 AND status = 'pending_review'
     ORDER BY submitted_at DESC LIMIT 1`,
    [renterId]
  );
  if (existing) return existing.id;
  const kyc = await createKyc({
    userId: renterId,
    userType: 'International Tourist',
    fullName: 'Tourist Visitor',
    phone: '254700000009',
    email: 'tourist.demo@msafiri.example',
    idOrPassportNumber: 'PP1234567',
    licenseNumber: 'INT-DL-554321',
    licenseIssueDate: '2020-01-10',
    licenseExpiryDate: '2035-01-10',
    dateOfBirth: '1991-05-20',
    age: 35,
    yearsExperience: 6,
    idpNumber: 'IDP-998877',
  });
  return kyc.id;
}

async function insertBooking({
  vehicleId,
  renterId,
  kycId,
  status,
  depositStatus,
  startDate,
  endDate,
  days,
  totalChargedKes,
  baseSubtotalKes,
  chauffeurFeeKes,
  deliveryFeeKes,
  relocationFeeKes,
  securityDepositKes,
  platformCommissionKes,
  agreementCode,
  pickupHub,
  dropoffHub,
  city,
  dropoffCity,
  hireMode,
  isOneWay,
}: {
  vehicleId: string; renterId: string; kycId?: string;
  status: string; depositStatus: string;
  startDate: string; endDate: string; days: number;
  totalChargedKes: number; baseSubtotalKes: number; chauffeurFeeKes: number;
  deliveryFeeKes: number; relocationFeeKes: number; securityDepositKes: number;
  platformCommissionKes: number; agreementCode: string;
  pickupHub: string; dropoffHub: string; city: string; dropoffCity: string;
  hireMode: string; isOneWay: boolean;
}): Promise<string> {
  const existing = await queryOne<{ id: string }>(
    'SELECT id FROM bookings WHERE agreement_code = $1',
    [agreementCode]
  );
  if (existing) return existing.id;
  const row = await queryOne<{ id: string }>(
    `INSERT INTO bookings
      (agreement_code, vehicle_id, renter_id, renter_name, renter_phone, kyc_id,
       city, dropoff_city, pickup_hub, dropoff_hub, is_one_way, hire_mode,
       start_date, end_date, days, base_subtotal_kes, chauffeur_fee_kes,
       delivery_fee_kes, relocation_fee_kes, security_deposit_kes,
       platform_commission_kes, total_charged_kes, status, deposit_status)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24)
      RETURNING id`,
    [
      agreementCode, vehicleId, renterId, 'Demo Renter', '254700000001', kycId ?? null,
      city, dropoffCity, pickupHub, dropoffHub, isOneWay, hireMode,
      startDate, endDate, days, baseSubtotalKes, chauffeurFeeKes,
      deliveryFeeKes, relocationFeeKes, securityDepositKes,
      platformCommissionKes, totalChargedKes, status, depositStatus,
    ]
  );
  return row!.id;
}

async function ensureTransaction({
  bookingId, checkoutRequestId, status, amountKes, receiptNumber = null,
}: {
  bookingId: string; checkoutRequestId: string; status: string;
  amountKes: number; receiptNumber?: string | null;
}): Promise<void> {
  const existing = await queryOne<{ id: string }>(
    'SELECT id FROM mpesa_transactions WHERE checkout_request_id = $1',
    [checkoutRequestId]
  );
  if (existing) return;
  await query(
    `INSERT INTO mpesa_transactions
      (booking_id, msisdn, amount_kes, channel, tx_type, checkout_request_id,
       mpesa_receipt_number, result_code, result_desc, status)
      VALUES ($1,$2,$3,'M-Pesa Express','Booking Payment',$4,$5,$6,$7,$8)`,
    [bookingId, '254700000001', amountKes, checkoutRequestId, receiptNumber,
     receiptNumber ? 0 : null, receiptNumber ? 'Demo simulated payment.' : null, status]
  );
}

async function ensureInspection({
  bookingId, stage, odometerKm, fuelLevelPct, damageReported = false,
  damageCategory = null, damageSeverity = null, damageNotes = '',
}: {
  bookingId: string; stage: 'pre_trip' | 'post_trip'; odometerKm: number;
  fuelLevelPct: number; damageReported?: boolean;
  damageCategory?: string | null; damageSeverity?: string | null;
  damageNotes?: string;
}): Promise<void> {
  const existing = await queryOne<{ id: string }>(
    'SELECT id FROM inspection_checklists WHERE booking_id = $1 AND stage = $2',
    [bookingId, stage]
  );
  if (existing) return;
  await query(
    `INSERT INTO inspection_checklists
      (booking_id, stage, odometer_km, fuel_level_pct, spare_wheel_ok, tire_tread_ok,
       photo_urls, damage_notes, damage_reported, damage_category, damage_severity,
       renter_signature, host_signature)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
    [
      bookingId, stage, odometerKm, fuelLevelPct, true, true,
      '{}', damageNotes, damageReported, damageCategory, damageSeverity,
      'Demo Renter', 'Demo Host Agent',
    ]
  );
}

async function ensureTelemetry(vehicleId: string): Promise<void> {
  const count = await queryOne<{ c: string }>(
    'SELECT COUNT(*)::text AS c FROM gps_telemetry_events WHERE vehicle_id = $1',
    [vehicleId]
  );
  if (Number(count!.c) > 0) return;
  await query(
    `INSERT INTO gps_telemetry_events
      (vehicle_id, lat, lng, speed_kmh, geofence_status)
      VALUES
       ($1, -1.286389, 36.817223, 32, 'Inside Corridor'),
       ($1, -1.292065, 36.821945, 45, 'Border Alert')`,
    [vehicleId]
  );
}

export async function seedDemoDatabase(): Promise<void> {
  await ensureHubs();

  const renterId = await ensureUser(DEMO_USERS[0]);
  const hostId = await ensureUser(DEMO_USERS[1]);
  const adminId = await ensureUser(DEMO_USERS[2]);

  await ensureVehicles(hostId);

  const seededVehicles = await query<{ id: string; plate_number: string }>(
    `SELECT id, plate_number
     FROM vehicles
     WHERE host_id = $1
       AND plate_number = ANY($2::text[])`,
    [hostId, DEMO_VEHICLES.map((vehicle) => vehicle.plateNumber)]
  );

  const vehicleIdForPlate = (plateNumber: string): string => {
    const vehicle = seededVehicles.find(
      (candidate) => candidate.plate_number === plateNumber
    );

    if (!vehicle) {
      throw new Error(`Demo seed could not find vehicle ${plateNumber} for the demo host.`);
    }

    return vehicle.id;
  };

  const demioId = vehicleIdForPlate('KDN 812Q');
  const rav4Id = vehicleIdForPlate('KCA 447M');
  const hiaceId = vehicleIdForPlate('KCE 102P');

  // Renter KYC: verified (enables self-drive bookings).
  const verifiedKycId = await ensureRenterKyc(renterId);
  // A second KYC left pending for the admin to review.
  await ensureAdminReviewKyc(renterId);

  const now = new Date();
  const addDays = (d: Date, n: number) => {
    const x = new Date(d);
    x.setUTCDate(x.getUTCDate() + n);
    return x.toISOString().slice(0, 10);
  };

  // Booking 1: awaiting_payment -> renter can simulate payment.
  const b1 = await insertBooking({
    vehicleId: demioId, renterId, kycId: verifiedKycId,
    status: 'awaiting_payment', depositStatus: 'pending',
    startDate: addDays(now, 7), endDate: addDays(now, 10), days: 3,
    totalChargedKes: 4800 * 3 + 12000, baseSubtotalKes: 4800 * 3,
    chauffeurFeeKes: 0, deliveryFeeKes: 0, relocationFeeKes: 0,
    securityDepositKes: 12000, platformCommissionKes: 0,
    agreementCode: 'MSF-DEMO-0001',
    pickupHub: 'Westlands Sarit Hub', dropoffHub: 'Westlands Sarit Hub',
    city: 'Nairobi', dropoffCity: 'Nairobi', hireMode: 'Self-Drive', isOneWay: false,
  });
  await ensureTransaction({ bookingId: b1, checkoutRequestId: 'ws_CO_demo_0001', status: 'pending_stk', amountKes: 4800 * 3 + 12000 });

  // Booking 2: confirmed -> renter can do pre-trip inspection.
  const b2 = await insertBooking({
    vehicleId: rav4Id, renterId, kycId: verifiedKycId,
    status: 'confirmed', depositStatus: 'pending',
    startDate: addDays(now, 15), endDate: addDays(now, 18), days: 3,
    totalChargedKes: 8500 * 3 + 20000, baseSubtotalKes: 8500 * 3,
    chauffeurFeeKes: 0, deliveryFeeKes: 0, relocationFeeKes: 0,
    securityDepositKes: 20000, platformCommissionKes: 0,
    agreementCode: 'MSF-DEMO-0002',
    pickupHub: 'Westlands Sarit Hub', dropoffHub: 'Westlands Sarit Hub',
    city: 'Nairobi', dropoffCity: 'Nairobi', hireMode: 'Self-Drive', isOneWay: false,
  });

  // Booking 3: active_trip with pre-trip inspection -> renter can do post-trip.
  const b3 = await insertBooking({
    vehicleId: hiaceId, renterId, kycId: verifiedKycId,
    status: 'active_trip', depositStatus: 'pending',
    startDate: addDays(now, -10), endDate: addDays(now, -7), days: 3,
    totalChargedKes: 7500 * 3 + 15000, baseSubtotalKes: 7500 * 3,
    chauffeurFeeKes: 0, deliveryFeeKes: 0, relocationFeeKes: 0,
    securityDepositKes: 15000, platformCommissionKes: 0,
    agreementCode: 'MSF-DEMO-0003',
    pickupHub: 'Moi International Airport', dropoffHub: 'Moi International Airport',
    city: 'Mombasa', dropoffCity: 'Mombasa', hireMode: 'Self-Drive', isOneWay: false,
  });
  await ensureInspection({ bookingId: b3, stage: 'pre_trip', odometerKm: 42100, fuelLevelPct: 95 });

  // Booking 4: completed (post-trip done, clean).
  const b4 = await insertBooking({
    vehicleId: demioId, renterId, kycId: verifiedKycId,
    status: 'completed', depositStatus: 'pending',
    startDate: addDays(now, -30), endDate: addDays(now, -27), days: 3,
    totalChargedKes: 4800 * 3 + 12000, baseSubtotalKes: 4800 * 3,
    chauffeurFeeKes: 0, deliveryFeeKes: 0, relocationFeeKes: 0,
    securityDepositKes: 12000, platformCommissionKes: 0,
    agreementCode: 'MSF-DEMO-0004',
    pickupHub: 'Westlands Sarit Hub', dropoffHub: 'Westlands Sarit Hub',
    city: 'Nairobi', dropoffCity: 'Nairobi', hireMode: 'Self-Drive', isOneWay: false,
  });
  await ensureInspection({ bookingId: b4, stage: 'pre_trip', odometerKm: 31000, fuelLevelPct: 90 });
  await ensureInspection({ bookingId: b4, stage: 'post_trip', odometerKm: 31280, fuelLevelPct: 80 });

  // Booking 5: disputed (post-trip with reported damage).
  const b5 = await insertBooking({
    vehicleId: rav4Id, renterId, kycId: verifiedKycId,
    status: 'disputed', depositStatus: 'pending',
    startDate: addDays(now, -20), endDate: addDays(now, -17), days: 3,
    totalChargedKes: 8500 * 3 + 20000, baseSubtotalKes: 8500 * 3,
    chauffeurFeeKes: 0, deliveryFeeKes: 0, relocationFeeKes: 0,
    securityDepositKes: 20000, platformCommissionKes: 0,
    agreementCode: 'MSF-DEMO-0005',
    pickupHub: 'Westlands Sarit Hub', dropoffHub: 'Westlands Sarit Hub',
    city: 'Nairobi', dropoffCity: 'Nairobi', hireMode: 'Self-Drive', isOneWay: false,
  });
  await ensureInspection({ bookingId: b5, stage: 'pre_trip', odometerKm: 18500, fuelLevelPct: 100 });
  await ensureInspection({
    bookingId: b5, stage: 'post_trip', odometerKm: 18790, fuelLevelPct: 70,
    damageReported: true, damageCategory: 'bodywork', damageSeverity: 'moderate',
    damageNotes: 'Scuff on rear bumper panel.',
  });

  // Telemetry for host vehicles.
  await ensureTelemetry(demioId);
  await ensureTelemetry(rav4Id);
  await ensureTelemetry(hiaceId);

  // Reset the demonstration payment-awaiting booking to a known initial state so
  // the demo is reproducible across server restarts and test runs.
  await query(
    `UPDATE bookings
      SET status = 'awaiting_payment', deposit_status = 'pending'
      WHERE agreement_code = 'MSF-DEMO-0001'`
  );
  await query(
    `UPDATE mpesa_transactions
      SET status = 'pending_stk', mpesa_receipt_number = NULL,
          result_desc = NULL, updated_at = NOW()
      WHERE booking_id = (SELECT id FROM bookings WHERE agreement_code = 'MSF-DEMO-0001')
        AND tx_type = 'Booking Payment'`
  );
}
