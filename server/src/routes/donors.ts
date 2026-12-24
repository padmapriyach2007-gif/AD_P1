import { Router } from 'express';
import { z } from 'zod';
import { getPool, query } from '../db/pool.js';
import { requireAuth, requireRole, type AuthenticatedRequest } from '../middleware/auth.js';
import { verifyAuthToken } from '../services/auth.js';
import { BLOOD_GROUPS, getCompatibleDonorGroups, haversineDistanceKm, isBloodGroup } from '../services/compatibility.js';
import {
  applyDonationOutcome,
  computeAdminDashboardSummary,
  detectProfileChangedFields,
  generateUniqueDonorCode,
  maskDonorPhoneForPublic,
} from '../services/donorHistory.js';
import { assessDonorEligibility, type DonorEligibilityStatus } from '../services/lifelink.js';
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

donorsRouter.get('/:id/history', async (req, res, next) => {
  try {
    const donorId = req.params.id;
    let isAuthorizedAdmin = false;
    const authHeader = req.headers.authorization;
    if (authHeader?.startsWith('Bearer ')) {
      try {
        const claims = verifyAuthToken(authHeader.slice(7));
        if (claims?.role === 'admin') isAuthorizedAdmin = true;
      } catch {
        // Non-admin token
      }
    }

    const donorRes = await query<{
      id: string;
      donorCode: string | null;
      fullName: string;
      phone: string;
      email: string | null;
      age: number | null;
      gender: string | null;
      bloodGroup: string;
      city: string | null;
      accountStatus: string | null;
      lastDonationDate: string | null;
      eligibilityStatus: string | null;
      totalSuccessfulDonations: number | null;
      createdAt: string;
    }>(
      `SELECT id, donor_code AS "donorCode", full_name AS "fullName", phone, email, age, gender,
              blood_group AS "bloodGroup", city, account_status AS "accountStatus",
              last_donation_date::text AS "lastDonationDate", eligibility_status AS "eligibilityStatus",
              total_successful_donations AS "totalSuccessfulDonations", created_at AS "createdAt"
       FROM donors WHERE id = $1 LIMIT 1`,
      [donorId],
    );
    if (donorRes.rows.length === 0) {
      res.status(404).json({ error: 'Donor not found.' });
      return;
    }
    const donor = donorRes.rows[0];
    const viewerPhoneMatch =
      typeof req.query.phone === 'string' &&
      req.query.phone.replace(/\D/g, '').slice(-10) === donor.phone.replace(/\D/g, '').slice(-10);
    const canSeePii = isAuthorizedAdmin || viewerPhoneMatch;

    const [regHist, donHist, reqHist, eligHist, notifHist] = await Promise.all([
      query(
        `SELECT id, event_type AS "eventType", changed_fields AS "changedFields", created_at AS "createdAt"
         FROM donor_profile_history WHERE donor_id = $1 ORDER BY created_at DESC LIMIT 50`,
        [donorId],
      ),
      query(
        `SELECT id, blood_group AS "bloodGroup", facility_name AS "facilityName",
                donation_date::text AS "donationDate", donation_status AS "donationStatus",
                next_potential_eligibility_date::text AS "nextEligibleDate",
                screening_status AS "screeningStatus", created_at AS "createdAt"
         FROM donations WHERE donor_id = $1 ORDER BY donation_date DESC, created_at DESC LIMIT 50`,
        [donorId],
      ),
      query(
        `SELECT id, request_id AS "requestId", required_blood_group AS "requiredBloodGroup",
                request_location AS "requestLocation", request_date AS "requestDate",
                donor_response AS "donorResponse", response_timestamp AS "responseTimestamp",
                fulfilment_status AS "fulfilmentStatus"
         FROM donor_request_responses WHERE donor_id = $1 ORDER BY response_timestamp DESC LIMIT 50`,
        [donorId],
      ),
      query(
        `SELECT id, previous_status AS "previousStatus", current_status AS "currentStatus",
                last_donation_date::text AS "lastDonationDate",
                days_since_last_donation AS "daysSinceLastDonation",
                remaining_waiting_days AS "remainingWaitingDays",
                recalculated_at AS "recalculatedAt"
         FROM donor_eligibility_history WHERE donor_id = $1 ORDER BY recalculated_at DESC LIMIT 50`,
        [donorId],
      ),
      query(
        `SELECT id, request_id AS "requestId", channel, message, delivery_status AS "deliveryStatus", sent_at AS "sentAt"
         FROM donor_notifications WHERE donor_id = $1 ORDER BY sent_at DESC LIMIT 50`,
        [donorId],
      ),
    ]);

    res.json({
      donor: {
        ...donor,
        phone: canSeePii ? donor.phone : maskDonorPhoneForPublic(donor.phone),
        email: canSeePii ? donor.email : null,
      },
      registrationHistory: regHist.rows,
      donationHistory: donHist.rows,
      emergencyRequestHistory: reqHist.rows,
      eligibilityHistory: eligHist.rows,
      notificationHistory: notifHist.rows,
    });
  } catch (err) {
    next(err);
  }
});

