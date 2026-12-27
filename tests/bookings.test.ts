import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { createServer } from 'node:http';
import { app } from '../server.ts';
import {
  bootstrapTestDb,
  teardownTestDb,
  truncateTables,
  createRenterAgent,
  createAdminAgent,
  seedBasics,
  query,
} from './setup.ts';

let server: ReturnType<typeof createServer>;
let vehicleId: string;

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

async function queryOne<T = { id: string }>(sql: string, params: unknown[] = []): Promise<T | null> {
  const rows = await query<T>(sql, params);
  return rows.length ? rows[0] : null;
}

async function latestKycId(): Promise<string> {
  const latest = await query(`SELECT id FROM kyc_submissions ORDER BY submitted_at DESC LIMIT 1`);
  return latest[0]!.id;
}

const baseBooking = {
  pickupHub: 'Westlands Sarit Hub',
  dropoffCity: 'Nairobi' as const,
  dropoffHub: 'Westlands Sarit Hub',
  startDate: daysFromToday(30),
  endDate: daysFromToday(33),
};

async function verifiedRenter(app: any) {
  const { agent, cookie, csrfToken, userId } = await createRenterAgent(app);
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
      licenseExpiryDate: '2035-06-14',
      dateOfBirth: '1994-03-02',
    });
  const { agent: adminAgent, cookie: adminCookie, csrfToken: adminCsrf } = await createAdminAgent(app);
  await adminAgent
    .patch(`/api/kyc/${await latestKycId()}`)
    .set('Cookie', adminCookie)
    .set('X-CSRF-Token', adminCsrf)
    .send({ status: 'verified' });
  return { agent, cookie, csrfToken, userId };
}

