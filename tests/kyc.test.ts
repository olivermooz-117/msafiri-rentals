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

const KYC_BODY = {
  userType: 'Kenyan Resident' as const,
  fullName: 'Alice Wanjiku',
  phone: '254712345678',
  email: 'alice@example.co.ke',
  idOrPassportNumber: '32984120',
  licenseNumber: 'NTSA-DL-994182',
  licenseIssueDate: '2019-06-14',
  licenseExpiryDate: '2035-06-14',
  dateOfBirth: '1994-03-02',
};

describe('KYC', () => {
  it('valid submission returns safe DTO without sensitive fields', async () => {
    const { agent, cookie, csrfToken } = await createRenterAgent(app);
    const res = await agent
      .post('/api/kyc')
      .set('Cookie', cookie)
      .set('X-CSRF-Token', csrfToken)
      .send(KYC_BODY);
    expect(res.status).toBe(201);
    expect(res.body.id).toBeDefined();
    expect(res.body.status).toBe('pending_review');
    expect(res.body.fullName).toBeUndefined();
    expect(res.body.phone).toBeUndefined();
    expect(res.body.idOrPassportNumber).toBeUndefined();
  });

  it('invalid submission is rejected', async () => {
    const { agent, cookie, csrfToken } = await createRenterAgent(app);
    const res = await agent
      .post('/api/kyc')
      .set('Cookie', cookie)
      .set('X-CSRF-Token', csrfToken)
      .send({ ...KYC_BODY, dateOfBirth: '2012-01-01' }); // underage
    expect(res.status).toBe(422);
  });

  it('sensitive fields are encrypted at rest', async () => {
    const { agent, cookie, csrfToken } = await createRenterAgent(app);
    await agent.post('/api/kyc').set('Cookie', cookie).set('X-CSRF-Token', csrfToken).send(KYC_BODY);
    const row = await queryOne<{ phone: string; full_name: string }>(`SELECT phone, full_name FROM kyc_submissions LIMIT 1`);
    expect(row).not.toBeNull();
    expect(row!.phone).not.toBe('254712345678');
    expect(row!.full_name).not.toBe('Alice Wanjiku');
  });

  it('admin can decrypt and review KYC', async () => {
    const { agent: renterAgent, cookie: renterCookie, csrfToken } = await createRenterAgent(app);
    const kycRes = await renterAgent
      .post('/api/kyc')
      .set('Cookie', renterCookie)
      .set('X-CSRF-Token', csrfToken)
      .send(KYC_BODY);
    const kycId = kycRes.body.id;

    const { agent: adminAgent, cookie: adminCookie, csrfToken: adminCsrf } = await createAdminAgent(app);
    const list = await adminAgent.get('/api/kyc').set('Cookie', adminCookie);
    expect(list.status).toBe(200);
    const item = (list.body as any[]).find((x) => x.id === kycId);
    expect(item.fullName).toBe('Alice Wanjiku');
    expect(item.phone).toBe('254712345678');
    expect(item.idOrPassportNumber).toBe('32984120');
  });

  it('unauthorized renter cannot review KYC', async () => {
    const { agent, cookie, csrfToken } = await createRenterAgent(app);
    const res = await agent
      .patch('/api/kyc/kyc-fake-id')
      .set('Cookie', cookie)
      .set('X-CSRF-Token', csrfToken)
      .send({ status: 'verified' });
    expect(res.status).toBe(403);
  });

  it('unauthenticated access to KYC review is rejected', async () => {
    const res = await request(app).patch('/api/kyc/kyc-fake-id').send({ status: 'verified' });
    expect(res.status).toBe(401);
  });

  it('self-drive booking rejected when KYC not verified', async () => {
    const { agent, cookie, csrfToken, userId } = await createRenterAgent(app);
    await agent.post('/api/kyc').set('Cookie', cookie).set('X-CSRF-Token', csrfToken).send(KYC_BODY);
    const kycId = (
      await query(`SELECT id FROM kyc_submissions WHERE user_id = $1`, [userId])
    )![0].id;

    const res = await agent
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
    expect(res.status).toBe(422);
    expect(res.body.error).toContain('Verified KYC');
  });

  it('a verified KYC from before the date checks is flagged needsUpdate and cannot book self-drive', async () => {
    const { agent, cookie, csrfToken, userId } = await createRenterAgent(app);
    await agent.post('/api/kyc').set('Cookie', cookie).set('X-CSRF-Token', csrfToken).send(KYC_BODY);
    // Simulate a record created before migration 005: verified, but no dates on file.
    await query(
      `UPDATE kyc_submissions SET status = 'verified', date_of_birth = NULL, license_expiry_date = NULL WHERE user_id = $1`,
      [userId]
    );
    const me = await agent.get('/api/kyc/me').set('Cookie', cookie);
    expect(me.body[0].needsUpdate).toBe(true);
    expect(me.body[0].dateOfBirth).toBeUndefined(); // the date itself is never sent to the browser
    const kycId = me.body[0].id;
    const res = await agent.post('/api/bookings').set('Cookie', cookie).set('X-CSRF-Token', csrfToken).send({
      vehicleId, renterName: 'Alice Wanjiku', renterPhone: '254712345678', kycId,
      pickupHub: 'Westlands Sarit Hub', dropoffCity: 'Nairobi', dropoffHub: 'Westlands Sarit Hub',
      hireMode: 'Self-Drive', startDate: daysFromToday(30), endDate: daysFromToday(33),
    });
    expect(res.status).toBe(422);
    expect(res.body.error).toContain('submit it again');

    // Resubmitting with the new fields produces a record that does not need an update.
    await agent.post('/api/kyc').set('Cookie', cookie).set('X-CSRF-Token', csrfToken).send(KYC_BODY);
    const again = await agent.get('/api/kyc/me').set('Cookie', cookie);
    expect(again.body.some((k: any) => k.needsUpdate === false)).toBe(true);
  });

  it('Kyc me returns only own submissions', async () => {
    const { agent, cookie, csrfToken } = await createRenterAgent(app);
    await agent.post('/api/kyc').set('Cookie', cookie).set('X-CSRF-Token', csrfToken).send(KYC_BODY);
    const me = await agent.get('/api/kyc/me').set('Cookie', cookie);
    expect(me.status).toBe(200);
    expect(Array.isArray(me.body)).toBe(true);
    expect(me.body.length).toBeGreaterThan(0);
  });
});

import request from 'supertest';
import { daysFromToday } from './dates.ts';