donorsRouter.post('/:id/donations', async (req, res, next) => {
  try {
    const parsed = z
      .object({
        bloodGroup: z.enum(BLOOD_GROUPS),
        facilityName: z.string().trim().min(2).max(160),
        donationDate: z.string().trim().min(8).max(20),
        status: z.enum(['Scheduled', 'Completed', 'Cancelled', 'Rejected']).default('Completed'),
        screeningOutcome: z.enum(['pending', 'cleared', 'deferred']).default('cleared'),
        notes: z.string().trim().max(300).default(''),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid donation record.' });
      return;
    }

    const pool = getPool();
    if (!pool) {
      res.status(503).json({ error: 'Database pool is not configured.' });
      return;
    }
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const dRes = await client.query<{
        id: string;
        age: number | null;
        weight_kg: number | null;
        last_donation_date: string | null;
        eligibility_status: string | null;
        total_successful_donations: number | null;
      }>(
        `SELECT id, age, weight_kg, last_donation_date::text, eligibility_status, total_successful_donations
         FROM donors WHERE id = $1 FOR UPDATE`,
        [req.params.id],
      );
      if (dRes.rows.length === 0) {
        await client.query('ROLLBACK');
        res.status(404).json({ error: 'Donor not found.' });
        return;
      }
      const cur = dRes.rows[0];
      const outcome = applyDonationOutcome({
        currentLastDonationDate: cur.last_donation_date,
        currentSuccessfulCount: cur.total_successful_donations ?? 0,
        currentEligibilityStatus: (cur.eligibility_status as DonorEligibilityStatus) || 'Medical Screening Required',
        age: cur.age,
        weightKg: cur.weight_kg,
        donation: {
          donorId: req.params.id,
          bloodGroup: parsed.data.bloodGroup,
          facilityName: parsed.data.facilityName,
          donationDate: parsed.data.donationDate,
          status: parsed.data.status,
          screeningOutcome: parsed.data.screeningOutcome,
          notes: parsed.data.notes,
        },
      });

      const ins = await client.query(
        `INSERT INTO donations
          (donor_id, blood_group, facility_name, donation_date, donation_status, screening_status, next_potential_eligibility_date, notes)
         VALUES ($1, $2, $3, $4::date, $5, $6, $7::date, $8)
         RETURNING id, donor_id AS "donorId", blood_group AS "bloodGroup", facility_name AS "facilityName",
                   donation_date::text AS "donationDate", donation_status AS "donationStatus",
                   next_potential_eligibility_date::text AS "nextEligibleDate", screening_status AS "screeningStatus"`,
        [
          req.params.id,
          parsed.data.bloodGroup,
          parsed.data.facilityName,
          parsed.data.donationDate,
          parsed.data.status,
          parsed.data.screeningOutcome,
          outcome.newEligibility.nextEligibleDate,
          parsed.data.notes,
        ],
      );

      if (outcome.shouldUpdateDonorStats) {
        await client.query(
          `UPDATE donors
           SET last_donation_date = $2::date,
               total_successful_donations = $3,
               eligibility_status = $4,
               updated_at = NOW()
           WHERE id = $1`,
          [
            req.params.id,
            outcome.nextLastDonationDate,
            outcome.nextSuccessfulCount,
            outcome.newEligibility.status,
          ],
        );
        await client.query(
          `INSERT INTO donor_eligibility_history
            (donor_id, previous_status, current_status, last_donation_date, days_since_last_donation, remaining_waiting_days)
           VALUES ($1, $2, $3, $4::date, $5, $6)`,
          [
            req.params.id,
            outcome.previousEligibilityStatus,
            outcome.newEligibility.status,
            outcome.nextLastDonationDate,
            outcome.newEligibility.daysSinceLastDonation,
            outcome.newEligibility.daysRemaining,
          ],
        );
      }

      await client.query('COMMIT');
      res.status(201).json({ donation: ins.rows[0], eligibility: outcome.newEligibility });
    } catch (txErr) {
      await client.query('ROLLBACK').catch(() => {});
      throw txErr;
    } finally {
      client.release();
    }
  } catch (err) {
    next(err);
  }
});

