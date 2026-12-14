import { useEffect, useMemo, useState } from 'react';
import { X, ShieldCheck, Smartphone, CreditCard, ArrowRight, Clock, Phone, CheckCircle2 } from 'lucide-react';
import type {
  Booking,
  City,
  HireMode,
  HubOption,
  KycSubmission,
  PlatformSettings,
  Vehicle,
} from '../types/marketplace';
import { calcDaysBetween, formatKes } from '../utils/format';

interface UserSession {
  id: string;
  fullName: string;
  phone: string;
}

interface BookingModalProps {
  vehicle: Vehicle;
  hubs: HubOption[];
  settings: PlatformSettings;
  user: UserSession;
  kycSubmissions: KycSubmission[];
  csrfToken: string | null;
  demoMode: boolean;
  initialMode: HireMode | 'All';
  onClose: () => void;
  onOpenKyc: () => void;
  onBookingCompleted: () => Promise<void>;
}

function apiPost(url: string, body: unknown, csrfToken: string | null) {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (csrfToken) headers['X-CSRF-Token'] = csrfToken;
  return fetch(url, {
    method: 'POST',
    credentials: 'include',
    headers,
    body: JSON.stringify(body),
  });
}

export function BookingModal({
  vehicle,
  hubs,
  settings,
  user,
  kycSubmissions,
  csrfToken,
  demoMode,
  initialMode,
  onClose,
  onOpenKyc,
  onBookingCompleted,
}: BookingModalProps) {
  const defaultMode: HireMode =
    initialMode !== 'All' && vehicle.supportedModes.includes(initialMode)
      ? initialMode
      : vehicle.supportedModes[0];

  const [hireMode, setHireMode] = useState<HireMode>(defaultMode);
  const [pickupHub, setPickupHub] = useState<string>(vehicle.hub);
  const [dropoffCity, setDropoffCity] = useState<City>(vehicle.city);
  const [dropoffHub, setDropoffHub] = useState<string>(vehicle.hub);
  const [startDate, setStartDate] = useState<string>('');
  const [endDate, setEndDate] = useState<string>('');

  const allVerified = kycSubmissions.filter((k) => k.status === 'verified');
  const verifiedKycs = allVerified.filter((k) => !k.needsUpdate);
  const staleKycCount = allVerified.length - verifiedKycs.length;
  const [selectedKycId, setSelectedKycId] = useState<string>(
    verifiedKycs[0]?.id ?? ''
  );

  // Prefill from the authenticated session, never from encrypted KYC fields.
  const [renterName, setRenterName] = useState<string>(user.fullName);
  const [renterPhone, setRenterPhone] = useState<string>(user.phone);

  const [step, setStep] = useState<'configure' | 'pay' | 'pending' | 'confirmed'>('configure');
  const [paymentChannel, setPaymentChannel] = useState<
    'M-Pesa Express' | 'International Card'
  >('M-Pesa Express');
  const [activeBooking, setActiveBooking] = useState<Booking | null>(null);
  const [paymentOutcome, setPaymentOutcome] = useState<'success' | 'failure' | null>(null);
  const [receiptNumber, setReceiptNumber] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const pickupHubs = useMemo(
    () => hubs.filter((h) => h.city === vehicle.city),
    [hubs, vehicle.city]
  );
  const dropoffHubs = useMemo(
    () => hubs.filter((h) => h.city === dropoffCity),
    [hubs, dropoffCity]
  );

  const days = calcDaysBetween(startDate, endDate);
  const weeklyDiscountApplied = days >= 7;
  const baseSubtotal = Math.round(
    days *
      vehicle.dailyRateKes *
      (weeklyDiscountApplied ? 1 - vehicle.weeklyDiscountPct / 100 : 1)
  );
  const chauffeurFee = hireMode === 'Chauffeur-Driven' ? days * vehicle.chauffeurDailyKes : 0;

  const relocationFee = useMemo(() => {
    if (dropoffCity === vehicle.city) return 0;
    const pair = [vehicle.city, dropoffCity].sort().join('-');
    if (pair === 'Mombasa-Nairobi') return settings.nairobiMombasaRelocationKes;
    if (pair === 'Kisumu-Nairobi') return settings.nairobiKisumuRelocationKes;
    return settings.mombasaKisumuRelocationKes;
  }, [dropoffCity, vehicle.city, settings]);

  const pickupHubOption = pickupHubs.find((hub) => hub.name === pickupHub);
  const dropoffHubOption = dropoffHubs.find((hub) => hub.name === dropoffHub);

  const deliveryFeeKes =
    pickupHubOption && dropoffHubOption
      ? pickupHubOption.id === dropoffHubOption.id
        ? pickupHubOption.deliveryFeeKes
        : pickupHubOption.deliveryFeeKes + dropoffHubOption.deliveryFeeKes
      : 0;

  const depositKes = hireMode === 'Airport Transfer' ? 0 : vehicle.securityDepositKes;
  const totalKes = baseSubtotal + chauffeurFee + relocationFee + deliveryFeeKes + depositKes;

  function handleSelectKyc(id: string) {
    setSelectedKycId(id);
  }

  function handleCityChange(nextCity: City) {
    setDropoffCity(nextCity);
    const firstHub = hubs.find((h) => h.city === nextCity);
    if (firstHub) setDropoffHub(firstHub.name);
  }

  async function handleCreateBooking(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await apiPost('/api/bookings', {
        vehicleId: vehicle.id,
        renterName,
        renterPhone,
        kycId: hireMode === 'Self-Drive' ? (selectedKycId || undefined) : undefined,
        pickupHub,
        dropoffCity,
        dropoffHub,
        hireMode,
        startDate,
        endDate,
      }, csrfToken);
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? 'Unable to reserve dates.');
        return;
      }
      setActiveBooking(data as Booking);
      setStep('pay');
    } catch {
      setError('Network error while checking availability.');
    } finally {
      setLoading(false);
    }
  }

  async function handlePayStkPush() {
    if (!activeBooking) return;
    setError(null);
    setLoading(true);
    try {
      const res = await apiPost('/api/mpesa/stk-push', {
        bookingId: activeBooking.id,
        phone: renterPhone,
        channel: paymentChannel,
      }, csrfToken);
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? 'Payment initiation failed.');
        return;
      }
      // Never mark the booking as paid here: settlement happens only after the
      // verified Safaricom callback (server-side). Show payment-initiated state.
      setActiveBooking(data.booking as Booking);
      setPaymentOutcome(null);
      setReceiptNumber(null);
      setStep('pending');
      await onBookingCompleted();
    } catch {
      setError('Payment gateway error. Please retry.');
    } finally {
      setLoading(false);
    }
  }

  async function handleCompletePayment(outcome: 'success' | 'failure') {
    if (!activeBooking) return;
    if (!demoMode) return;
    setError(null);
    setLoading(true);
    try {
      const res = await apiPost('/api/mpesa/demo/complete-payment', {
        bookingId: activeBooking.id,
        outcome,
      }, csrfToken);
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? 'Simulated payment completion failed.');
        return;
      }
      setPaymentOutcome(outcome);
      setReceiptNumber(data.receiptNumber ?? null);
      setActiveBooking(data.booking as Booking);
      setStep('confirmed');
      await onBookingCompleted();
    } catch {
      setError('Simulated payment could not be completed.');
    } finally {
      setLoading(false);
    }
  }

  // After an STK push (real mode) ask the server to verify with Safaricom every few seconds.
  useEffect(() => {
    if (step !== 'pending' || !activeBooking || demoMode) return;
    const id = activeBooking.id;
    let stopped = false;
    const tick = async () => {
      try {
        const res = await fetch(`/api/bookings/${id}/payment-status`, { credentials: 'include' });
        if (!res.ok || stopped) return;
        const info = await res.json();
        if (info.status === 'confirmed') {
          setPaymentOutcome('success');
          setStep('confirmed');
          await onBookingCompleted();
        } else if (!info.paymentPending) {
          setError('The payment did not complete. You can try again.');
          setStep('pay');
        }
      } catch {
        /* keep polling */
      }
    };
    const timer = setInterval(() => void tick(), 5000);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, [step, activeBooking, demoMode, onBookingCompleted]);

  const shortId = (id: string) => id.slice(-6);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-label={`Book ${vehicle.make} ${vehicle.model}`}
    >
      <div className="bg-white border border-[#E5E7EB] rounded-xl w-full max-w-lg shadow-xl overflow-hidden my-8 flex flex-col">
        <div className="flex items-center justify-between px-6 py-4 border-b border-[#E5E7EB]">
          <h2 className="text-lg font-semibold text-[#111827]">
            Book {vehicle.make} {vehicle.model}
          </h2>
          <button
            onClick={onClose}
            className="p-2 text-[#6B7280] hover:text-[#111827] rounded-lg hover:bg-[#F3F4F6] transition-colors"
            aria-label="Close"
          >
            <X className="w-5 h-5" />
          </button>
        </div>
        <div className="p-6 space-y-5 overflow-y-auto max-h-[80vh]">
          {error && (
            <div className="p-3 rounded-lg bg-[#FEF2F2] border border-[#FECACA] text-sm text-[#B91C1C]">
              {error}
            </div>
          )}

          {step === 'configure' && (
            <>
              <p className="text-xs text-[#6B7280]">
                Select dates and hire mode for {vehicle.city}.
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-[#6B7280] mb-1">
                    Pickup date
                  </label>
                  <input
                    type="date"
                    value={startDate}
                    onChange={(e) => setStartDate(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-[#E5E7EB] rounded-lg focus:outline-none focus:border-[#047857]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#6B7280] mb-1">
                    Return date
                  </label>
                  <input
                    type="date"
                    value={endDate}
                    onChange={(e) => setEndDate(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-[#E5E7EB] rounded-lg focus:outline-none focus:border-[#047857]"
                  />
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-[#6B7280] mb-1">
                    Pickup hub
                  </label>
                  <select
                    value={pickupHub}
                    onChange={(e) => setPickupHub(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-[#E5E7EB] rounded-lg focus:outline-none focus:border-[#047857]"
                  >
                    {pickupHubs.map((h) => (
                      <option key={h.id} value={h.name}>
                        {h.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#6B7280] mb-1">
                    Hire mode
                  </label>
                  <select
                    value={hireMode}
                    onChange={(e) => setHireMode(e.target.value as HireMode)}
                    className="w-full px-3 py-2 text-sm border border-[#E5E7EB] rounded-lg focus:outline-none focus:border-[#047857]"
                  >
                    {vehicle.supportedModes.map((m) => (
                      <option key={m} value={m}>
                        {m}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              {hireMode === 'Self-Drive' && (
                <div className="pt-3 border-t border-[#E5E7EB]">
                  <p className="text-xs font-medium text-[#6B7280] mb-2">
                    KYC record (Self-Drive requires a verified KYC)
                  </p>
                  <div className="space-y-2">
                    {verifiedKycs.length === 0 ? (
                      <p className="text-sm text-[#6B7280]">
                        {staleKycCount > 0
                          ? 'Your verified KYC is out of date: it needs your date of birth and licence expiry date (or your licence has expired). Open My KYC and submit it again; an admin will re-verify it.'
                          : 'No verified KYC on file. Submit KYC first.'}
                      </p>
                    ) : (
                      verifiedKycs.map((k) => (
                        <button
                          key={k.id}
                          type="button"
                          onClick={() => handleSelectKyc(k.id)}
                          className={`w-full text-left px-3 py-2 rounded-lg border text-sm transition-colors ${
                            selectedKycId === k.id
                              ? 'bg-[#ECFDF5] border-[#047857] text-[#047857]'
                              : 'border-[#E5E7EB] text-[#6B7280] hover:bg-[#F3F4F6]'
                          }`}
                        >
                          KYC {shortId(k.id)} · {k.status}
                        </button>
                      ))
                    )}
                  </div>
                  <p className="text-xs text-[#6B7280] mt-2">
                    Sensitive KYC details are encrypted server-side and are not
                    shown here.
                  </p>
                </div>
              )}
              {hireMode !== 'Self-Drive' && selectedKycId && setSelectedKycId('')}

              <div className="pt-4 border-t border-[#E5E7EB] space-y-2">
                <p className="text-xs font-semibold text-[#6B7280]">Price breakdown</p>
                <div className="space-y-1">
                  <div className="flex justify-between text-sm">
                    <span className="text-[#6B7280]">Base rental ({days} day{ days > 1 ? 's' : '' })</span>
                    <span className="font-mono-tabular">{formatKes(baseSubtotal)}</span>
                  </div>
                  {chauffeurFee > 0 && (
                    <div className="flex justify-between text-sm">
                      <span className="text-[#6B7280]">Chauffeur fee</span>
                      <span className="font-mono-tabular">{formatKes(chauffeurFee)}</span>
                    </div>
                  )}
                  {relocationFee > 0 && (
                    <div className="flex justify-between text-sm">
                      <span className="text-[#6B7280]">One-way relocation</span>
                      <span className="font-mono-tabular">{formatKes(relocationFee)}</span>
                    </div>
                  )}
                  {deliveryFeeKes > 0 && (
                    <div className="flex justify-between text-sm">
                      <span className="text-[#6B7280]">Hub delivery and handover</span>
                      <span className="font-mono-tabular">{formatKes(deliveryFeeKes)}</span>
                    </div>
                  )}
                  {depositKes > 0 && (
                    <div className="flex justify-between text-sm">
                      <span className="text-[#6B7280]">Security deposit</span>
                      <span className="font-mono-tabular">{formatKes(depositKes)}</span>
                    </div>
                  )}
                  <div className="flex justify-between font-semibold text-[#111827] pt-2 border-t border-[#E5E7EB]">
                    <span>Total due via M-Pesa</span>
                    <span className="font-mono-tabular">{formatKes(totalKes)}</span>
                  </div>
                </div>
              </div>

              <div className="pt-4">
                <label className="block text-xs font-medium text-[#6B7280] mb-2">
                  Renter name
                </label>
                <input
                  value={renterName}
                  onChange={(e) => setRenterName(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-[#E5E7EB] rounded-lg focus:outline-none focus:border-[#047857]"
                />
                <label className="block text-xs font-medium text-[#6B7280] mb-1 mt-3">
                  Renter phone
                </label>
                <input
                  value={renterPhone}
                  onChange={(e) => setRenterPhone(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-[#E5E7EB] rounded-lg font-mono-tabular focus:outline-none focus:border-[#047857]"
                />
              </div>

              <button
                onClick={handleCreateBooking}
                disabled={
                  loading ||
                  (hireMode === 'Self-Drive' && !selectedKycId) ||
                  !startDate ||
                  !endDate
                }
                className="w-full px-5 py-2.5 text-sm font-medium text-white bg-[#047857] hover:bg-[#065F46] rounded-lg transition-colors disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap shrink-0"
              >
                {loading ? 'Reserving...' : 'Reserve dates'}
              </button>
            </>
          )}

          {step === 'pay' && activeBooking && (
            <>
              <div className="flex items-center gap-3">
                <Phone className="w-5 h-5 text-[#047857]" />
                <span className="font-semibold text-[#111827]">Pay via M-Pesa</span>
              </div>
              <p className="text-sm text-[#6B7280]">
                Amount:{' '}
                <span className="font-mono-tabular font-semibold">{formatKes(totalKes)}</span>{' '}
                to {renterPhone}
              </p>
              <div className="pt-3 border-t border-[#E5E7EB] space-y-3">
                <label className="block text-xs font-medium text-[#6B7280] mb-1">
                  Channel
                </label>
                <select
                  value={paymentChannel}
                  onChange={(e) => setPaymentChannel(e.target.value as any)}
                  className="w-full px-3 py-2 text-sm border border-[#E5E7EB] rounded-lg focus:outline-none focus:border-[#047857]"
                >
                  <option value="M-Pesa Express">M-Pesa Express (STK Push)</option>
                  {!demoMode && (
                    <option value="International Card">International Card</option>
                  )}
                </select>
                {demoMode && paymentChannel === 'International Card' && (
                  <p className="text-xs text-[#6B7280]">
                    International Card payments are not available in demonstration mode.
                  </p>
                )}
                <p className="text-xs text-[#6B7280]">
                  {demoMode
                    ? 'Demo: STK push is simulated. After sending, complete the payment below.'
                    : 'Enter your M-Pesa PIN on your phone to authorize. Your booking stays awaiting payment until Safaricom confirms the transaction.'}
                </p>
                <button
                  onClick={handlePayStkPush}
                  disabled={loading || paymentChannel === 'International Card'}
                  className="w-full px-5 py-2.5 text-sm font-medium text-white bg-[#047857] hover:bg-[#065F46] rounded-lg transition-colors disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap shrink-0"
                >
                  {loading ? 'Sending STK push...' : 'Send STK Push'}
                </button>
              </div>
              <button
                onClick={() => setStep('configure')}
                className="w-full px-5 py-2 text-sm font-medium text-[#6B7280] hover:bg-[#F3F4F6] rounded-lg transition-colors"
              >
                Back to dates
              </button>
            </>
          )}

          {step === 'pending' && (
            <>
              <div className="flex items-center gap-3">
                <Clock className="w-5 h-5 text-[#047857]" />
                <span className="font-semibold text-[#111827]">Payment initiated</span>
              </div>
              <p className="text-sm text-[#6B7280]">
                The STK push has been sent to {renterPhone}. Your booking is{' '}
                <span className="font-semibold text-[#D97706]">awaiting payment</span>{' '}
                until confirmation.
              </p>
              {demoMode && (
                <div className="pt-3 border-t border-[#E5E7EB] space-y-3">
                  <p className="text-xs font-medium text-[#6B7280]">
                    Complete the simulated payment:
                  </p>
                  <div className="flex gap-3">
                    <button
                      onClick={() => handleCompletePayment('success')}
                      disabled={loading}
                      className="flex-1 px-5 py-2.5 text-sm font-medium text-white bg-[#047857] hover:bg-[#065F46] rounded-lg transition-colors disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap shrink-0"
                    >
                      {loading ? 'Simulating...' : 'Simulate Success'}
                    </button>
                    <button
                      onClick={() => handleCompletePayment('failure')}
                      disabled={loading}
                      className="flex-1 px-5 py-2.5 text-sm font-medium text-[#B91C1C] border border-[#FECACA] rounded-lg transition-colors disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap shrink-0"
                    >
                      Simulate Failure
                    </button>
                  </div>
                  <p className="text-xs text-[#6B7280]">
                    Both outcomes are simulated. No real money moves.
                  </p>
                </div>
              )}
              {!demoMode && (
                <p className="text-sm text-[#6B7280]">
                  You can check your trips for the updated status.
                </p>
              )}
              <button
                onClick={() => {
                  setStep('configure');
                  setActiveBooking(null);
                }}
                className="w-full px-5 py-2 text-sm font-medium text-[#6B7280] hover:bg-[#F3F4F6] rounded-lg transition-colors"
              >
                Close
              </button>
            </>
          )}

          {step === 'confirmed' && activeBooking && (
            <>
              <div className="flex items-center gap-3">
                <CheckCircle2 className="w-5 h-5 text-[#047857]" />
                <span className="font-semibold text-[#111827]">
                  {paymentOutcome === 'success' ? 'Payment Confirmed' : 'Payment Failed'}
                </span>
              </div>
              <p className="text-sm text-[#6B7280]">
                {paymentOutcome === 'success'
                  ? `Your booking is now confirmed. ${receiptNumber ? `Reference: ${receiptNumber}` : ''} No real money moved — this is a demonstration simulation.`
                  : 'The simulated payment failed. Your booking remains awaiting payment.'}
              </p>
              {paymentOutcome === 'success' && (
                <p className="text-xs text-[#047857] bg-[#ECFDF5] border border-[#A7F3D0] rounded-lg px-3 py-2 mt-3">
                  The security deposit remains pending administrative review; no deposit
                  is released or claimed in this demonstration.
                </p>
              )}
              <button
                onClick={() => {
                  setStep('configure');
                  setActiveBooking(null);
                  setPaymentOutcome(null);
                  setReceiptNumber(null);
                }}
                className="w-full px-5 py-2 text-sm font-medium text-[#6B7280] hover:bg-[#F3F4F6] rounded-lg transition-colors"
              >
                Close
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
