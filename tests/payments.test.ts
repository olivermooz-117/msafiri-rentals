import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { createServer } from 'node:http';
import { app } from '../server.ts';
import { setDarajaTransportForTests } from '../server/mpesa.ts';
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
let queryResultCode = '0';

function installMockDarajaTransport() {
  setDarajaTransportForTests(async (input, init) => {
    const url = String(input);

    if (url.includes('/oauth/v1/generate')) {
      return new Response(JSON.stringify({
        access_token: 'test-access-token',
        expires_in: '3600',
      }), { status: 200 });
    }

    if (url.includes('/mpesa/stkpush/v1/processrequest')) {
      return new Response(JSON.stringify({
        MerchantRequestID: 'merchant-test-123',
        CheckoutRequestID: 'ws_CO_test_123',
        ResponseCode: '0',
        ResponseDescription: 'Accepted',
        CustomerMessage: 'Success',
      }), { status: 200 });
    }

    if (url.includes('/mpesa/stkpushquery/v1/query')) {
      const body = typeof init?.body === 'string'
        ? JSON.parse(init.body)
        : {};

      return new Response(JSON.stringify({
        ResponseCode: '0',
        ResponseDescription: 'Query accepted',
        MerchantRequestID: 'merchant-test-123',
        CheckoutRequestID: body.CheckoutRequestID,
        ResultCode: queryResultCode,
        ResultDesc: queryResultCode === '0'
          ? 'The service request is processed successfully.'
          : 'Payment was not completed.',
      }), { status: 200 });
    }

    throw new Error(`Unexpected Daraja test request: ${url}`);
  });
}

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
  queryResultCode = '0';
  installMockDarajaTransport();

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

  const stk = await agent
    .post('/api/mpesa/stk-push')
    .set('Cookie', cookie)
    .set('X-CSRF-Token', csrfToken)
    .send({ bookingId: booking.body.id, phone: '254712345678' });
  expect(stk.status).toBe(202);
  expect(stk.body.darajaConfigured).toBe(true);
  const tx = await queryOne<{ status: string }>(`SELECT status FROM mpesa_transactions WHERE checkout_request_id = $1`, [stk.body.checkoutRequestId]);
  expect(tx!.status).toBe('pending_stk');

  return { agent, cookie, bookingId: booking.body.id, checkoutRequestId: stk.body.checkoutRequestId };
}