donorsRouter.get(
  '/admin/dashboard',
  requireAuth,
  requireRole('admin'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const q = typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase() : '';
      const bg = typeof req.query.bloodGroup === 'string' ? req.query.bloodGroup.trim() : '';

      const [donorsRes, respRes, recentDonRes] = await Promise.all([
        query<{
          id: string;
          donorCode: string | null;
          fullName: string;
          phone: string;
          email: string | null;
          bloodGroup: string;
          city: string | null;
          accountStatus: string | null;
          lastDonationDate: string | null;
          eligibilityStatus: string | null;
          totalSuccessfulDonations: number | null;
          createdAt: string;
        }>(
          `SELECT id, donor_code AS "donorCode", full_name AS "fullName", phone, email,
                  blood_group AS "bloodGroup", city, account_status AS "accountStatus",
                  last_donation_date::text AS "lastDonationDate", eligibility_status AS "eligibilityStatus",
                  total_successful_donations AS "totalSuccessfulDonations", created_at AS "createdAt"
           FROM donors ORDER BY created_at DESC LIMIT 500`,
        ),
        query<{ donorResponse: string; fulfilmentStatus: string }>(
          `SELECT donor_response AS "donorResponse", fulfilment_status AS "fulfilmentStatus" FROM donor_request_responses`,
        ),
        query(
          `SELECT d.id, d.donor_id AS "donorId", dn.donor_code AS "donorCode", dn.full_name AS "donorName",
                  COALESCE(d.blood_group, dn.blood_group) AS "bloodGroup", d.facility_name AS "facilityName",
                  d.donation_date::text AS "donationDate", d.donation_status AS "donationStatus"
           FROM donations d
           JOIN donors dn ON dn.id = d.donor_id
           ORDER BY d.donation_date DESC, d.created_at DESC
           LIMIT 25`,
        ),
      ]);

      const summary = computeAdminDashboardSummary(
        donorsRes.rows.map((r) => ({
          eligibilityStatus: r.eligibilityStatus || 'Medical Screening Required',
          totalSuccessfulDonations: r.totalSuccessfulDonations ?? 0,
        })),
        respRes.rows,
      );

      const filteredDonors = donorsRes.rows.filter((d) => {
        if (bg && bg !== 'All' && d.bloodGroup !== bg) return false;
        if (!q) return true;
        return `${d.donorCode || ''} ${d.id} ${d.fullName} ${d.phone} ${d.bloodGroup} ${d.city || ''}`
          .toLowerCase()
          .includes(q);
      });

      res.json({
        summary,
        donors: filteredDonors,
        recentDonations: recentDonRes.rows,
      });
    } catch (err) {
      next(err);
    }
  },
);

