import { createHash } from 'node:crypto';
import { fetch } from 'undici';

const DARAJA_ENV = (process.env.DARAJA_ENV ?? 'sandbox') as 'sandbox' | 'production';
const BASE_URL = process.env.DARAJA_BASE_URL
  ?? (DARAJA_ENV === 'production'
    ? 'https://api.safaricom.co.ke'
    : 'https://sandbox.safaricom.co.ke');
const CONSUMER_KEY = process.env.DARAJA_CONSUMER_KEY ?? '';
const CONSUMER_SECRET = process.env.DARAJA_CONSUMER_SECRET ?? '';
const SHORTCODE = process.env.DARAJA_SHORTCODE ?? '';
const PASSKEY = process.env.DARAJA_PASSKEY ?? '';
const CALLBACK_URL = process.env.DARAJA_CALLBACK_URL ?? '';
const INITIATOR_NAME = process.env.DARAJA_INITIATOR_NAME ?? '';

const CREDENTIALLY_CONFIGURED = Boolean(CONSUMER_KEY && CONSUMER_SECRET && SHORTCODE && PASSKEY);

let tokenCache: { accessToken: string; expiresAt: number } | null = null;

export function darajaConfigured(): boolean {
  return CREDENTIALLY_CONFIGURED;
}

export function darajaEnv(): string {
  return DARAJA_ENV;
}

export async function getAccessToken(): Promise<string> {
  if (!CREDENTIALLY_CONFIGURED) {
    throw new Error('Daraja credentials not configured.');
  }
  const now = Date.now();
  if (tokenCache && now < tokenCache.expiresAt - 60000) {
    return tokenCache.accessToken;
  }
  const auth = Buffer.from(`${CONSUMER_KEY}:${CONSUMER_SECRET}`).toString('base64');
  const url = `${BASE_URL}/oauth/v1/generate?grant_type=client_credentials`;
  const resp = await fetch(url, {
    headers: { Authorization: `Basic ${auth}` },
  });
  if (!resp.ok) {
    throw new Error(`Daraja OAuth failed: ${resp.status} ${await resp.text()}`);
  }
  const data = (await resp.json()) as {
    access_token: string;
    expires_in: string;
  };
  tokenCache = {
    accessToken: data.access_token,
    expiresAt: now + Number(data.expires_in ?? 3600) * 1000,
  };
  return tokenCache.accessToken;
}

export function stkPassword(timestamp: string): string {
  return Buffer.from(`${SHORTCODE}${PASSKEY}${timestamp}`).toString('base64');
}

export function normalizeMsisdn(phone: string): string {
  const digits = phone.replace(/\D/g, '');
  if (digits.startsWith('0')) return `254${digits.slice(1)}`;
  if (digits.startsWith('254')) return digits;
  return `254${digits}`;
}

export interface StkPushResult {
  merchantRequestId: string;
  checkoutRequestId: string;
  responseCode: string;
  responseDescription: string;
  customerMessage: string;
}

export async function stkPush(input: {
  phone: string;
  amountKes: number;
  checkoutRequestId: string;
  accountReference: string;
  transactionDesc: string;
}): Promise<StkPushResult> {
  const timestamp = new Date()
    .toISOString()
    .replace(/[-:]/g, '')
    .replace(/\.\d{3}Z$/, 'Z');
  const password = stkPassword(timestamp);
  const token = await getAccessToken();
  const body = {
    BusinessShortCode: SHORTCODE,
    Password: password,
    Timestamp: timestamp,
    TransactionType: 'CustomerPayBillOnline',
    Amount: Math.round(input.amountKes),
    PartyA: normalizeMsisdn(input.phone),
    PartyB: SHORTCODE,
    PhoneNumber: normalizeMsisdn(input.phone),
    CallBackURL: CALLBACK_URL,
    AccountReference: input.accountReference,
    TransactionDesc: input.transactionDesc,
  };
  const resp = await fetch(`${BASE_URL}/mpesa/stkpush/v1/processrequest`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  });
  const text = await resp.text();
  if (!resp.ok) {
    throw new Error(`Daraja STK push failed: ${resp.status} ${text}`);
  }
  const data = JSON.parse(text) as {
    MerchantRequestID: string;
    CheckoutRequestID: string;
    ResponseCode: string;
    ResponseDescription: string;
    CustomerMessage: string;
  };
  return {
    merchantRequestId: data.MerchantRequestID,
    checkoutRequestId: data.CheckoutRequestID,
    responseCode: data.ResponseCode,
    responseDescription: data.ResponseDescription,
    customerMessage: data.CustomerMessage,
  };
}

export async function stkQuery(checkoutRequestId: string): Promise<{
  responseCode: string;
  responseDescription: string;
}> {
  const timestamp = new Date()
    .toISOString()
    .replace(/[-:]/g, '')
    .replace(/\.\d{3}Z$/, 'Z');
  const password = stkPassword(timestamp);
  const token = await getAccessToken();
  const body = {
    BusinessShortCode: SHORTCODE,
    Password: password,
    Timestamp: timestamp,
    CheckoutRequestID: checkoutRequestId,
  };
  const resp = await fetch(`${BASE_URL}/mpesa/stkpush/query/v1/query`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  });
  const text = await resp.text();
  if (!resp.ok) {
    throw new Error(`Daraja STK query failed: ${resp.status} ${text}`);
  }
  const data = JSON.parse(text) as {
    ResponseCode: string;
    ResponseDescription: string;
  };
  return { responseCode: data.ResponseCode, responseDescription: data.ResponseDescription };
}

export interface CallbackBody {
  MerchantRequestID?: string;
  CheckoutRequestID?: string;
  ResultCode?: number;
  ResultDesc?: string;
  CallbackMetadata?: unknown;
}

export function parseCallback(raw: unknown): CallbackBody {
  const body = raw as any;
  // Daraja wraps the callback in Body.stkCallback; handle both shapes.
  const inner = body?.Body?.stkCallback ?? body;
  return {
    MerchantRequestID: inner.MerchantRequestID,
    CheckoutRequestID: inner.CheckoutRequestID,
    ResultCode: inner.ResultCode,
    ResultDesc: inner.ResultDesc,
    CallbackMetadata: inner.CallbackMetadata,
  };
}

export function mpesaReceiptFromCallback(cb: CallbackBody): string | undefined {
  const items = (cb.CallbackMetadata as any)?.Item;
  if (!Array.isArray(items)) return undefined;
  const receiptItem = items.find((i: any) => i?.Name === 'MpesaReceiptNumber');
  return receiptItem?.Value;
}
