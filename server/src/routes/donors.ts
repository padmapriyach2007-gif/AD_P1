import { Router } from 'express';
import { z } from 'zod';
import { query } from '../db/pool.js';
import { BLOOD_GROUPS, getCompatibleDonorGroups, haversineDistanceKm, isBloodGroup } from '../services/compatibility.js';
import { coarsenDonorCoords } from '../services/privacy.js';

export const donorsRouter = Router();

const donorSchema = z.object({
  fullName: z.string().trim().min(2).max(160),
  bloodGroup: z.enum(BLOOD_GROUPS),
  phone: z.string().trim().min(6).max(40),
  email: z.string().trim().email().optional().nullable().or(z.literal('')),
  city: z.string().trim().max(120).optional().nullable(),
  country: z.string().trim().max(120).optional().nullable(),
  lat: z.number().finite().min(-90).max(90).optional().nullable(),
  lng: z.number().finite().min(-180).max(180).optional().nullable(),
  age: z.number().int().min(16).max(80).optional().nullable(),
  weightKg: z.number().min(30).max(250).optional().nullable(),
  lastDonationDate: z.string().trim().optional().nullable(),
  availableForEmergency: z.boolean().default(true),
  consentNotifications: z.boolean().default(false),
  locationSharingEnabled: z.boolean().default(false),
  preferredContactMethod: z.enum(['Phone Call', 'SMS', 'WhatsApp', 'Email']).optional(),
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

donorsRouter.post('/register', async (req, res, next) => {
  try {
    const parsed = donorSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid donor profile.', details: parsed.error.flatten() });
      return;
    }
    const d = parsed.data;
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
        d.city ?? null,
        d.country ?? null,
        d.lat ?? null,
        d.lng ?? null,
        d.age ?? null,
        d.weightKg ?? null,
        d.lastDonationDate || null,
        d.availableForEmergency,
        d.consentNotifications,
        d.locationSharingEnabled,
      ],
    );
    res.status(201).json({ donor: result.rows[0] });
  } catch (err) {
    next(err);
  }
});

donorsRouter.patch('/:id', async (req, res, next) => {
  try {
    const parsed = donorSchema.partial().safeParse(req.body);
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
