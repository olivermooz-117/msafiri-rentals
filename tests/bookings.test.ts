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
  startDate: '2026-12-21',
  endDate: '2026-12-24',
};

async function verifiedRenter(app: any) {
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
  const { agent: adminAgent, cookie: adminCookie, csrfToken: adminCsrf } = await createAdminAgent(app);
  await adminAgent
    .patch(`/api/kyc/${await latestKycId()}`)
    .set('Cookie', adminCookie)
    .set('X-CSRF-Token', adminCsrf)
    .send({ status: 'verified' });
  return { agent, cookie, csrfToken };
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
        startDate: '2026-12-24',
        endDate: '2026-12-21',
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
        startDate: '2026-12-23',
        endDate: '2026-12-26',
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
        startDate: '2026-12-25',
        endDate: '2026-12-28',
      });
    expect(res.status).toBe(201);
  });

  it('blocked vehicle date rejected', async () => {
    const { agent: adminAgent, cookie: adminCookie, csrfToken: adminCsrf } = await createAdminAgent(app);
    await adminAgent
      .patch(`/api/vehicles/${vehicleId}/availability`)
      .set('Cookie', adminCookie)
      .set('X-CSRF-Token', adminCsrf)
      .send({ date: '2026-12-22', action: 'block' });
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
        startDate: '2026-12-21',
        endDate: '2026-12-29',
      });
    expect(res.status).toBe(201);
    expect(res.body.chauffeurFeeKes).toBeGreaterThan(0);
    expect(res.body.baseSubtotalKes).toBeLessThan(8 * 4800);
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
