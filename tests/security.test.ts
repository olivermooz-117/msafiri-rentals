import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { createServer } from 'node:http';
import request from 'supertest';

import { app } from '../server.ts';
import {
  bootstrapTestDb,
  teardownTestDb,
  truncateTables,
  seedBasics,
  createRenterAgent,
  createHostAgent,
  query,
} from './setup.ts';

let server: ReturnType<typeof createServer>;

async function queryOne<T>(sql: string, params: unknown[] = []): Promise<T | null> {
  const rows = await query<T>(sql, params);
  return rows.length ? rows[0] : null;
}

beforeAll(async () => {
  server = createServer(app);
  await bootstrapTestDb();
});

afterAll(async () => {
  server.close();
  await teardownTestDb();
});

beforeEach(async () => {
  await truncateTables();
  await seedBasics();
});

describe('Authorization and privacy', () => {
  it('rejects renter access to GPS telemetry', async () => {
    const renter = await createRenterAgent(app);

    const response = await renter.agent
      .get('/api/telemetry')
      .set('Cookie', renter.cookie);

    expect(response.status).toBe(403);
  });

  it('allows hosts to read telemetry for their own vehicles only', async () => {
    const host = await createHostAgent(app);

    const otherVehicle = await queryOne<{ id: string }>(
      'SELECT id FROM vehicles LIMIT 1'
    );

    expect(otherVehicle).not.toBeNull();

    const ownVehicle = await queryOne<{ id: string }>(
      `INSERT INTO vehicles
        (host_id, make, model, year, plate_number, city, hub, category,
         supported_modes, daily_rate_kes, weekly_discount_pct,
         chauffeur_daily_kes, security_deposit_kes, min_age,
         min_license_years, insurance_type, host_name,
         ntsa_inspection_expiry, image_url)
       SELECT $1, make, model, year, 'TST 999Q', city, hub, category,
              supported_modes, daily_rate_kes, weekly_discount_pct,
              chauffeur_daily_kes, security_deposit_kes, min_age,
              min_license_years, insurance_type, 'Test Host',
              ntsa_inspection_expiry, image_url
       FROM vehicles
       WHERE id = $2
       RETURNING id`,
      [host.userId, otherVehicle!.id]
    );

    expect(ownVehicle).not.toBeNull();

    await query(
      `INSERT INTO gps_telemetry_events
        (vehicle_id, lat, lng, speed_kmh, geofence_status)
       VALUES
        ($1, -1.286389, 36.817223, 30, 'Inside Corridor'),
        ($2, -4.043477, 39.668206, 40, 'Inside Corridor')`,
      [ownVehicle!.id, otherVehicle!.id]
    );

    const response = await host.agent
      .get('/api/telemetry')
      .set('Cookie', host.cookie);

    expect(response.status).toBe(200);
    expect(response.body.length).toBe(1);
    expect(response.body[0].vehicleId).toBe(ownVehicle!.id);
  });

  it('rejects a host requesting another host vehicle telemetry by ID', async () => {
    const host = await createHostAgent(app);

    const otherVehicle = await queryOne<{ id: string }>(
      'SELECT id FROM vehicles LIMIT 1'
    );

    const response = await host.agent
      .get(`/api/telemetry?vehicleId=${otherVehicle!.id}`)
      .set('Cookie', host.cookie);

    expect(response.status).toBe(200);
    expect(response.body).toEqual([]);
  });

  it('provides a host-scoped bookings endpoint', async () => {
    const host = await createHostAgent(app);

    const response = await host.agent
      .get('/api/host/bookings')
      .set('Cookie', host.cookie);

    expect(response.status).toBe(200);
    expect(Array.isArray(response.body)).toBe(true);
  });
});

describe('Session persistence failures', () => {
  it('login does not report success when the session cannot be saved', async () => {
    await createRenterAgent(app); // registers the user while sessions still work
    await query(`ALTER TABLE sessions RENAME TO sessions_unavailable`);
    try {
      const res = await request(app)
        .post('/api/auth/login')
        .send({ phone: '254712345678', password: 'password123' });
      expect(res.status).toBeGreaterThanOrEqual(500);
      expect(res.body.csrfToken).toBeUndefined();
    } finally {
      await query(`ALTER TABLE sessions_unavailable RENAME TO sessions`);
    }
  });
});
