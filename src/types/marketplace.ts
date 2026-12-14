export type City = 'Nairobi' | 'Mombasa' | 'Kisumu';

export type UserRole = 'renter' | 'host' | 'super_admin';

export interface User {
  id: string;
  role: UserRole;
  fullName: string;
  phone: string;
  email: string;
  passwordHash: string;
  emailVerified: boolean;
  createdAt: string;
}

export type HireMode = 'Self-Drive' | 'Chauffeur-Driven' | 'Airport Transfer';

export type VehicleCategory =
  | 'Economy'
  | 'Mid-Size SUV'
  | '4x4 Safari'
  | 'Van & Minibus';

export interface HubOption {
  id: string;
  city: City;
  name: string;
  code: string;
  type: 'Airport' | 'SGR Terminus' | 'City Hub' | 'Custom';
  deliveryFeeKes: number;
}

export interface Vehicle {
  id: string;
  make: string;
  model: string;
  year: number;
  plateNumber: string;
  city: City;
  hub: string;
  category: VehicleCategory;
  supportedModes: HireMode[];
  dailyRateKes: number;
  weeklyDiscountPct: number;
  chauffeurDailyKes: number;
  securityDepositKes: number;
  minAge: number;
  minLicenseYears: number;
  seats: number;
  transmission: 'Automatic' | 'Manual';
  fuelType: 'Petrol' | 'Diesel' | 'Hybrid';
  imageUrl: string;
  hostId: string;
  hostName: string;
  ntsaInspectionExpiry: string;
  insuranceType: 'Comprehensive' | 'PSV-Compliant';
  logbookVerified: boolean;
  rating: number;
  tripsCount: number;
  blockedDates: string[];
  gpsTrackerId: string;
  lastTelemetry: {
    lat: number;
    lng: number;
    speedKmh: number;
    geofenceStatus: 'Inside Corridor' | 'Border Alert' | 'Speed Alert';
    updatedAt: string;
  };
}

export type KycUserType = 'Kenyan Resident' | 'International Tourist';

export interface KycSubmission {
  /** Set by the server for the renter's own records: resubmit KYC (missing dates or expired licence). */
  needsUpdate?: boolean;
  id: string;
  userId?: string;
  userType: KycUserType;
  fullName: string;
  phone: string;
  email: string;
  idOrPassportNumber: string;
  licenseNumber: string;
  licenseIssueDate: string;
  licenseExpiryDate?: string;
  dateOfBirth?: string;
  yearsExperience: number;
  age: number;
  kraPin?: string;
  idpNumber?: string;
  status: 'pending_review' | 'verified' | 'rejected';
  submittedAt: string;
  notes?: string;
}

export interface MpesaTransaction {
  id: string;
  bookingId: string;
  phone: string;
  amountKes: number;
  channel: 'M-Pesa Express' | 'International Card';
  txType:
    | 'Booking Payment'
    | 'Security Deposit Escrow'
    | 'Deposit Release'
    | 'Host Payout B2C';
  checkoutRequestId: string | null;
  merchantRequestId?: string | null;
  mpesaReceiptNumber: string | null;
  status: 'pending_stk' | 'escrow_held' | 'settled' | 'released' | 'failed';
  createdAt: string;
}

export interface InspectionChecklist {
  id: string;
  bookingId: string;
  stage: 'Pre-Trip' | 'Post-Trip';
  odometerKm: number;
  fuelLevelPct: number;
  spareWheelOk: boolean;
  tireTreadOk: boolean;
  photosChecked: {
    front: boolean;
    rear: boolean;
    leftSide: boolean;
    rightSide: boolean;
    interior: boolean;
    dashboard: boolean;
  };
  damageReported: boolean;
  damageCategory?: 'bodywork' | 'glass' | 'interior' | 'mechanical' | 'tires' | 'other';
  damageSeverity?: 'minor' | 'moderate' | 'severe';
  damageNotes: string;
  renterSignature: string;
  hostSignature: string;
  signedAt: string;
}

export interface Booking {
  id: string;
  agreementCode: string;
  vehicleId: string;
  renterId?: string;
  vehicleTitle: string;
  plateNumber: string;
  renterName: string;
  renterPhone: string;
  kycId?: string;
  city: City;
  dropoffCity: City;
  pickupHub: string;
  dropoffHub: string;
  isOneWay: boolean;
  relocationFeeKes: number;
  deliveryFeeKes: number;
  hireMode: HireMode;
  startDate: string;
  endDate: string;
  days: number;
  baseSubtotalKes: number;
  chauffeurFeeKes: number;
  depositKes: number;
  platformCommissionKes: number;
  totalChargedKes: number;
  depositStatus: 'pending' | 'held_in_escrow' | 'released' | 'claimed';
  depositDeductionKes?: number;
  status:
    | 'awaiting_payment'
    | 'confirmed'
    | 'active_trip'
    | 'completed'
    | 'disputed'
    | 'cancelled';
  createdAt: string;
  preInspection?: InspectionChecklist;
  postInspection?: InspectionChecklist;
}

export interface GpsTelemetryEvent {
  id: string;
  vehicleId: string;
  plateNumber: string;
  city: City;
  lat: number;
  lng: number;
  speedKmh: number;
  geofenceStatus: 'Inside Corridor' | 'Border Alert' | 'Speed Alert';
  timestamp: string;
}

export interface PlatformSettings {
  commissionPct: number;
  nairobiMombasaRelocationKes: number;
  nairobiKisumuRelocationKes: number;
  mombasaKisumuRelocationKes: number;
  minSelfDriveAgeEconomy: number;
  minSelfDriveAge4x4: number;
  minLicenseYears: number;
}

export interface BootstrapPayload {
  hubs: HubOption[];
  vehicles: Vehicle[];
  bookings: Booking[];
  kycSubmissions: KycSubmission[];
  transactions: MpesaTransaction[];
  telemetryEvents: GpsTelemetryEvent[];
  settings: PlatformSettings;
  users: User[];
  auditLogs: AuditLog[];
}

export interface AuditLog {
  id: string;
  action: string;
  actorId?: string;
  actorRole?: string;
  targetType: string;
  targetId: string;
  details?: string;
  createdAt: string;
}

export interface Payout {
  id: string;
  bookingId: string;
  kind: 'host_payout' | 'deposit_refund' | 'payment_refund';
  payeePhone: string;
  amountKes: number;
  status: 'queued' | 'paid' | 'failed' | 'cancelled';
  reference?: string;
  note?: string;
  createdAt: string;
}
