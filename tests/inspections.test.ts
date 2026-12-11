import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { createServer } from 'node:http';
import { app } from '../server.ts';
import {
  bootstrapTestDb,
  teardownTestDb,
  truncateTables,
  createRenterAgent,
  createHostAgent,
  createAdminAgent,
  seedBasics,
  query,
} from './setup.ts';

let server: ReturnType<typeof createServer>;
let vehicleId: string;

async function queryOne<T = { id: string }>(sql: string, params: unknown[] = []): Promise<T | null> {
  const rows = await query<T>(sql, params);
  return rows.length ? rows[0] : null;
}

async function verifiedRenterWithBooking(app: any, confirm = false) {
  const { agent, cookie, csrfToken } = await createRenterAgent(app);
  await agent
    .post('/api/kyc')
    .set('Cookie', cookie)
    .set('X-CSRF-Token', csrfToken)
    .send({
      userType: 'Kenyan Resident',
      fullName: 'Alice Wanjiku',
      phone: '254712345678',
      email: 'alice@example.co.ke',
      idOrPassportNumber: '32984120',
      licenseNumber: 'NTSA-DL-994182',
      licenseIssueDate: '2019-06-14',
      age: 30,
    });
  const latest = await query(`SELECT id FROM kyc_submissions ORDER BY submitted_at DESC LIMIT 1`);
  const kycId = latest[0]!.id;
  const { agent: adminAgent, cookie: adminCookie, csrfToken: adminCsrf } = await createAdminAgent(app);
  await adminAgent
    .patch(`/api/kyc/${kycId}`)
    .set('Cookie', adminCookie)
    .set('X-CSRF-Token', adminCsrf)
    .send({ status: 'verified' });

  const booking = await agent
    .post('/api/bookings')
    .set('Cookie', cookie)
    .set('X-CSRF-Token', csrfToken)
    .send({
      vehicleId,
      renterName: 'Alice Wanjiku',
      renterPhone: '254712345678',
      kycId,
      pickupHub: 'Westlands Sarit Hub',
      dropoffCity: 'Nairobi',
      dropoffHub: 'Westlands Sarit Hub',
      hireMode: 'Self-Drive',
      startDate: '2026-12-21',
      endDate: '2026-12-24',
    });
  expect(booking.status).toBe(201);

  if (confirm) {
    await query(`UPDATE bookings SET status = 'confirmed' WHERE id = $1`, [booking.body.id]);
  }

  return { agent, cookie, csrfToken, bookingId: booking.body.id };
}

const preTripPayload = {
  stage: 'Pre-Trip' as const,
  odometerKm: 10000,
  fuelLevelPct: 100,
  spareWheelOk: true,
  tireTreadOk: true,
  photosChecked: { front: true, rear: true, leftSide: true, rightSide: true, interior: true, dashboard: true },
  damageReported: false,
  damageNotes: 'Clean exterior and interior. Spare wheel and jack verified.',
  renterSignature: 'Alice Wanjiku',
  hostSignature: 'Host Agent',
};

const postTripCleanPayload = {
  stage: 'Post-Trip' as const,
  odometerKm: 10240,
  fuelLevelPct: 90,
  spareWheelOk: true,
  tireTreadOk: true,
  photosChecked: { front: true, rear: true, leftSide: true, rightSide: true, interior: true, dashboard: true },
  damageReported: false,
  damageNotes: 'Returned clean in matching condition.',
  renterSignature: 'Alice Wanjiku',
  hostSignature: 'Host Agent',
};

const postTripDamagePayload = {
  stage: 'Post-Trip' as const,
  odometerKm: 10240,
  fuelLevelPct: 90,
  spareWheelOk: true,
  tireTreadOk: true,
  photosChecked: { front: true, rear: true, leftSide: true, rightSide: true, interior: true, dashboard: true },
  damageReported: true,
  damageCategory: 'bodywork',
  damageSeverity: 'moderate',
  damageNotes: 'Scuff on rear bumper.',
  renterSignature: 'Alice Wanjiku',
  hostSignature: 'Host Agent',
};