donorsRouter.get(
  '/admin/backup',
  requireAuth,
  requireRole('admin'),
  async (_req: AuthenticatedRequest, res, next) => {
    try {
      const [donors, profileHist, donations, responses, eligHist, notifs] = await Promise.all([
        query('SELECT * FROM donors ORDER BY created_at DESC'),
        query('SELECT * FROM donor_profile_history ORDER BY created_at DESC'),
        query('SELECT * FROM donations ORDER BY created_at DESC'),
        query('SELECT * FROM donor_request_responses ORDER BY response_timestamp DESC'),
        query('SELECT * FROM donor_eligibility_history ORDER BY recalculated_at DESC'),
        query('SELECT * FROM donor_notifications ORDER BY sent_at DESC'),
      ]);
      res.json({
        exportedAt: new Date().toISOString(),
        tables: {
          donors: donors.rows,
          donor_profile_history: profileHist.rows,
          donations: donations.rows,
          donor_request_responses: responses.rows,
          donor_eligibility_history: eligHist.rows,
          donor_notifications: notifs.rows,
        },
      });
    } catch (err) {
      next(err);
    }
  },
);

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
        `SELECT MAX(donation_date)::date::text AS latest
         FROM donations
         WHERE donor_id = $1 AND COALESCE(donation_status, 'Completed') = 'Completed'`,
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

    const pool = getPool();
    if (!pool) {
      res.status(503).json({ error: 'Database pool is not configured.' });
      return;
    }

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const digits = d.phone.replace(/\D/g, '').slice(-10);
      const existingRes = await client.query<{
        id: string;
        donor_code: string | null;
        full_name: string;
        blood_group: string;
        phone: string;
        email: string | null;
        city: string | null;
        eligibility_status: string | null;
        total_successful_donations: number | null;
      }>(
        `SELECT id, donor_code, full_name, blood_group, phone, email, city, eligibility_status, total_successful_donations
         FROM donors
         WHERE REGEXP_REPLACE(phone, '[^0-9]', '', 'g') LIKE '%' || $1
         LIMIT 1`,
        [digits],
      );
      const existing = existingRes.rows[0] ?? null;

      let donorRow;
      if (existing) {
        const donorCode = existing.donor_code || generateUniqueDonorCode(existing.id);
        const upd = await client.query(
          `UPDATE donors SET
            donor_code = $2,
            full_name = $3,
            blood_group = $4,
            phone = $5,
            phone_verified = phone_verified OR $6,
            email = COALESCE($7, email),
            city = $8,
            country = COALESCE($9, country),
            lat = COALESCE($10, lat),
            lng = COALESCE($11, lng),
            age = $12,
            weight_kg = $13,
            last_donation_date = COALESCE($14, last_donation_date),
            available_for_emergency = $15,
            consent_notifications = $16,
            location_sharing_enabled = $17,
            eligibility_status = $18,
            updated_at = NOW()
           WHERE id = $1
           RETURNING id, donor_code AS "donorCode", full_name AS "fullName", blood_group AS "bloodGroup",
                     city, country, age, weight_kg AS "weightKg", last_donation_date::text AS "lastDonationDate",
                     available_for_emergency AS "availableForEmergency", consent_notifications AS "consentNotifications",
                     location_sharing_enabled AS "locationSharingEnabled", account_status AS "accountStatus",
                     eligibility_status AS "eligibilityStatus", total_successful_donations AS "totalSuccessfulDonations",
                     phone_verified AS "phoneVerified", created_at AS "createdAt"`,
          [
            existing.id,
            donorCode,
            d.fullName,
            d.bloodGroup,
            d.phone,
            phoneOtpVerified,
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
            eligibility.status,
          ],
        );
        donorRow = upd.rows[0];

        const diff = detectProfileChangedFields(
          {
            fullName: existing.full_name,
            bloodGroup: existing.blood_group,
            phone: existing.phone,
            email: existing.email,
            city: existing.city,
          },
          {
            fullName: d.fullName,
            bloodGroup: d.bloodGroup,
            phone: d.phone,
            email: d.email || null,
            city: d.city,
          },
        );
        await client.query(
          `INSERT INTO donor_profile_history (donor_id, event_type, previous_data, new_data, changed_fields)
           VALUES ($1, $2, $3::jsonb, $4::jsonb, $5)`,
          [existing.id, diff.eventType, JSON.stringify(existing), JSON.stringify(donorRow), diff.changedFields],
        );
        await client.query(
          `INSERT INTO donor_eligibility_history
            (donor_id, previous_status, current_status, last_donation_date, days_since_last_donation, remaining_waiting_days)
           VALUES ($1, $2, $3, $4, $5, $6)`,
          [
            existing.id,
            existing.eligibility_status,
            eligibility.status,
            effectiveLastDonation,
            eligibility.daysSinceLastDonation,
            eligibility.daysRemaining,
          ],
        );
      } else {
        const donorCode = generateUniqueDonorCode();
        const ins = await client.query(
          `INSERT INTO donors
            (donor_code, full_name, blood_group, phone, phone_verified, email, city, country, lat, lng, age, weight_kg,
             last_donation_date, available_for_emergency, consent_notifications, location_sharing_enabled, eligibility_status)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17)
           RETURNING id, donor_code AS "donorCode", full_name AS "fullName", blood_group AS "bloodGroup",
                     city, country, age, weight_kg AS "weightKg", last_donation_date::text AS "lastDonationDate",
                     available_for_emergency AS "availableForEmergency", consent_notifications AS "consentNotifications",
                     location_sharing_enabled AS "locationSharingEnabled", account_status AS "accountStatus",
                     eligibility_status AS "eligibilityStatus", total_successful_donations AS "totalSuccessfulDonations",
                     phone_verified AS "phoneVerified", created_at AS "createdAt"`,
          [
            donorCode,
            d.fullName,
            d.bloodGroup,
            d.phone,
            phoneOtpVerified,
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
            eligibility.status,
          ],
        );
        donorRow = ins.rows[0];
        await client.query(
          `INSERT INTO donor_profile_history (donor_id, event_type, previous_data, new_data, changed_fields)
           VALUES ($1, 'registration', NULL, $2::jsonb, $3)`,
          [donorRow.id, JSON.stringify(donorRow), ['fullName', 'bloodGroup', 'phone', 'city']],
        );
        await client.query(
          `INSERT INTO donor_eligibility_history
            (donor_id, previous_status, current_status, last_donation_date, days_since_last_donation, remaining_waiting_days)
           VALUES ($1, NULL, $2, $3, $4, $5)`,
          [
            donorRow.id,
            eligibility.status,
            effectiveLastDonation,
            eligibility.daysSinceLastDonation,
            eligibility.daysRemaining,
          ],
        );
      }

      await client.query('COMMIT');
      res.status(existing ? 200 : 201).json({ donor: donorRow, eligibility, phoneOtpVerified });
    } catch (txErr) {
      await client.query('ROLLBACK').catch(() => {});
      throw txErr;
    } finally {
      client.release();
    }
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

