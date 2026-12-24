import { Router } from 'express';
import { z } from 'zod';
import { query } from '../db/pool.js';
import { BLOOD_GROUPS, getCompatibleDonorGroups, haversineDistanceKm, isBloodGroup } from '../services/compatibility.js';
import { assessDonorEligibility } from '../services/lifelink.js';
import { coarsenDonorCoords } from '../services/privacy.js';
import { generateSixDigitOtp, normalizeE164Phone, sendOtpSms } from '../services/smsOtp.js';

export const donorsRouter = Router();

interface OtpChallenge {
  otp: string;
  expiresAt: number;
  sentAt: number;
}
const otpChallenges = new Map<string, OtpChallenge>();
const verifiedPhones = new Map<string, number>();

function normalizePhoneKey(raw: string): string {
  return normalizeE164Phone(raw);
}

const baseDonorObjectSchema = z.object({
  fullName: z.string().trim().min(2, 'Full Name is required.').max(160),
  bloodGroup: z.enum(BLOOD_GROUPS),
  phone: z.string().trim().min(6, 'Valid Mobile Number is required.').max(40),
  age: z.number().int().min(16).max(80),
  weightKg: z.number().min(30).max(250),
  city: z.string().trim().min(2, 'City / Current Location is required.').max(120),
  neverDonated: z.boolean().default(false),
  lastDonationDate: z.string().trim().optional().nullable(),
  consentNotifications: z.boolean().refine((v) => v === true, {
    message: 'Consent to receive emergency donor notifications is required.',
  }),
  // Genuinely optional fields — never block registration
  email: z.string().trim().email().optional().nullable().or(z.literal('')),
  country: z.string().trim().max(120).optional().nullable(),
  altPhone: z.string().trim().max(40).optional().nullable(),
  lat: z.number().finite().min(-90).max(90).optional().nullable(),
  lng: z.number().finite().min(-180).max(180).optional().nullable(),
  availableForEmergency: z.boolean().default(true),
  locationSharingEnabled: z.boolean().default(false),
  preferredContactMethod: z.enum(['Phone Call', 'SMS', 'WhatsApp', 'Email']).optional().nullable(),
  additionalNotes: z.string().trim().max(300).optional().nullable(),
});

const donorSchema = baseDonorObjectSchema.refine(
  (d) => d.neverDonated || Boolean(d.lastDonationDate && d.lastDonationDate.trim().length > 0),
  {
    message: 'Select a Last Donation Date or choose "Never Donated".',
    path: ['lastDonationDate'],
  },
);

donorsRouter.post('/otp/send', async (req, res) => {
  const parsed = z.object({ phone: z.string().trim().min(6).max(40) }).safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Enter a valid mobile number to send OTP.' });
    return;
  }
  const key = normalizePhoneKey(parsed.data.phone);
  const existing = otpChallenges.get(key);
  if (existing && Date.now() - existing.sentAt < 30_000) {
    const waitSec = Math.ceil((30_000 - (Date.now() - existing.sentAt)) / 1000);
    res.status(429).json({ error: `Please wait ${waitSec}s before requesting another OTP.` });
    return;
  }

  const otp = generateSixDigitOtp();
  const sms = await sendOtpSms(parsed.data.phone, otp);
  if (!sms.dispatched && process.env.NODE_ENV === 'production') {
    res.status(503).json({
      sent: false,
      smsDispatched: false,
      provider: sms.provider,
      error: sms.error || 'SMS OTP gateway is not configured on the server.',
    });
    return;
  }

  otpChallenges.set(key, { otp, expiresAt: Date.now() + 5 * 60_000, sentAt: Date.now() });
  res.json({
    sent: true,
    smsDispatched: sms.dispatched,
    provider: sms.provider,
    phone: key,
    expiresInSeconds: 300,
    ...(!sms.dispatched && process.env.NODE_ENV !== 'production'
      ? { verificationCodeHint: otp, notice: sms.error }
      : {}),
  });
});

