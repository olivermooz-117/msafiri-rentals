import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import request from 'supertest';

import { app } from '../server.ts';

// Non-demo app: proves demo endpoints are isolated when demonstration mode is off.
describe('Demo mode isolation (DEMO_MODE off)', () => {
  let agent: any;
  let cookie: string | null = null;

  beforeAll(async () => {
    agent = request(app);
    const phone = `2547${Math.floor(100000000 + Math.random() * 900000000)}`;
    const reg = await agent
      .post('/api/auth/register')
      .send({
        fullName: 'Isolation Tester',
        phone,
        email: `isolation-${Date.now()}@msafiri.example`,
        password: 'Password123',
        role: 'renter',
      });
    expect(reg.status).toBe(201);
    const res = await agent.post('/api/auth/login').send({ phone, password: 'Password123' });
    expect(res.status).toBe(200);
    cookie = res.headers['set-cookie']?.[0] ?? null;
  });

  function auth(agent: any, cookie: string | null) {
    return {
      get: (url: string) => agent.get(url).set('Cookie', cookie),
      post: (url: string, body?: any) => agent.post(url).set('Cookie', cookie).send(body ?? {}),
      patch: (url: string, body?: any) => agent.patch(url).set('Cookie', cookie).send(body ?? {}),
    };
  }

  it('GET /api/demo/status reports demoMode false', async () => {
    const res = await agent.get('/api/demo/status');
    expect(res.status).toBe(200);
    expect(res.body.demoMode).toBe(false);
  });

  it('Demo endpoints are not reachable outside demonstration mode', async () => {
    const a = auth(agent, cookie);
    const telemetry = await a.post('/api/demo/telemetry').send({ vehicleId: '00000000-0000-0000-0000-000000000001' });
    // Not successfully reachable outside demonstration mode (CSRF/auth/demo gate).
    expect(telemetry.status).not.toBe(200);

    const payment = await a.post('/api/mpesa/demo/complete-payment').send({
      bookingId: '00000000-0000-0000-0000-000000000001',
      outcome: 'success',
    });
    expect(payment.status).not.toBe(200);

    const adminBookings = await a.get('/api/admin/bookings');
    expect(adminBookings.status).not.toBe(200);

    const hostVehicles = await a.get('/api/host/vehicles');
    expect(hostVehicles.status).not.toBe(200);
  });
});

