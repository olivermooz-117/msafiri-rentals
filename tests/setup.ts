import { hash } from 'bcryptjs';
import { runMigrations } from '../server/migrate.ts';
import { closeDb, getDbPool } from '../server/store.ts';
import { query } from '../server/db.ts';
import type { Express } from 'express';
import type { Agent } from 'supertest';
import request from 'supertest';

export { query };

process.env.NODE_ENV = 'test';
process.env.ALLOW_EARLY_HANDOVER = 'true';
process.env.DATABASE_URL = process.env.DATABASE_URL ?? 'postgresql://msafiri:msafiri_dev_password@localhost:5432/msafiri_test';
process.env.SESSION_SECRET = process.env.SESSION_SECRET ?? 'testtesttesttesttesttesttesttesttesttesttest';
process.env.KYC_ENCRYPTION_KEY = process.env.KYC_ENCRYPTION_KEY ?? '8AgHGYYVTbO9fLKZiydQzwS8tMs6wtjh37FwaRH5LeQ=';
process.env.ADMIN_SETUP_TOKEN = process.env.ADMIN_SETUP_TOKEN ?? 'test-setup-token';
process.env.GPS_WEBHOOK_SECRET = process.env.GPS_WEBHOOK_SECRET ?? 'test-gps-secret';
process.env.DARAJA_ENV = 'sandbox';
process.env.PORT = '0';
process.env.CORS_ORIGIN = 'http://localhost:5173';

const KYC_KEY = process.env.KYC_ENCRYPTION_KEY!;
if (Buffer.from(KYC_KEY, 'base64').length !== 32) {
  throw new Error('KYC_ENCRYPTION_KEY must be 32 bytes when base64-decoded for tests.');
}

export const TABLES = [
  'audit_logs',
  'inspection_checklists',
  'mpesa_transactions',
  'gps_telemetry_events',
  'bookings',
  'vehicle_availability_blocks',
  'vehicles',
  'kyc_submissions',
  'sessions',
  'users',
];

export async function truncateTables() {
  const pool = getDbPool();
  await pool.query('TRUNCATE TABLE ' + TABLES.join(', ') + ' RESTART IDENTITY CASCADE');
}

export async function seedBasics() {
  await query(
    `INSERT INTO platform_settings (id, commission_pct, nairobi_mombasa_relocation_kes, nairobi_kisumu_relocation_kes, mombasa_kisumu_relocation_kes, min_self_drive_age_economy, min_self_drive_age_4x4, min_license_years)
     VALUES (1, 15, 18000, 14500, 24000, 23, 25, 2) ON CONFLICT (id) DO NOTHING`
  );
  await query(
    `INSERT INTO hubs (city, name, code, hub_type, delivery_fee_kes) VALUES
     ('Nairobi','Westlands Sarit Hub','NBO-WST','City Hub',0),
     ('Mombasa','Moi International Airport','MBA-MIA','Airport',1200)
     ON CONFLICT (code) DO NOTHING`
  );
  const hostRow = await queryOne<{ id: string }>(
    `INSERT INTO users (role, full_name, phone, email, password_hash, email_verified)
     VALUES ('host','Host One','254700111222','host@example.co.ke','x',true) RETURNING id`
  );
  const hostId = hostRow!.id;

  const adminHash = await hash('AdminPass123', 12);
  await query(
    `INSERT INTO users (role, full_name, phone, email, password_hash, email_verified)
     VALUES ('super_admin','Test Super Admin','254700000000','superadmin@example.co.ke',$1,true)
     ON CONFLICT (phone) DO NOTHING`,
    [adminHash]
  );
  const vehicleRow = await queryOne<{ id: string }>(
    `INSERT INTO vehicles (host_id, make, model, year, plate_number, city, hub, category, supported_modes, daily_rate_kes, weekly_discount_pct, chauffeur_daily_kes, security_deposit_kes, min_age, min_license_years, insurance_type, host_name, ntsa_inspection_expiry, image_url)
     VALUES ($1,'Toyota','Demio',2020,'KDN 812Q','Nairobi','Westlands Sarit Hub','Economy','{Self-Drive,Chauffeur-Driven}',4800,10,2800,12000,23,2,'Comprehensive','Host One','2027-11-30','/img/demio.jpg')
     RETURNING id`,
    [hostId]
  );
  return { hostId, vehicleId: vehicleRow!.id };
}

async function queryOne<T = { id: string }>(sql: string, params: unknown[] = []): Promise<T | null> {
  const rows = await query<T>(sql, params);
  return rows.length ? rows[0] : null;
}

export async function bootstrapTestDb() {
  await runMigrations();
  await truncateTables();
}

export async function teardownTestDb() {
  await closeDb();
}

export interface AuthedAgent {
  agent: Agent;
  csrfToken: string;
  userId: string;
  cookie: string;
}

function randPhone(): string {
  return `254700${Math.floor(100000 + Math.random() * 900000)}`;
}

export async function createRenterAgent(app: Express): Promise<AuthedAgent> {
  const agent: Agent = request(app);
  const phone = '254712345678';
  const email = `renter${Date.now()}@example.co.ke`;
  await agent.post('/api/auth/register').send({
    fullName: 'Test Renter',
    phone,
    email,
    password: 'password123',
    role: 'renter',
  });
  const login = await agent
    .post('/api/auth/login')
    .send({ phone, password: 'password123' });
  const cookie = login.headers['set-cookie']?.[0]!;
  const csrfToken = await getCsrfToken(agent, cookie);
  const userId = await getUserId(agent, cookie);
  return { agent, csrfToken, userId, cookie };
}

export async function createHostAgent(app: Express): Promise<AuthedAgent> {
  const agent: Agent = request(app);
  const phone = randPhone();
  const email = `host${Date.now()}${Math.floor(Math.random() * 10000)}@example.co.ke`;
  const password = 'HostPass123';
  const passwordHash = await hash(password, 12);

  await query(
    `INSERT INTO users
      (role, full_name, phone, email, password_hash, email_verified)
     VALUES ('host', 'Test Host', $1, $2, $3, TRUE)`,
    [phone, email, passwordHash]
  );

  const login = await agent
    .post('/api/auth/login')
    .send({ phone, password });

  if (login.status !== 200) {
    throw new Error('Could not authenticate test host.');
  }

  const cookie = login.headers['set-cookie']?.[0];

  if (!cookie) {
    throw new Error('Test host session cookie was not returned.');
  }

  const csrfToken = await getCsrfToken(agent, cookie);
  const userId = await getUserId(agent, cookie);

  return { agent, csrfToken, userId, cookie };
}

export async function createAdminAgent(app: Express): Promise<AuthedAgent> {
  const agent: Agent = request(app);
  const phone = '254700000000';
  const login = await agent.post('/api/auth/login').send({ phone, password: 'AdminPass123' });
  const cookie = login.headers['set-cookie']?.[0]!;
  const csrfToken = await getCsrfToken(agent, cookie);
  const userId = await getUserId(agent, cookie);
  return { agent, csrfToken, userId, cookie };
}

async function getCsrfToken(agent: Agent, cookie: string): Promise<string> {
  const res = await agent.get('/api/auth/csrf-token').set('Cookie', cookie);
  return (res.body as { csrfToken: string }).csrfToken;
}

async function getUserId(agent: Agent, cookie: string): Promise<string> {
  const res = await agent.get('/api/auth/me').set('Cookie', cookie);
  return (res.body as { user: { id: string } }).user.id;
}