donorsRouter.get('/:id/history', async (req, res, next) => {
  try {
    const donorId = req.params.id;
    let isAuthorizedAdmin = false;
    const authHeader = req.headers.authorization;
    if (authHeader?.startsWith('Bearer ')) {
      try {
        const claims = verifyAuthToken(authHeader.slice(7));
        if (claims?.role === 'admin') isAuthorizedAdmin = true;
      } catch {
        // Non-admin token
      }
    }

    const donorRes = await query<{
      id: string;
      donorCode: string | null;
      fullName: string;
      phone: string;
      email: string | null;
      age: number | null;
      gender: string | null;
      bloodGroup: string;
      city: string | null;
      accountStatus: string | null;
      lastDonationDate: string | null;
      eligibilityStatus: string | null;
      totalSuccessfulDonations: number | null;
      createdAt: string;
    }>(
      `SELECT id, donor_code AS "donorCode", full_name AS "fullName", phone, email, age, gender,
              blood_group AS "bloodGroup", city, account_status AS "accountStatus",
              last_donation_date::text AS "lastDonationDate", eligibility_status AS "eligibilityStatus",
              total_successful_donations AS "totalSuccessfulDonations", created_at AS "createdAt"
       FROM donors WHERE id = $1 LIMIT 1`,
      [donorId],
    );
    if (donorRes.rows.length === 0) {
      res.status(404).json({ error: 'Donor not found.' });
      return;
    }
    const donor = donorRes.rows[0];
    const viewerPhoneMatch =
      typeof req.query.phone === 'string' &&
      req.query.phone.replace(/\D/g, '').slice(-10) === donor.phone.replace(/\D/g, '').slice(-10);
    const canSeePii = isAuthorizedAdmin || viewerPhoneMatch;

    const [regHist, donHist, reqHist, eligHist, notifHist] = await Promise.all([
      query(
        `SELECT id, event_type AS "eventType", changed_fields AS "changedFields", created_at AS "createdAt"
         FROM donor_profile_history WHERE donor_id = $1 ORDER BY created_at DESC LIMIT 50`,
        [donorId],
      ),
      query(
        `SELECT id, blood_group AS "bloodGroup", facility_name AS "facilityName",
                donation_date::text AS "donationDate", donation_status AS "donationStatus",
                next_potential_eligibility_date::text AS "nextEligibleDate",
                screening_status AS "screeningStatus", created_at AS "createdAt"
         FROM donations WHERE donor_id = $1 ORDER BY donation_date DESC, created_at DESC LIMIT 50`,
        [donorId],
      ),
      query(
        `SELECT id, request_id AS "requestId", required_blood_group AS "requiredBloodGroup",
                request_location AS "requestLocation", request_date AS "requestDate",
                donor_response AS "donorResponse", response_timestamp AS "responseTimestamp",
                fulfilment_status AS "fulfilmentStatus"
         FROM donor_request_responses WHERE donor_id = $1 ORDER BY response_timestamp DESC LIMIT 50`,
        [donorId],
      ),
      query(
        `SELECT id, previous_status AS "previousStatus", current_status AS "currentStatus",
                last_donation_date::text AS "lastDonationDate",
                days_since_last_donation AS "daysSinceLastDonation",
                remaining_waiting_days AS "remainingWaitingDays",
                recalculated_at AS "recalculatedAt"
         FROM donor_eligibility_history WHERE donor_id = $1 ORDER BY recalculated_at DESC LIMIT 50`,
        [donorId],
      ),
      query(
        `SELECT id, request_id AS "requestId", channel, message, delivery_status AS "deliveryStatus", sent_at AS "sentAt"
         FROM donor_notifications WHERE donor_id = $1 ORDER BY sent_at DESC LIMIT 50`,
        [donorId],
      ),
    ]);

    res.json({
      donor: {
        ...donor,
        phone: canSeePii ? donor.phone : maskDonorPhoneForPublic(donor.phone),
        email: canSeePii ? donor.email : null,
      },
      registrationHistory: regHist.rows,
      donationHistory: donHist.rows,
      emergencyRequestHistory: reqHist.rows,
      eligibilityHistory: eligHist.rows,
      notificationHistory: notifHist.rows,
    });
  } catch (err) {
    next(err);
  }
});

