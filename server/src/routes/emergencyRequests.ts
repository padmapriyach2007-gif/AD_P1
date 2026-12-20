import { Router } from 'express';
import { z } from 'zod';
import type { Server as SocketIOServer } from 'socket.io';
import { query } from '../db/pool.js';
import { verifyApiKey } from '../middleware/security.js';
import {
  BLOOD_GROUPS,
  getCompatibleDonorGroups,
  haversineDistanceKm,
} from '../services/compatibility.js';

export function createEmergencyRequestsRouter(io: SocketIOServer) {
  const router = Router();

  const createSchema = z.object({
    patientName: z.string().trim().min(2).max(160),
    bloodGroup: z.enum(BLOOD_GROUPS),
    unitsNeeded: z.number().int().min(1).max(50),
    urgency: z.enum(['Critical', 'Urgent', 'Scheduled']),
    hospitalName: z.string().trim().min(2).max(200),
    hospitalPlaceId: z.string().trim().max(200).optional().nullable(),
    locationText: z.string().trim().min(2).max(320),
    city: z.string().trim().max(120).optional().nullable(),
    country: z.string().trim().max(120).optional().nullable(),
    lat: z.number().finite().min(-90).max(90),
    lng: z.number().finite().min(-180).max(180),
    contactPhone: z.string().trim().min(6).max(40),
    notes: z.string().trim().max(1000).default(''),
    matchRadiusKm: z.number().min(5).max(100).default(25),
  });

  router.get('/', async (_req, res, next) => {
    try {
      const reqResult = await query(
        `SELECT id, patient_name AS "patientName", blood_group AS "bloodGroup",
                units_needed AS "unitsNeeded", urgency, hospital_name AS "hospitalName",
                hospital_place_id AS "hospitalPlaceId", location_text AS "locationText",
                city, country, lat, lng, contact_phone AS "contactPhone",
                notes, status, created_at AS "createdAt", updated_at AS "updatedAt"
         FROM emergency_requests
         ORDER BY created_at DESC
         LIMIT 100`,
      );

      const ids = reqResult.rows.map((r) => r.id as string);
      const responsesByReq = new Map<string, unknown[]>();
      if (ids.length > 0) {
        const respResult = await query(
          `SELECT id, request_id AS "requestId", responder_type AS "responderType",
                  blood_bank_id AS "bloodBankId", responder_name AS "responderName",
                  status, units_offered AS "unitsOffered", contact_phone AS "contactPhone",
                  message, created_at AS "createdAt"
           FROM request_responses
           WHERE request_id = ANY($1::uuid[])
           ORDER BY created_at DESC`,
          [ids],
        );
        for (const row of respResult.rows) {
          const list = responsesByReq.get(row.requestId as string) ?? [];
          list.push(row);
          responsesByReq.set(row.requestId as string, list);
        }
      }

      const requests = reqResult.rows.map((row) => ({
        ...row,
        coords: { lat: row.lat, lng: row.lng },
        responses: responsesByReq.get(row.id as string) ?? [],
      }));

      res.json({ requests });
    } catch (err) {
      next(err);
    }
  });

  router.post('/', async (req, res, next) => {
    try {
      const parsed = createSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid emergency request.', details: parsed.error.flatten() });
        return;
      }

      const d = parsed.data;
      const inserted = await query<{
        id: string;
        createdAt: string;
      }>(
        `INSERT INTO emergency_requests
          (patient_name, blood_group, units_needed, urgency, hospital_name, hospital_place_id, location_text, city, country, lat, lng, contact_phone, notes)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
         RETURNING id, created_at AS "createdAt"`,
        [
          d.patientName,
          d.bloodGroup,
          d.unitsNeeded,
          d.urgency,
          d.hospitalName,
          d.hospitalPlaceId ?? null,
          d.locationText,
          d.city ?? null,
          d.country ?? null,
          d.lat,
          d.lng,
          d.contactPhone,
          d.notes,
        ],
      );

      const requestId = inserted.rows[0].id;
      const createdAt = inserted.rows[0].createdAt;
      const compatibleGroups = getCompatibleDonorGroups(d.bloodGroup);
      const origin = { lat: d.lat, lng: d.lng };

      // 1. Find nearby eligible, consenting, compatible donors
      const donorRows = await query<{
        id: string;
        full_name: string;
        blood_group: string;
        lat: number;
        lng: number;
        last_donation_date: string | null;
        age: number | null;
        weight_kg: number | null;
      }>(
        `SELECT id, full_name, blood_group, lat, lng, last_donation_date, age, weight_kg
         FROM donors
         WHERE available_for_emergency = TRUE
           AND consent_notifications = TRUE
           AND blood_group = ANY($1::text[])
           AND lat IS NOT NULL AND lng IS NOT NULL`,
        [compatibleGroups],
      );

      const nowMs = Date.now();
      const matchedDonors = donorRows.rows
        .filter((donor) => {
          const ageOk = donor.age === null || (donor.age >= 18 && donor.age <= 65);
          const weightOk = donor.weight_kg === null || donor.weight_kg >= 50;
          const cooldownOk =
            !donor.last_donation_date ||
            nowMs - new Date(donor.last_donation_date).getTime() >= 90 * 86400000;
          return ageOk && weightOk && cooldownOk;
        })
        .map((donor) => ({
          id: donor.id,
          bloodGroup: donor.blood_group,
          distanceKm: haversineDistanceKm(origin, { lat: donor.lat, lng: donor.lng }),
        }))
        .filter((donor) => donor.distanceKm <= d.matchRadiusKm)
        .sort((a, b) => a.distanceKm - b.distanceKm);

      // 2. Find nearby registered blood banks
      const bankRows = await query<{
        id: string;
        name: string;
        address: string;
        phone: string | null;
        lat: number;
        lng: number;
      }>('SELECT id, name, address, phone, lat, lng FROM blood_banks');

      const matchedBanks = bankRows.rows
        .map((bank) => ({
          ...bank,
          distanceKm: haversineDistanceKm(origin, { lat: bank.lat, lng: bank.lng }),
        }))
        .filter((bank) => bank.distanceKm <= d.matchRadiusKm)
        .sort((a, b) => a.distanceKm - b.distanceKm);

      // Persist notification audit records
      for (const donor of matchedDonors) {
        await query(
          `INSERT INTO emergency_notifications (request_id, recipient_type, donor_id, distance_km, message)
           VALUES ($1, 'donor', $2, $3, $4)`,
          [
            requestId,
            donor.id,
            donor.distanceKm,
            `Urgent ${d.bloodGroup} blood request (${d.unitsNeeded} unit(s)) at ${d.hospitalName} (~${donor.distanceKm.toFixed(1)} km away).`,
          ],
        );
        io.to(`donor:${donor.id}`).emit('donor:notification', {
          requestId,
          bloodGroup: d.bloodGroup,
          urgency: d.urgency,
          unitsNeeded: d.unitsNeeded,
          hospitalName: d.hospitalName,
          distanceKm: donor.distanceKm,
          createdAt,
        });
      }

      for (const bank of matchedBanks) {
        await query(
          `INSERT INTO emergency_notifications (request_id, recipient_type, blood_bank_id, distance_km, message)
           VALUES ($1, 'blood_bank', $2, $3, $4)`,
          [
            requestId,
            bank.id,
            bank.distanceKm,
            `Emergency ${d.bloodGroup} request (${d.unitsNeeded} unit(s)) at ${d.hospitalName}.`,
          ],
        );
        io.to(`bank:${bank.id}`).emit('bloodbank:alert', {
          requestId,
          bloodGroup: d.bloodGroup,
          urgency: d.urgency,
          unitsNeeded: d.unitsNeeded,
          hospitalName: d.hospitalName,
          distanceKm: bank.distanceKm,
          createdAt,
        });
      }

      const payload = {
        id: requestId,
        patientName: d.patientName,
        bloodGroup: d.bloodGroup,
        unitsNeeded: d.unitsNeeded,
        urgency: d.urgency,
        hospitalName: d.hospitalName,
        hospitalPlaceId: d.hospitalPlaceId ?? null,
        locationText: d.locationText,
        city: d.city ?? null,
        country: d.country ?? null,
        coords: origin,
        contactPhone: d.contactPhone,
        notes: d.notes,
        status: 'Active',
        createdAt,
        responses: [],
      };

      io.emit('emergency:created', payload);

      res.status(201).json({
        request: payload,
        matchedDonorCount: matchedDonors.length,
        matchedBloodBanks: matchedBanks,
      });
    } catch (err) {
      next(err);
    }
  });

  router.patch('/:id/status', async (req, res, next) => {
    try {
      const parsed = z
        .object({ status: z.enum(['Active', 'Fulfilled', 'Cancelled']) })
        .safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid status.' });
        return;
      }

      const result = await query(
        `UPDATE emergency_requests
         SET status = $2, updated_at = NOW()
         WHERE id = $1
         RETURNING id, status, updated_at AS "updatedAt"`,
        [req.params.id, parsed.data.status],
      );
      if (result.rows.length === 0) {
        res.status(404).json({ error: 'Emergency request not found.' });
        return;
      }
      io.emit('emergency:updated', result.rows[0]);
      res.json({ request: result.rows[0] });
    } catch (err) {
      next(err);
    }
  });

  const respondSchema = z.object({
    responderType: z.enum(['blood_bank', 'donor']),
    bloodBankId: z.string().uuid().optional(),
    donorId: z.string().uuid().optional(),
    responderName: z.string().trim().min(2).max(160),
    status: z.enum(['offered', 'accepted', 'declined']),
    unitsOffered: z.number().int().min(0).max(50).optional(),
    contactPhone: z.string().trim().max(40).optional(),
    message: z.string().trim().max(500).default(''),
  });

  router.post('/:id/respond', async (req, res, next) => {
    try {
      const parsed = respondSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid response payload.', details: parsed.error.flatten() });
        return;
      }

      const d = parsed.data;
      if (d.responderType === 'blood_bank') {
        const secret = req.header('x-blood-bank-key') || '';
        if (!d.bloodBankId || !secret) {
          res.status(401).json({
            error: 'Authorized blood bank responses require bloodBankId and x-blood-bank-key header.',
          });
          return;
        }
        const bankRes = await query<{ api_key_hash: string }>(
          'SELECT api_key_hash FROM blood_banks WHERE id = $1',
          [d.bloodBankId],
        );
        if (bankRes.rows.length === 0) {
          res.status(404).json({ error: 'Blood bank not found.' });
          return;
        }
        if (!verifyApiKey(secret, bankRes.rows[0].api_key_hash)) {
          res.status(403).json({ error: 'Invalid blood bank API key.' });
          return;
        }
      }

      const inserted = await query(
        `INSERT INTO request_responses
          (request_id, responder_type, blood_bank_id, donor_id, responder_name, status, units_offered, contact_phone, message)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
         RETURNING id, request_id AS "requestId", responder_type AS "responderType",
                   blood_bank_id AS "bloodBankId", responder_name AS "responderName",
                   status, units_offered AS "unitsOffered", contact_phone AS "contactPhone",
                   message, created_at AS "createdAt"`,
        [
          req.params.id,
          d.responderType,
          d.bloodBankId ?? null,
          d.donorId ?? null,
          d.responderName,
          d.status,
          d.unitsOffered ?? null,
          d.contactPhone ?? null,
          d.message,
        ],
      );

      io.emit('emergency:response', inserted.rows[0]);
      res.status(201).json({ response: inserted.rows[0] });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