describe('Payments', () => {
  it('no booking confirmation before verified payment', async () => {
    const { bookingId } = await verifiedRenterWithBooking(app);
    const b = await queryOne<{ status: string }>(`SELECT status FROM bookings WHERE id = $1`, [bookingId]);
    expect(b!.status).toBe('awaiting_payment');
  });

  it('verified Safaricom query confirms booking without trusting a callback receipt', async () => {
    const { agent, checkoutRequestId, bookingId } = await verifiedRenterWithBooking(app);
    const res = await request(app)
      .post('/api/mpesa/callback')
      .send({
        Body: {
          stkCallback: {
            MerchantRequestID: 'merchant-test-123',
            CheckoutRequestID: checkoutRequestId,
            ResultCode: 0,
            ResultDesc: 'success',
            CallbackMetadata: { Item: [{ Name: 'MpesaReceiptNumber', Value: 'UL123456' }] },
          },
        },
      });
    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);

    const b = await queryOne<{ status: string; deposit_status: string }>(`SELECT status, deposit_status FROM bookings WHERE id = $1`, [bookingId]);
    expect(b!.status).toBe('confirmed');
    expect(b!.deposit_status).toBe('pending');

    const tx = await queryOne<{ status: string; mpesa_receipt_number: string }>(`SELECT status, mpesa_receipt_number FROM mpesa_transactions WHERE checkout_request_id = $1`, [checkoutRequestId]);
    expect(tx!.status).toBe('settled');
    expect(tx!.mpesa_receipt_number).toBeNull();
  });

  it('failed callback does not confirm booking', async () => {
    const { agent, checkoutRequestId, bookingId } = await verifiedRenterWithBooking(app);
    queryResultCode = '1';
    await request(app)
      .post('/api/mpesa/callback')
      .send({
        Body: {
          stkCallback: {
            MerchantRequestID: 'merchant-test-123',
            CheckoutRequestID: checkoutRequestId,
            ResultCode: 1,
            ResultDesc: 'Insufficient funds',
          },
        },
      });
    const b = await queryOne<{ status: string }>(`SELECT status FROM bookings WHERE id = $1`, [bookingId]);
    expect(b!.status).toBe('awaiting_payment');
    const tx = await queryOne<{ status: string }>(`SELECT status FROM mpesa_transactions WHERE checkout_request_id = $1`, [checkoutRequestId]);
    expect(tx!.status).toBe('failed');
  });

  it('duplicate callback is idempotent', async () => {
    const { checkoutRequestId, bookingId } = await verifiedRenterWithBooking(app);
    const base = {
      Body: {
        stkCallback: {
          MerchantRequestID: 'merchant-test-123',
          CheckoutRequestID: checkoutRequestId,
          ResultCode: 0,
          ResultDesc: 'success',
          CallbackMetadata: { Item: [{ Name: 'MpesaReceiptNumber', Value: 'UL123456' }] },
        },
      },
    };
    const r1 = await request(app).post('/api/mpesa/callback').send(base);
    const r2 = await request(app).post('/api/mpesa/callback').send(base);
    expect(r1.status).toBe(200);
    expect(r2.status).toBe(200);
    expect(r2.body.duplicate).toBe(true);
    const count = await queryOne<{ c: number }>(`SELECT count(*)::int AS c FROM bookings WHERE id = $1`, [bookingId]);
    expect(count!.c).toBe(1);
  });


  it('forged success callback cannot override a failed Safaricom query', async () => {
    const { checkoutRequestId, bookingId } = await verifiedRenterWithBooking(app);

    queryResultCode = '1032';

    const response = await request(app)
      .post('/api/mpesa/callback')
      .send({
        Body: {
          stkCallback: {
            MerchantRequestID: 'merchant-test-123',
            CheckoutRequestID: checkoutRequestId,
            ResultCode: 0,
            ResultDesc: 'forged success',
          },
        },
      });

    expect(response.status).toBe(200);
    expect(response.body.success).toBe(false);

    const booking = await queryOne<{ status: string }>(
      'SELECT status FROM bookings WHERE id = $1',
      [bookingId]
    );

    expect(booking!.status).toBe('awaiting_payment');
  });

  it('payment-status polling settles a paid booking even if the callback never arrives', async () => {
    const { agent, cookie, bookingId } = await verifiedRenterWithBooking(app);
    const res = await agent.get(`/api/bookings/${bookingId}/payment-status`).set('Cookie', cookie);
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('confirmed');
    expect(res.body.paymentPending).toBe(false);
  });

  it('payment-status polling does not confirm when Safaricom says the payment failed', async () => {
    const { agent, cookie, bookingId } = await verifiedRenterWithBooking(app);
    queryResultCode = '1032';
    const res = await agent.get(`/api/bookings/${bookingId}/payment-status`).set('Cookie', cookie);
    expect(res.body.status).toBe('awaiting_payment');
    expect(res.body.paymentPending).toBe(false);
  });

  it('a verified payment arriving after the booking was cancelled queues a refund instead of confirming', async () => {
    const { checkoutRequestId, bookingId } = await verifiedRenterWithBooking(app);
    await query(`UPDATE bookings SET status = 'cancelled' WHERE id = $1`, [bookingId]);
    const res = await request(app).post('/api/mpesa/callback').send({
      Body: { stkCallback: { MerchantRequestID: 'merchant-test-123', CheckoutRequestID: checkoutRequestId, ResultCode: 0, ResultDesc: 'ok' } },
    });
    expect(res.status).toBe(200);
    const b = await queryOne<{ status: string }>(`SELECT status FROM bookings WHERE id = $1`, [bookingId]);
    expect(b!.status).toBe('cancelled');
    const refunds = await query<{ kind: string; status: string }>(`SELECT kind, status FROM payouts WHERE booking_id = $1`, [bookingId]);
    expect(refunds).toEqual([{ kind: 'payment_refund', status: 'queued' }]);
    // Safaricom retries the callback: no second refund.
    await request(app).post('/api/mpesa/callback').send({
      Body: { stkCallback: { MerchantRequestID: 'merchant-test-123', CheckoutRequestID: checkoutRequestId, ResultCode: 0, ResultDesc: 'ok' } },
    });
    expect((await query(`SELECT 1 FROM payouts WHERE booking_id = $1`, [bookingId])).length).toBe(1);
  });

  it('STK push alone does not mark booking settled', async () => {
    const { bookingId } = await verifiedRenterWithBooking(app);
    const b = await queryOne<{ status: string }>(`SELECT status FROM bookings WHERE id = $1`, [bookingId]);
    expect(b!.status).toBe('awaiting_payment');
  });
});

import request from 'supertest';
import { daysFromToday } from './dates.ts';
