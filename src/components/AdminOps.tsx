import { useCallback, useEffect, useState } from 'react';
import type { Booking, Payout } from '../types/marketplace';
import { formatKes } from '../utils/format';

interface Props {
  bookings: Booking[];
  csrfToken: string | null;
  onChanged: () => Promise<void>;
}

/** Admin workflow for disputed returns and the queue of money to pay out. */
export function AdminOps({ bookings, csrfToken, onChanged }: Props) {
  const [payouts, setPayouts] = useState<Payout[]>([]);
  const [deductions, setDeductions] = useState<Record<string, string>>({});
  const [refs, setRefs] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(csrfToken ? { 'X-CSRF-Token': csrfToken } : {}),
  };

  const load = useCallback(async () => {
    const res = await fetch('/api/admin/payouts', { credentials: 'include' });
    if (res.ok) setPayouts(await res.json());
  }, []);
  useEffect(() => {
    void load();
  }, [load, bookings.length]);

  async function call(url: string, method: string, body: unknown) {
    setError(null);
    const res = await fetch(url, { method, credentials: 'include', headers, body: JSON.stringify(body) });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      setError(data.error ?? 'Request failed.');
      return;
    }
    await load();
    await onChanged();
  }

  const disputed = bookings.filter((b) => b.status === 'disputed');
  const queued = payouts.filter((p) => p.status === 'queued');
  const kindLabel: Record<Payout['kind'], string> = {
    host_payout: 'Host payout',
    deposit_refund: 'Deposit refund',
    payment_refund: 'Payment refund',
  };

  return (
    <div className="bg-white border border-[#E5E7EB] rounded-xl overflow-hidden">
      <div className="px-6 py-4 border-b border-[#E5E7EB]">
        <h2 className="text-base font-semibold text-[#111827]">Disputes & payout queue</h2>
        <p className="text-xs text-[#6B7280] mt-0.5">
          Msafiri queues money to pay out; it does not send it. Pay via M-Pesa, then mark the payout paid here.
        </p>
      </div>
      <div className="p-6 space-y-6">
        {error && (
          <div className="p-3 rounded-lg bg-[#FEF2F2] border border-[#FECACA] text-sm text-[#B91C1C]">{error}</div>
        )}

        <div>
          <h3 className="text-sm font-medium text-[#111827] mb-2">Disputed returns ({disputed.length})</h3>
          {disputed.length === 0 && <p className="text-xs text-[#6B7280]">None.</p>}
          {disputed.map((b) => (
            <div key={b.id} className="flex flex-wrap items-center gap-3 py-2 border-t border-[#E5E7EB] text-sm">
              <span className="font-mono-tabular">{b.agreementCode}</span>
              <span className="text-[#6B7280]">{b.vehicleTitle} · deposit {formatKes(b.depositKes)}</span>
              <span className="text-xs text-[#B91C1C] flex-1 min-w-[160px]">{b.postInspection?.damageNotes}</span>
              <input
                type="number"
                min={0}
                max={b.depositKes}
                placeholder="Deduction KES"
                value={deductions[b.id] ?? ''}
                onChange={(e) => setDeductions((d) => ({ ...d, [b.id]: e.target.value }))}
                className="w-32 px-2 py-1 text-xs border border-[#E5E7EB] rounded-md font-mono-tabular"
              />
              <button
                type="button"
                onClick={() =>
                  call(`/api/admin/bookings/${b.id}/resolve-dispute`, 'POST', {
                    deductionKes: Number(deductions[b.id] ?? 0),
                    notes: 'Resolved by admin',
                  })
                }
                className="px-3 py-1 text-xs font-medium text-white bg-[#047857] hover:bg-[#065F46] rounded-md whitespace-nowrap"
              >
                Resolve
              </button>
            </div>
          ))}
        </div>

        <div>
          <h3 className="text-sm font-medium text-[#111827] mb-2">Queued payouts ({queued.length})</h3>
          {queued.length === 0 && <p className="text-xs text-[#6B7280]">Nothing waiting.</p>}
          {queued.map((p) => (
            <div key={p.id} className="flex flex-wrap items-center gap-3 py-2 border-t border-[#E5E7EB] text-sm">
              <span className="font-medium">{kindLabel[p.kind]}</span>
              <span className="font-mono-tabular">{formatKes(p.amountKes)}</span>
              <span className="font-mono-tabular text-[#6B7280] flex-1">to {p.payeePhone}</span>
              <input
                type="text"
                placeholder="M-Pesa ref"
                value={refs[p.id] ?? ''}
                onChange={(e) => setRefs((r) => ({ ...r, [p.id]: e.target.value }))}
                className="w-32 px-2 py-1 text-xs border border-[#E5E7EB] rounded-md font-mono-tabular"
              />
              <button
                type="button"
                onClick={() => call(`/api/admin/payouts/${p.id}`, 'PATCH', { status: 'paid', reference: refs[p.id] || undefined })}
                className="px-3 py-1 text-xs font-medium text-white bg-[#111827] hover:bg-[#1F2937] rounded-md whitespace-nowrap"
              >
                Mark paid
              </button>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
