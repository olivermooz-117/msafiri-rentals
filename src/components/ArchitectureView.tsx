import { useState } from 'react';
import initialMigration from '../../server/migrations/001_initial.sql?raw';
import deliveryFeeMigration from '../../server/migrations/002_booking_delivery_fee.sql?raw';
import dropoffCityMigration from '../../server/migrations/003_validate_dropoff_city.sql?raw';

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
              A Progressive Web App (React + TypeScript + Tailwind CSS) delivers zero-install booking for incoming JKIA/Moi Airport tourists and low-bandwidth resilience on Kenyan mobile networks, backed by a Node.js/Express REST API and PostgreSQL with per-vehicle advisory locks and transactional overlap checks.
            </p>
            <ul className="text-sm text-[#374151] space-y-2 pt-2 border-t border-[#E5E7EB]">
              <li>Client: React 19 + TypeScript + Vite PWA (Mobile &lt; 15% sticky height)</li>
              <li>Backend: Node.js + Express + Idempotent Daraja Webhook Handlers</li>
              <li>Database: PostgreSQL (per-vehicle advisory locks and transactional overlap checks)</li>
              <li>Object Storage: S3 / GCS signed URLs for NTSA logs & 6-point handover photos</li>
            </ul>
          </div>

          <div className="bg-white border border-[#E5E7EB] rounded-xl p-6 space-y-3">
            <h2 className="text-base font-semibold text-[#111827]">
              02. Safaricom Daraja M-Pesa Verification
            </h2>
            <p className="text-sm text-[#4B5563] leading-relaxed">
              M-Pesa Express initiates STK Push. The callback is independently checked through Safaricom STK Query before a booking payment is confirmed. Msafiri does not hold funds in escrow: completed trips queue host payouts and deposit refunds, and an admin sends them by M-Pesa and marks them paid.
            </p>
            <ol className="text-sm text-[#374151] space-y-2 pt-2 border-t border-[#E5E7EB] list-decimal list-inside">
              <li>Booking is created with awaiting_payment status and checked against overlapping vehicle reservations inside a transaction.</li>
              <li>Backend calls Daraja STK Push (`/mpesa/stkpush/v1/processrequest`).</li>
              <li>Safaricom callback triggers a server-side STK Query; only a successful verified result confirms the booking payment.</li>
              <li>Security deposits are collected with the rental. Refunds and host payouts are queued for an admin to send manually (no automatic B2C yet).</li>
            </ol>
          </div>
        </div>
      )}

      {activeTab === 'schema' && (
        <div className="bg-white border border-[#E5E7EB] rounded-xl overflow-hidden">
          <div className="px-6 py-4 border-b border-[#E5E7EB] flex items-center justify-between">
            <h2 className="text-base font-semibold text-[#111827]">
              Applied PostgreSQL Migrations
            </h2>
            <span className="text-xs font-mono-tabular text-[#6B7280]">server/migrations/</span>
          </div>
          <div className="p-6 space-y-8">
            <p className="text-sm text-[#4B5563]">
              These SQL files are loaded directly from the migrations used by the backend.
              They are the source of truth for the database schema.
            </p>
            <section className="space-y-3">
              <h3 className="text-sm font-semibold text-[#111827]">001_initial.sql — Core marketplace schema</h3>
              <pre className="p-4 text-xs font-mono text-[#111827] bg-[#F9FAFB] overflow-x-auto leading-relaxed">
                {initialMigration}
              </pre>
            </section>
            <section className="space-y-3">
              <h3 className="text-sm font-semibold text-[#111827]">002_booking_delivery_fee.sql</h3>
              <pre className="p-4 text-xs font-mono text-[#111827] bg-[#F9FAFB] overflow-x-auto leading-relaxed">
                {deliveryFeeMigration}
              </pre>
            </section>
            <section className="space-y-3">
              <h3 className="text-sm font-semibold text-[#111827]">003_validate_dropoff_city.sql</h3>
              <pre className="p-4 text-xs font-mono text-[#111827] bg-[#F9FAFB] overflow-x-auto leading-relaxed">
                {dropoffCityMigration}
              </pre>
            </section>
          </div>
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
