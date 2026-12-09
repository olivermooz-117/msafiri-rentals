import { useState } from 'react';

const SCHEMA_SQL_SNIPPET = `-- Core Kenya Car Hire Marketplace Tables (PostgreSQL 16)
CREATE TYPE city_enum AS ENUM ('Nairobi', 'Mombasa', 'Kisumu');
CREATE TYPE hire_mode_enum AS ENUM ('Self-Drive', 'Chauffeur-Driven', 'Airport Transfer');

CREATE TABLE kyc_documents (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id),
  kyc_type TEXT NOT NULL, -- 'kenyan_resident' | 'international_tourist'
  national_id_or_passport TEXT NOT NULL,
  ntsa_license_or_idp TEXT NOT NULL,
  license_issue_date DATE NOT NULL,
  kra_pin TEXT,
  status TEXT NOT NULL DEFAULT 'pending_review'
);

CREATE TABLE vehicles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  host_id UUID NOT NULL REFERENCES host_agencies(id),
  plate_number TEXT UNIQUE NOT NULL, -- e.g. KDM 450T
  city city_enum NOT NULL,
  category TEXT NOT NULL,
  daily_rate_kes INTEGER NOT NULL,
  security_deposit_kes INTEGER NOT NULL,
  ntsa_inspection_expiry DATE NOT NULL,
  insurance_policy_type TEXT NOT NULL
);

CREATE TABLE bookings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  agreement_code TEXT UNIQUE NOT NULL,
  vehicle_id UUID NOT NULL REFERENCES vehicles(id),
  pickup_hub TEXT NOT NULL,
  dropoff_hub TEXT NOT NULL,
  relocation_fee_kes INTEGER NOT NULL DEFAULT 0,
  deposit_status TEXT NOT NULL DEFAULT 'held_in_escrow',
  status TEXT NOT NULL DEFAULT 'confirmed'
);

CREATE TABLE mpesa_transactions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_id UUID NOT NULL REFERENCES bookings(id),
  checkout_request_id TEXT UNIQUE,
  mpesa_receipt_number TEXT,
  tx_type TEXT NOT NULL, -- 'Booking Payment' | 'Security Deposit Escrow' | 'Deposit Release' | 'Host Payout B2C'
  amount_kes INTEGER NOT NULL
);

CREATE TABLE inspection_checklists (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_id UUID NOT NULL REFERENCES bookings(id),
  stage TEXT NOT NULL, -- 'pre_trip' | 'post_trip'
  odometer_km INTEGER NOT NULL,
  fuel_level_pct INTEGER NOT NULL,
  photo_urls JSONB NOT NULL,
  renter_signature TEXT NOT NULL,
  host_signature TEXT NOT NULL
);`;

