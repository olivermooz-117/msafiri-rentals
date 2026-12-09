import 'dotenv/config';
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { createServer as createViteServer } from 'vite';
import { getRelocationFee, loadDb, saveDb } from './server/store.ts';
import type {
  Booking,
  City,
  GpsTelemetryEvent,
  HireMode,
  InspectionChecklist,
  KycSubmission,
  MpesaTransaction,
  Vehicle,
} from './src/types/marketplace.ts';

const PORT = Number(process.env.PORT ?? 3000);

function enumerateDateRange(startDate: string, endDate: string): string[] {
  const start = new Date(`${startDate}T00:00:00Z`);
  const end = new Date(`${endDate}T00:00:00Z`);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end < start) {
    return [];
  }
  const dates: string[] = [];
  const cursor = new Date(start);
  while (cursor <= end && dates.length < 90) {
    dates.push(cursor.toISOString().slice(0, 10));
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return dates;
}

function generateMpesaReceipt(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let suffix = '';
  for (let i = 0; i < 8; i += 1) {
    suffix += chars[Math.floor(Math.random() * chars.length)];
  }
  return `UL${suffix}`;
}

async function startServer(): Promise<void> {
  const app = express();
  app.use(express.json({ limit: '4mb' }));

  app.get('/api/bootstrap', (_req, res) => {
    const db = loadDb();
    res.json(db);
  });

  app.post('/api/kyc', (req, res) => {
    const db = loadDb();
    const {
      userType,
      fullName,
      phone,
      email,
      idOrPassportNumber,
      licenseNumber,
      licenseIssueDate,
      age,
      kraPin,
      idpNumber,
    } = req.body as Partial<KycSubmission>;

    if (!fullName || !phone || !idOrPassportNumber || !licenseNumber || !licenseIssueDate) {
      res.status(400).json({ error: 'All mandatory KYC and license fields are required.' });
      return;
    }

    const issued = new Date(licenseIssueDate);
    const now = new Date();
    const yearsExperience = Math.max(
      0,
      Math.floor((now.getTime() - issued.getTime()) / (1000 * 60 * 60 * 24 * 365.25))
    );
    const parsedAge = Number(age ?? 25);

    if (yearsExperience < db.settings.minLicenseYears) {
      res.status(422).json({
        error: `NTSA compliance requires at least ${db.settings.minLicenseYears} years of active driving license history (found ${yearsExperience} yrs).`,
      });
      return;
    }
    if (parsedAge < db.settings.minSelfDriveAgeEconomy) {
      res.status(422).json({
        error: `Minimum self-drive age in Kenya is ${db.settings.minSelfDriveAgeEconomy} years.`,
      });
      return;
    }

    const submission: KycSubmission = {
      id: `kyc-${Date.now().toString(36)}`,
      userType: userType ?? 'Kenyan Resident',
      fullName: fullName.trim(),
      phone: phone.trim(),
      email: (email ?? '').trim(),
      idOrPassportNumber: idOrPassportNumber.trim().toUpperCase(),
      licenseNumber: licenseNumber.trim().toUpperCase(),
      licenseIssueDate,
      yearsExperience,
      age: parsedAge,
      kraPin: kraPin?.trim().toUpperCase(),
      idpNumber: idpNumber?.trim().toUpperCase(),
      status: 'Pending Review',
      submittedAt: new Date().toISOString(),
      notes: 'Queued for Super Admin NTSA / Immigration cross-check.',
    };

    db.kycSubmissions.unshift(submission);
    saveDb(db);
    res.status(201).json(submission);
  });

  app.patch('/api/kyc/:id', (req, res) => {
    const db = loadDb();
    const { status, notes } = req.body as {
      status?: 'Pending Review' | 'Verified' | 'Rejected';
      notes?: string;
    };
    const item = db.kycSubmissions.find((k) => k.id === req.params.id);
    if (!item) {
      res.status(404).json({ error: 'KYC record not found.' });
      return;
    }
    if (status) item.status = status;
    if (notes !== undefined) item.notes = notes;
    saveDb(db);
    res.json(item);
  });

  app.post('/api/vehicles', (req, res) => {
    const db = loadDb();
    const body = req.body as Partial<Vehicle>;
    if (!body.make || !body.model || !body.plateNumber || !body.city || !body.dailyRateKes) {
      res.status(400).json({ error: 'Vehicle make, model, NTSA plate, city, and daily rate are required.' });
      return;
    }

    const imageMap: Record<string, string> = {
      Economy: '/src/assets/images/car_mazda_demio_1796819600521.jpg',
      'Mid-Size SUV': '/src/assets/images/car_toyota_rav4_1796819601101.jpg',
      '4x4 Safari': '/src/assets/images/car_land_cruiser_safari_1796819601459.jpg',
      'Van & Minibus': '/src/assets/images/car_toyota_hiace_van_1796819601488.jpg',
    };

    const category = body.category ?? 'Economy';
    const newVehicle: Vehicle = {
      id: `veh-${Date.now().toString(36)}`,
      make: body.make.trim(),
      model: body.model.trim(),
      year: Number(body.year ?? 2022),
      plateNumber: body.plateNumber.trim().toUpperCase(),
      city: body.city as City,
      hub: body.hub ?? `${body.city} Central Hub`,
      category,
      supportedModes: body.supportedModes ?? ['Self-Drive', 'Chauffeur-Driven'],
      dailyRateKes: Number(body.dailyRateKes),
      weeklyDiscountPct: Number(body.weeklyDiscountPct ?? 10),
      chauffeurDailyKes: Number(body.chauffeurDailyKes ?? 2800),
      securityDepositKes: Number(body.securityDepositKes ?? 15000),
      minAge: category === '4x4 Safari' ? 25 : 23,
      minLicenseYears: category === '4x4 Safari' ? 3 : 2,
      seats: Number(body.seats ?? 5),
      transmission: body.transmission ?? 'Automatic',
      fuelType: body.fuelType ?? 'Petrol',
      imageUrl: imageMap[category] ?? imageMap.Economy,
      hostId: 'host-partner',
      hostName: body.hostName ?? 'Partner Fleet Agency',
      ntsaInspectionExpiry: body.ntsaInspectionExpiry ?? '2027-11-30',
      insuranceType: body.insuranceType ?? 'Comprehensive',
      logbookVerified: true,
      rating: 5.0,
      tripsCount: 0,
      blockedDates: [],
      gpsTrackerId: `TRK-KE-${Math.floor(1000 + Math.random() * 9000)}`,
      lastTelemetry: {
        lat: body.city === 'Mombasa' ? -4.0435 : body.city === 'Kisumu' ? -0.0917 : -1.2921,
        lng: body.city === 'Mombasa' ? 39.6682 : body.city === 'Kisumu' ? 34.768 : 36.8219,
        speedKmh: 0,
        geofenceStatus: 'Inside Corridor',
        updatedAt: new Date().toISOString(),
      },
    };

    db.vehicles.unshift(newVehicle);
    saveDb(db);
    res.status(201).json(newVehicle);
  });

  app.patch('/api/vehicles/:id/availability', (req, res) => {
    const db = loadDb();
    const vehicle = db.vehicles.find((v) => v.id === req.params.id);
    if (!vehicle) {
      res.status(404).json({ error: 'Vehicle not found.' });
      return;
    }
    const { date, action } = req.body as { date?: string; action?: 'block' | 'unblock' };
    if (!date) {
      res.status(400).json({ error: 'Date string (YYYY-MM-DD) is required.' });
      return;
    }
    if (action === 'unblock') {
      vehicle.blockedDates = vehicle.blockedDates.filter((d) => d !== date);
    } else if (!vehicle.blockedDates.includes(date)) {
      vehicle.blockedDates.push(date);
      vehicle.blockedDates.sort();
    }
    saveDb(db);
    res.json(vehicle);
  });

  app.post('/api/bookings', (req, res) => {
    const db = loadDb();
    const {
      vehicleId,
      renterName,
      renterPhone,
      kycId,
      pickupHub,
      dropoffCity,
      dropoffHub,
      hireMode,
      startDate,
      endDate,
    } = req.body as {
      vehicleId?: string;
      renterName?: string;
      renterPhone?: string;
      kycId?: string;
      pickupHub?: string;
      dropoffCity?: City;
      dropoffHub?: string;
      hireMode?: HireMode;
      startDate?: string;
      endDate?: string;
    };

    if (!vehicleId || !renterName || !renterPhone || !startDate || !endDate || !hireMode) {
      res.status(400).json({ error: 'Missing required booking fields.' });
      return;
    }

    const vehicle = db.vehicles.find((v) => v.id === vehicleId);
    if (!vehicle) {
      res.status(404).json({ error: 'Selected vehicle not found.' });
      return;
    }

    const requestedDates = enumerateDateRange(startDate, endDate);
    if (requestedDates.length === 0) {
      res.status(400).json({ error: 'End date must be on or after start date.' });
      return;
    }

    const conflict = requestedDates.find((d) => vehicle.blockedDates.includes(d));
    if (conflict) {
      res.status(409).json({
        error: `Vehicle ${vehicle.plateNumber} is unavailable on ${conflict}. Please pick another date range.`,
      });
      return;
    }

    const kyc = kycId ? db.kycSubmissions.find((k) => k.id === kycId) : undefined;
    if (hireMode === 'Self-Drive' && kyc) {
      if (kyc.age < vehicle.minAge) {
        res.status(422).json({
          error: `${vehicle.model} requires minimum renter age ${vehicle.minAge} for Self-Drive.`,
        });
        return;
      }
      if (kyc.yearsExperience < vehicle.minLicenseYears) {
        res.status(422).json({
          error: `${vehicle.model} requires at least ${vehicle.minLicenseYears} years licensed driving experience.`,
        });
        return;
      }
    }

    const days = Math.max(1, requestedDates.length - 1 || 1);
    const discountMultiplier = days >= 7 ? 1 - vehicle.weeklyDiscountPct / 100 : 1;
    const baseSubtotalKes = Math.round(days * vehicle.dailyRateKes * discountMultiplier);
    const chauffeurFeeKes =
      hireMode === 'Chauffeur-Driven' ? days * vehicle.chauffeurDailyKes : 0;
    const targetDropCity = dropoffCity ?? vehicle.city;
    const isOneWay = targetDropCity !== vehicle.city;
    const relocationFeeKes = getRelocationFee(vehicle.city, targetDropCity, db.settings);
    const depositKes = hireMode === 'Airport Transfer' ? 0 : vehicle.securityDepositKes;
    const rentalGross = baseSubtotalKes + chauffeurFeeKes + relocationFeeKes;
    const platformCommissionKes = Math.round(rentalGross * (db.settings.commissionPct / 100));
    const totalChargedKes = rentalGross + depositKes;

    const booking: Booking = {
      id: `bkg-${Date.now().toString(36)}`,
      agreementCode: `MSF-2026-${Math.floor(1000 + Math.random() * 9000)}`,
      vehicleId: vehicle.id,
      vehicleTitle: `${vehicle.make} ${vehicle.model} (${vehicle.year})`,
      plateNumber: vehicle.plateNumber,
      renterName: renterName.trim(),
      renterPhone: renterPhone.trim(),
      kycId,
      city: vehicle.city,
      dropoffCity: targetDropCity,
      pickupHub: pickupHub ?? vehicle.hub,
      dropoffHub: dropoffHub ?? pickupHub ?? vehicle.hub,
      isOneWay,
      relocationFeeKes,
      hireMode,
      startDate,
      endDate,
      days,
      baseSubtotalKes,
      chauffeurFeeKes,
      depositKes,
      platformCommissionKes,
      totalChargedKes,
      depositStatus: depositKes > 0 ? 'Pending' : 'Released',
      status: 'Awaiting Payment',
      createdAt: new Date().toISOString(),
    };

    db.bookings.unshift(booking);
    saveDb(db);
    res.status(201).json(booking);
  });

  app.post('/api/mpesa/stk-push', (req, res) => {
    const db = loadDb();
    const { bookingId, phone, channel } = req.body as {
      bookingId?: string;
      phone?: string;
      channel?: 'M-Pesa Express' | 'International Card';
    };

    const booking = db.bookings.find((b) => b.id === bookingId);
    if (!booking) {
      res.status(404).json({ error: 'Booking not found.' });
      return;
    }

    const sanitizedPhone = (phone ?? booking.renterPhone).replace(/\D/g, '');
    const normalizedPhone = sanitizedPhone.startsWith('0')
      ? `254${sanitizedPhone.slice(1)}`
      : sanitizedPhone.startsWith('254')
        ? sanitizedPhone
        : `254${sanitizedPhone}`;

    if (normalizedPhone.length < 12 && channel !== 'International Card') {
      res.status(400).json({ error: 'Enter a valid Kenyan Safaricom number (e.g. 0712 345 678).' });
      return;
    }

    const rentalAmount = booking.totalChargedKes - booking.depositKes;
    const txChannel = channel ?? 'M-Pesa Express';
    const checkoutRequestId = `ws_CO_${Date.now()}_${Math.floor(100 + Math.random() * 900)}`;

    const rentalTx: MpesaTransaction = {
      id: `tx-${Date.now().toString(36)}-r`,
      bookingId: booking.id,
      phone: normalizedPhone,
      amountKes: rentalAmount,
      channel: txChannel,
      txType: 'Booking Payment',
      checkoutRequestId,
      mpesaReceiptNumber: generateMpesaReceipt(),
      status: 'Settled',
      createdAt: new Date().toISOString(),
    };

    db.transactions.unshift(rentalTx);

    let depositTx: MpesaTransaction | undefined;
    if (booking.depositKes > 0) {
      depositTx = {
        id: `tx-${Date.now().toString(36)}-d`,
        bookingId: booking.id,
        phone: normalizedPhone,
        amountKes: booking.depositKes,
        channel: txChannel,
        txType: 'Security Deposit Escrow',
        checkoutRequestId: `${checkoutRequestId}_ESC`,
        mpesaReceiptNumber: generateMpesaReceipt(),
        status: 'Escrow Held',
        createdAt: new Date().toISOString(),
      };
      db.transactions.unshift(depositTx);
      booking.depositStatus = 'Held in Escrow';
    }

    booking.status = 'Confirmed';

    const vehicle = db.vehicles.find((v) => v.id === booking.vehicleId);
    if (vehicle) {
      const bookedDates = enumerateDateRange(booking.startDate, booking.endDate);
      for (const d of bookedDates) {
        if (!vehicle.blockedDates.includes(d)) {
          vehicle.blockedDates.push(d);
        }
      }
      vehicle.blockedDates.sort();
      vehicle.tripsCount += 1;
    }

    saveDb(db);
    res.json({
      booking,
      checkoutRequestId,
      rentalTransaction: rentalTx,
      depositTransaction: depositTx,
      notificationDispatch: `Digital Hire Agreement ${booking.agreementCode} sent via WhatsApp & Africa's Talking SMS to +${normalizedPhone}.`,
    });
  });

  app.post('/api/bookings/:id/inspections', (req, res) => {
    const db = loadDb();
    const booking = db.bookings.find((b) => b.id === req.params.id);
    if (!booking) {
      res.status(404).json({ error: 'Booking not found.' });
      return;
    }

    const payload = req.body as Partial<InspectionChecklist>;
    if (!payload.stage || payload.odometerKm === undefined || !payload.renterSignature || !payload.hostSignature) {
      res.status(400).json({ error: 'Stage, odometer reading, and both digital signatures are required.' });
      return;
    }

    const checklist: InspectionChecklist = {
      id: `insp-${Date.now().toString(36)}`,
      bookingId: booking.id,
      stage: payload.stage,
      odometerKm: Number(payload.odometerKm),
      fuelLevelPct: Number(payload.fuelLevelPct ?? 100),
      spareWheelOk: Boolean(payload.spareWheelOk ?? true),
      tireTreadOk: Boolean(payload.tireTreadOk ?? true),
      photosChecked: payload.photosChecked ?? {
        front: true,
        rear: true,
        leftSide: true,
        rightSide: true,
        interior: true,
        dashboard: true,
      },
      damageNotes: (payload.damageNotes ?? 'No new scratches or dents observed.').trim(),
      renterSignature: payload.renterSignature.trim(),
      hostSignature: payload.hostSignature.trim(),
      signedAt: new Date().toISOString(),
    };

    if (checklist.stage === 'Pre-Trip') {
      booking.preInspection = checklist;
      booking.status = 'Active Trip';
    } else {
      booking.postInspection = checklist;
      const hasClaim = Boolean(payload.damageNotes && payload.damageNotes.toLowerCase().includes('damage'));
      if (hasClaim) {
        booking.status = 'Disputed';
        booking.depositStatus = 'Claimed';
      } else {
        booking.status = 'Completed';
        if (booking.depositKes > 0 && booking.depositStatus === 'Held in Escrow') {
          booking.depositStatus = 'Released';
          db.transactions.unshift({
            id: `tx-${Date.now().toString(36)}-rel`,
            bookingId: booking.id,
            phone: booking.renterPhone,
            amountKes: booking.depositKes,
            channel: 'M-Pesa Express',
            txType: 'Deposit Release',
            checkoutRequestId: `B2C_REL_${Date.now()}`,
            mpesaReceiptNumber: generateMpesaReceipt(),
            status: 'Released',
            createdAt: new Date().toISOString(),
          });
        }
        const hostNetPayout =
          booking.baseSubtotalKes +
          booking.chauffeurFeeKes +
          booking.relocationFeeKes -
          booking.platformCommissionKes;
        db.transactions.unshift({
          id: `tx-${Date.now().toString(36)}-b2c`,
          bookingId: booking.id,
          phone: '254700112233',
          amountKes: hostNetPayout,
          channel: 'M-Pesa Express',
          txType: 'Host Payout B2C',
          checkoutRequestId: `B2C_HOST_${Date.now()}`,
          mpesaReceiptNumber: generateMpesaReceipt(),
          status: 'Settled',
          createdAt: new Date().toISOString(),
        });
      }
    }

    saveDb(db);
    res.json(booking);
  });

  app.post('/api/webhooks/gps-telemetry', (req, res) => {
    const db = loadDb();
    const { vehicleId, lat, lng, speedKmh, geofenceStatus } = req.body as {
      vehicleId?: string;
      lat?: number;
      lng?: number;
      speedKmh?: number;
      geofenceStatus?: 'Inside Corridor' | 'Border Alert' | 'Speed Alert';
    };

    const vehicle = db.vehicles.find((v) => v.id === vehicleId) ?? db.vehicles[0];
    if (!vehicle) {
      res.status(404).json({ error: 'Vehicle not found for telemetry ingest.' });
      return;
    }

    const nextSpeed = Number(speedKmh ?? Math.floor(40 + Math.random() * 55));
    const status =
      geofenceStatus ?? (nextSpeed > 110 ? 'Speed Alert' : 'Inside Corridor');
    const event: GpsTelemetryEvent = {
      id: `tel-${Date.now().toString(36)}`,
      vehicleId: vehicle.id,
      plateNumber: vehicle.plateNumber,
      city: vehicle.city,
      lat: Number(lat ?? vehicle.lastTelemetry.lat),
      lng: Number(lng ?? vehicle.lastTelemetry.lng),
      speedKmh: nextSpeed,
      geofenceStatus: status,
      timestamp: new Date().toISOString(),
    };

    vehicle.lastTelemetry = {
      lat: event.lat,
      lng: event.lng,
      speedKmh: event.speedKmh,
      geofenceStatus: event.geofenceStatus,
      updatedAt: event.timestamp,
    };

    db.telemetryEvents.unshift(event);
    db.telemetryEvents = db.telemetryEvents.slice(0, 20);
    saveDb(db);
    res.json(event);
  });

  app.patch('/api/admin/settings', (req, res) => {
    const db = loadDb();
    db.settings = {
      ...db.settings,
      ...req.body,
    };
    saveDb(db);
    res.json(db.settings);
  });

  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      const indexFile = path.join(distPath, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Build output not found.');
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Msafiri server running on http://0.0.0.0:${PORT}`);
  });
}

void startServer();