describe('Bookings', () => {
  it('valid self-drive booking with verified KYC', async () => {
    const { agent, cookie, csrfToken } = await verifiedRenter(app);
    const kycId = await latestKycId();
    const res = await agent
      .post('/api/bookings')
      .set('Cookie', cookie)
      .set('X-CSRF-Token', csrfToken)
      .send({
        ...baseBooking,
        vehicleId,
        renterName: 'Alice Wanjiku',
        renterPhone: '254712345678',
        kycId,
        hireMode: 'Self-Drive',
      });
    expect(res.status).toBe(201);
    expect(res.body.status).toBe('awaiting_payment');
    expect(res.body.totalChargedKes).toBeGreaterThan(0);
  });

  it('invalid dates (end before start) rejected', async () => {
    const { agent, cookie, csrfToken } = await verifiedRenter(app);
    const kycId = await latestKycId();
    const res = await agent
      .post('/api/bookings')
      .set('Cookie', cookie)
      .set('X-CSRF-Token', csrfToken)
      .send({
        ...baseBooking,
        vehicleId,
        renterName: 'Alice',
        renterPhone: '254712345678',
        kycId,
        hireMode: 'Chauffeur-Driven',
        startDate: daysFromToday(33),
        endDate: daysFromToday(30),
      });
    expect(res.status).toBe(400);
  });

  it('overlapping bookings rejected', async () => {
    const { agent, cookie, csrfToken } = await verifiedRenter(app);
    const kycId = await latestKycId();
    await agent
      .post('/api/bookings')
      .set('Cookie', cookie)
      .set('X-CSRF-Token', csrfToken)
      .send({
        ...baseBooking,
        vehicleId,
        renterName: 'Alice',
        renterPhone: '254712345678',
        kycId,
        hireMode: 'Self-Drive',
      });
    const res = await agent
      .post('/api/bookings')
      .set('Cookie', cookie)
      .set('X-CSRF-Token', csrfToken)
      .send({
        ...baseBooking,
        vehicleId,
        renterName: 'Alice',
        renterPhone: '254712345678',
        kycId,
        hireMode: 'Self-Drive',
        startDate: daysFromToday(32),
        endDate: daysFromToday(35),
      });
    expect(res.status).toBe(409);
  });

  it('non-overlapping adjacent booking allowed', async () => {
    const { agent, cookie, csrfToken } = await verifiedRenter(app);
    const kycId = await latestKycId();
    await agent
      .post('/api/bookings')
      .set('Cookie', cookie)
      .set('X-CSRF-Token', csrfToken)
      .send({
        ...baseBooking,
        vehicleId,
        renterName: 'Alice',
        renterPhone: '254712345678',
        kycId,
        hireMode: 'Self-Drive',
      });
    const res = await agent
      .post('/api/bookings')
      .set('Cookie', cookie)
      .set('X-CSRF-Token', csrfToken)
      .send({
        ...baseBooking,
        vehicleId,
        renterName: 'Alice',
        renterPhone: '254712345678',
        kycId,
        hireMode: 'Self-Drive',
        startDate: daysFromToday(34),
        endDate: daysFromToday(37),
      });
    expect(res.status).toBe(201);
  });

  it('blocked vehicle date rejected', async () => {
    const { agent: adminAgent, cookie: adminCookie, csrfToken: adminCsrf } = await createAdminAgent(app);
    await adminAgent
      .patch(`/api/vehicles/${vehicleId}/availability`)
      .set('Cookie', adminCookie)
      .set('X-CSRF-Token', adminCsrf)
      .send({ date: daysFromToday(31), action: 'block' });
    const { agent, cookie, csrfToken } = await verifiedRenter(app);
    const kycId = await latestKycId();
    const res = await agent
      .post('/api/bookings')
      .set('Cookie', cookie)
      .set('X-CSRF-Token', csrfToken)
      .send({
        ...baseBooking,
        vehicleId,
        renterName: 'Alice',
        renterPhone: '254712345678',
        kycId,
        hireMode: 'Self-Drive',
      });
    expect(res.status).toBe(409);
  });

  it('server-side pricing includes chauffeur fee and weekly discount', async () => {
    const { agent, cookie, csrfToken } = await verifiedRenter(app);
    const kycId = await latestKycId();
    const res = await agent
      .post('/api/bookings')
      .set('Cookie', cookie)
      .set('X-CSRF-Token', csrfToken)
      .send({
        ...baseBooking,
        vehicleId,
        renterName: 'Alice',
        renterPhone: '254712345678',
        kycId,
        hireMode: 'Chauffeur-Driven',
        startDate: daysFromToday(30),
        endDate: daysFromToday(38),
      });
    expect(res.status).toBe(201);
    expect(res.body.chauffeurFeeKes).toBeGreaterThan(0);
    expect(res.body.baseSubtotalKes).toBeLessThan(8 * 4800);
  });


  it('rejects bookings starting in the past', async () => {
    const { agent, cookie, csrfToken } = await verifiedRenter(app);

    const res = await agent
      .post('/api/bookings')
      .set('Cookie', cookie)
      .set('X-CSRF-Token', csrfToken)
      .send({
        ...baseBooking,
        vehicleId,
        renterName: 'Alice',
        renterPhone: '254712345678',
        hireMode: 'Chauffeur-Driven',
        startDate: daysFromToday(-20),
        endDate: daysFromToday(12),
      });

    expect(res.status).toBe(400);
    expect(res.body.error).toContain('past');
  });

  it('rejects bookings exceeding 90 rental days instead of truncating them', async () => {
    const { agent, cookie, csrfToken } = await verifiedRenter(app);

    const res = await agent
      .post('/api/bookings')
      .set('Cookie', cookie)
      .set('X-CSRF-Token', csrfToken)
      .send({
        ...baseBooking,
        vehicleId,
        renterName: 'Alice',
        renterPhone: '254712345678',
        hireMode: 'Chauffeur-Driven',
        startDate: daysFromToday(30),
        endDate: daysFromToday(150),
      });

    expect(res.status).toBe(400);
    expect(res.body.error).toContain('90 days');
  });

  it('prevents two same-day bookings for the same vehicle', async () => {
    const { agent, cookie, csrfToken } = await verifiedRenter(app);

    const payload = {
      ...baseBooking,
      vehicleId,
      renterName: 'Alice',
      renterPhone: '254712345678',
      hireMode: 'Chauffeur-Driven',
      startDate: daysFromToday(30),
      endDate: daysFromToday(30),
    };

    const first = await agent
      .post('/api/bookings')
      .set('Cookie', cookie)
      .set('X-CSRF-Token', csrfToken)
      .send(payload);

    expect(first.status).toBe(201);
    expect(first.body.days).toBe(1);

    const second = await agent
      .post('/api/bookings')
      .set('Cookie', cookie)
      .set('X-CSRF-Token', csrfToken)
      .send(payload);

    expect(second.status).toBe(409);
  });

  it('rejects a KYC record belonging to another user', async () => {
    const { agent, cookie, csrfToken, userId } = await verifiedRenter(app);

    const foreignUser = await queryOne<{ id: string }>(
      `INSERT INTO users
        (role, full_name, phone, email, password_hash, email_verified)
       VALUES ('renter', 'Other Renter', '254711111222',
               'other-kyc-owner@example.co.ke', 'x', TRUE)
       RETURNING id`
    );

    const foreignKyc = await queryOne<{ id: string }>(
      `INSERT INTO kyc_submissions
        (user_id, user_type, full_name, phone, email,
         id_or_passport_number, license_number, license_issue_date,
         years_experience, age, status)
       VALUES ($1, 'Kenyan Resident', 'Encrypted Name', 'Encrypted Phone',
               'Encrypted Email', 'Encrypted ID', 'Encrypted License',
               '2019-01-01', 7, 30, 'verified')
       RETURNING id`,
      [foreignUser!.id]
    );

    expect(foreignUser!.id).not.toBe(userId);

    const res = await agent
      .post('/api/bookings')
      .set('Cookie', cookie)
      .set('X-CSRF-Token', csrfToken)
      .send({
        ...baseBooking,
        vehicleId,
        renterName: 'Alice',
        renterPhone: '254712345678',
        kycId: foreignKyc!.id,
        hireMode: 'Self-Drive',
      });

    expect(res.status).toBe(403);
  });

  it('rejects fabricated pickup and drop-off hubs', async () => {
    const { agent, cookie, csrfToken } = await verifiedRenter(app);

    const res = await agent
      .post('/api/bookings')
      .set('Cookie', cookie)
      .set('X-CSRF-Token', csrfToken)
      .send({
        ...baseBooking,
        vehicleId,
        renterName: 'Alice',
        renterPhone: '254712345678',
        hireMode: 'Chauffeur-Driven',
        pickupHub: 'Fake Nairobi Hub',
      });

    expect(res.status).toBe(400);
    expect(res.body.error).toContain('valid pickup');
  });

  it('includes the selected drop-off hub delivery fee in the server total', async () => {
    const { agent, cookie, csrfToken } = await verifiedRenter(app);

    const res = await agent
      .post('/api/bookings')
      .set('Cookie', cookie)
      .set('X-CSRF-Token', csrfToken)
      .send({
        ...baseBooking,
        vehicleId,
        renterName: 'Alice',
        renterPhone: '254712345678',
        hireMode: 'Chauffeur-Driven',
        dropoffCity: 'Mombasa',
        dropoffHub: 'Moi International Airport',
      });

    expect(res.status).toBe(201);
    expect(res.body.deliveryFeeKes).toBe(1200);

    const expected =
      res.body.baseSubtotalKes +
      res.body.chauffeurFeeKes +
      res.body.relocationFeeKes +
      res.body.deliveryFeeKes +
      res.body.depositKes;

    expect(res.body.totalChargedKes).toBe(expected);
  });

  it('concurrent booking attempts allow only one', async () => {
    const { agent, cookie, csrfToken } = await verifiedRenter(app);
    const kycId = await latestKycId();
    const results = await Promise.all(
      Array.from({ length: 5 }).map(() =>
        agent
          .post('/api/bookings')
          .set('Cookie', cookie)
          .set('X-CSRF-Token', csrfToken)
          .send({
            ...baseBooking,
            vehicleId,
            renterName: 'Alice',
            renterPhone: '254712345678',
            kycId,
            hireMode: 'Self-Drive',
          })
      )
    );
    const codes = results.map((r) => r.status);
    const successes = codes.filter((c) => c === 201).length;
    const conflicts = codes.filter((c) => c === 409).length;
    expect(successes).toBe(1);
    expect(conflicts).toBe(4);
  });
});

import request from 'supertest';
import { daysFromToday } from './dates.ts';
