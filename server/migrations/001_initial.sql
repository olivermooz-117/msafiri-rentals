-- Msafiri Rentals - Initial PostgreSQL schema
-- Migration 001: core marketplace tables

-- Reference data: pickup/dropoff hubs across Nairobi, Mombasa, Kisumu.
CREATE TABLE IF NOT EXISTS hubs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  city TEXT NOT NULL CHECK (city IN ('Nairobi', 'Mombasa', 'Kisumu')),
  name TEXT NOT NULL,
  code TEXT UNIQUE NOT NULL,
  hub_type TEXT NOT NULL,
  delivery_fee_kes INTEGER NOT NULL DEFAULT 0
);

-- Platform users (renters, hosts, super admins).
CREATE TABLE IF NOT EXISTS users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  role TEXT NOT NULL DEFAULT 'renter' CHECK (role IN ('renter', 'host', 'super_admin')),
  full_name TEXT NOT NULL,
  phone TEXT UNIQUE NOT NULL,
  email TEXT UNIQUE NOT NULL,
  password_hash TEXT NOT NULL,
  email_verified BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Encrypted KYC submissions. Sensitive fields are encrypted at rest.
CREATE TABLE IF NOT EXISTS kyc_submissions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  user_type TEXT NOT NULL CHECK (user_type IN ('Kenyan Resident', 'International Tourist')),
  full_name TEXT NOT NULL,
  phone TEXT NOT NULL,
  email TEXT NOT NULL,
  id_or_passport_number TEXT NOT NULL,
  license_number TEXT NOT NULL,
  license_issue_date DATE NOT NULL,
  years_experience INTEGER NOT NULL,
  age INTEGER NOT NULL,
  kra_pin TEXT,
  idp_number TEXT,
  status TEXT NOT NULL DEFAULT 'pending_review' CHECK (status IN ('pending_review', 'verified', 'rejected')),
  submitted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  notes TEXT
);

CREATE INDEX IF NOT EXISTS idx_kyc_submissions_user_id ON kyc_submissions(user_id);
CREATE INDEX IF NOT EXISTS idx_kyc_submissions_status ON kyc_submissions(status);

-- Host fleet vehicles.
CREATE TABLE IF NOT EXISTS vehicles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  host_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  make TEXT NOT NULL,
  model TEXT NOT NULL,
  year INTEGER NOT NULL,
  plate_number TEXT UNIQUE NOT NULL,
  city TEXT NOT NULL CHECK (city IN ('Nairobi', 'Mombasa', 'Kisumu')),
  hub TEXT NOT NULL,
  category TEXT NOT NULL CHECK (category IN ('Economy', 'Mid-Size SUV', '4x4 Safari', 'Van & Minibus')),
  supported_modes TEXT[] NOT NULL DEFAULT '{"Self-Drive","Chauffeur-Driven"}',
  daily_rate_kes INTEGER NOT NULL,
  weekly_discount_pct INTEGER NOT NULL DEFAULT 10,
  chauffeur_daily_kes INTEGER NOT NULL DEFAULT 2800,
  security_deposit_kes INTEGER NOT NULL,
  min_age INTEGER NOT NULL DEFAULT 23,
  min_license_years INTEGER NOT NULL DEFAULT 2,
  seats INTEGER NOT NULL DEFAULT 5,
  transmission TEXT NOT NULL DEFAULT 'Automatic',
  fuel_type TEXT NOT NULL DEFAULT 'Petrol',
  image_url TEXT NOT NULL,
  host_name TEXT NOT NULL,
  ntsa_inspection_expiry DATE NOT NULL,
  insurance_type TEXT NOT NULL DEFAULT 'Comprehensive',
  logbook_verified BOOLEAN NOT NULL DEFAULT FALSE,
  rating DOUBLE PRECISION NOT NULL DEFAULT 0,
  trips_count INTEGER NOT NULL DEFAULT 0,
  gps_tracker_id TEXT,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_vehicles_host_id ON vehicles(host_id);
CREATE INDEX IF NOT EXISTS idx_vehicles_city ON vehicles(city);

-- Bookings. Pricing is computed server-side; frontend totals are never trusted.
CREATE TABLE IF NOT EXISTS bookings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  agreement_code TEXT UNIQUE NOT NULL,
  vehicle_id UUID NOT NULL REFERENCES vehicles(id),
  renter_id UUID REFERENCES users(id) ON DELETE SET NULL,
  renter_name TEXT NOT NULL,
  renter_phone TEXT NOT NULL,
  kyc_id UUID REFERENCES kyc_submissions(id) ON DELETE SET NULL,
  city TEXT NOT NULL CHECK (city IN ('Nairobi', 'Mombasa', 'Kisumu')),
  dropoff_city TEXT NOT NULL CHECK (city IN ('Nairobi', 'Mombasa', 'Kisumu')),
  pickup_hub TEXT NOT NULL,
  dropoff_hub TEXT NOT NULL,
  is_one_way BOOLEAN NOT NULL DEFAULT FALSE,
  hire_mode TEXT NOT NULL CHECK (hire_mode IN ('Self-Drive', 'Chauffeur-Driven', 'Airport Transfer')),
  start_date DATE NOT NULL,
  end_date DATE NOT NULL,
  days INTEGER NOT NULL,
  base_subtotal_kes INTEGER NOT NULL,
  chauffeur_fee_kes INTEGER NOT NULL DEFAULT 0,
  relocation_fee_kes INTEGER NOT NULL DEFAULT 0,
  security_deposit_kes INTEGER NOT NULL,
  platform_commission_kes INTEGER NOT NULL,
  total_charged_kes INTEGER NOT NULL,
  deposit_status TEXT NOT NULL DEFAULT 'pending' CHECK (deposit_status IN ('pending', 'held_in_escrow', 'released', 'claimed')),
  status TEXT NOT NULL DEFAULT 'awaiting_payment' CHECK (status IN ('awaiting_payment', 'confirmed', 'active_trip', 'completed', 'disputed', 'cancelled')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (end_date >= start_date)
);