donorsRouter.post('/otp/verify', (req, res) => {
  const parsed = z
    .object({
      phone: z.string().trim().min(6).max(40),
      otp: z.string().trim().length(6),
    })
    .safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Enter the 6-digit OTP.' });
    return;
  }
  const key = normalizePhoneKey(parsed.data.phone);
  const ch = otpChallenges.get(key);
  if (!ch || ch.expiresAt < Date.now()) {
    res.status(400).json({ error: 'OTP expired or not requested. Request a new OTP.' });
    return;
  }
  if (ch.otp !== parsed.data.otp) {
    res.status(400).json({ error: 'Incorrect OTP. Please try again.' });
    return;
  }
  otpChallenges.delete(key);
  verifiedPhones.set(key, Date.now() + 30 * 60_000);
  res.json({ verified: true });
});

donorsRouter.get('/nearby', async (req, res, next) => {
  try {
    const parsed = z
      .object({
        lat: z.coerce.number().finite().min(-90).max(90),
        lng: z.coerce.number().finite().min(-180).max(180),
        radiusKm: z.coerce.number().finite().min(1).max(100).default(25),
        bloodGroup: z.string().optional(),
      })
      .safeParse(req.query);

    if (!parsed.success) {
      res.status(400).json({ error: 'Valid lat, lng, and radiusKm are required.' });
      return;
    }

    const { lat, lng, radiusKm, bloodGroup } = parsed.data;
    const validGroup = bloodGroup && isBloodGroup(bloodGroup) ? bloodGroup : null;
    const compatible = validGroup ? getCompatibleDonorGroups(validGroup) : [...BLOOD_GROUPS];

    const result = await query<{
      id: string;
      blood_group: string;
      city: string | null;
      country: string | null;
      lat: number;
      lng: number;
      last_donation_date: string | null;
      age: number | null;
      weight_kg: number | null;
      available_for_emergency: boolean;
      updated_at: string;
    }>(
      `SELECT id, blood_group, city, country, lat, lng, last_donation_date, age, weight_kg,
              available_for_emergency, updated_at
       FROM donors
       WHERE location_sharing_enabled = TRUE
         AND consent_notifications = TRUE
         AND available_for_emergency = TRUE
         AND blood_group = ANY($1::text[])
         AND lat IS NOT NULL AND lng IS NOT NULL`,
      [compatible],
    );

    const origin = { lat, lng };
    const nowMs = Date.now();
    const donors = result.rows
      .map((row) => {
        const distKm = haversineDistanceKm(origin, { lat: row.lat, lng: row.lng });
        const approx = coarsenDonorCoords({ lat: row.lat, lng: row.lng });
        const cooldownOk =
          !row.last_donation_date ||
          nowMs - new Date(row.last_donation_date).getTime() >= 90 * 86400000;
        const ageOk = row.age === null || (row.age >= 18 && row.age <= 65);
        const weightOk = row.weight_kg === null || row.weight_kg >= 50;

        return {
          id: row.id,
          bloodGroup: row.blood_group,
          city: row.city,
          country: row.country,
          approximateCoords: { lat: approx.lat, lng: approx.lng },
          approxRadiusMeters: approx.approxRadiusMeters,
          distanceKm: Number(distKm.toFixed(1)),
          availableForEmergency: row.available_for_emergency,
          eligibleNow: cooldownOk && ageOk && weightOk,
          updatedAt: row.updated_at,
        };
      })
      .filter((d) => d.distanceKm <= radiusKm)
      .sort((a, b) => a.distanceKm - b.distanceKm)
      .slice(0, 60);

    res.json({
      privacyNote:
        'Only approximate (~1.2 km) locations of opt-in consenting donors are returned publicly.',
      donors,
    });
  } catch (err) {
    next(err);
  }
});

