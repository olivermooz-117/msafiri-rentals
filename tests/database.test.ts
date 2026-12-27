import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { createServer } from 'node:http';
import { Pool } from 'pg';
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
import { daysFromToday } from './dates.ts';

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

async function verifiedRenterWithBooking(app: any) {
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
      licenseExpiryDate: '2035-06-14',
      dateOfBirth: '1994-03-02',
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
      startDate: daysFromToday(30),
      endDate: daysFromToday(33),
    });
  expect(booking.status).toBe(201);
  return { bookingId: booking.body.id };
}

describe('Database', () => {
  it('successful persistence and retrieval', async () => {
    const { bookingId } = await verifiedRenterWithBooking(app);
    const b = await queryOne<{ agreement_code: string }>(`SELECT agreement_code FROM bookings WHERE id = $1`, [bookingId]);
    expect(b).not.toBeNull();
    expect(b!.agreement_code).toMatch(/^MSF-/);
  });

  it('transaction rollback: overlapping second booking not persisted', async () => {
    const { agent, cookie, csrfToken } = await createRenterAgent(app);
    await agent
      .post('/api/kyc')
      .set('Cookie', cookie)
      .set('X-CSRF-Token', csrfToken)
      .send({
        userType: 'Kenyan Resident', fullName: 'Alice', phone: '254712345678',
        email: 'alice@example.co.ke', idOrPassportNumber: '32984120', licenseNumber: 'NTSA-DL-994182',
        licenseIssueDate: '2019-06-14', licenseExpiryDate: '2035-06-14', dateOfBirth: '1994-03-02',
      });
  const latest = await query(`SELECT id FROM kyc_submissions ORDER BY submitted_at DESC LIMIT 1`);
  const kycId = latest[0]!.id;
    const { agent: adminAgent, cookie: adminCookie, csrfToken: adminCsrf } = await createAdminAgent(app);
    await adminAgent
      .patch(`/api/kyc/${kycId}`)
      .set('Cookie', adminCookie)
      .set('X-CSRF-Token', adminCsrf)
      .send({ status: 'verified' });

    const base = {
      vehicleId, renterName: 'Alice', renterPhone: '254712345678', kycId,
      pickupHub: 'Westlands Sarit Hub', dropoffCity: 'Nairobi', dropoffHub: 'Westlands Sarit Hub',
      hireMode: 'Self-Drive' as const,
    };
    await agent.post('/api/bookings').set('Cookie', cookie).set('X-CSRF-Token', csrfToken).send({ ...base, startDate: daysFromToday(30), endDate: daysFromToday(33) });
    const res = await agent.post('/api/bookings').set('Cookie', cookie).set('X-CSRF-Token', csrfToken).send({ ...base, startDate: daysFromToday(32), endDate: daysFromToday(35) });
    expect(res.status).toBe(409);
    const count = await queryOne<{ c: number }>(`SELECT count(*)::int AS c FROM bookings WHERE vehicle_id = $1`, [vehicleId]);
    expect(count!.c).toBe(1);
  });

  it('referential integrity: booking with nonexistent vehicle rejected', async () => {
    const { agent, cookie, csrfToken } = await createRenterAgent(app);
    await agent
      .post('/api/kyc')
      .set('Cookie', cookie)
      .set('X-CSRF-Token', csrfToken)
      .send({
        userType: 'Kenyan Resident', fullName: 'Alice', phone: '254712345678',
        email: 'alice@example.co.ke', idOrPassportNumber: '32984120', licenseNumber: 'NTSA-DL-994182',
        licenseIssueDate: '2019-06-14', licenseExpiryDate: '2035-06-14', dateOfBirth: '1994-03-02',
      });
  const latest = await query(`SELECT id FROM kyc_submissions ORDER BY submitted_at DESC LIMIT 1`);
  const kycId = latest[0]!.id;
    const { agent: adminAgent, cookie: adminCookie, csrfToken: adminCsrf } = await createAdminAgent(app);
    await adminAgent
      .patch(`/api/kyc/${kycId}`)
      .set('Cookie', adminCookie)
      .set('X-CSRF-Token', adminCsrf)
      .send({ status: 'verified' });

    const res = await agent
      .post('/api/bookings')
      .set('Cookie', cookie)
      .set('X-CSRF-Token', csrfToken)
      .send({
        vehicleId: '00000000-0000-0000-0000-000000000000',
        renterName: 'Alice', renterPhone: '254712345678', kycId,
        pickupHub: 'Westlands Sarit Hub', dropoffCity: 'Nairobi', dropoffHub: 'Westlands Sarit Hub',
        hireMode: 'Self-Drive', startDate: daysFromToday(30), endDate: daysFromToday(33),
      });
    expect(res.status).toBe(404);
  });

  it('database connection failure is handled by the pool', async () => {
    const badPool = new Pool({ connectionString: 'postgresql://msafiri:msafiri_dev_password@127.0.0.1:9999/msafiri_test', connectionTimeoutMillis: 2000 });
    let threw = false;
    try {
      await badPool.query('SELECT 1');
    } catch {
      threw = true;
    }
    expect(threw).toBe(true);
    await badPool.end();
  });
});
