import { useEffect, useState } from 'react';
import { CalendarOff, Plus, Check } from 'lucide-react';
import type {
  City,
  HubOption,
  MpesaTransaction,
  Payout,
  Vehicle,
  VehicleCategory,
} from '../types/marketplace';
import { formatKes } from '../utils/format';
import { apiRequest } from '../utils/api';

interface HostViewProps {
  vehicles: Vehicle[];
  hubs: HubOption[];
  transactions: MpesaTransaction[];
  onRefresh: () => Promise<void>;
  csrfToken?: string | null;
}

export function HostView({ vehicles, hubs, transactions, onRefresh, csrfToken }: HostViewProps) {
  const [showAddForm, setShowAddForm] = useState(false);
  const [make, setMake] = useState('Toyota');
  const [model, setModel] = useState('Fielder Hybrid');
  const [year, setYear] = useState(2021);
  const [plateNumber, setPlateNumber] = useState('');
  const [city, setCity] = useState<City>('Nairobi');
  const [category, setCategory] = useState<VehicleCategory>('Economy');
  const [dailyRateKes, setDailyRateKes] = useState(4800);
  const [securityDepositKes, setSecurityDepositKes] = useState(12000);
  const [insuranceType, setInsuranceType] = useState<'Comprehensive' | 'PSV-Compliant'>(
    'Comprehensive'
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [tick, setTick] = useState(0);
  const refresh = async () => {
    await onRefresh();
    setTick((t) => t + 1);
  };
  const [hostVehicles, setHostVehicles] = useState<Vehicle[]>(vehicles);
  const [blockDatesMap, setBlockDatesMap] = useState<Record<string, string>>({});

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await apiRequest('/api/host/vehicles');
        if (res.ok) {
          const data = await res.json();
          if (!cancelled) setHostVehicles(Array.isArray(data) ? data : []);
        }
      } catch {
        // keep previously loaded vehicles
      }
    })();
    return () => { cancelled = true; };
  }, [onRefresh, tick]);

  const [payouts, setPayouts] = useState<Payout[]>([]);
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await apiRequest('/api/host/payouts');
        if (res.ok && !cancelled) setPayouts(await res.json());
      } catch {
        // leave empty
      }
    })();
    return () => { cancelled = true; };
  }, [onRefresh, transactions.length]);
  const totalPayoutKes = payouts.filter((p) => p.status === 'paid').reduce((sum, p) => sum + p.amountKes, 0);
  const queuedPayoutKes = payouts.filter((p) => p.status === 'queued').reduce((sum, p) => sum + p.amountKes, 0);

  async function handleAddVehicle(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSaving(true);
    try {
      const cityHub = hubs.find((h) => h.city === city)?.name ?? `${city} Central Hub`;
      const headers: Record<string, string> = {};
      if (csrfToken) headers['X-CSRF-Token'] = csrfToken;
      const res = await apiRequest('/api/vehicles', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          make,
          model,
          year,
          plateNumber,
          city,
          hub: cityHub,
          category,
          dailyRateKes,
          securityDepositKes,
          insuranceType,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? 'Failed to onboard vehicle.');
        return;
      }
      setPlateNumber('');
      setShowAddForm(false);
      await refresh();
    } catch {
      setError('Network error adding vehicle.');
    } finally {
      setSaving(false);
    }
  }

  async function handleToggleBlockDate(vehicleId: string, action: 'block' | 'unblock', dateValue?: string) {
    const date = dateValue ?? blockDatesMap[vehicleId] ?? '2026-12-22';
    if (!date) return;
    const headers: Record<string, string> = {};
    if (csrfToken) headers['X-CSRF-Token'] = csrfToken;
    await apiRequest(`/api/vehicles/${vehicleId}/availability`, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({ date, action }),
    });
    await refresh();
  }

  return (
    <section className="space-y-8">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pb-4 border-b border-[#E5E7EB]">
        <div>
          <p className="text-xs text-[#6B7280]">Partner Fleet Operations · Nairobi, Mombasa & Kisumu</p>
          <h1 className="text-2xl sm:text-3xl font-semibold text-[#111827] mt-1">
            Host & Agency Dashboard
          </h1>
        </div>
        <button
          onClick={() => setShowAddForm((prev) => !prev)}
          className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-[#047857] hover:bg-[#065F46] rounded-lg transition-colors whitespace-nowrap shrink-0"
        >
          <Plus className="w-4 h-4" />
          <span>{showAddForm ? 'Close Fleet Form' : 'Onboard Vehicle'}</span>
        </button>
      </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div className="bg-white border border-[#E5E7EB] rounded-xl p-5">
            <p className="text-xs text-[#6B7280]">Active Fleet (demo vehicles)</p>
            <p className="text-2xl font-semibold font-mono-tabular text-[#111827] mt-1">
              {hostVehicles.length} Vehicles
            </p>
          </div>
          <div className="bg-white border border-[#E5E7EB] rounded-xl p-5">
            <p className="text-xs text-[#6B7280]">Paid out · Queued {formatKes(queuedPayoutKes)}</p>
            <p className="text-2xl font-semibold font-mono-tabular text-[#047857] mt-1">
              {formatKes(totalPayoutKes)}
            </p>
          </div>
          <div className="bg-white border border-[#E5E7EB] rounded-xl p-5">
            <p className="text-xs text-[#6B7280]">Verification status</p>
            <p className="text-2xl font-semibold text-[#111827] mt-1">Not verified</p>
          </div>
        </div>

      {payouts.length > 0 && (
        <div className="bg-white border border-[#E5E7EB] rounded-xl p-5">
          <h2 className="text-sm font-semibold text-[#111827] mb-2">Your payouts</h2>
          <p className="text-xs text-[#6B7280] mb-3">
            Payouts are queued when a trip is completed. Msafiri staff send the money and mark it paid.
          </p>
          {payouts.map((p) => (
            <div key={p.id} className="flex justify-between py-1.5 border-t border-[#E5E7EB] text-sm">
              <span className="text-[#4B5563]">{p.createdAt.slice(0, 10)} · {p.status}{p.reference ? ` · ${p.reference}` : ''}</span>
              <span className="font-mono-tabular font-medium">{formatKes(p.amountKes)}</span>
            </div>
          ))}
        </div>
      )}

      {showAddForm && (
        <form
          onSubmit={handleAddVehicle}
          className="bg-white border border-[#E5E7EB] rounded-xl p-6 space-y-4"
        >
          <h2 className="text-base font-semibold text-[#111827]">
            Register Vehicle (Demo)
          </h2>
          {error && (
            <div className="p-3 rounded-lg bg-[#FEF2F2] border border-[#FECACA] text-sm text-[#B91C1C]">
              {error}
            </div>
          )}
          <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
            <div>
              <label className="block text-xs font-medium text-[#374151] mb-1">Make</label>
              <input
                type="text"
                required
                value={make}
                onChange={(e) => setMake(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-[#E5E7EB] rounded-lg focus:outline-none focus:border-[#047857]"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#374151] mb-1">Model</label>
              <input
                type="text"
                required
                value={model}
                onChange={(e) => setModel(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-[#E5E7EB] rounded-lg focus:outline-none focus:border-[#047857]"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#374151] mb-1">
                NTSA Plate Number
              </label>
              <input
                type="text"
                required
                placeholder="e.g. KDN 812Q"
                value={plateNumber}
                onChange={(e) => setPlateNumber(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-[#E5E7EB] rounded-lg font-mono-tabular focus:outline-none focus:border-[#047857]"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#374151] mb-1">Year</label>
              <input
                type="number"
                required
                value={year}
                onChange={(e) => setYear(Number(e.target.value))}
                className="w-full px-3 py-2 text-sm border border-[#E5E7EB] rounded-lg font-mono-tabular focus:outline-none focus:border-[#047857]"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-5 gap-4">
            <div>
              <label className="block text-xs font-medium text-[#374151] mb-1">City</label>
              <select
                value={city}
                onChange={(e) => setCity(e.target.value as City)}
                className="w-full px-3 py-2 text-sm border border-[#E5E7EB] rounded-lg bg-white focus:outline-none focus:border-[#047857]"
              >
                <option value="Nairobi">Nairobi</option>
                <option value="Mombasa">Mombasa</option>
                <option value="Kisumu">Kisumu</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-[#374151] mb-1">Category</label>
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value as VehicleCategory)}
                className="w-full px-3 py-2 text-sm border border-[#E5E7EB] rounded-lg bg-white focus:outline-none focus:border-[#047857]"
              >
                <option value="Economy">Economy</option>
                <option value="Mid-Size SUV">Mid-Size SUV</option>
                <option value="4x4 Safari">4x4 Safari</option>
                <option value="Van & Minibus">Van & Minibus</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-[#374151] mb-1">
                Daily Rate (KES)
              </label>
              <input
                type="number"
                required
                value={dailyRateKes}
                onChange={(e) => setDailyRateKes(Number(e.target.value))}
                className="w-full px-3 py-2 text-sm border border-[#E5E7EB] rounded-lg font-mono-tabular focus:outline-none focus:border-[#047857]"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#374151] mb-1">
                Deposit (KES)
              </label>
              <input
                type="number"
                required
                value={securityDepositKes}
                onChange={(e) => setSecurityDepositKes(Number(e.target.value))}
                className="w-full px-3 py-2 text-sm border border-[#E5E7EB] rounded-lg font-mono-tabular focus:outline-none focus:border-[#047857]"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#374151] mb-1">
                Insurance Cover
              </label>
              <select
                value={insuranceType}
                onChange={(e) =>
                  setInsuranceType(e.target.value as 'Comprehensive' | 'PSV-Compliant')
                }
                className="w-full px-3 py-2 text-sm border border-[#E5E7EB] rounded-lg bg-white focus:outline-none focus:border-[#047857]"
              >
                <option value="Comprehensive">Comprehensive</option>
                <option value="PSV-Compliant">PSV-Compliant</option>
              </select>
            </div>
          </div>

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-2 px-5 py-2 text-sm font-medium text-white bg-[#047857] hover:bg-[#065F46] rounded-lg transition-colors"
            >
              <Check className="w-4 h-4" />
              <span>{saving ? 'Registering...' : 'Publish to Fleet'}</span>
            </button>
          </div>
        </form>
      )}

      <div className="bg-white border border-[#E5E7EB] rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-[#E5E7EB]">
          <h2 className="text-base font-semibold text-[#111827]">
            Fleet Calendar & Booking Blocks
          </h2>
          <p className="text-xs text-[#6B7280] mt-0.5">
            Block walk-in or maintenance dates to prevent double bookings across channels.
          </p>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-sm">
            <thead>
              <tr className="border-b border-[#E5E7EB] text-xs text-[#6B7280] bg-[#F9FAFB]">
                <th className="py-3 px-4 font-medium">Vehicle & Plate</th>
                <th className="py-3 px-4 font-medium">City Hub</th>
                <th className="py-3 px-4 font-medium">NTSA & Cover</th>
                <th className="py-3 px-4 font-medium text-right">Daily Rate</th>
                <th className="py-3 px-4 font-medium">Blocked Walk-In / Booked Dates</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E5E7EB]">
              {hostVehicles.map((v) => (
                <tr key={v.id} className="hover:bg-[#F9FAFB]/60">
                  <td className="py-3.5 px-4">
                    <p className="font-medium text-[#111827]">
                      {v.make} {v.model}
                    </p>
                    <p className="text-xs font-mono-tabular text-[#6B7280]">{v.plateNumber}</p>
                  </td>
                  <td className="py-3.5 px-4 text-[#374151]">
                    <p>{v.city}</p>
                    <p className="text-xs text-[#6B7280]">{v.hub}</p>
                  </td>
                  <td className="py-3.5 px-4 text-xs text-[#374151]">
                    <p>{v.insuranceType}</p>
                    <p className="font-mono-tabular text-[#6B7280]">
                      Exp {String(v.ntsaInspectionExpiry).slice(0, 10)}
                    </p>
                  </td>
                  <td className="py-3.5 px-4 text-right font-mono-tabular font-medium text-[#111827]">
                    {formatKes(v.dailyRateKes)}
                  </td>
                  <td className="py-3.5 px-4">
                    <div className="flex flex-wrap items-center gap-2">
                      <input
                        type="date"
                        value={blockDatesMap[v.id] ?? '2026-12-22'}
                        onChange={(e) =>
                          setBlockDatesMap((prev) => ({ ...prev, [v.id]: e.target.value }))
                        }
                        className="px-2 py-1 text-xs border border-[#E5E7EB] rounded-md font-mono-tabular"
                      />
                      <button
                        type="button"
                        onClick={() => handleToggleBlockDate(v.id, 'block')}
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-[#111827] bg-[#F3F4F6] hover:bg-[#E5E7EB] rounded-md transition-colors whitespace-nowrap shrink-0"
                      >
                        <CalendarOff className="w-3.5 h-3.5" />
                        <span>Block Date</span>
                      </button>
                    </div>
                    {v.blockedDates.length > 0 && (
                      <div className="flex flex-wrap gap-2 mt-2 text-xs text-[#6B7280]">
                        {v.blockedDates.map((d) => (
                          <button
                            key={d}
                            type="button"
                            onClick={() => handleToggleBlockDate(v.id, 'unblock', d)}
                            title="Click to unblock date"
                            className="font-mono-tabular underline decoration-dotted hover:text-[#DC2626]"
                          >
                            {d} ×
                          </button>
                        ))}
                      </div>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </section>
  );
}
