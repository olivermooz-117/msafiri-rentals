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
});
