import { useState, useEffect, useCallback } from 'react';
import { CheckCircle2, XCircle, Radio, Save } from 'lucide-react';
import type {
  Booking,
  GpsTelemetryEvent,
  KycSubmission,
  PlatformSettings,
  Vehicle,
} from '../types/marketplace';
import { formatKes } from '../utils/format';
import { apiRequest } from '../utils/api';
import { AdminOps } from './AdminOps';

interface AdminViewProps {
  kycSubmissions?: KycSubmission[];
  vehicles?: Vehicle[];
  settings: PlatformSettings;
  onRefresh: () => Promise<void>;
  csrfToken?: string | null;
  demoMode?: boolean;
}

export function AdminView({
  kycSubmissions = [],
  vehicles = [],
  settings,
  onRefresh,
  csrfToken,
  demoMode = false,
}: AdminViewProps) {
  const [adminKycs, setAdminKycs] = useState<KycSubmission[]>(kycSubmissions);
  const [adminBookings, setAdminBookings] = useState<Booking[]>([]);
  const [telemetryEvents, setTelemetryEvents] = useState<GpsTelemetryEvent[]>([]);
  const [commissionPct, setCommissionPct] = useState(settings.commissionPct);
  const [nboMbaFee, setNboMbaFee] = useState(settings.nairobiMombasaRelocationKes);
  const [nboKisFee, setNboKisFee] = useState(settings.nairobiKisumuRelocationKes);
  const [selectedVehicleId, setSelectedVehicleId] = useState(vehicles[0]?.id ?? '');
  const [simSpeed, setSimSpeed] = useState(76);
  const [simGeofence, setSimGeofence] = useState<'Inside Corridor' | 'Border Alert' | 'Speed Alert'>(
    'Inside Corridor'
  );
  const [savingSettings, setSavingSettings] = useState(false);
  const [pingingGps, setPingingGps] = useState(false);
  const [demoStatus, setDemoStatus] = useState<string | null>(null);

  // Admin-only: fetch all KYC submissions for review (server decrypts sensitive fields).
  // The `kycSubmissions` prop only holds the admin's own records, so it must not overwrite this list.
  const loadAdminKycs = useCallback(async () => {
    try {
      const res = await apiRequest('/api/kyc');
      if (res.ok) setAdminKycs(await res.json());
    } catch {
      // ignore; table remains empty
    }
  }, []);

  useEffect(() => {
    void loadAdminKycs();
  }, [loadAdminKycs]);

  const loadAdminBookings = useCallback(async () => {
    try {
      const res = await apiRequest('/api/admin/bookings');
      if (res.ok) setAdminBookings(await res.json());
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    void loadAdminBookings();
  }, [loadAdminBookings]);

  useEffect(() => {
    void (async () => {
      try {
        const res = await apiRequest('/api/telemetry');
        if (res.ok) {
          const data = await res.json();
          setTelemetryEvents(Array.isArray(data) ? data : []);
        }
      } catch {
        // ignore
      }
    })();
  }, []);

  async function handleKycDecision(id: string, status: 'verified' | 'rejected') {
    const headers: Record<string, string> = {};
    if (csrfToken) headers['X-CSRF-Token'] = csrfToken;
    try {
      const res = await apiRequest(`/api/kyc/${id}`, {
        method: 'PATCH',
        headers,
        body: JSON.stringify({
          status,
          notes:
            status === 'verified'
              ? 'Approved by Super Admin after NTSA / Passport check.'
              : 'Rejected: Document expired or illegible.',
        }),
      });
      if (!res.ok) {
        setDemoStatus('KYC decision failed.');
        return;
      }
      setDemoStatus(`KYC ${status === 'verified' ? 'approved' : 'rejected'}.`);
      await loadAdminKycs();
      await onRefresh();
    } catch {
      setDemoStatus('KYC decision failed.');
    }
  }

  async function handleSaveSettings(e: React.FormEvent) {
    e.preventDefault();
    setSavingSettings(true);
    try {
      const headers: Record<string, string> = {};
      if (csrfToken) headers['X-CSRF-Token'] = csrfToken;
      const res = await apiRequest('/api/admin/settings', {
        method: 'PATCH',
        headers,
        body: JSON.stringify({
          commissionPct: Number(commissionPct),
          nairobiMombasaRelocationKes: Number(nboMbaFee),
          nairobiKisumuRelocationKes: Number(nboKisFee),
        }),
      });
      if (!res.ok) {
        setDemoStatus('Settings update failed.');
        return;
      }
      setDemoStatus('Platform settings updated (demo).');
      await onRefresh();
    } finally {
      setSavingSettings(false);
    }
  }

  async function handleSimulateTelemetry() {
    if (!demoMode) {
      setDemoStatus('Telemetry simulation is only available in demonstration mode.');
      return;
    }
    setPingingGps(true);
    try {
      const headers: Record<string, string> = {};
      if (csrfToken) headers['X-CSRF-Token'] = csrfToken;
      const res = await apiRequest('/api/demo/telemetry', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          vehicleId: selectedVehicleId,
          speedKmh: Number(simSpeed),
          geofenceStatus: simGeofence,
        }),
      });
      if (!res.ok) {
        setDemoStatus('Telemetry simulation failed.');
        return;
      }
      setDemoStatus('Demo tracker event recorded (simulated).');
      await onRefresh();
    } finally {
      setPingingGps(false);
    }
  }

  const citySummary = (['Nairobi', 'Mombasa', 'Kisumu'] as const).map((city) => {
    const cityVehicles = vehicles.filter((v) => v.city === city).length;
    const cityBookings = adminBookings.filter((b) => b.city === city);
    const gmv = cityBookings.reduce((sum, b) => sum + b.totalChargedKes, 0);
    return { city, cityVehicles, bookingCount: cityBookings.length, gmv };
  });

  return (
    <section className="space-y-8">
      <div className="pb-4 border-b border-[#E5E7EB]">
        <p className="text-xs text-[#6B7280]">
          Super Admin Governance · KYC Review, Rates & Demo Telemetry
        </p>
        <h1 className="text-2xl sm:text-3xl font-semibold text-[#111827] mt-1">
          Operations & Compliance Control
        </h1>
        {demoStatus && (
          <p className="text-xs text-[#6B7280] mt-1">{demoStatus}</p>
        )}
      </div>

      <AdminOps
        bookings={adminBookings}
        csrfToken={csrfToken ?? null}
        onChanged={async () => {
          await loadAdminBookings();
          await onRefresh();
        }}
      />

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        {citySummary.map((row) => (
          <div key={row.city} className="bg-white border border-[#E5E7EB] rounded-xl p-5">
            <p className="text-xs text-[#6B7280]">
              {row.city} · {row.cityVehicles} Vehicles · {row.bookingCount} Bookings
            </p>
            <p className="text-2xl font-semibold font-mono-tabular text-[#111827] mt-1">
              {formatKes(row.gmv)}
            </p>
          </div>
        ))}
      </div>

      <div className="bg-white border border-[#E5E7EB] rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-[#E5E7EB]">
          <h2 className="text-base font-semibold text-[#111827]">
            KYC Document Approval Queue
          </h2>
          <p className="text-xs text-[#6B7280] mt-0.5">
            Verify Kenyan National IDs, NTSA Smart DLs, and Tourist Passports/IDPs.
          </p>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-sm">
            <thead>
              <tr className="border-b border-[#E5E7EB] text-xs text-[#6B7280] bg-[#F9FAFB]">
                <th className="py-3 px-4 font-medium">Applicant</th>
                <th className="py-3 px-4 font-medium">Type & ID / Passport</th>
                <th className="py-3 px-4 font-medium">License & Tenure</th>
                <th className="py-3 px-4 font-medium">Status</th>
                <th className="py-3 px-4 font-medium text-right">Decision</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E5E7EB]">
              {adminKycs.map((item) => (
                <tr key={item.id} className="hover:bg-[#F9FAFB]/60">
                  <td className="py-3.5 px-4">
                    <p className="font-medium text-[#111827]">{item.fullName}</p>
                    <p className="text-xs font-mono-tabular text-[#6B7280]">{item.phone}</p>
                  </td>
                  <td className="py-3.5 px-4 text-xs text-[#374151]">
                    <p>{item.userType}</p>
                    <p className="font-mono-tabular text-[#6B7280]">{item.idOrPassportNumber}</p>
                  </td>
                  <td className="py-3.5 px-4 text-xs text-[#374151]">
                    <p className="font-mono-tabular">{item.licenseNumber}</p>
                    <p className="text-[#6B7280]">
                      {item.yearsExperience} yrs experience · Age {item.age}
                    </p>
                  </td>
                  <td className="py-3.5 px-4 text-xs font-medium">
                    <span
                      className={
                        item.status === 'verified'
                          ? 'text-[#047857]'
                          : item.status === 'rejected'
                            ? 'text-[#DC2626]'
                            : 'text-[#D97706]'
                      }
                    >
                      {item.status}
                    </span>
                  </td>
                  <td className="py-3.5 px-4 text-right">
                    <div className="inline-flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => handleKycDecision(item.id, 'verified')}
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-[#047857] border border-[#A7F3D0] bg-[#ECFDF5] rounded-md hover:bg-[#D1FAE5] transition-colors whitespace-nowrap shrink-0"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        <span>Approve</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleKycDecision(item.id, 'rejected')}
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-[#DC2626] border border-[#FECACA] bg-[#FEF2F2] rounded-md hover:bg-[#FEE2E2] transition-colors whitespace-nowrap shrink-0"
                      >
                        <XCircle className="w-3.5 h-3.5" />
                        <span>Reject</span>
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <form
          onSubmit={handleSaveSettings}
          className="bg-white border border-[#E5E7EB] rounded-xl p-6 space-y-4"
        >
          <h2 className="text-base font-semibold text-[#111827]">
            Commission & Intercity Relocation Rates
          </h2>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-medium text-[#374151] mb-1">
                Commission (%)
              </label>
              <input
                type="number"
                min={5}
                max={30}
                value={commissionPct}
                onChange={(e) => setCommissionPct(Number(e.target.value))}
                className="w-full px-3 py-2 text-sm border border-[#E5E7EB] rounded-lg font-mono-tabular"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#374151] mb-1">
                NBO ↔ MBA (KES)
              </label>
              <input
                type="number"
                value={nboMbaFee}
                onChange={(e) => setNboMbaFee(Number(e.target.value))}
                className="w-full px-3 py-2 text-sm border border-[#E5E7EB] rounded-lg font-mono-tabular"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#374151] mb-1">
                NBO ↔ KIS (KES)
              </label>
              <input
                type="number"
                value={nboKisFee}
                onChange={(e) => setNboKisFee(Number(e.target.value))}
                className="w-full px-3 py-2 text-sm border border-[#E5E7EB] rounded-lg font-mono-tabular"
              />
            </div>
          </div>
          <div className="flex justify-end">
            <button
              type="submit"
              disabled={savingSettings}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-[#111827] hover:bg-[#1F2937] rounded-lg transition-colors"
            >
              <Save className="w-3.5 h-3.5" />
              <span>{savingSettings ? 'Saving...' : 'Update Rates'}</span>
            </button>
          </div>
        </form>

        <div className="bg-white border border-[#E5E7EB] rounded-xl p-6 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-semibold text-[#111827]">
              Demo Tracker Ping (Simulated)
            </h2>
            <span className="text-xs font-mono-tabular text-[#6B7280]">
              POST /api/demo/telemetry (demo only)
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <select
              value={selectedVehicleId}
              onChange={(e) => setSelectedVehicleId(e.target.value)}
              className="px-3 py-2 text-xs border border-[#E5E7EB] rounded-lg bg-white"
            >
              {vehicles.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.plateNumber} ({v.city})
                </option>
              ))}
            </select>
            <input
              type="number"
              value={simSpeed}
              onChange={(e) => setSimSpeed(Number(e.target.value))}
              placeholder="Speed km/h"
              className="px-3 py-2 text-xs border border-[#E5E7EB] rounded-lg font-mono-tabular"
            />
            <select
              value={simGeofence}
              onChange={(e) =>
                setSimGeofence(
                  e.target.value as 'Inside Corridor' | 'Border Alert' | 'Speed Alert'
                )
              }
              className="px-3 py-2 text-xs border border-[#E5E7EB] rounded-lg bg-white"
            >
              <option value="Inside Corridor">Inside Corridor</option>
              <option value="Speed Alert">Speed Alert</option>
              <option value="Border Alert">Border Alert</option>
            </select>
          </div>

          <div className="flex justify-end">
            <button
              type="button"
              onClick={handleSimulateTelemetry}
              disabled={pingingGps}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-[#047857] hover:bg-[#065F46] rounded-lg transition-colors"
            >
              <Radio className="w-3.5 h-3.5" />
              <span>{pingingGps ? 'Ingesting...' : 'Send Demo Tracker Ping'}</span>
            </button>
          </div>

          <div className="divide-y divide-[#E5E7EB] border border-[#E5E7EB] rounded-lg max-h-40 overflow-y-auto text-xs">
            {telemetryEvents.slice(0, 5).map((ev: GpsTelemetryEvent) => (
              <div key={ev.id} className="flex items-center justify-between px-3 py-2">
                <span className="font-mono-tabular text-[#111827]">
                  {ev.plateNumber} · {ev.city} · {ev.speedKmh} km/h
                </span>
                <span
                  className={
                    ev.geofenceStatus === 'Inside Corridor'
                      ? 'text-[#047857]'
                      : 'text-[#DC2626] font-medium'
                  }
                >
                  {ev.geofenceStatus}
                </span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}