donorsRouter.patch('/:id/location-sharing', async (req, res, next) => {
  try {
    const parsed = z
      .object({
        locationSharingEnabled: z.boolean(),
        lat: z.number().finite().min(-90).max(90).optional(),
        lng: z.number().finite().min(-180).max(180).optional(),
      })
      .safeParse(req.body);

    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid location sharing update.' });
      return;
    }

    const result = await query(
      `UPDATE donors
       SET location_sharing_enabled = $2,
           lat = COALESCE($3, lat),
           lng = COALESCE($4, lng),
           updated_at = NOW()
       WHERE id = $1
       RETURNING id, location_sharing_enabled AS "locationSharingEnabled", updated_at AS "updatedAt"`,
      [
        req.params.id,
        parsed.data.locationSharingEnabled,
        parsed.data.lat ?? null,
        parsed.data.lng ?? null,
      ],
    );
    if (result.rows.length === 0) {
      res.status(404).json({ error: 'Donor not found.' });
      return;
    }
    res.json({ donor: result.rows[0] });
  } catch (err) {
    next(err);
  }
});

donorsRouter.get('/count', async (_req, res, next) => {
  try {
    const result = await query<{ count: string }>('SELECT COUNT(*)::text AS count FROM donors');
    res.json({ count: Number.parseInt(result.rows[0]?.count || '0', 10) });
  } catch (err) {
    next(err);
  }
});

async function resolveAuthoritativeLastDonation(params: {
  donorId?: string | null;
  phone?: string | null;
  submittedDate?: string | null;
  neverDonated?: boolean;
}): Promise<{ lastDonationDate: string | null; age: number | null; weightKg: number | null }> {
  let dbDate: string | null = null;
  let dbAge: number | null = null;
  let dbWeight: number | null = null;
  let resolvedDonorId = params.donorId || null;

  try {
    if (resolvedDonorId) {
      const dr = await query<{ id: string; last_donation_date: string | null; age: number | null; weight_kg: number | null }>(
        `SELECT id, last_donation_date::text, age, weight_kg FROM donors WHERE id = $1 LIMIT 1`,
        [resolvedDonorId],
      );
      if (dr.rows[0]) {
        dbDate = dr.rows[0].last_donation_date;
        dbAge = dr.rows[0].age;
        dbWeight = dr.rows[0].weight_kg;
      }
    } else if (params.phone) {
      const digits = params.phone.replace(/\D/g, '').slice(-10);
      if (digits.length >= 6) {
        const dr = await query<{ id: string; last_donation_date: string | null; age: number | null; weight_kg: number | null }>(
          `SELECT id, last_donation_date::text, age, weight_kg
           FROM donors
           WHERE REGEXP_REPLACE(phone, '[^0-9]', '', 'g') LIKE '%' || $1
           ORDER BY updated_at DESC
           LIMIT 1`,
          [digits],
        );
        if (dr.rows[0]) {
          resolvedDonorId = dr.rows[0].id;
          dbDate = dr.rows[0].last_donation_date;
          dbAge = dr.rows[0].age;
          dbWeight = dr.rows[0].weight_kg;
        }
      }
    }

    if (resolvedDonorId) {
      const hist = await query<{ latest: string | null }>(
        `SELECT MAX(donated_at)::date::text AS latest FROM donations WHERE donor_id = $1`,
        [resolvedDonorId],
      );
      const histDate = hist.rows[0]?.latest || null;
      if (histDate && (!dbDate || histDate > dbDate)) dbDate = histDate;
    }
  } catch {
    // DB offline — fall back safely to submittedDate
  }

  const submitted = params.neverDonated ? null : params.submittedDate || null;
  let authoritative = dbDate;
  if (submitted && (!authoritative || submitted > authoritative)) {
    authoritative = submitted;
  }
  return { lastDonationDate: authoritative, age: dbAge, weightKg: dbWeight };
}

donorsRouter.get('/eligibility', async (req, res, next) => {
  try {
    const donorId = typeof req.query.donorId === 'string' ? req.query.donorId.trim() : null;
    const phone = typeof req.query.phone === 'string' ? req.query.phone.trim() : null;
    if (!donorId && !phone) {
      res.status(400).json({ error: 'donorId or phone is required.' });
      return;
    }
    const resolved = await resolveAuthoritativeLastDonation({ donorId, phone });
    const eligibility = assessDonorEligibility({
      age: resolved.age ?? 25,
      weightKg: resolved.weightKg ?? 65,
      neverDonated: !resolved.lastDonationDate,
      lastDonationDate: resolved.lastDonationDate,
    });
    res.json({ lastDonationDate: resolved.lastDonationDate, eligibility });
  } catch (err) {
    next(err);
  }
});