beforeAll(async () => {
  process.env.DATABASE_URL = 'postgresql://msafiri:msafiri_dev_password@localhost:5432/msafiri_test';
  server = createServer(app);
  await bootstrapTestDb();
  const seeded = await seedBasics();
  vehicleId = seeded.vehicleId;
});

afterAll(async () => {
  server.close();
  await teardownTestDb();
});

beforeEach(async () => {
  await truncateTables();
  await seedBasics();
  vehicleId = (await queryOne(`SELECT id FROM vehicles LIMIT 1`))!.id;
});

describe('Inspection lifecycle', () => {
  it('F2: pre-trip inspection on confirmed booking transitions to active_trip', async () => {
    const { agent, cookie, csrfToken, bookingId } = await verifiedRenterWithBooking(app, true);
    const res = await agent
      .post(`/api/bookings/${bookingId}/inspections`)
      .set('Cookie', cookie)
      .set('X-CSRF-Token', csrfToken)
      .send(preTripPayload);
    expect(res.status).toBe(200);

    const b = await queryOne<{ status: string; deposit_status: string }>(
      `SELECT status, deposit_status FROM bookings WHERE id = $1`,
      [bookingId]
    );
    expect(b!.status).toBe('active_trip');
    expect(b!.deposit_status).toBe('pending');
  });

  it('F2: pre-trip inspection rejected when booking is not confirmed', async () => {
    const { agent, cookie, csrfToken, bookingId } = await verifiedRenterWithBooking(app, false);
    const res = await agent
      .post(`/api/bookings/${bookingId}/inspections`)
      .set('Cookie', cookie)
      .set('X-CSRF-Token', csrfToken)
      .send(preTripPayload);
    expect(res.status).toBe(422);
    expect(res.body.error).toContain('confirmed');
  });

  it('F3: post-trip inspection rejected when booking is not active_trip', async () => {
    const { agent, cookie, csrfToken, bookingId } = await verifiedRenterWithBooking(app, true);
    const res = await agent
      .post(`/api/bookings/${bookingId}/inspections`)
      .set('Cookie', cookie)
      .set('X-CSRF-Token', csrfToken)
      .send(postTripCleanPayload);
    expect(res.status).toBe(422);
    expect(res.body.error).toContain('active trip');
  });

  it('F3: post-trip inspection rejected when no pre-trip record exists', async () => {
    const { agent, cookie, csrfToken, bookingId } = await verifiedRenterWithBooking(app, true);
    // Transition to active_trip without an inspection record
    await query(`UPDATE bookings SET status = 'active_trip' WHERE id = $1`, [bookingId]);
    const res = await agent
      .post(`/api/bookings/${bookingId}/inspections`)
      .set('Cookie', cookie)
      .set('X-CSRF-Token', csrfToken)
      .send(postTripCleanPayload);
    expect(res.status).toBe(422);
    expect(res.body.error).toContain('pre-trip');
  });

  it('F4: clean post-trip inspection transitions to completed with deposit pending', async () => {
    const { agent, cookie, csrfToken, bookingId } = await verifiedRenterWithBooking(app, true);
    // Pre-trip first
    await agent
      .post(`/api/bookings/${bookingId}/inspections`)
      .set('Cookie', cookie)
      .set('X-CSRF-Token', csrfToken)
      .send(preTripPayload);
    // Post-trip clean
    const res = await agent
      .post(`/api/bookings/${bookingId}/inspections`)
      .set('Cookie', cookie)
      .set('X-CSRF-Token', csrfToken)
      .send(postTripCleanPayload);
    expect(res.status).toBe(200);

    const b = await queryOne<{ status: string; deposit_status: string }>(
      `SELECT status, deposit_status FROM bookings WHERE id = $1`,
      [bookingId]
    );
    expect(b!.status).toBe('completed');
    expect(b!.deposit_status).toBe('pending');
  });

  it('F4: reported post-trip damage transitions to disputed with deposit pending', async () => {
    const { agent, cookie, csrfToken, bookingId } = await verifiedRenterWithBooking(app, true);
    // Pre-trip first
    await agent
      .post(`/api/bookings/${bookingId}/inspections`)
      .set('Cookie', cookie)
      .set('X-CSRF-Token', csrfToken)
      .send(preTripPayload);
    // Post-trip with damage
    const res = await agent
      .post(`/api/bookings/${bookingId}/inspections`)
      .set('Cookie', cookie)
      .set('X-CSRF-Token', csrfToken)
      .send(postTripDamagePayload);
    expect(res.status).toBe(200);

    const b = await queryOne<{ status: string; deposit_status: string }>(
      `SELECT status, deposit_status FROM bookings WHERE id = $1`,
      [bookingId]
    );
    expect(b!.status).toBe('disputed');
    expect(b!.deposit_status).toBe('pending');
  });

  it('F4: damage text alone without damageReported does not trigger dispute', async () => {
    const { agent, cookie, csrfToken, bookingId } = await verifiedRenterWithBooking(app, true);
    // Pre-trip first
    await agent
      .post(`/api/bookings/${bookingId}/inspections`)
      .set('Cookie', cookie)
      .set('X-CSRF-Token', csrfToken)
      .send(preTripPayload);
    // Post-trip with damage word in notes but damageReported=false
    const res = await agent
      .post(`/api/bookings/${bookingId}/inspections`)
      .set('Cookie', cookie)
      .set('X-CSRF-Token', csrfToken)
      .send({
        ...postTripCleanPayload,
        damageReported: false,
        damageNotes: 'There is damage to the bumper.',
      });
    expect(res.status).toBe(200);

    const b = await queryOne<{ status: string }>(
      `SELECT status FROM bookings WHERE id = $1`,
      [bookingId]
    );
    expect(b!.status).toBe('completed');
  });

  it('F3: duplicate inspection of same stage is rejected', async () => {
    const { agent, cookie, csrfToken, bookingId } = await verifiedRenterWithBooking(app, true);
    const r1 = await agent
      .post(`/api/bookings/${bookingId}/inspections`)
      .set('Cookie', cookie)
      .set('X-CSRF-Token', csrfToken)
      .send(preTripPayload);
    expect(r1.status).toBe(200);
    const r2 = await agent
      .post(`/api/bookings/${bookingId}/inspections`)
      .set('Cookie', cookie)
      .set('X-CSRF-Token', csrfToken)
      .send(preTripPayload);
    expect(r2.status).toBe(409);
  });

  it('F3: unauthorized user cannot submit inspection', async () => {
    const { agent: renterAgent, cookie: renterCookie, csrfToken: renterCsrf, bookingId } =
      await verifiedRenterWithBooking(app, true);
    // Pre-trip as renter (authorized) → transitions to active_trip
    await renterAgent
      .post(`/api/bookings/${bookingId}/inspections`)
      .set('Cookie', renterCookie)
      .set('X-CSRF-Token', renterCsrf)
      .send(preTripPayload);

    // A different host (not the vehicle owner) tries post-trip → 403
    const { agent: otherAgent, cookie: otherCookie, csrfToken: otherCsrf } = await createHostAgent(app);
    const res = await otherAgent
      .post(`/api/bookings/${bookingId}/inspections`)
      .set('Cookie', otherCookie)
      .set('X-CSRF-Token', otherCsrf)
      .send(postTripCleanPayload);
    expect(res.status).toBe(403);
  });

  it('F3: concurrent duplicate inspection submissions allow only one', async () => {
    const { agent, cookie, csrfToken, bookingId } = await verifiedRenterWithBooking(app, true);
    await query(`UPDATE bookings SET status = 'confirmed' WHERE id = $1`, [bookingId]);
    const results = await Promise.all(
      Array.from({ length: 5 }).map(() =>
        agent
          .post(`/api/bookings/${bookingId}/inspections`)
          .set('Cookie', cookie)
          .set('X-CSRF-Token', csrfToken)
          .send(preTripPayload)
      )
    );
    const statuses = results.map((r) => r.status);
    const successes = statuses.filter((s) => s === 200).length;
    const conflicts = statuses.filter((s) => s === 409).length;
    expect(successes).toBe(1);
    expect(conflicts).toBe(4);
  });

  it('host can submit pre-trip inspection for their own vehicle booking', async () => {
    const { agent: hostAgent, cookie: hostCookie, userId: hostId } = await createHostAgent(app);
    const vehicle = await queryOne<{ id: string }>(
      `INSERT INTO vehicles (host_id, make, model, year, plate_number, city, hub, category,
        supported_modes, daily_rate_kes, weekly_discount_pct, chauffeur_daily_kes,
        security_deposit_kes, min_age, min_license_years, insurance_type, host_name,
        ntsa_inspection_expiry, image_url)
       VALUES ($1,'Toyota','Demio',2020,'HST 999X','Nairobi','Westlands Sarit Hub','Economy',
        '{Self-Drive,Chauffeur-Driven}',4800,10,2800,12000,23,2,'Comprehensive','Test Host',
        '2027-11-30','/img/demio.jpg')
       RETURNING id`,
      [hostId]
    );
    const hostVehicleId = vehicle!.id;

    const { agent: renterAgent, cookie: renterCookie, csrfToken: renterCsrf } = await createRenterAgent(app);
    await renterAgent
      .post('/api/kyc')
      .set('Cookie', renterCookie)
      .set('X-CSRF-Token', renterCsrf)
      .send({
        userType: 'Kenyan Resident',
        fullName: 'Bob Renter',
        phone: '254712345679',
        email: 'bob@example.co.ke',
        idOrPassportNumber: '32984121',
        licenseNumber: 'NTSA-DL-994183',
        licenseIssueDate: '2019-06-14',
        age: 30,
      });
    const kyc = await queryOne<{ id: string }>(
      `SELECT id FROM kyc_submissions ORDER BY submitted_at DESC LIMIT 1`
    );
    const { agent: adminAgent, cookie: adminCookie, csrfToken: adminCsrf } = await createAdminAgent(app);
    await adminAgent
      .patch(`/api/kyc/${kyc!.id}`)
      .set('Cookie', adminCookie)
      .set('X-CSRF-Token', adminCsrf)
      .send({ status: 'verified' });

    const booking = await renterAgent
      .post('/api/bookings')
      .set('Cookie', renterCookie)
      .set('X-CSRF-Token', renterCsrf)
      .send({
        vehicleId: hostVehicleId,
        renterName: 'Bob Renter',
        renterPhone: '254712345679',
        kycId: kyc!.id,
        pickupHub: 'Westlands Sarit Hub',
        dropoffCity: 'Nairobi',
        dropoffHub: 'Westlands Sarit Hub',
        hireMode: 'Self-Drive',
        startDate: '2026-12-21',
        endDate: '2026-12-24',
      });
    expect(booking.status).toBe(201);

    await query(`UPDATE bookings SET status = 'confirmed' WHERE id = $1`, [booking.body.id]);

    const res = await hostAgent
      .post(`/api/bookings/${booking.body.id}/inspections`)
      .set('Cookie', hostCookie)
      .send(preTripPayload);
    // Host needs CSRF token; without it, expect 403. With valid CSRF, host is authorized.
    expect(res.status).toBe(403);

    const csrfRes = await hostAgent.get('/api/auth/csrf-token').set('Cookie', hostCookie);
    const hostCsrf = (csrfRes.body as { csrfToken: string }).csrfToken;
    const res2 = await hostAgent
      .post(`/api/bookings/${booking.body.id}/inspections`)
      .set('Cookie', hostCookie)
      .set('X-CSRF-Token', hostCsrf)
      .send(preTripPayload);
    expect(res2.status).toBe(200);
  });
});
