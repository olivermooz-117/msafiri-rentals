import { useState } from 'react';
import { X, Camera, FileCheck2 } from 'lucide-react';
import type { Booking } from '../types/marketplace';
import { formatKes } from '../utils/format';
import { apiRequest } from '../utils/api';

interface InspectionModalProps {
  booking: Booking;
  stage: 'Pre-Trip' | 'Post-Trip';
  csrfToken?: string | null;
  onClose: () => void;
  onSaved: () => Promise<void>;
}

export function InspectionModal({ booking, stage, csrfToken, onClose, onSaved }: InspectionModalProps) {
  const initialOdo = booking.preInspection ? booking.preInspection.odometerKm + 240 : 64210;
  const [odometerKm, setOdometerKm] = useState<number>(initialOdo);
  const [fuelLevelPct, setFuelLevelPct] = useState<number>(
    booking.preInspection?.fuelLevelPct ?? 100
  );
  const [spareWheelOk, setSpareWheelOk] = useState(true);
  const [tireTreadOk, setTireTreadOk] = useState(true);
  const [photosChecked, setPhotosChecked] = useState({
    front: true,
    rear: true,
    leftSide: true,
    rightSide: true,
    interior: true,
    dashboard: true,
  });
  const [damageNotes, setDamageNotes] = useState(
    stage === 'Pre-Trip'
      ? 'Clean exterior and interior. Spare wheel and jack verified.'
      : 'Returned clean in matching condition. No new scratches or dents.'
  );
  const [damageReported, setDamageReported] = useState<boolean>(false);
  const [damageCategory, setDamageCategory] = useState<string>('');
  const [damageSeverity, setDamageSeverity] = useState<string>('');
  const [renterSignature, setRenterSignature] = useState(booking.renterName);
  const [hostSignature, setHostSignature] = useState('Host Fleet Agent');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const photoLabels: Array<{ key: keyof typeof photosChecked; label: string }> = [
    { key: 'front', label: 'Front Bumper & Plate' },
    { key: 'rear', label: 'Rear & Boot' },
    { key: 'leftSide', label: 'Left Side Panels' },
    { key: 'rightSide', label: 'Right Side Panels' },
    { key: 'interior', label: 'Seats & Cabin' },
    { key: 'dashboard', label: 'Odometer & Fuel Gauge' },
  ];

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSaving(true);
    try {
      const headers: Record<string, string> = {};
      if (csrfToken) headers['X-CSRF-Token'] = csrfToken;
      const res = await apiRequest(`/api/bookings/${booking.id}/inspections`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          stage,
          odometerKm,
          fuelLevelPct,
          spareWheelOk,
          tireTreadOk,
          photosChecked,
          damageReported,
          damageCategory: damageReported ? damageCategory : undefined,
          damageSeverity: damageReported ? damageSeverity : undefined,
          damageNotes,
          renterSignature,
          hostSignature,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? 'Could not save handover inspection.');
        return;
      }
      await onSaved();
      onClose();
    } catch {
      setError('Network error saving handover checklist.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-label={`${stage} Digital Handover Checklist`}
    >
      <div className="bg-white border border-[#E5E7EB] rounded-xl w-full max-w-2xl shadow-xl overflow-hidden my-8">
        <div className="flex items-center justify-between px-6 py-4 border-b border-[#E5E7EB]">
          <div>
            <p className="text-xs text-[#6B7280]">
              {booking.agreementCode} · {booking.plateNumber}
            </p>
            <h2 className="text-lg font-semibold text-[#111827]">
              {stage} Vehicle Handover Checklist
            </h2>
          </div>
          <button
            onClick={onClose}
            className="p-2 text-[#6B7280] hover:text-[#111827] rounded-lg hover:bg-[#F3F4F6] transition-colors"
            aria-label="Close inspection modal"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-5">
          {error && (
            <div className="p-3 rounded-lg bg-[#FEF2F2] border border-[#FECACA] text-sm text-[#B91C1C]">
              {error}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-[#374151] mb-1">
                Odometer Reading (km)
              </label>
              <input
                type="number"
                required
                value={odometerKm}
                onChange={(e) => setOdometerKm(Number(e.target.value))}
                className="w-full px-3 py-2 text-sm border border-[#E5E7EB] rounded-lg font-mono-tabular focus:outline-none focus:border-[#047857]"
              />
            </div>

            <div>
              <div className="flex justify-between text-xs font-medium text-[#374151] mb-1">
                <span>Fuel Level</span>
                <span className="font-mono-tabular">{fuelLevelPct}%</span>
              </div>
              <input
                type="range"
                min={0}
                max={100}
                step={10}
                value={fuelLevelPct}
                onChange={(e) => setFuelLevelPct(Number(e.target.value))}
                className="w-full accent-[#047857] mt-2"
              />
            </div>
          </div>

          <div>
            <p className="text-xs font-medium text-[#374151] mb-2">
              Timestamped 6-Point Photo Evidence
            </p>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
              {photoLabels.map(({ key, label }) => (
                <label
                  key={key}
                  className="flex items-center gap-2 p-2.5 border border-[#E5E7EB] rounded-lg text-xs text-[#111827] cursor-pointer hover:bg-[#F9FAFB]"
                >
                  <input
                    type="checkbox"
                    checked={photosChecked[key]}
                    onChange={(e) =>
                      setPhotosChecked((prev) => ({ ...prev, [key]: e.target.checked }))
                    }
                    className="accent-[#047857]"
                  />
                  <Camera className="w-3.5 h-3.5 text-[#6B7280] shrink-0" />
                  <span className="truncate">{label}</span>
                </label>
              ))}
            </div>
          </div>

          <div className="flex flex-wrap gap-6 pt-1">
            <label className="flex items-center gap-2 text-sm text-[#111827] cursor-pointer">
              <input
                type="checkbox"
                checked={spareWheelOk}
                onChange={(e) => setSpareWheelOk(e.target.checked)}
                className="accent-[#047857]"
              />
              Spare Wheel & Lifter Present
            </label>
            <label className="flex items-center gap-2 text-sm text-[#111827] cursor-pointer">
              <input
                type="checkbox"
                checked={tireTreadOk}
                onChange={(e) => setTireTreadOk(e.target.checked)}
                className="accent-[#047857]"
              />
              All 4 Tires NTSA Tread Compliant
            </label>
          </div>

          <div>
            <label className="flex items-center gap-2 text-sm text-[#111827] cursor-pointer">
              <input
                type="checkbox"
                checked={damageReported}
                onChange={(e) => setDamageReported(e.target.checked)}
                className="accent-[#047857]"
              />
              Damage identified on this vehicle
            </label>
          </div>
          {damageReported && (
            <div className="space-y-3 pt-3 border-t border-[#E5E7EB]">
              <div>
                <label className="block text-xs font-medium text-[#374151] mb-1">
                  Damage Category
                </label>
                <select
                  value={damageCategory}
                  onChange={(e) => setDamageCategory(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-[#E5E7EB] rounded-lg focus:outline-none focus:border-[#047857]"
                >
                  <option value="">Select a category</option>
                  <option value="bodywork">Bodywork</option>
                  <option value="glass">Glass</option>
                  <option value="interior">Interior</option>
                  <option value="mechanical">Mechanical</option>
                  <option value="tires">Tires</option>
                  <option value="other">Other</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-[#374151] mb-1">
                  Damage Severity
                </label>
                <select
                  value={damageSeverity}
                  onChange={(e) => setDamageSeverity(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-[#E5E7EB] rounded-lg focus:outline-none focus:border-[#047857]"
                >
                  <option value="">Select a severity</option>
                  <option value="minor">Minor</option>
                  <option value="moderate">Moderate</option>
                  <option value="severe">Severe</option>
                </select>
              </div>
            </div>
          )}
          <div>
            <label className="block text-xs font-medium text-[#374151] mb-1">
              Condition & Damage Notes (optional)
            </label>
            <textarea
              rows={2}
              value={damageNotes}
              onChange={(e) => setDamageNotes(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-[#E5E7EB] rounded-lg focus:outline-none focus:border-[#047857]"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2 border-t border-[#E5E7EB]">
            <div>
              <label className="block text-xs font-medium text-[#374151] mb-1">
                Renter Digital Sign-off
              </label>
              <input
                type="text"
                required
                value={renterSignature}
                onChange={(e) => setRenterSignature(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-[#E5E7EB] rounded-lg italic focus:outline-none focus:border-[#047857]"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#374151] mb-1">
                Host / Agency Sign-off
              </label>
              <input
                type="text"
                required
                value={hostSignature}
                onChange={(e) => setHostSignature(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-[#E5E7EB] rounded-lg italic focus:outline-none focus:border-[#047857]"
              />
            </div>
          </div>

          {stage === 'Post-Trip' && booking.depositKes > 0 && (
            <p className="text-xs text-[#047857] bg-[#ECFDF5] border border-[#A7F3D0] rounded-lg px-3 py-2">
              Submitting a Post-Trip inspection records the handover condition. The{' '}
              <span className="font-mono-tabular font-semibold">
                {formatKes(booking.depositKes)}
              </span>{' '}
              security deposit remains pending pending administrative review; no deposit
              is released or claimed here.
            </p>
          )}

          <div className="flex items-center justify-end gap-3">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-sm font-medium text-[#4B5563] hover:text-[#111827]"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-medium text-white bg-[#047857] hover:bg-[#065F46] rounded-lg transition-colors disabled:opacity-60 whitespace-nowrap shrink-0"
            >
              <FileCheck2 className="w-4 h-4" />
              <span>{saving ? 'Signing...' : `Sign & Complete ${stage}`}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
