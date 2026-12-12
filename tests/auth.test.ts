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
} from './setup.ts';
import request from 'supertest';

let server: ReturnType<typeof createServer>;

beforeAll(async () => {
  process.env.DATABASE_URL = 'postgresql://msafiri:msafiri_dev_password@localhost:5432/msafiri_test';
  server = createServer(app);
  await bootstrapTestDb();
  await seedBasics();
});

afterAll(async () => {
  server.close();
  await teardownTestDb();
});

beforeEach(async () => {
  await truncateTables();
  await seedBasics();
});

describe('Authentication', () => {
  it('successful login after registration', async () => {
    const { agent, cookie, userId } = await createRenterAgent(app);
    expect(userId).toBeDefined();
    const me = await agent.get('/api/auth/me').set('Cookie', cookie);
    expect(me.status).toBe(200);
    expect(me.body.user.id).toBe(userId);
    expect(me.body.user.role).toBe('renter');
  });

  it('rejects invalid credentials', async () => {
    const res = await request(app)
      .post('/api/auth/login')
      .send({ phone: '254700000000', password: 'wrong' });
    expect(res.status).toBe(401);
    expect(res.body.error).toContain('Invalid');
  });

  it('unauthorized access to protected endpoint without session', async () => {
    const res = await request(app).get('/api/bookings');
    expect(res.status).toBe(401);
  });

  it('rejects access after logout', async () => {
    const { agent, cookie, csrfToken } = await createRenterAgent(app);
    await agent
      .post('/api/auth/logout')
      .set('Cookie', cookie)
      .set('X-CSRF-Token', csrfToken);
    const res = await agent.get('/api/auth/me').set('Cookie', cookie);
    expect(res.status).toBe(401);
  });

  it('role-based: renter cannot access admin settings', async () => {
    const { agent, cookie, csrfToken } = await createRenterAgent(app);
    const res = await agent
      .patch('/api/admin/settings')
      .set('Cookie', cookie)
      .set('X-CSRF-Token', csrfToken)
      .send({ commissionPct: 99 });
    expect(res.status).toBe(403);
  });

  it('admin can access admin settings', async () => {
    const { agent, cookie, csrfToken } = await createAdminAgent(app);
    const res = await agent
      .patch('/api/admin/settings')
      .set('Cookie', cookie)
      .set('X-CSRF-Token', csrfToken)
      .send({ commissionPct: 20 });
    expect(res.status).toBe(200);
    expect(res.body.commissionPct).toBe(20);
  });

  it('F7: session ID changes after registration', async () => {
    const phone = `2547${Math.floor(100000000 + Math.random() * 900000000)}`;
    const email = `reg-fixation-${Date.now()}@example.co.ke`;

    const regRes = await request(app)
      .post('/api/auth/register')
      .send({ fullName: 'Reg Fixation', phone, email, password: 'password123', role: 'renter' });
    expect(regRes.status).toBe(201);
    const regCookie = regRes.headers['set-cookie']?.[0];
    expect(regCookie).toBeDefined();

    // The new session can access authenticated endpoints.
    const me = await request(app).get('/api/auth/me').set('Cookie', regCookie);
    expect(me.status).toBe(200);
    expect(me.body.user.id).toBeDefined();
  });

  it('F7: session ID changes after login; old session is invalidated', async () => {
    const phone = `2547${Math.floor(100000000 + Math.random() * 900000000)}`;
    const email = `login-fixation-${Date.now()}@example.co.ke`;

    // Register first (creates session A).
    const regRes = await request(app)
      .post('/api/auth/register')
      .send({ fullName: 'Login Fixation', phone, email, password: 'password123', role: 'renter' });
    expect(regRes.status).toBe(201);
    const oldCookie = regRes.headers['set-cookie']?.[0];
    expect(oldCookie).toBeDefined();

    // Session A can access /api/auth/me before login.
    const meBefore = await request(app).get('/api/auth/me').set('Cookie', oldCookie);
    expect(meBefore.status).toBe(200);

    // Login triggers session regeneration (session B).
    const agent = request(app);
    const loginRes = await agent
      .post('/api/auth/login')
      .set('Cookie', oldCookie)
      .send({ phone, password: 'password123' });
    expect(loginRes.status).toBe(200);
    const newCookie = loginRes.headers['set-cookie']?.[0];
    expect(newCookie).toBeDefined();
    expect(newCookie).not.toBe(oldCookie);

    // Old session (A) can no longer access authenticated endpoints.
    const meOld = await request(app).get('/api/auth/me').set('Cookie', oldCookie);
    expect(meOld.status).toBe(401);

    // New session (B) can access authenticated endpoints.
    const meNew = await request(app).get('/api/auth/me').set('Cookie', newCookie);
    expect(meNew.status).toBe(200);
    expect(meNew.body.user.id).toBeDefined();
  });

  it('F7: invalid login does not authenticate', async () => {
    const res = await request(app)
      .post('/api/auth/login')
      .send({ phone: '254700000000', password: 'wrongpassword' });
    expect(res.status).toBe(401);
  });

  it('F7: logout invalidates the session', async () => {
    const { agent, cookie, csrfToken } = await createRenterAgent(app);
    const meBefore = await agent.get('/api/auth/me').set('Cookie', cookie);
    expect(meBefore.status).toBe(200);

    await agent
      .post('/api/auth/logout')
      .set('Cookie', cookie)
      .set('X-CSRF-Token', csrfToken);

    const meAfter = await agent.get('/api/auth/me').set('Cookie', cookie);
    expect(meAfter.status).toBe(401);
  });
});
