import { useMemo, useState } from 'react';
import { X, ShieldCheck, Smartphone, CreditCard, CheckCircle2, ArrowRight } from 'lucide-react';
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

interface BookingModalProps {
  vehicle: Vehicle;
  hubs: HubOption[];
  kycSubmissions: KycSubmission[];
  settings: PlatformSettings;
  initialMode: HireMode | 'All';
  onClose: () => void;
  onOpenKyc: () => void;
  onBookingCompleted: () => Promise<void>;
}

export function BookingModal({
  vehicle,
  hubs,
  kycSubmissions,
  settings,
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
  const [startDate, setStartDate] = useState<string>('2026-12-21');
  const [endDate, setEndDate] = useState<string>('2026-12-24');

  const verifiedKycs = kycSubmissions.filter((k) => k.status === 'Verified');
  const [selectedKycId, setSelectedKycId] = useState<string>(
    verifiedKycs[0]?.id ?? kycSubmissions[0]?.id ?? ''
  );
  const [renterName, setRenterName] = useState<string>(
    verifiedKycs[0]?.fullName ?? kycSubmissions[0]?.fullName ?? 'Amina Hassan'
  );
  const [renterPhone, setRenterPhone] = useState<string>(
    verifiedKycs[0]?.phone ?? kycSubmissions[0]?.phone ?? '0712345678'
  );

  const [step, setStep] = useState<'configure' | 'pay' | 'confirmed'>('configure');
  const [paymentChannel, setPaymentChannel] = useState<'M-Pesa Express' | 'International Card'>(
    'M-Pesa Express'
  );
  const [activeBooking, setActiveBooking] = useState<Booking | null>(null);
  const [receiptInfo, setReceiptInfo] = useState<{
    receipt: string;
    escrowReceipt?: string;
    notice: string;
  } | null>(null);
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

  const depositKes = hireMode === 'Airport Transfer' ? 0 : vehicle.securityDepositKes;
  const totalKes = baseSubtotal + chauffeurFee + relocationFee + depositKes;

  function handleSelectKyc(id: string) {
    setSelectedKycId(id);
    const match = kycSubmissions.find((k) => k.id === id);
    if (match) {
      setRenterName(match.fullName);
      setRenterPhone(match.phone);
    }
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
      const res = await fetch('/api/bookings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          vehicleId: vehicle.id,
          renterName,
          renterPhone,
          kycId: selectedKycId || undefined,
          pickupHub,
          dropoffCity,
          dropoffHub,
          hireMode,
          startDate,
          endDate,
        }),
      });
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
      const res = await fetch('/api/mpesa/stk-push', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          bookingId: activeBooking.id,
          phone: renterPhone,
          channel: paymentChannel,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? 'Payment initiation failed.');
        return;
      }
      setActiveBooking(data.booking as Booking);
      setReceiptInfo({
        receipt: data.rentalTransaction.mpesaReceiptNumber,
        escrowReceipt: data.depositTransaction?.mpesaReceiptNumber,
        notice: data.notificationDispatch,
      });
      setStep('confirmed');
      await onBookingCompleted();
    } catch {
      setError('Payment gateway error. Please retry.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-label={`Book ${vehicle.make} ${vehicle.model}`}
    >
      <div className="bg-white border border-[#E5E7EB] rounded-xl w-full max-w-2xl shadow-xl overflow-hidden my-8">
        <div className="flex items-center justify-between px-6 py-4 border-b border-[#E5E7EB]">
          <div>
            <p className="text-xs text-[#6B7280]">
              {vehicle.city} · {vehicle.plateNumber} · {vehicle.category}
            </p>
            <h2 className="text-lg font-semibold text-[#111827]">
              {vehicle.make} {vehicle.model} ({vehicle.year})
            </h2>
          </div>
          <button
            onClick={onClose}
            className="p-2 text-[#6B7280] hover:text-[#111827] rounded-lg hover:bg-[#F3F4F6] transition-colors"
            aria-label="Close booking dialog"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-6">
          {error && (
            <div className="mb-4 p-3 rounded-lg bg-[#FEF2F2] border border-[#FECACA] text-sm text-[#B91C1C]">
              {error}
            </div>
          )}

          {step === 'configure' && (
            <form onSubmit={handleCreateBooking} className="space-y-5">
              <div>
                <label className="block text-xs font-medium text-[#374151] mb-2">
                  Hire Mode
                </label>
                <div className="flex flex-wrap gap-2">
                  {vehicle.supportedModes.map((mode) => (
                    <button
                      type="button"
                      key={mode}
                      onClick={() => setHireMode(mode)}
                      className={`px-3.5 py-2 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 ${
                        hireMode === mode
                          ? 'bg-[#047857] text-white border-[#047857]'
                          : 'bg-white text-[#374151] border-[#E5E7EB] hover:border-[#9CA3AF]'
                      }`}
                    >
                      {mode}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-[#374151] mb-1.5">
                    Pickup Hub ({vehicle.city})
                  </label>
                  <select
                    value={pickupHub}
                    onChange={(e) => setPickupHub(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-[#E5E7EB] rounded-lg bg-white text-[#111827] focus:outline-none focus:border-[#047857]"
                  >
                    {pickupHubs.map((hub) => (
                      <option key={hub.id} value={hub.name}>
                        {hub.name}
                      </option>
                    ))}
                    <option value={`${vehicle.city} Custom Address Delivery`}>
                      Custom Delivery Address
                    </option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-[#374151] mb-1.5">
                    Return City (One-Way Supported)
                  </label>
                  <select
                    value={dropoffCity}
                    onChange={(e) => handleCityChange(e.target.value as City)}
                    className="w-full px-3 py-2 text-sm border border-[#E5E7EB] rounded-lg bg-white text-[#111827] focus:outline-none focus:border-[#047857]"
                  >
                    <option value="Nairobi">Nairobi</option>
                    <option value="Mombasa">Mombasa</option>
                    <option value="Kisumu">Kisumu</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label className="block text-xs font-medium text-[#374151] mb-1.5">
                    Return Hub
                  </label>
                  <select
                    value={dropoffHub}
                    onChange={(e) => setDropoffHub(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-[#E5E7EB] rounded-lg bg-white text-[#111827] focus:outline-none focus:border-[#047857]"
                  >
                    {dropoffHubs.map((hub) => (
                      <option key={hub.id} value={hub.name}>
                        {hub.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#374151] mb-1.5">
                    Pickup Date
                  </label>
                  <input
                    type="date"
                    value={startDate}
                    onChange={(e) => setStartDate(e.target.value)}
                    required
                    className="w-full px-3 py-2 text-sm border border-[#E5E7EB] rounded-lg bg-white text-[#111827] focus:outline-none focus:border-[#047857]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#374151] mb-1.5">
                    Return Date
                  </label>
                  <input
                    type="date"
                    value={endDate}
                    min={startDate}
                    onChange={(e) => setEndDate(e.target.value)}
                    required
                    className="w-full px-3 py-2 text-sm border border-[#E5E7EB] rounded-lg bg-white text-[#111827] focus:outline-none focus:border-[#047857]"
                  />
                </div>
              </div>

              <div className="pt-2 border-t border-[#E5E7EB]">
                <div className="flex items-center justify-between mb-2">
                  <label className="text-xs font-medium text-[#374151]">
                    Renter NTSA / Passport KYC Profile
                  </label>
                  <button
                    type="button"
                    onClick={onOpenKyc}
                    className="text-xs font-medium text-[#047857] hover:underline"
                  >
                    Submit New KYC
                  </button>
                </div>

                {kycSubmissions.length > 0 && (
                  <select
                    value={selectedKycId}
                    onChange={(e) => handleSelectKyc(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-[#E5E7EB] rounded-lg bg-white text-[#111827] mb-3 focus:outline-none focus:border-[#047857]"
                  >
                    {kycSubmissions.map((k) => (
                      <option key={k.id} value={k.id}>
                        {k.fullName} · {k.userType} ({k.status} · {k.yearsExperience} yrs DL)
                      </option>
                    ))}
                  </select>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-medium text-[#374151] mb-1">
                      Renter Full Name
                    </label>
                    <input
                      type="text"
                      value={renterName}
                      onChange={(e) => setRenterName(e.target.value)}
                      required
                      className="w-full px-3 py-2 text-sm border border-[#E5E7EB] rounded-lg bg-white text-[#111827] focus:outline-none focus:border-[#047857]"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-[#374151] mb-1">
                      Safaricom M-Pesa Phone
                    </label>
                    <input
                      type="tel"
                      value={renterPhone}
                      onChange={(e) => setRenterPhone(e.target.value)}
                      placeholder="0712 345 678"
                      required
                      className="w-full px-3 py-2 text-sm border border-[#E5E7EB] rounded-lg bg-white text-[#111827] font-mono-tabular focus:outline-none focus:border-[#047857]"
                    />
                  </div>
                </div>
              </div>

              <div className="bg-[#F9FAFB] border border-[#E5E7EB] rounded-lg p-4 space-y-2 text-sm">
                <div className="flex justify-between text-[#4B5563]">
                  <span>
                    Base Rental ({days} {days === 1 ? 'day' : 'days'} ×{' '}
                    {formatKes(vehicle.dailyRateKes)})
                    {weeklyDiscountApplied ? ` · ${vehicle.weeklyDiscountPct}% weekly off` : ''}
                  </span>
                  <span className="font-mono-tabular font-medium text-[#111827]">
                    {formatKes(baseSubtotal)}
                  </span>
                </div>
                {chauffeurFee > 0 && (
                  <div className="flex justify-between text-[#4B5563]">
                    <span>Chauffeur Allowance ({days} days)</span>
                    <span className="font-mono-tabular font-medium text-[#111827]">
                      {formatKes(chauffeurFee)}
                    </span>
                  </div>
                )}
                {relocationFee > 0 && (
                  <div className="flex justify-between text-[#4B5563]">
                    <span>
                      One-Way Intercity Relocation ({vehicle.city} → {dropoffCity})
                    </span>
                    <span className="font-mono-tabular font-medium text-[#111827]">
                      {formatKes(relocationFee)}
                    </span>
                  </div>
                )}
                {depositKes > 0 && (
                  <div className="flex justify-between text-[#4B5563]">
                    <span>Refundable Security Deposit (Escrow Hold)</span>
                    <span className="font-mono-tabular font-medium text-[#111827]">
                      {formatKes(depositKes)}
                    </span>
                  </div>
                )}
                <div className="pt-2 border-t border-[#E5E7EB] flex justify-between font-semibold text-[#111827]">
                  <span>Total Due via M-Pesa / Card</span>
                  <span className="font-mono-tabular">{formatKes(totalKes)}</span>
                </div>
              </div>

              {vehicle.blockedDates.length > 0 && (
                <p className="text-xs text-[#6B7280]">
                  Blocked dates on calendar: {vehicle.blockedDates.join(', ')}
                </p>
              )}

              <div className="flex items-center justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-4 py-2 text-sm font-medium text-[#4B5563] hover:text-[#111827]"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={loading}
                  className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-medium text-white bg-[#047857] hover:bg-[#065F46] rounded-lg transition-colors disabled:opacity-60 whitespace-nowrap shrink-0"
                >
                  <span>{loading ? 'Checking Calendar...' : 'Continue to M-Pesa Escrow'}</span>
                  <ArrowRight className="w-4 h-4" />
                </button>
              </div>
            </form>
          )}

          {step === 'pay' && activeBooking && (
            <div className="space-y-5">
              <div className="bg-[#F9FAFB] border border-[#E5E7EB] rounded-lg p-4">
                <p className="text-xs text-[#6B7280]">
                  Agreement Reference · <span className="font-mono-tabular">{activeBooking.agreementCode}</span>
                </p>
                <p className="text-base font-semibold text-[#111827] mt-1">
                  Pay {formatKes(activeBooking.totalChargedKes)}
                </p>
                <p className="text-xs text-[#4B5563] mt-1">
                  Includes {formatKes(activeBooking.depositKes)} refundable security deposit held in escrow until post-trip handover inspection.
                </p>
              </div>

              <div>
                <p className="text-xs font-medium text-[#374151] mb-2">
                  Select Payment Rail
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <button
                    type="button"
                    onClick={() => setPaymentChannel('M-Pesa Express')}
                    className={`flex items-center gap-3 p-4 rounded-lg border text-left transition-colors ${
                      paymentChannel === 'M-Pesa Express'
                        ? 'border-[#047857] bg-[#ECFDF5]/60'
                        : 'border-[#E5E7EB] hover:border-[#9CA3AF]'
                    }`}
                  >
                    <Smartphone className="w-5 h-5 text-[#047857] shrink-0" />
                    <div>
                      <p className="text-sm font-semibold text-[#111827]">M-Pesa Express STK</p>
                      <p className="text-xs text-[#6B7280]">Safaricom Daraja API push to {renterPhone}</p>
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={() => setPaymentChannel('International Card')}
                    className={`flex items-center gap-3 p-4 rounded-lg border text-left transition-colors ${
                      paymentChannel === 'International Card'
                        ? 'border-[#047857] bg-[#ECFDF5]/60'
                        : 'border-[#E5E7EB] hover:border-[#9CA3AF]'
                    }`}
                  >
                    <CreditCard className="w-5 h-5 text-[#111827] shrink-0" />
                    <div>
                      <p className="text-sm font-semibold text-[#111827]">Visa / Mastercard</p>
                      <p className="text-xs text-[#6B7280]">Pesapal / Flutterwave tourist rail</p>
                    </div>
                  </button>
                </div>
              </div>

              <div className="flex items-center justify-between pt-2">
                <span className="inline-flex items-center gap-1.5 text-xs text-[#4B5563]">
                  <ShieldCheck className="w-4 h-4 text-[#047857]" />
                  Automated Escrow Hold Active
                </span>
                <button
                  type="button"
                  onClick={handlePayStkPush}
                  disabled={loading}
                  className="px-5 py-2.5 text-sm font-medium text-white bg-[#047857] hover:bg-[#065F46] rounded-lg transition-colors disabled:opacity-60 whitespace-nowrap shrink-0"
                >
                  {loading
                    ? 'Awaiting STK PIN Confirmation...'
                    : paymentChannel === 'M-Pesa Express'
                      ? `Send M-Pesa STK Push (${formatKes(activeBooking.totalChargedKes)})`
                      : `Authorize Card (${formatKes(activeBooking.totalChargedKes)})`}
                </button>
              </div>
            </div>
          )}

          {step === 'confirmed' && activeBooking && receiptInfo && (
            <div className="space-y-4">
              <div className="flex items-start gap-3 p-4 rounded-lg bg-[#ECFDF5] border border-[#A7F3D0]">
                <CheckCircle2 className="w-5 h-5 text-[#047857] shrink-0 mt-0.5" />
                <div>
                  <h3 className="text-sm font-semibold text-[#065F46]">
                    Booking Confirmed · {activeBooking.agreementCode}
                  </h3>
                  <p className="text-xs text-[#047857] mt-1">{receiptInfo.notice}</p>
                </div>
              </div>

              <div className="border border-[#E5E7EB] rounded-lg divide-y divide-[#E5E7EB] text-sm">
                <div className="flex justify-between px-4 py-3">
                  <span className="text-[#6B7280]">Rental Payment Receipt</span>
                  <span className="font-mono-tabular font-semibold text-[#111827]">
                    {receiptInfo.receipt}
                  </span>
                </div>
                {receiptInfo.escrowReceipt && (
                  <div className="flex justify-between px-4 py-3">
                    <span className="text-[#6B7280]">Escrow Deposit Receipt</span>
                    <span className="font-mono-tabular font-semibold text-[#111827]">
                      {receiptInfo.escrowReceipt} ({formatKes(activeBooking.depositKes)} Held)
                    </span>
                  </div>
                )}
                <div className="flex justify-between px-4 py-3">
                  <span className="text-[#6B7280]">Pickup & Return</span>
                  <span className="text-[#111827] text-right">
                    {activeBooking.pickupHub} → {activeBooking.dropoffHub}
                  </span>
                </div>
              </div>

              <div className="flex justify-end pt-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-5 py-2.5 text-sm font-medium text-white bg-[#111827] hover:bg-[#1F2937] rounded-lg transition-colors"
                >
                  Done — View in My Trips
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