export function ArchitectureView() {
  const [activeTab, setActiveTab] = useState<'stack' | 'schema' | 'roadmap'>('stack');

  return (
    <section className="space-y-8">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pb-4 border-b border-[#E5E7EB]">
        <div>
          <p className="text-xs text-[#6B7280]">East Africa Mobility Engineering Blueprint</p>
          <h1 className="text-2xl sm:text-3xl font-semibold text-[#111827] mt-1">
            System Architecture, Schema & MVP Roadmap
          </h1>
        </div>

        <div className="flex items-center gap-1 p-1 bg-[#F3F4F6] rounded-lg w-fit">
          {(
            [
              { id: 'stack', label: 'Architecture & Stack' },
              { id: 'schema', label: 'PostgreSQL Schema' },
              { id: 'roadmap', label: 'Phased MVP Roadmap' },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              onClick={() => setActiveTab(tab.id)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                activeTab === tab.id
                  ? 'bg-white text-[#111827] shadow-sm'
                  : 'text-[#6B7280] hover:text-[#111827]'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {activeTab === 'stack' && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          <div className="bg-white border border-[#E5E7EB] rounded-xl p-6 space-y-3">
            <h2 className="text-base font-semibold text-[#111827]">
              01. Recommended Tech Stack (Mobile-First Web + API)
            </h2>
            <p className="text-sm text-[#4B5563] leading-relaxed">
              A Progressive Web App (React + TypeScript + Tailwind CSS) delivers zero-install booking for incoming JKIA/Moi Airport tourists and low-bandwidth resilience on Kenyan mobile networks, backed by a Node.js/Express REST API and PostgreSQL with row-level locking on booking dates.
            </p>
            <ul className="text-sm text-[#374151] space-y-2 pt-2 border-t border-[#E5E7EB]">
              <li>Client: React 19 + TypeScript + Vite PWA (Mobile &lt; 15% sticky height)</li>
              <li>Backend: Node.js + Express + Idempotent Daraja Webhook Handlers</li>
              <li>Database: PostgreSQL 16 (Exclusion constraints on vehicle availability)</li>
              <li>Object Storage: S3 / GCS signed URLs for NTSA logs & 6-point handover photos</li>
            </ul>
          </div>

          <div className="bg-white border border-[#E5E7EB] rounded-xl p-6 space-y-3">
            <h2 className="text-base font-semibold text-[#111827]">
              02. Safaricom Daraja M-Pesa & Escrow Flow
            </h2>
            <p className="text-sm text-[#4B5563] leading-relaxed">
              Bookings split settlement cleanly between rental revenue and refundable security deposits so host payouts never mix with escrow liabilities.
            </p>
            <ol className="text-sm text-[#374151] space-y-2 pt-2 border-t border-[#E5E7EB] list-decimal list-inside">
              <li>Booking created in Awaiting Payment; dates tentatively locked for 10 mins.</li>
              <li>Backend calls Daraja STK Push (`/mpesa/stkpush/v1/processrequest`).</li>
              <li>Callback confirms receipt (`UL...`), locks deposit in Escrow ledger, and dispatches WhatsApp/Africa&apos;s Talking SMS agreement.</li>
              <li>Clean Post-Trip signed checklist triggers Daraja B2C deposit refund + Host B2C payout.</li>
            </ol>
          </div>
        </div>
      )}

      {activeTab === 'schema' && (
        <div className="bg-white border border-[#E5E7EB] rounded-xl overflow-hidden">
          <div className="px-6 py-4 border-b border-[#E5E7EB] flex items-center justify-between">
            <h2 className="text-base font-semibold text-[#111827]">
              Production DDL (`src/db/schema.sql`)
            </h2>
            <span className="text-xs font-mono-tabular text-[#6B7280]">PostgreSQL 16</span>
          </div>
          <pre className="p-6 text-xs font-mono text-[#111827] bg-[#F9FAFB] overflow-x-auto leading-relaxed">
            {SCHEMA_SQL_SNIPPET}
          </pre>
        </div>
      )}

      {activeTab === 'roadmap' && (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
          <div className="bg-white border border-[#E5E7EB] rounded-xl p-6 space-y-3">
            <p className="text-xs font-medium text-[#047857]">Phase 1 · Weeks 1–4 (Core MVP)</p>
            <h2 className="text-base font-semibold text-[#111827]">
              Nairobi Hub Launch & M-Pesa Express
            </h2>
            <ul className="text-sm text-[#4B5563] space-y-1.5">
              <li>JKIA, Wilson & Westlands fleet onboarding with logbook/NTSA verification.</li>
              <li>Renter KYC once-off flow (National ID, NTSA DL 2-year rule, Passport/IDP).</li>
              <li>Safaricom Daraja STK Push + Pesapal card rail + WhatsApp PDF agreements.</li>
            </ul>
          </div>

          <div className="bg-white border border-[#E5E7EB] rounded-xl p-6 space-y-3">
            <p className="text-xs font-medium text-[#047857]">Phase 2 · Weeks 5–8 (Coast & Lake)</p>
            <h2 className="text-base font-semibold text-[#111827]">
              Mombasa, Kisumu & Handover Trust
            </h2>
            <ul className="text-sm text-[#4B5563] space-y-1.5">
              <li>Expand hubs to Moi Airport, Mombasa SGR, Nyali, and Kisumu Airport.</li>
              <li>One-way intercity rentals with dynamic relocation fee engine.</li>
              <li>Timestamped 6-photo Pre/Post-Trip checklists + automated B2C deposit release.</li>
            </ul>
          </div>

          <div className="bg-white border border-[#E5E7EB] rounded-xl p-6 space-y-3">
            <p className="text-xs font-medium text-[#047857]">Phase 3 · Weeks 9–12 (Scale)</p>
            <h2 className="text-base font-semibold text-[#111827]">
              GPS Geofencing & Corporate Accounts
            </h2>
            <ul className="text-sm text-[#4B5563] space-y-1.5">
              <li>Live GPS tracker webhooks for Kenya border/speed geofence alerts.</li>
              <li>Corporate KRA eTIMS invoicing and monthly fleet retainer billing.</li>
              <li>Automated host dynamic pricing for peak safari and December coast seasons.</li>
            </ul>
          </div>
        </div>
      )}
    </section>
  );
}