CREATE INDEX IF NOT EXISTS idx_bookings_vehicle ON bookings(vehicle_id);
CREATE INDEX IF NOT EXISTS idx_bookings_renter ON bookings(renter_id);
CREATE INDEX IF NOT EXISTS idx_bookings_status ON bookings(status);
CREATE INDEX IF NOT EXISTS idx_bookings_dates ON bookings(start_date, end_date);

-- Blocked / booked dates per vehicle (walk-in, maintenance, or booking-backed).
CREATE TABLE IF NOT EXISTS vehicle_availability_blocks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  vehicle_id UUID NOT NULL REFERENCES vehicles(id) ON DELETE CASCADE,
  blocked_date DATE NOT NULL,
  source TEXT NOT NULL DEFAULT 'walk_in_host' CHECK (source IN ('app_booking', 'walk_in_host', 'maintenance')),
  booking_id UUID REFERENCES bookings(id) ON DELETE SET NULL,
  UNIQUE (vehicle_id, blocked_date)
);

CREATE INDEX IF NOT EXISTS idx_availability_vehicle_date ON vehicle_availability_blocks(vehicle_id, blocked_date);

-- M-Pesa transactions. checkout_request_id is idempotency key from Daraja.
CREATE TABLE IF NOT EXISTS mpesa_transactions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_id UUID NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
  msisdn TEXT NOT NULL,
  amount_kes INTEGER NOT NULL,
  channel TEXT NOT NULL CHECK (channel IN ('M-Pesa Express', 'International Card')),
  tx_type TEXT NOT NULL,
  merchant_request_id TEXT,
  checkout_request_id TEXT UNIQUE,
  mpesa_receipt_number TEXT,
  result_code INTEGER,
  result_desc TEXT,
  status TEXT NOT NULL DEFAULT 'pending_stk' CHECK (status IN ('pending_stk', 'escrow_held', 'settled', 'released', 'failed')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_mpesa_checkout_request ON mpesa_transactions(checkout_request_id);
CREATE INDEX IF NOT EXISTS idx_mpesa_booking ON mpesa_transactions(booking_id);

-- Pre/Post-trip handover inspections.
CREATE TABLE IF NOT EXISTS inspection_checklists (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_id UUID NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
  stage TEXT NOT NULL CHECK (stage IN ('pre_trip', 'post_trip')),
  odometer_km INTEGER NOT NULL,
  fuel_level_pct INTEGER NOT NULL CHECK (fuel_level_pct BETWEEN 0 AND 100),
  spare_wheel_ok BOOLEAN NOT NULL DEFAULT TRUE,
  tire_tread_ok BOOLEAN NOT NULL DEFAULT TRUE,
  photo_urls JSONB NOT NULL DEFAULT '{}',
  damage_notes TEXT,
  renter_signature TEXT NOT NULL,
  host_signature TEXT NOT NULL,
  signed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (booking_id, stage)
);

CREATE INDEX IF NOT EXISTS idx_inspections_booking ON inspection_checklists(booking_id);

-- GPS telemetry events from authenticated tracker webhooks.
CREATE TABLE IF NOT EXISTS gps_telemetry_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  vehicle_id UUID NOT NULL REFERENCES vehicles(id) ON DELETE CASCADE,
  lat DOUBLE PRECISION NOT NULL,
  lng DOUBLE PRECISION NOT NULL,
  speed_kmh NUMERIC(6, 2) NOT NULL,
  geofence_status TEXT NOT NULL,
  recorded_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_telemetry_vehicle_recorded ON gps_telemetry_events(vehicle_id, recorded_at DESC);

-- Singleton platform settings (commission, relocation fees, age limits).
CREATE TABLE IF NOT EXISTS platform_settings (
  id INTEGER PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  commission_pct INTEGER NOT NULL DEFAULT 15,
  nairobi_mombasa_relocation_kes INTEGER NOT NULL DEFAULT 18000,
  nairobi_kisumu_relocation_kes INTEGER NOT NULL DEFAULT 14500,
  mombasa_kisumu_relocation_kes INTEGER NOT NULL DEFAULT 24000,
  min_self_drive_age_economy INTEGER NOT NULL DEFAULT 23,
  min_self_drive_age_4x4 INTEGER NOT NULL DEFAULT 25,
  min_license_years INTEGER NOT NULL DEFAULT 2,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Audit log for security-sensitive administrative actions.
CREATE TABLE IF NOT EXISTS audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  action TEXT NOT NULL,
  actor_id UUID REFERENCES users(id) ON DELETE SET NULL,
  actor_role TEXT,
  target_type TEXT NOT NULL,
  target_id TEXT NOT NULL,
  details TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_audit_logs_actor ON audit_logs(actor_id);
CREATE INDEX IF NOT EXISTS idx_audit_logs_created ON audit_logs(created_at DESC);

-- Session table for connect-pg-simple (created by the store automatically).
CREATE TABLE IF NOT EXISTS sessions (
  sid VARCHAR NOT NULL PRIMARY KEY,
  sess JSON NOT NULL,
  expire TIMESTAMP(6) NOT NULL
);
CREATE INDEX IF NOT EXISTS index_sessions_on_expire ON sessions(expire);