donorsRouter.post('/:id/donations', async (req, res, next) => {
  try {
    const parsed = z
      .object({
        bloodGroup: z.enum(BLOOD_GROUPS),
        facilityName: z.string().trim().min(2).max(160),
        donationDate: z.string().trim().min(8).max(20),
        status: z.enum(['Scheduled', 'Completed', 'Cancelled', 'Rejected']).default('Completed'),
        screeningOutcome: z.enum(['pending', 'cleared', 'deferred']).default('cleared'),
        notes: z.string().trim().max(300).default(''),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid donation record.' });
      return;
    }

    const pool = getPool();
    if (!pool) {
      res.status(503).json({ error: 'Database pool is not configured.' });
      return;
    }
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const dRes = await client.query<{
        id: string;
        age: number | null;
        weight_kg: number | null;
        last_donation_date: string | null;
        eligibility_status: string | null;
        total_successful_donations: number | null;
      }>(
        `SELECT id, age, weight_kg, last_donation_date::text, eligibility_status, total_successful_donations
         FROM donors WHERE id = $1 FOR UPDATE`,
        [req.params.id],
      );
      if (dRes.rows.length === 0) {
        await client.query('ROLLBACK');
        res.status(404).json({ error: 'Donor not found.' });
        return;
      }
      const cur = dRes.rows[0];
      const outcome = applyDonationOutcome({
        currentLastDonationDate: cur.last_donation_date,
        currentSuccessfulCount: cur.total_successful_donations ?? 0,
        currentEligibilityStatus: (cur.eligibility_status as DonorEligibilityStatus) || 'Medical Screening Required',
        age: cur.age,
        weightKg: cur.weight_kg,
        donation: {
          donorId: req.params.id,
          bloodGroup: parsed.data.bloodGroup,
          facilityName: parsed.data.facilityName,
          donationDate: parsed.data.donationDate,
          status: parsed.data.status,
          screeningOutcome: parsed.data.screeningOutcome,
          notes: parsed.data.notes,
        },
      });

      const ins = await client.query(
        `INSERT INTO donations
          (donor_id, blood_group, facility_name, donation_date, donation_status, screening_status, next_potential_eligibility_date, notes)
         VALUES ($1, $2, $3, $4::date, $5, $6, $7::date, $8)
         RETURNING id, donor_id AS "donorId", blood_group AS "bloodGroup", facility_name AS "facilityName",
                   donation_date::text AS "donationDate", donation_status AS "donationStatus",
                   next_potential_eligibility_date::text AS "nextEligibleDate", screening_status AS "screeningStatus"`,
        [
          req.params.id,
          parsed.data.bloodGroup,
          parsed.data.facilityName,
          parsed.data.donationDate,
          parsed.data.status,
          parsed.data.screeningOutcome,
          outcome.newEligibility.nextEligibleDate,
          parsed.data.notes,
        ],
      );

      if (outcome.shouldUpdateDonorStats) {
        await client.query(
          `UPDATE donors
           SET last_donation_date = $2::date,
               total_successful_donations = $3,
               eligibility_status = $4,
               updated_at = NOW()
           WHERE id = $1`,
          [
            req.params.id,
            outcome.nextLastDonationDate,
            outcome.nextSuccessfulCount,
            outcome.newEligibility.status,
          ],
        );
        await client.query(
          `INSERT INTO donor_eligibility_history
            (donor_id, previous_status, current_status, last_donation_date, days_since_last_donation, remaining_waiting_days)
           VALUES ($1, $2, $3, $4::date, $5, $6)`,
          [
            req.params.id,
            outcome.previousEligibilityStatus,
            outcome.newEligibility.status,
            outcome.nextLastDonationDate,
            outcome.newEligibility.daysSinceLastDonation,
            outcome.newEligibility.daysRemaining,
          ],
        );
      }

      await client.query('COMMIT');
      res.status(201).json({ donation: ins.rows[0], eligibility: outcome.newEligibility });
    } catch (txErr) {
      await client.query('ROLLBACK').catch(() => {});
      throw txErr;
    } finally {
      client.release();
    }
  } catch (err) {
    next(err);
  }
});