donorsRouter.post('/register', async (req, res, next) => {
  try {
    const parsed = donorSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid donor profile.', details: parsed.error.flatten() });
      return;
    }
    const d = parsed.data;
    const phoneKey = normalizePhoneKey(d.phone);
    const verifiedUntil = verifiedPhones.get(phoneKey) ?? 0;
    const phoneOtpVerified = verifiedUntil > Date.now();
    const resolved = await resolveAuthoritativeLastDonation({
      phone: d.phone,
      submittedDate: d.lastDonationDate,
      neverDonated: d.neverDonated,
    });
    const effectiveLastDonation = resolved.lastDonationDate;
    const eligibility = assessDonorEligibility({
      age: d.age,
      weightKg: d.weightKg,
      neverDonated: !effectiveLastDonation && d.neverDonated,
      lastDonationDate: effectiveLastDonation,
    });

    if (eligibility.daysRemaining > 0) {
      res.status(403).json({
        error:
          'You are currently not eligible to donate blood. You must complete the mandatory 90-day interval after your previous donation.',
        eligibility,
      });
      return;
    }

    const result = await query(
      `INSERT INTO donors
        (full_name, blood_group, phone, email, city, country, lat, lng, age, weight_kg, last_donation_date, available_for_emergency, consent_notifications, location_sharing_enabled)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
       RETURNING id, full_name AS "fullName", blood_group AS "bloodGroup", city, country,
                 age, weight_kg AS "weightKg", last_donation_date AS "lastDonationDate",
                 available_for_emergency AS "availableForEmergency", consent_notifications AS "consentNotifications",
                 location_sharing_enabled AS "locationSharingEnabled", created_at AS "createdAt"`,
      [
        d.fullName,
        d.bloodGroup,
        d.phone,
        d.email || null,
        d.city,
        d.country ?? null,
        d.lat ?? null,
        d.lng ?? null,
        d.age,
        d.weightKg,
        effectiveLastDonation,
        d.availableForEmergency,
        d.consentNotifications,
        d.locationSharingEnabled,
      ],
    );
    res.status(201).json({ donor: result.rows[0], eligibility, phoneOtpVerified });
  } catch (err) {
    next(err);
  }
});

donorsRouter.patch('/:id', async (req, res, next) => {
  try {
    const parsed = baseDonorObjectSchema.partial().safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid update fields.' });
      return;
    }
    const d = parsed.data;
    const result = await query(
      `UPDATE donors SET
        full_name = COALESCE($2, full_name),
        blood_group = COALESCE($3, blood_group),
        phone = COALESCE($4, phone),
        city = COALESCE($5, city),
        country = COALESCE($6, country),
        lat = COALESCE($7, lat),
        lng = COALESCE($8, lng),
        age = COALESCE($9, age),
        weight_kg = COALESCE($10, weight_kg),
        last_donation_date = COALESCE($11, last_donation_date),
        available_for_emergency = COALESCE($12, available_for_emergency),
        consent_notifications = COALESCE($13, consent_notifications),
        updated_at = NOW()
       WHERE id = $1
       RETURNING id, full_name AS "fullName", blood_group AS "bloodGroup", city, country,
                 available_for_emergency AS "availableForEmergency", consent_notifications AS "consentNotifications",
                 updated_at AS "updatedAt"`,
      [
        req.params.id,
        d.fullName ?? null,
        d.bloodGroup ?? null,
        d.phone ?? null,
        d.city ?? null,
        d.country ?? null,
        d.lat ?? null,
        d.lng ?? null,
        d.age ?? null,
        d.weightKg ?? null,
        d.lastDonationDate || null,
        d.availableForEmergency ?? null,
        d.consentNotifications ?? null,
      ],
    );
    if (result.rows.length === 0) {
      res.status(404).json({ error: 'Donor not found.' });
      return;
    }
    res.json({ donor: result.rows[0] });
  } catch (err) {
    next(err);
  }
});
