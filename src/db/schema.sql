-- Msafiri Kenya Car Hire Marketplace - PostgreSQL Relational Schema
-- Covers Nairobi, Mombasa, and Kisumu multi-hub operations, NTSA KYC,
-- Safaricom Daraja M-Pesa Escrow, Handover Checklists, and GPS Telemetry.

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

CREATE TYPE city_enum AS ENUM ('Nairobi', 'Mombasa', 'Kisumu');
CREATE TYPE user_role_enum AS ENUM ('renter', 'host', 'super_admin');
CREATE TYPE kyc_type_enum AS ENUM ('kenyan_resident', 'international_tourist');
CREATE TYPE kyc_status_enum AS ENUM ('pending_review', 'verified', 'rejected');
CREATE TYPE vehicle_category_enum AS ENUM ('Economy', 'Mid-Size SUV', '4x4 Safari', 'Van & Minibus');
CREATE TYPE hire_mode_enum AS ENUM ('Self-Drive', 'Chauffeur-Driven', 'Airport Transfer');
CREATE TYPE booking_status_enum AS ENUM ('awaiting_payment', 'confirmed', 'active_trip', 'completed', 'disputed', 'cancelled');
CREATE TYPE deposit_status_enum AS ENUM ('pending', 'held_in_escrow', 'released', 'claimed');
CREATE TYPE mpesa_tx_status_enum AS ENUM ('pending_stk', 'escrow_held', 'settled', 'released', 'failed');
CREATE TYPE inspection_stage_enum AS ENUM ('pre_trip', 'post_trip');

CREATE TABLE users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  role user_role_enum NOT NULL DEFAULT 'renter',
  full_name TEXT NOT NULL,
  phone_e164 TEXT UNIQUE NOT NULL, -- e.g. +254712345678
  email TEXT UNIQUE NOT NULL,
  date_of_birth DATE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE kyc_documents (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kyc_type kyc_type_enum NOT NULL,
  national_id_or_passport TEXT NOT NULL,
  ntsa_license_or_idp TEXT NOT NULL,
  license_issue_date DATE NOT NULL,
  kra_pin TEXT, -- optional for individual residents, required for corporate
  id_front_url TEXT NOT NULL,
  license_scan_url TEXT NOT NULL,
  selfie_liveness_url TEXT,
  status kyc_status_enum NOT NULL DEFAULT 'pending_review',
  reviewed_by UUID REFERENCES users(id),
  review_notes TEXT,
  reviewed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE host_agencies (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_user_id UUID NOT NULL REFERENCES users(id),
  business_name TEXT NOT NULL,
  kra_pin TEXT NOT NULL,
  mpesa_paybill_or_till TEXT NOT NULL,
  payout_phone_e164 TEXT NOT NULL,
  verified_at TIMESTAMPTZ
);

CREATE TABLE hubs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  city city_enum NOT NULL,
  name TEXT NOT NULL, -- JKIA, Wilson Airport, Nairobi SGR, Moi Intl, Mombasa SGR, Kisumu Intl
  code TEXT UNIQUE NOT NULL,
  hub_type TEXT NOT NULL,
  delivery_fee_kes INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE vehicles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  host_id UUID NOT NULL REFERENCES host_agencies(id) ON DELETE CASCADE,
  make TEXT NOT NULL,
  model TEXT NOT NULL,
  model_year INTEGER NOT NULL,
  plate_number TEXT UNIQUE NOT NULL, -- Kenyan NTSA plate e.g. KDM 450T
  city city_enum NOT NULL,
  home_hub_id UUID REFERENCES hubs(id),
  category vehicle_category_enum NOT NULL,
  supported_modes hire_mode_enum[] NOT NULL,
  daily_rate_kes INTEGER NOT NULL,
  weekly_discount_pct NUMERIC(5,2) NOT NULL DEFAULT 10.00,
  chauffeur_daily_kes INTEGER NOT NULL DEFAULT 2500,
  security_deposit_kes INTEGER NOT NULL,
  min_renter_age INTEGER NOT NULL DEFAULT 23,
  min_license_years INTEGER NOT NULL DEFAULT 2,
  logbook_doc_url TEXT NOT NULL,
  ntsa_inspection_expiry DATE NOT NULL,
  insurance_policy_type TEXT NOT NULL CHECK (insurance_policy_type IN ('Comprehensive', 'PSV-Compliant')),
  insurance_expiry DATE NOT NULL,
  gps_tracker_imei TEXT,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE vehicle_availability_blocks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  vehicle_id UUID NOT NULL REFERENCES vehicles(id) ON DELETE CASCADE,
  blocked_date DATE NOT NULL,
  source TEXT NOT NULL CHECK (source IN ('app_booking', 'walk_in_host', 'maintenance')),
  booking_id UUID,
  UNIQUE (vehicle_id, blocked_date)
);