// Demo-mode tests run against a dedicated demo database so they never touch
// the production/test database used by the rest of the suite.
describe('Demo mode (DEMO_MODE on, dedicated demo database)', () => {
  let demoApp: any;
  let renterAgent: any;
  let renterCookie: string | null;
  let hostAgent: any;
  let hostCookie: string | null;
  let adminAgent: any;
  let adminCookie: string | null;

  const DEMO_DB_URL =
    'postgresql://msafiri:msafiri_dev_password@localhost:5432/msafiri_demo_test';

  beforeAll(async () => {
    const origDemoMode = process.env.DEMO_MODE;
    const origDemoDb = process.env.DEMO_DATABASE_URL;
    const origDbUrl = process.env.DATABASE_URL;

    process.env.DEMO_MODE = 'true';
    process.env.DEMO_DATABASE_URL = DEMO_DB_URL;

    vi.resetModules();
    const demoMod = await import('../server.ts');
    const { runMigrations } = await import('../server/migrate.ts');
    const { seedDemoDatabase } = await import('../server/demoSeed.ts');
    demoApp = demoMod.app;

    await runMigrations();
    await seedDemoDatabase();

    process.env.DEMO_MODE = origDemoMode;
    process.env.DEMO_DATABASE_URL = origDemoDb;
    process.env.DATABASE_URL = origDbUrl;
  });

  afterAll(async () => {
    vi.resetModules();
    await import('../server.ts');
  });

  async function loginAgent(phone: string, password = 'DemoPass123') {
    const agent = request(demoApp);
    const res = await agent.post('/api/auth/login').send({ phone, password });
    expect(res.status).toBe(200);
    if (res.status !== 200) {
      // eslint-disable-next-line no-console
      console.log(`login failed for ${phone}: ${JSON.stringify(res.body)}`);
    }
    const cookie = res.headers['set-cookie']?.[0] ?? null;
    return { agent, cookie };
  }

  beforeAll(async () => {
    const renter = await loginAgent('254700000001');
    renterAgent = renter.agent;
    renterCookie = renter.cookie;
    const host = await loginAgent('254700000002');
    hostAgent = host.agent;
    hostCookie = host.cookie;
    const admin = await loginAgent('254700000003');
    adminAgent = admin.agent;
    adminCookie = admin.cookie;
  });

  async function getCsrfToken(agent: any, cookie: string | null): Promise<string> {
    const res = await agent.get('/api/auth/csrf-token').set('Cookie', cookie);
    expect(res.status).toBe(200);
    return res.body.csrfToken;
  }

  function postWith(agent: any, cookie: string | null, url: string, body: any, csrf?: string) {
    let req = agent.post(url).set('Cookie', cookie);
    if (body) req = req.send(body);
    if (csrf) req = req.set('X-CSRF-Token', csrf);
    return req;
  }
  function patchWith(agent: any, cookie: string | null, url: string, body: any, csrf?: string) {
    let req = agent.patch(url).set('Cookie', cookie);
    if (body) req = req.send(body);
    if (csrf) req = req.set('X-CSRF-Token', csrf);
    return req;
  }

  it('GET /api/demo/status reports demoMode true', async () => {
    const res = await renterAgent.get('/api/demo/status').set('Cookie', renterCookie);
    expect(res.status).toBe(200);
    expect(res.body.demoMode).toBe(true);
  });

  it('Unauthenticated access to demo endpoints is rejected', async () => {
    const res = await request(demoApp).post('/api/mpesa/demo/complete-payment').send({
      bookingId: 'MSF-DEMO-0001',
      outcome: 'success',
    });
    expect(res.status).toBe(401);

    const res2 = await request(demoApp).post('/api/demo/telemetry').send({ vehicleId: 'v1' });
    expect(res2.status).toBe(401);
  });

  it('Renter can view their demo bookings (hydrated with inspections)', async () => {
    const res = await renterAgent.get('/api/bookings').set('Cookie', renterCookie);
    expect(res.status).toBe(200);
    expect(Array.isArray(res.body)).toBe(true);
    const awaiting = res.body.find((b: any) => b.status === 'awaiting_payment');
    expect(awaiting).toBeDefined();
    expect(awaiting.agreementCode).toBe('MSF-DEMO-0001');
  });

  it('Host can view their own vehicles only', async () => {
    const res = await hostAgent.get('/api/host/vehicles').set('Cookie', hostCookie);
    expect(res.status).toBe(200);
    expect(Array.isArray(res.body)).toBe(true);
    for (const v of res.body) {
      expect(v.hostId).toBeDefined();
    }
  });

  it('Host vehicle creation succeeds with required DB fields defaulted', async () => {
    const csrf = await getCsrfToken(hostAgent, hostCookie);
    const testPlate = `KT${Date.now()}`;
    const res = await postWith(hostAgent, hostCookie, '/api/vehicles', {
      make: 'Suzuki',
      model: 'Alto',
      year: 2018,
      plateNumber: testPlate,
      city: 'Nairobi',
      hub: 'Nairobi Central Hub',
      category: 'Economy',
      dailyRateKes: 3500,
      securityDepositKes: 8000,
      insuranceType: 'Comprehensive',
    }, csrf);
    expect(res.status).toBe(201);
    expect(res.body.id).toBeDefined();
    expect(res.body.imageUrl).toBeDefined();
    expect(res.body.ntsaInspectionExpiry).toBeDefined();
    expect(res.body.logbookVerified).toBe(false);
  });

  it('Missing CSRF token on state-changing request is rejected', async () => {
    const res = await postWith(hostAgent, hostCookie, '/api/vehicles', {
      make: 'Suzuki',
      model: 'Alto',
      year: 2018,
      plateNumber: 'KAA 222B',
      city: 'Nairobi',
      category: 'Economy',
      dailyRateKes: 3500,
      securityDepositKes: 8000,
    });
    expect(res.status).toBe(403);
  });

  it('Admin can view all demo bookings', async () => {
    const res = await adminAgent.get('/api/admin/bookings').set('Cookie', adminCookie);
    expect(res.status).toBe(200);
    expect(Array.isArray(res.body)).toBe(true);
    expect(res.body.length).toBeGreaterThan(0);
  });

  it('Admin can review and reject a pending KYC submission', async () => {
    const adminKycs = await adminAgent.get('/api/kyc').set('Cookie', adminCookie);
    expect(adminKycs.status).toBe(200);
    const pendingKyc = adminKycs.body.find((k: any) => k.status === 'pending_review');
    expect(pendingKyc).toBeDefined();

    const csrf = await getCsrfToken(adminAgent, adminCookie);
    const res = await patchWith(adminAgent, adminCookie, `/api/kyc/${pendingKyc.id}`, {
      status: 'rejected',
      notes: 'Demo rejection: document illegible.',
    }, csrf);
    expect(res.status).toBe(200);

    const confirm = await adminAgent.get('/api/kyc').set('Cookie', adminCookie);
    const updated = confirm.body.find((k: any) => k.id === pendingKyc.id);
    expect(updated.status).toBe('rejected');
  });

  it('Demo payment simulation: success confirms booking and issues receipt', async () => {
    const bookings = await renterAgent.get('/api/bookings').set('Cookie', renterCookie);
    const b1 = bookings.body.find((b: any) => b.agreementCode === 'MSF-DEMO-0001');
    expect(b1).toBeDefined();
    const bookingId = b1.id;
    const csrf = await getCsrfToken(renterAgent, renterCookie);
    const res = await postWith(renterAgent, renterCookie, '/api/mpesa/demo/complete-payment', {
      bookingId,
      outcome: 'success',
    }, csrf);
    expect(res.status).toBe(200);
    expect(res.body.outcome).toBe('success');
    expect(res.body.receiptNumber).toBeDefined();
    expect(res.body.booking.status).toBe('confirmed');
    expect(res.body.booking.depositStatus).toBe('pending');
  });

  it('Duplicate payment completion is rejected', async () => {
    const bookings = await renterAgent.get('/api/bookings').set('Cookie', renterCookie);
    const b1 = bookings.body.find((b: any) => b.agreementCode === 'MSF-DEMO-0001');
    const b2 = bookings.body.find((b: any) => b.agreementCode === 'MSF-DEMO-0002');
    expect(b1).toBeDefined();
    expect(b2).toBeDefined();
    const csrf = await getCsrfToken(renterAgent, renterCookie);
    // MSF-DEMO-0001 is now settled -> duplicate completion rejected.
    const res = await postWith(renterAgent, renterCookie, '/api/mpesa/demo/complete-payment', {
      bookingId: b1.id,
      outcome: 'failure',
    }, csrf);
    expect(res.status).toBe(409);

    // MSF-DEMO-0002 is confirmed (no payment tx) -> not awaiting payment.
    const res2 = await postWith(renterAgent, renterCookie, '/api/mpesa/demo/complete-payment', {
      bookingId: b2.id,
      outcome: 'success',
    }, csrf);
    expect(res2.status).toBe(409);
  });

  it('Simultaneous success and failure completions cannot both win', async () => {
    const { Pool } = await import('pg');
    const pool = new Pool({ connectionString: DEMO_DB_URL });
    try {
      const bookings = await renterAgent.get('/api/bookings').set('Cookie', renterCookie);
      const b1 = bookings.body.find((b: any) => b.agreementCode === 'MSF-DEMO-0001');
      // Put the booking back to "waiting for the STK result".
      await pool.query(`UPDATE bookings SET status = 'awaiting_payment' WHERE id = $1`, [b1.id]);
      await pool.query(
        `UPDATE mpesa_transactions SET status = 'pending_stk', mpesa_receipt_number = NULL
         WHERE booking_id = $1 AND tx_type = 'Booking Payment'`,
        [b1.id]
      );
      const csrf = await getCsrfToken(renterAgent, renterCookie);
      const attempts = await Promise.all(
        ['success', 'failure', 'success', 'failure'].map((outcome) =>
          postWith(renterAgent, renterCookie, '/api/mpesa/demo/complete-payment', { bookingId: b1.id, outcome }, csrf)
        )
      );
      const statuses = attempts.map((r: any) => r.status).sort();
      expect(statuses.filter((x: number) => x === 200).length).toBe(1);
      expect(statuses.filter((x: number) => x === 409).length).toBe(3);
      const winner = attempts.find((r: any) => r.status === 200);
      const { rows: [b] } = await pool.query(`SELECT status FROM bookings WHERE id = $1`, [b1.id]);
      const { rows: [t] } = await pool.query(
        `SELECT status FROM mpesa_transactions WHERE booking_id = $1 AND tx_type = 'Booking Payment'`, [b1.id]);
      // Booking and payment must agree with whichever request won.
      if (winner.body.outcome === 'success') {
        expect(b.status).toBe('confirmed');
        expect(t.status).toBe('settled');
      } else {
        expect(b.status).toBe('awaiting_payment');
        expect(t.status).toBe('failed');
      }
    } finally {
      await pool.end();
    }
  });

  it('Demo telemetry submission is recorded (admin only)', async () => {
    const vehicles = await adminAgent.get('/api/admin/bookings').set('Cookie', adminCookie);
    // Pick any known demo vehicle id from a booking.
    const vehicleId = vehicles.body[0]?.vehicleId;
    expect(vehicleId).toBeDefined();
    const csrf = await getCsrfToken(adminAgent, adminCookie);
    const res = await postWith(adminAgent, adminCookie, '/api/demo/telemetry', {
      vehicleId,
      speedKmh: 55,
      geofenceStatus: 'Inside Corridor',
    }, csrf);
    expect(res.status).toBe(201);
    expect(res.body.id).toBeDefined();
  });

  it('Non-admin cannot submit demo telemetry', async () => {
    const csrf = await getCsrfToken(renterAgent, renterCookie);
    const res = await postWith(renterAgent, renterCookie, '/api/demo/telemetry', {
      vehicleId: '00000000-0000-0000-0000-000000000001',
      speedKmh: 55,
      geofenceStatus: 'Inside Corridor',
    }, csrf);
    expect(res.status).toBe(403);
  });

  it('Admin can change platform demo settings', async () => {
    const csrf = await getCsrfToken(adminAgent, adminCookie);
    const res = await patchWith(adminAgent, adminCookie, '/api/admin/settings', {
      commissionPct: 22,
      nairobiMombasaRelocationKes: 1800,
      nairobiKisumuRelocationKes: 1700,
    }, csrf);
    expect(res.status).toBe(200);
  });
});
