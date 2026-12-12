import { useState } from 'react';
import { X, ShieldCheck } from 'lucide-react';
import type { KycSubmission, KycUserType } from '../types/marketplace';
import { apiRequest } from '../utils/api';

interface KycModalProps {
  kycSubmissions: KycSubmission[];
  csrfToken?: string | null;
  demoMode?: boolean;
  onClose: () => void;
  onSubmitted: () => Promise<void>;
}

export function KycModal({ kycSubmissions, csrfToken, onClose, onSubmitted }: KycModalProps) {
  const [userType, setUserType] = useState<KycUserType>('Kenyan Resident');
  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('07');
  const [email, setEmail] = useState('');
  const [idOrPassportNumber, setIdOrPassportNumber] = useState('');
  const [licenseNumber, setLicenseNumber] = useState('');
  const [licenseIssueDate, setLicenseIssueDate] = useState('2021-04-15');
  const [dateOfBirth, setDateOfBirth] = useState('1995-01-15');
  const [licenseExpiryDate, setLicenseExpiryDate] = useState('2030-04-15');
  const [kraPin, setKraPin] = useState('');
  const [idpNumber, setIdpNumber] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSuccessMsg(null);
    setSubmitting(true);
    try {
      const headers: Record<string, string> = {};
      if (csrfToken) headers['X-CSRF-Token'] = csrfToken;
      const res = await apiRequest('/api/kyc', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          userType,
          fullName,
          phone,
          email,
          idOrPassportNumber,
          licenseNumber,
          licenseIssueDate,
          dateOfBirth,
          licenseExpiryDate,
          kraPin: userType === 'Kenyan Resident' ? kraPin : undefined,
          idpNumber: userType === 'International Tourist' ? idpNumber : undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? 'KYC validation failed.');
        return;
      }
      setSuccessMsg(
        `KYC submitted for ${fullName}. Queued for Super Admin NTSA verification.`
      );
      setFullName('');
      setIdOrPassportNumber('');
      setLicenseNumber('');
      await onSubmitted();
    } catch {
      setError('Unable to reach KYC verification service.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-label="Kenyan KYC and NTSA Verification"
    >
      <div className="bg-white border border-[#E5E7EB] rounded-xl w-full max-w-2xl shadow-xl overflow-hidden my-8">
        <div className="flex items-center justify-between px-6 py-4 border-b border-[#E5E7EB]">
          <div>
            <p className="text-xs text-[#6B7280]">Verify Once · NTSA & Immigration Compliance</p>
            <h2 className="text-lg font-semibold text-[#111827]">
              Renter Identity & Driving License Verification
            </h2>
          </div>
          <button
            onClick={onClose}
            className="p-2 text-[#6B7280] hover:text-[#111827] rounded-lg hover:bg-[#F3F4F6] transition-colors"
            aria-label="Close KYC modal"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-6 space-y-6">
          <div className="flex items-center gap-1 p-1 bg-[#F3F4F6] rounded-lg w-fit">
            {(['Kenyan Resident', 'International Tourist'] as KycUserType[]).map((type) => (
              <button
                key={type}
                type="button"
                onClick={() => setUserType(type)}
                className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  userType === type
                    ? 'bg-white text-[#111827] shadow-sm'
                    : 'text-[#6B7280] hover:text-[#111827]'
                }`}
              >
                {type}
              </button>
            ))}
          </div>

          {error && (
            <div className="p-3 rounded-lg bg-[#FEF2F2] border border-[#FECACA] text-sm text-[#B91C1C]">
              {error}
            </div>
          )}
          {successMsg && (
            <div className="p-3 rounded-lg bg-[#ECFDF5] border border-[#A7F3D0] text-sm text-[#065F46]">
              {successMsg}
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-[#374151] mb-1">
                  Full Legal Name
                </label>
                <input
                  type="text"
                  required
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  placeholder="e.g. Samuel Mwangi"
                  className="w-full px-3 py-2 text-sm border border-[#E5E7EB] rounded-lg focus:outline-none focus:border-[#047857]"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#374151] mb-1">
                  Phone Number (M-Pesa / WhatsApp)
                </label>
                <input
                  type="tel"
                  required
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="0712 345 678"
                  className="w-full px-3 py-2 text-sm border border-[#E5E7EB] rounded-lg font-mono-tabular focus:outline-none focus:border-[#047857]"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div>
                <label className="block text-xs font-medium text-[#374151] mb-1">
                  {userType === 'Kenyan Resident' ? 'National ID / Passport' : 'Passport Number'}
                </label>
                <input
                  type="text"
                  required
                  value={idOrPassportNumber}
                  onChange={(e) => setIdOrPassportNumber(e.target.value)}
                  placeholder={userType === 'Kenyan Resident' ? '34901288' : 'US8912041'}
                  className="w-full px-3 py-2 text-sm border border-[#E5E7EB] rounded-lg font-mono-tabular focus:outline-none focus:border-[#047857]"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#374151] mb-1">
                  {userType === 'Kenyan Resident' ? 'NTSA Smart DL Number' : 'Home License Number'}
                </label>
                <input
                  type="text"
                  required
                  value={licenseNumber}
                  onChange={(e) => setLicenseNumber(e.target.value)}
                  placeholder="NTSA-DL-781203"
                  className="w-full px-3 py-2 text-sm border border-[#E5E7EB] rounded-lg font-mono-tabular focus:outline-none focus:border-[#047857]"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#374151] mb-1">
                  Date of Birth (age is worked out from this)
                </label>
                <input
                  type="date"
                  required
                  value={dateOfBirth}
                  onChange={(e) => setDateOfBirth(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-[#E5E7EB] rounded-lg font-mono-tabular focus:outline-none focus:border-[#047857]"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div>
                <label className="block text-xs font-medium text-[#374151] mb-1">
                  License Issue Date (Min 2 Yrs)
                </label>
                <input
                  type="date"
                  required
                  value={licenseIssueDate}
                  onChange={(e) => setLicenseIssueDate(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-[#E5E7EB] rounded-lg focus:outline-none focus:border-[#047857]"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#374151] mb-1">
                  Licence Expiry Date
                </label>
                <input
                  type="date"
                  required
                  value={licenseExpiryDate}
                  onChange={(e) => setLicenseExpiryDate(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-[#E5E7EB] rounded-lg font-mono-tabular focus:outline-none focus:border-[#047857]"
                />
              </div>
              {userType === 'Kenyan Resident' ? (
                <div>
                  <label className="block text-xs font-medium text-[#374151] mb-1">
                    KRA PIN (Optional / Corporate)
                  </label>
                  <input
                    type="text"
                    value={kraPin}
                    onChange={(e) => setKraPin(e.target.value)}
                    placeholder="A012345678Z"
                    className="w-full px-3 py-2 text-sm border border-[#E5E7EB] rounded-lg font-mono-tabular focus:outline-none focus:border-[#047857]"
                  />
                </div>
              ) : (
                <div>
                  <label className="block text-xs font-medium text-[#374151] mb-1">
                    Intl Driving Permit (IDP)
                  </label>
                  <input
                    type="text"
                    value={idpNumber}
                    onChange={(e) => setIdpNumber(e.target.value)}
                    placeholder="IDP-2026-4412"
                    className="w-full px-3 py-2 text-sm border border-[#E5E7EB] rounded-lg font-mono-tabular focus:outline-none focus:border-[#047857]"
                  />
                </div>
              )}
              <div>
                <label className="block text-xs font-medium text-[#374151] mb-1">
                  Email for Digital Agreement
                </label>
                <input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="driver@example.com"
                  className="w-full px-3 py-2 text-sm border border-[#E5E7EB] rounded-lg focus:outline-none focus:border-[#047857]"
                />
              </div>
            </div>

            <div className="flex items-center justify-between pt-2">
              <span className="inline-flex items-center gap-1.5 text-xs text-[#6B7280]">
                <ShieldCheck className="w-4 h-4 text-[#047857]" />
                Encrypted KYC · NTSA 2-Year Rule Enforced
              </span>
              <button
                type="submit"
                disabled={submitting}
                className="px-5 py-2.5 text-sm font-medium text-white bg-[#047857] hover:bg-[#065F46] rounded-lg transition-colors disabled:opacity-60 whitespace-nowrap shrink-0"
              >
                {submitting ? 'Validating...' : 'Submit KYC for Verification'}
              </button>
            </div>
          </form>

          <div className="pt-4 border-t border-[#E5E7EB]">
            <h3 className="text-xs font-semibold text-[#374151] mb-2">
              Recent Verifications on File
            </h3>
            <div className="divide-y divide-[#E5E7EB] border border-[#E5E7EB] rounded-lg">
              {kycSubmissions.slice(0, 4).map((item) => (
                <div key={item.id} className="flex items-center justify-between px-4 py-2.5 text-xs">
                  <div>
                    <span className="font-medium text-[#111827]">{item.fullName}</span>
                    <span className="text-[#6B7280] ml-2">
                      {item.userType} · {item.licenseNumber} · {item.yearsExperience} yrs DL
                    </span>
                  </div>
                  <span
                    className={`font-medium ${
                      item.status === 'verified'
                        ? 'text-[#047857]'
                        : item.status === 'rejected'
                          ? 'text-[#DC2626]'
                          : 'text-[#D97706]'
                    }`}
                  >
                    {item.status}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