CREATE TABLE bookings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  agreement_code TEXT UNIQUE NOT NULL, -- e.g. MSF-2026-8412
  vehicle_id UUID NOT NULL REFERENCES vehicles(id),
  renter_id UUID NOT NULL REFERENCES users(id),
  kyc_id UUID REFERENCES kyc_documents(id),
  hire_mode hire_mode_enum NOT NULL,
  pickup_city city_enum NOT NULL,
  dropoff_city city_enum NOT NULL,
  pickup_hub TEXT NOT NULL,
  dropoff_hub TEXT NOT NULL,
  is_one_way BOOLEAN NOT NULL DEFAULT FALSE,
  relocation_fee_kes INTEGER NOT NULL DEFAULT 0,
  start_date DATE NOT NULL,
  end_date DATE NOT NULL,
  base_subtotal_kes INTEGER NOT NULL,
  chauffeur_fee_kes INTEGER NOT NULL DEFAULT 0,
  security_deposit_kes INTEGER NOT NULL,
  platform_commission_kes INTEGER NOT NULL,
  total_charged_kes INTEGER NOT NULL,
  deposit_status deposit_status_enum NOT NULL DEFAULT 'pending',
  status booking_status_enum NOT NULL DEFAULT 'awaiting_payment',
  agreement_pdf_url TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (end_date >= start_date)
);

CREATE TABLE mpesa_transactions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_id UUID NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
  msisdn TEXT NOT NULL, -- 2547XXXXXXXX
  amount_kes INTEGER NOT NULL,
  channel TEXT NOT NULL CHECK (channel IN ('M-Pesa Express', 'International Card')),
  tx_type TEXT NOT NULL,
  merchant_request_id TEXT,
  checkout_request_id TEXT UNIQUE,
  mpesa_receipt_number TEXT,
  result_code INTEGER,
  result_desc TEXT,
  status mpesa_tx_status_enum NOT NULL DEFAULT 'pending_stk',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE inspection_checklists (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_id UUID NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
  stage inspection_stage_enum NOT NULL,
  odometer_km INTEGER NOT NULL,
  fuel_level_pct INTEGER NOT NULL CHECK (fuel_level_pct BETWEEN 0 AND 100),
  spare_wheel_ok BOOLEAN NOT NULL DEFAULT TRUE,
  tire_tread_ok BOOLEAN NOT NULL DEFAULT TRUE,
  photo_urls JSONB NOT NULL, -- {front, rear, left, right, interior, dashboard}
  damage_notes TEXT,
  renter_signature TEXT NOT NULL,
  host_signature TEXT NOT NULL,
  signed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (booking_id, stage)
);

CREATE TABLE gps_telemetry_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  vehicle_id UUID NOT NULL REFERENCES vehicles(id) ON DELETE CASCADE,
  lat DOUBLE PRECISION NOT NULL,
  lng DOUBLE PRECISION NOT NULL,
  speed_kmh NUMERIC(6,2) NOT NULL,
  geofence_status TEXT NOT NULL,
  recorded_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
