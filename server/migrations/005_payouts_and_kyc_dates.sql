-- Migration 005: payout/refund queue, real KYC dates, dispute deduction.
-- Additive and retry-safe.

-- KYC: store the real date of birth and licence expiry (age used to be self-declared).
ALTER TABLE kyc_submissions ADD COLUMN IF NOT EXISTS date_of_birth DATE;
ALTER TABLE kyc_submissions ADD COLUMN IF NOT EXISTS license_expiry_date DATE;
ALTER TABLE kyc_submissions ALTER COLUMN age DROP NOT NULL;

-- Bookings: record dispute deductions and when the trip finished.
ALTER TABLE bookings ADD COLUMN IF NOT EXISTS deposit_deduction_kes INTEGER NOT NULL DEFAULT 0;
ALTER TABLE bookings ADD COLUMN IF NOT EXISTS completed_at TIMESTAMPTZ;

-- Money owed to people. Rows are QUEUED by the system; nothing here sends money.
-- An admin pays them (M-Pesa / bank) and marks them paid.
CREATE TABLE IF NOT EXISTS payouts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_id UUID NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('host_payout', 'deposit_refund', 'payment_refund')),
  source_tx_id UUID REFERENCES mpesa_transactions(id) ON DELETE SET NULL,
  payee_phone TEXT NOT NULL,
  amount_kes INTEGER NOT NULL CHECK (amount_kes >= 0),
  status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'paid', 'failed', 'cancelled')),
  reference TEXT,
  note TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
-- One payout of each kind per booking (per source transaction for refunds) => idempotent.
CREATE UNIQUE INDEX IF NOT EXISTS uq_payouts_once
  ON payouts (booking_id, kind, COALESCE(source_tx_id, '00000000-0000-0000-0000-000000000000'::uuid));
CREATE INDEX IF NOT EXISTS idx_payouts_status ON payouts(status);
