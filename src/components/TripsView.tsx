import { useEffect, useState } from 'react';
import { ClipboardCheck, FileText, ArrowRightLeft } from 'lucide-react';
import type { Booking, MpesaTransaction, Payout } from '../types/marketplace';
import { formatKes, formatShortDate } from '../utils/format';
import { InspectionModal } from './InspectionModal';

interface TripsViewProps {
  bookings: Booking[];
  transactions: MpesaTransaction[];
  csrfToken?: string | null;
  onRefresh: () => Promise<void>;
  onExploreFleet: () => void;
}

export function TripsView({
  bookings,
  transactions,
  csrfToken,
  onRefresh,
  onExploreFleet,
}: TripsViewProps) {
  const [inspectionTarget, setInspectionTarget] = useState<{
    booking: Booking;
    stage: 'Pre-Trip' | 'Post-Trip';
  } | null>(null);

  const [refunds, setRefunds] = useState<Payout[]>([]);
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch('/api/payouts/me', { credentials: 'include' });
        if (res.ok && !cancelled) setRefunds(await res.json());
      } catch {
        // ignore
      }
    })();
    return () => { cancelled = true; };
  }, [bookings]);

  if (bookings.length === 0) {
    return (
      <section className="py-16 text-center border border-[#E5E7EB] rounded-xl bg-white">
        <h2 className="text-xl font-semibold text-[#111827]">No bookings recorded yet</h2>
        <p className="text-sm text-[#6B7280] mt-2 max-w-md mx-auto">
          Reserve a verified vehicle in Nairobi, Mombasa, or Kisumu to generate a
          digital hire agreement.
        </p>
        <button
          onClick={onExploreFleet}
          className="mt-5 px-5 py-2.5 text-sm font-medium text-white bg-[#047857] hover:bg-[#065F46] rounded-lg transition-colors"
        >
          Browse Kenya Fleet
        </button>
      </section>
    );
  }

  return (
    <section className="space-y-8">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pb-4 border-b border-[#E5E7EB]">
        <div>
          <p className="text-xs text-[#6B7280]">Renter Operations · Digital Agreements & Handover</p>
          <h1 className="text-2xl sm:text-3xl font-semibold text-[#111827] mt-1">
            My Trips & Payments Ledger
          </h1>
        </div>
        <p className="text-sm text-[#4B5563]">
          {bookings.length} active or completed hire agreements
        </p>
      </div>

      <div className="space-y-4">
        {bookings.map((booking) => {
          const bookingTxs = transactions.filter((t) => t.bookingId === booking.id);
          return (
            <article
              key={booking.id}
              className="bg-white border border-[#E5E7EB] rounded-xl p-6 space-y-5"
            >
              <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
                <div>
                  <div className="flex flex-wrap items-center gap-2 text-xs text-[#6B7280]">
                    <span className="font-mono-tabular font-medium text-[#111827]">
                      {booking.agreementCode}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>{booking.plateNumber}</span>
                    <span aria-hidden="true">·</span>
                    <span>{booking.hireMode}</span>
                    <span aria-hidden="true">·</span>
                    <span
                      className={`font-medium ${
                        booking.status === 'completed'
                          ? 'text-[#047857]'
                          : booking.status === 'disputed'
                            ? 'text-[#DC2626]'
                            : 'text-[#111827]'
                      }`}
                    >
                      {booking.status}
                    </span>
                  </div>
                  <h2 className="text-lg font-semibold text-[#111827] mt-1">
                    {booking.vehicleTitle}
                  </h2>
                  <p className="text-sm text-[#4B5563] mt-0.5">
                    {booking.renterName} · {booking.pickupHub} → {booking.dropoffHub}
                    {booking.isOneWay ? ' (One-Way Intercity)' : ''}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-3">
                  {!booking.preInspection && booking.status !== 'awaiting_payment' && (
                    <button
                      onClick={() => setInspectionTarget({ booking, stage: 'Pre-Trip' })}
                      className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-[#047857] hover:bg-[#065F46] rounded-lg transition-colors whitespace-nowrap shrink-0"
                    >
                      <ClipboardCheck className="w-4 h-4" />
                      <span>Sign Pre-Trip Handover</span>
                    </button>
                  )}

                  {booking.preInspection && !booking.postInspection && (
                    <button
                      onClick={() => setInspectionTarget({ booking, stage: 'Post-Trip' })}
                      className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-[#111827] hover:bg-[#1F2937] rounded-lg transition-colors whitespace-nowrap shrink-0"
                    >
                      <ArrowRightLeft className="w-4 h-4" />
                      <span>Complete Return Inspection</span>
                    </button>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 pt-4 border-t border-[#E5E7EB] text-sm">
                <div>
                  <p className="text-xs text-[#6B7280]">Rental Window</p>
                  <p className="font-medium text-[#111827] mt-0.5">
                    {formatShortDate(booking.startDate)} – {formatShortDate(booking.endDate)}
                  </p>
                </div>
                <div>
                  <p className="text-xs text-[#6B7280]">Total Paid</p>
                  <p className="font-mono-tabular font-semibold text-[#111827] mt-0.5">
                    {formatKes(booking.totalChargedKes)}
                  </p>
                </div>
                <div>
                  <p className="text-xs text-[#6B7280]">Security Deposit</p>
                  <p className="font-mono-tabular font-medium text-[#111827] mt-0.5">
                    {formatKes(booking.depositKes)} · {booking.depositStatus}
                  </p>
                </div>
                <div>
                  <p className="text-xs text-[#6B7280]">Handover Condition</p>
                  <p className="font-medium text-[#111827] mt-0.5">
                    {booking.postInspection
                      ? `Post-Trip Signed (${booking.postInspection.odometerKm.toLocaleString()} km)`
                      : booking.preInspection
                        ? `Pre-Trip Signed (${booking.preInspection.odometerKm.toLocaleString()} km)`
                        : 'Pending Pickup Checklist'}
                  </p>
                </div>
              </div>

              {refunds.filter((r) => r.bookingId === booking.id).map((r) => (
                <p key={r.id} className="text-xs px-3 py-2 rounded-lg bg-[#ECFDF5] text-[#065F46]">
                  {r.kind === 'deposit_refund' ? 'Deposit refund' : 'Payment refund'} of {formatKes(r.amountKes)}:{' '}
                  {r.status === 'queued' ? 'queued, Msafiri will send it to your M-Pesa and mark it paid' : r.status}
                  {r.reference ? ` (ref ${r.reference})` : ''}
                </p>
              ))}

              {bookingTxs.length > 0 && (
                <div className="pt-3 border-t border-[#E5E7EB]">
                  <p className="text-xs font-medium text-[#6B7280] mb-2 flex items-center gap-1.5">
                    <FileText className="w-3.5 h-3.5" />
                    Safaricom M-Pesa Receipts
                  </p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                    {bookingTxs.map((tx) => (
                      <div
                        key={tx.id}
                        className="flex items-center justify-between px-3 py-2 bg-[#F9FAFB] rounded-lg"
                      >
                        <span className="text-[#4B5563]">
                          {tx.txType} ·{' '}
                          <span className="font-mono-tabular text-[#111827]">
                            {tx.mpesaReceiptNumber}
                          </span>
                        </span>
                        <span className="font-mono-tabular font-medium text-[#111827]">
                          {formatKes(tx.amountKes)} ({tx.status})
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </article>
          );
        })}
      </div>

      {inspectionTarget && (
        <InspectionModal
          booking={inspectionTarget.booking}
          stage={inspectionTarget.stage}
          csrfToken={csrfToken}
          onClose={() => setInspectionTarget(null)}
          onSaved={onRefresh}
        />
      )}
    </section>
  );
}
