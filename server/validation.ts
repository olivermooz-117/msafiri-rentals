import { z } from 'zod';

/** A real calendar date in YYYY-MM-DD form (rejects 2026-02-31 and free text). */
const isoDate = (label: string) =>
  z.string().refine((d) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return false;
    const t = new Date(`${d}T00:00:00Z`);
    return !Number.isNaN(t.getTime()) && t.toISOString().slice(0, 10) === d;
  }, `${label} must be a real date (YYYY-MM-DD).`);

export const CitySchema = z.enum(['Nairobi', 'Mombasa', 'Kisumu']);
export const HireModeSchema = z.enum(['Self-Drive', 'Chauffeur-Driven', 'Airport Transfer']);
export const VehicleCategorySchema = z.enum([
  'Economy',
  'Mid-Size SUV',
  '4x4 Safari',
  'Van & Minibus',
]);

export const KycUserTypeSchema = z.enum(['Kenyan Resident', 'International Tourist']);

export const registerSchema = z.object({
  fullName: z.string().min(2, 'Full name is required.').max(100),
  email: z.string().email('Invalid email address.').max(200),
  phone: z.string().min(9, 'Phone number is required.').max(20),
  password: z.string().min(8, 'Password must be at least 8 characters.').max(128),
  role: z.enum(['renter', 'host']).default('renter'),
});

export const loginSchema = z.object({
  phone: z.string().min(1, 'Phone number is required.'),
  password: z.string().min(1, 'Password is required.'),
});

export const kycSubmissionSchema = z.object({
  userType: KycUserTypeSchema,
  fullName: z.string().min(2, 'Full name is required.').max(100),
  phone: z.string().min(9, 'Phone number is required.').max(20),
  email: z.string().email('Invalid email address.').max(200).optional(),
  idOrPassportNumber: z.string().min(2, 'ID or passport number is required.').max(50),
  licenseNumber: z.string().min(2, 'License number is required.').max(50),
  licenseIssueDate: isoDate('License issue date'),
  licenseExpiryDate: isoDate('License expiry date'),
  dateOfBirth: isoDate('Date of birth'),
  kraPin: z.string().max(30).optional(),
  idpNumber: z.string().max(50).optional(),
});

export const kycDecisionSchema = z.object({
  status: z.enum(['verified', 'rejected']),
  notes: z.string().max(1000).optional(),
});

export const vehicleSchema = z.object({
  make: z.string().min(1).max(100),
  model: z.string().min(1).max(100),
  year: z.coerce.number().int().min(1990).max(2100),
  plateNumber: z.string().min(3).max(20),
  city: CitySchema,
  hub: z.string().min(1).max(100),
  category: VehicleCategorySchema,
  dailyRateKes: z.coerce.number().nonnegative().max(1000000),
  weeklyDiscountPct: z.coerce.number().min(0).max(100).default(10),
  chauffeurDailyKes: z.coerce.number().nonnegative().max(1000000).default(2800),
  securityDepositKes: z.coerce.number().nonnegative().max(1000000),
  insuranceType: z.enum(['Comprehensive', 'PSV-Compliant']).default('Comprehensive'),
});

export const availabilityPatchSchema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Date must be YYYY-MM-DD.'),
  action: z.enum(['block', 'unblock']),
});

export const bookingSchema = z.object({
  vehicleId: z.string().min(1, 'Vehicle ID is required.'),
  renterName: z.string().min(2, 'Renter name is required.').max(100),
  renterPhone: z.string().min(9, 'Phone number is required.').max(20),
  kycId: z.string().min(1, 'KYC ID is required for self-drive bookings.').optional(),
  pickupHub: z.string().min(1).max(100),
  dropoffCity: CitySchema,
  dropoffHub: z.string().min(1).max(100),
  hireMode: HireModeSchema,
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Start date must be YYYY-MM-DD.'),
  endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'End date must be YYYY-MM-DD.'),
});

export const DamageCategorySchema = z.enum([
  'bodywork',
  'glass',
  'interior',
  'mechanical',
  'tires',
  'other',
]);

export const DamageSeveritySchema = z.enum(['minor', 'moderate', 'severe']);