donorsRouter.get(
  '/admin/dashboard',
  requireAuth,
  requireRole('admin'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const q = typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase() : '';
      const bg = typeof req.query.bloodGroup === 'string' ? req.query.bloodGroup.trim() : '';

      const [donorsRes, respRes, recentDonRes] = await Promise.all([
        query<{
          id: string;
          donorCode: string | null;
          fullName: string;
          phone: string;
          email: string | null;
          bloodGroup: string;
          city: string | null;
          accountStatus: string | null;
          lastDonationDate: string | null;
          eligibilityStatus: string | null;
          totalSuccessfulDonations: number | null;
          createdAt: string;
        }>(
          `SELECT id, donor_code AS "donorCode", full_name AS "fullName", phone, email,
                  blood_group AS "bloodGroup", city, account_status AS "accountStatus",
                  last_donation_date::text AS "lastDonationDate", eligibility_status AS "eligibilityStatus",
                  total_successful_donations AS "totalSuccessfulDonations", created_at AS "createdAt"
           FROM donors ORDER BY created_at DESC LIMIT 500`,
        ),
        query<{ donorResponse: string; fulfilmentStatus: string }>(
          `SELECT donor_response AS "donorResponse", fulfilment_status AS "fulfilmentStatus" FROM donor_request_responses`,
        ),
        query(
          `SELECT d.id, d.donor_id AS "donorId", dn.donor_code AS "donorCode", dn.full_name AS "donorName",
                  COALESCE(d.blood_group, dn.blood_group) AS "bloodGroup", d.facility_name AS "facilityName",
                  d.donation_date::text AS "donationDate", d.donation_status AS "donationStatus"
           FROM donations d
           JOIN donors dn ON dn.id = d.donor_id
           ORDER BY d.donation_date DESC, d.created_at DESC
           LIMIT 25`,
        ),
      ]);

      const summary = computeAdminDashboardSummary(
        donorsRes.rows.map((r) => ({
          eligibilityStatus: r.eligibilityStatus || 'Medical Screening Required',
          totalSuccessfulDonations: r.totalSuccessfulDonations ?? 0,
        })),
        respRes.rows,
      );

      const filteredDonors = donorsRes.rows.filter((d) => {
        if (bg && bg !== 'All' && d.bloodGroup !== bg) return false;
        if (!q) return true;
        return `${d.donorCode || ''} ${d.id} ${d.fullName} ${d.phone} ${d.bloodGroup} ${d.city || ''}`
          .toLowerCase()
          .includes(q);
      });

      res.json({
        summary,
        donors: filteredDonors,
        recentDonations: recentDonRes.rows,
      });
    } catch (err) {
      next(err);
    }
  },
);

donorsRouter.get(
  '/admin/backup',
  requireAuth,
  requireRole('admin'),
  async (_req: AuthenticatedRequest, res, next) => {
    try {
      const [donors, profileHist, donations, responses, eligHist, notifs] = await Promise.all([
        query('SELECT * FROM donors ORDER BY created_at DESC'),
        query('SELECT * FROM donor_profile_history ORDER BY created_at DESC'),
        query('SELECT * FROM donations ORDER BY created_at DESC'),
        query('SELECT * FROM donor_request_responses ORDER BY response_timestamp DESC'),
        query('SELECT * FROM donor_eligibility_history ORDER BY recalculated_at DESC'),
        query('SELECT * FROM donor_notifications ORDER BY sent_at DESC'),
      ]);
      res.json({
        exportedAt: new Date().toISOString(),
        tables: {
          donors: donors.rows,
          donor_profile_history: profileHist.rows,
          donations: donations.rows,
          donor_request_responses: responses.rows,
          donor_eligibility_history: eligHist.rows,
          donor_notifications: notifs.rows,
        },
      });
    } catch (err) {
      next(err);
    }
  },
);