export const inspectionSchema = z
  .object({
    stage: z.enum(['Pre-Trip', 'Post-Trip']),
    odometerKm: z.coerce.number().nonnegative().max(9999999),
    fuelLevelPct: z.coerce.number().min(0).max(100),
    spareWheelOk: z.boolean().default(true),
    tireTreadOk: z.boolean().default(true),
    photosChecked: z
      .object({
        front: z.boolean().default(true),
        rear: z.boolean().default(true),
        leftSide: z.boolean().default(true),
        rightSide: z.boolean().default(true),
        interior: z.boolean().default(true),
        dashboard: z.boolean().default(true),
      })
      .default({ front: true, rear: true, leftSide: true, rightSide: true, interior: true, dashboard: true }),
    damageReported: z.boolean().default(false),
    damageCategory: DamageCategorySchema.optional(),
    damageSeverity: DamageSeveritySchema.optional(),
    damageNotes: z.string().max(2000).default(''),
    renterSignature: z.string().min(1, 'Renter signature is required.').max(100),
    hostSignature: z.string().min(1, 'Host signature is required.').max(100),
  })
  .refine(
    (data) => {
      if (!data.damageReported) return true;
      return Boolean(data.damageCategory && data.damageSeverity);
    },
    {
      message: 'Damage category and severity are required when damage is reported.',
      path: ['damageCategory'],
    }
  );

export const settingsPatchSchema = z.object({
  commissionPct: z.coerce.number().min(0).max(100).optional(),
  nairobiMombasaRelocationKes: z.coerce.number().nonnegative().optional(),
  nairobiKisumuRelocationKes: z.coerce.number().nonnegative().optional(),
  mombasaKisumuRelocationKes: z.coerce.number().nonnegative().optional(),
  minSelfDriveAgeEconomy: z.coerce.number().min(18).max(100).optional(),
  minSelfDriveAge4x4: z.coerce.number().min(18).max(100).optional(),
  minLicenseYears: z.coerce.number().min(0).max(20).optional(),
});

export const mpesaStkPushSchema = z.object({
  bookingId: z.string().min(1),
  phone: z.string().min(9).max(20).optional(),
  channel: z.enum(['M-Pesa Express', 'International Card']).default('M-Pesa Express'),
});

export const gpsTelemetrySchema = z.object({
  vehicleId: z.string().min(1, 'Vehicle ID is required.'),
  lat: z.coerce.number().min(-90).max(90, 'Latitude must be between -90 and 90.'),
  lng: z.coerce.number().min(-180).max(180, 'Longitude must be between -180 and 180.'),
  speedKmh: z.coerce.number().min(0).max(300, 'Speed must be between 0 and 300 km/h.'),
  geofenceStatus: z.enum(['Inside Corridor', 'Border Alert', 'Speed Alert']),
  timestamp: z
    .string()
    .refine((ts) => !Number.isNaN(new Date(ts).getTime()), 'Invalid timestamp.')
    .optional(),
});

export type RegisterInput = z.infer<typeof registerSchema>;
export type LoginInput = z.infer<typeof loginSchema>;
export type KycSubmissionInput = z.infer<typeof kycSubmissionSchema>;
export type KycDecisionInput = z.infer<typeof kycDecisionSchema>;
export type VehicleInput = z.infer<typeof vehicleSchema>;
export type AvailabilityPatchInput = z.infer<typeof availabilityPatchSchema>;
export type BookingInput = z.infer<typeof bookingSchema>;
export type InspectionInput = z.infer<typeof inspectionSchema>;
export type DamageCategory = z.infer<typeof DamageCategorySchema>;
export type DamageSeverity = z.infer<typeof DamageSeveritySchema>;
export type SettingsPatchInput = z.infer<typeof settingsPatchSchema>;
export type MpesaStkPushInput = z.infer<typeof mpesaStkPushSchema>;
export type GpsTelemetryInput = z.infer<typeof gpsTelemetrySchema>;

export function validateInput<T>(schema: z.ZodTypeAny, body: unknown): T {
  return schema.parse(body) as T;
}

export const disputeResolveSchema = z.object({
  deductionKes: z.coerce.number().int().nonnegative().max(10000000),
  notes: z.string().max(1000).default(''),
});

export const payoutUpdateSchema = z.object({
  status: z.enum(['paid', 'failed', 'cancelled']),
  reference: z.string().max(100).optional(),
});
