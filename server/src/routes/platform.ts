import { Router } from 'express';
import { z } from 'zod';
import type { Server as SocketIOServer } from 'socket.io';
import { query } from '../db/pool.js';
import { env } from '../config/env.js';
import { BLOOD_GROUPS } from '../services/compatibility.js';
import { coarsenDonorCoords } from '../services/privacy.js';
import {
  assessDonorEligibility,
  calculateEligibility,
  classifyStockLevel,
  computeExpiryStatus,
  sortBatchesFEFO,
  suggestRedistributions,
  type BloodComponentType,
} from '../services/lifelink.js';
import { requireAuth, requireRole, type AuthenticatedRequest } from '../middleware/auth.js';

const COMPONENT_TYPES = ['Whole Blood', 'PRBC', 'Platelets', 'Plasma'] as const;

export function createPlatformRouter(io: SocketIOServer) {
  const router = Router();

  // ---- Batch Inventory Management (FEFO + Expiry Prevention) ----
  router.get('/inventory', async (req, res, next) => {
    try {
      const includeExpired = req.query.includeExpired === 'true';
      const bloodGroup = typeof req.query.bloodGroup === 'string' ? req.query.bloodGroup : null;
      const componentType =
        typeof req.query.componentType === 'string' ? req.query.componentType : null;

      const params: unknown[] = [];
      const clauses: string[] = [];
      if (bloodGroup && (BLOOD_GROUPS as readonly string[]).includes(bloodGroup)) {
        params.push(bloodGroup);
        clauses.push(`b.blood_group = $${params.length}`);
      }
      if (componentType && (COMPONENT_TYPES as readonly string[]).includes(componentType)) {
        params.push(componentType);
        clauses.push(`b.component_type = $${params.length}`);
      }

      const whereSql = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
      const rowsRes = await query<{
        id: string;
        bloodBankId: string;
        bloodBankName: string;
        city: string | null;
        batchCode: string;
        bloodGroup: (typeof BLOOD_GROUPS)[number];
        componentType: BloodComponentType;
        unitsAvailable: number;
        collectionDate: string;
        expiryDate: string;
        status: string;
        updatedAt: string;
      }>(
        `SELECT b.id, b.blood_bank_id AS "bloodBankId", bb.name AS "bloodBankName", bb.city,
                b.batch_code AS "batchCode", b.blood_group AS "bloodGroup",
                b.component_type AS "componentType", b.units_available AS "unitsAvailable",
                b.collection_date::text AS "collectionDate", b.expiry_date::text AS "expiryDate",
                b.status, b.updated_at AS "updatedAt"
         FROM blood_inventory_batches b
         JOIN blood_banks bb ON bb.id = b.blood_bank_id
         ${whereSql}
         ORDER BY b.expiry_date ASC`,
        params,
      );

      const ordered = sortBatchesFEFO(rowsRes.rows, includeExpired).map((batch) => {
        const exp = computeExpiryStatus(batch.expiryDate);
        return {
          ...batch,
          expiryStatus: exp.status,
          daysToExpiry: exp.daysToExpiry,
          stockLevel: classifyStockLevel(batch.unitsAvailable),
        };
      });

      const redistributionSuggestions = suggestRedistributions(rowsRes.rows);
      res.json({ batches: ordered, redistributionSuggestions });
    } catch (err) {
      next(err);
    }
  });

  const batchCreateSchema = z.object({
    bloodBankId: z.string().uuid(),
    batchCode: z.string().trim().min(3).max(60),
    bloodGroup: z.enum(BLOOD_GROUPS),
    componentType: z.enum(COMPONENT_TYPES),
    unitsAvailable: z.number().int().min(0).max(500),
    collectionDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    expiryDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  });

  router.post(
    '/inventory',
    requireAuth,
    requireRole('blood_bank', 'admin'),
    async (req: AuthenticatedRequest, res, next) => {
      try {
        const parsed = batchCreateSchema.safeParse(req.body);
        if (!parsed.success) {
          res.status(400).json({ error: 'Invalid blood batch payload.', details: parsed.error.flatten() });
          return;
        }
        const d = parsed.data;
        if (new Date(d.expiryDate).getTime() < new Date(d.collectionDate).getTime()) {
          res.status(400).json({ error: 'Expiry date cannot precede collection date.' });
          return;
        }

        const inserted = await query(
          `INSERT INTO blood_inventory_batches
            (blood_bank_id, batch_code, blood_group, component_type, units_available, collection_date, expiry_date, verified_by)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
           RETURNING id, batch_code AS "batchCode", blood_group AS "bloodGroup",
                     component_type AS "componentType", units_available AS "unitsAvailable",
                     collection_date::text AS "collectionDate", expiry_date::text AS "expiryDate", status`,
          [
            d.bloodBankId,
            d.batchCode,
            d.bloodGroup,
            d.componentType,
            d.unitsAvailable,
            d.collectionDate,
            d.expiryDate,
            req.user!.email,
          ],
        );

        await query(
          `INSERT INTO audit_logs (user_id, user_role, action, entity_type, entity_id, details)
           VALUES ($1,$2,'INVENTORY_BATCH_ADDED','blood_inventory_batch',$3,$4::jsonb)`,
          [req.user!.sub, req.user!.role, inserted.rows[0].id, JSON.stringify(d)],
        );

        io.emit('inventory:updated', {
          bloodBankId: d.bloodBankId,
          bloodBankName: 'Verified Blood Bank',
          bloodGroup: d.bloodGroup,
        });
        res.status(201).json({ batch: inserted.rows[0] });
      } catch (err) {
        next(err);
      }
    },
  );

  // ---- Campaigns ----
  router.get('/campaigns', async (_req, res, next) => {
    try {
      const result = await query(
        `SELECT id, title, description, blood_group AS "bloodGroup",
                component_type AS "componentType", required_units AS "requiredUnits",
                fulfilled_units AS "fulfilledUnits", hospital_name AS "hospitalName",
                location_text AS "locationText", city, urgency,
                start_date::text AS "startDate", end_date::text AS "endDate",
                status, response_count AS "responseCount", created_at AS "createdAt"
         FROM campaigns
         ORDER BY created_at DESC`,
      );
      res.json({ campaigns: result.rows });
    } catch (err) {
      next(err);
    }
  });

  const campaignSchema = z.object({
    title: z.string().trim().min(4).max(160),
    description: z.string().trim().max(800).default(''),
    bloodGroup: z.enum(BLOOD_GROUPS),
    componentType: z.enum(COMPONENT_TYPES).default('Whole Blood'),
    requiredUnits: z.number().int().min(1).max(200),
    hospitalName: z.string().trim().min(2).max(160),
    locationText: z.string().trim().min(2).max(240),
    city: z.string().trim().max(120).optional(),
    urgency: z.enum(['Critical', 'High', 'Medium', 'Normal']).default('High'),
    startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  });

  router.post(
    '/campaigns',
    requireAuth,
    requireRole('admin', 'blood_bank'),
    async (req: AuthenticatedRequest, res, next) => {
      try {
        const parsed = campaignSchema.safeParse(req.body);
        if (!parsed.success) {
          res.status(400).json({ error: 'Invalid campaign details.', details: parsed.error.flatten() });
          return;
        }
        const d = parsed.data;
        const inserted = await query(
          `INSERT INTO campaigns
            (created_by, title, description, blood_group, component_type, required_units, hospital_name, location_text, city, urgency, start_date, end_date)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
           RETURNING *`,
          [
            req.user!.sub,
            d.title,
            d.description,
            d.bloodGroup,
            d.componentType,
            d.requiredUnits,
            d.hospitalName,
            d.locationText,
            d.city ?? null,
            d.urgency,
            d.startDate,
            d.endDate,
          ],
        );
        io.emit('campaign:created', inserted.rows[0]);
        res.status(201).json({ campaign: inserted.rows[0] });
      } catch (err) {
        next(err);
      }
    },
  );

  router.patch('/campaigns/:id/pledge', async (req, res, next) => {
    try {
      const units = Math.max(0, Math.min(20, Number(req.body?.units ?? 1)));
      const updated = await query(
        `UPDATE campaigns
         SET response_count = response_count + 1,
             fulfilled_units = LEAST(required_units, fulfilled_units + $2),
             status = CASE WHEN fulfilled_units + $2 >= required_units THEN 'fulfilled' ELSE status END
         WHERE id = $1 AND status = 'active'
         RETURNING id, required_units AS "requiredUnits", fulfilled_units AS "fulfilledUnits",
                   response_count AS "responseCount", status`,
        [req.params.id, units],
      );
      if (updated.rows.length === 0) {
        res.status(404).json({ error: 'Active campaign not found.' });
        return;
      }
      io.emit('campaign:updated', updated.rows[0]);
      res.json({ campaign: updated.rows[0] });
    } catch (err) {
      next(err);
    }
  });

  // ---- Live Donor Response Tracking (prevents duplicates!) ----
  const donorRespSchema = z.object({
    donorId: z.string().uuid(),
    responseType: z.enum(['coming', 'contact_me', 'not_available', 'maybe_later']),
    estimatedArrivalMinutes: z.number().int().min(1).max(360).optional(),
    message: z.string().trim().max(400).default(''),
  });

  router.post('/requests/:id/donor-response', async (req, res, next) => {
    try {
      const parsed = donorRespSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid donor response.', details: parsed.error.flatten() });
        return;
      }
      const d = parsed.data;
      if (d.responseType === 'coming') {
        const donorRow = await query<{
          age: number | null;
          weight_kg: number | null;
          last_donation_date: string | null;
        }>(`SELECT age, weight_kg, last_donation_date::text FROM donors WHERE id = $1 LIMIT 1`, [
          d.donorId,
        ]);
        const hist = await query<{ latest: string | null }>(
          `SELECT MAX(donation_date)::date::text AS latest
           FROM donations
           WHERE donor_id = $1 AND COALESCE(donation_status, 'Completed') = 'Completed'`,
          [d.donorId],
        );
        const dbLast = donorRow.rows[0]?.last_donation_date ?? null;
        const histLast = hist.rows[0]?.latest ?? null;
        const latestDonation = histLast && (!dbLast || histLast > dbLast) ? histLast : dbLast;
        if (latestDonation || donorRow.rows[0]) {
          const elig = assessDonorEligibility({
            age: donorRow.rows[0]?.age ?? 25,
            weightKg: donorRow.rows[0]?.weight_kg ?? 65,
            neverDonated: !latestDonation,
            lastDonationDate: latestDonation,
          });
          if (elig.daysRemaining > 0 || elig.status === 'Temporarily Not Eligible') {
            res.status(403).json({
              error:
                'You are currently not eligible to donate blood. You must complete the mandatory 90-day interval after your previous donation.',
              eligibility: elig,
            });
            return;
          }
        }
      }
      const inserted = await query(
        `INSERT INTO donor_responses
          (request_id, donor_id, response_type, estimated_arrival_minutes, arrival_status, message)
         VALUES ($1,$2,$3,$4,$5,$6)
         ON CONFLICT (request_id, donor_id)
         DO UPDATE SET response_type = EXCLUDED.response_type,
                       estimated_arrival_minutes = EXCLUDED.estimated_arrival_minutes,
                       arrival_status = EXCLUDED.arrival_status,
                       message = EXCLUDED.message,
                       responded_at = NOW()
         RETURNING id, request_id AS "requestId", donor_id AS "donorId",
                   response_type AS "responseType",
                   estimated_arrival_minutes AS "estimatedArrivalMinutes",
                   arrival_status AS "arrivalStatus",
                   donation_confirmation_status AS "donationConfirmationStatus",
                   message, responded_at AS "respondedAt"`,
        [
          req.params.id,
          d.donorId,
          d.responseType,
          d.estimatedArrivalMinutes ?? null,
          d.responseType === 'coming' ? 'en_route' : 'pending',
          d.message,
        ],
      );

      await query(
        `INSERT INTO donor_request_responses
          (request_id, donor_id, required_blood_group, request_location, request_date, donor_response, response_timestamp, fulfilment_status)
         SELECT $1, $2, er.blood_group, er.hospital_name || ', ' || er.location_text, er.created_at, $3, NOW(),
                CASE WHEN er.status = 'Fulfilled' THEN 'Fulfilled' WHEN er.status = 'Cancelled' THEN 'Cancelled' ELSE 'Pending' END
         FROM emergency_requests er
         WHERE er.id = $1
         ON CONFLICT (request_id, donor_id)
         DO UPDATE SET donor_response = EXCLUDED.donor_response,
                       response_timestamp = NOW(),
                       fulfilment_status = EXCLUDED.fulfilment_status`,
        [
          req.params.id,
          d.donorId,
          d.responseType === 'coming' || d.responseType === 'contact_me' ? 'Accepted' : 'Declined',
        ],
      );

      await query(
        `INSERT INTO request_timeline (request_id, event_type, title, description, actor_role)
         VALUES ($1, 'donor_response', $2, $3, 'donor')`,
        [req.params.id, `Donor responded: ${d.responseType.replace('_', ' ')}`, d.message],
      );

      io.to(`request:${req.params.id}`).emit('donor:response', inserted.rows[0]);
      io.emit('donor:response', inserted.rows[0]);
      res.status(201).json({ response: inserted.rows[0] });
    } catch (err) {
      next(err);
    }
  });

  router.get('/requests/:id/timeline', async (req, res, next) => {
    try {
      const events = await query(
        `SELECT id, request_id AS "requestId", event_type AS "eventType",
                title, description, actor_role AS "actorRole", created_at AS "createdAt"
         FROM request_timeline
         WHERE request_id = $1
         ORDER BY created_at ASC`,
        [req.params.id],
      );
      res.json({ timeline: events.rows });
    } catch (err) {
      next(err);
    }
  });

  // ---- Donations & 90-Day Eligibility ----
  router.get('/donations', async (req, res, next) => {
    try {
      const donorId = typeof req.query.donorId === 'string' ? req.query.donorId : null;
      const result = donorId
        ? await query(
            `SELECT d.id, d.donor_id AS "donorId", d.donation_date::text AS "donationDate",
                    d.donation_type AS "donationType", d.screening_status AS "screeningStatus",
                    d.next_potential_eligibility_date::text AS "nextPotentialEligibilityDate",
                    d.notes, bb.name AS "bloodBankName"
             FROM donations d
             LEFT JOIN blood_banks bb ON bb.id = d.blood_bank_id
             WHERE d.donor_id = $1
             ORDER BY d.donation_date DESC`,
            [donorId],
          )
        : await query(
            `SELECT d.id, d.donor_id AS "donorId", d.donation_date::text AS "donationDate",
                    d.donation_type AS "donationType", d.screening_status AS "screeningStatus",
                    d.next_potential_eligibility_date::text AS "nextPotentialEligibilityDate",
                    d.notes, bb.name AS "bloodBankName"
             FROM donations d
             LEFT JOIN blood_banks bb ON bb.id = d.blood_bank_id
             ORDER BY d.donation_date DESC
             LIMIT 100`,
          );
      res.json({ donations: result.rows, intervalDays: env.donationIntervalDays });
    } catch (err) {
      next(err);
    }
  });

  // ---- Rare Blood Group Finder (privacy-masked!) ----
  router.get('/donors/rare', async (req, res, next) => {
    try {
      const bloodGroup = typeof req.query.bloodGroup === 'string' ? req.query.bloodGroup : null;
      const rareGroups = ['O-', 'AB-', 'B-', 'A-'];
      const target =
        bloodGroup && (BLOOD_GROUPS as readonly string[]).includes(bloodGroup)
          ? [bloodGroup]
          : rareGroups;

      const rows = await query<{
        id: string;
        blood_group: string;
        city: string | null;
        country: string | null;
        lat: number | null;
        lng: number | null;
        last_donation_date: string | null;
        available_for_emergency: boolean;
      }>(
        `SELECT id, blood_group, city, country, lat, lng, last_donation_date, available_for_emergency
         FROM donors
         WHERE blood_group = ANY($1::text[])
           AND consent_notifications = TRUE`,
        [target],
      );

      const donors = rows.rows.map((d) => ({
        id: d.id,
        bloodGroup: d.blood_group,
        city: d.city,
        country: d.country,
        approximateCoords:
          d.lat !== null && d.lng !== null ? coarsenDonorCoords({ lat: d.lat, lng: d.lng }) : null,
        availableForEmergency: d.available_for_emergency,
        eligibility: calculateEligibility(d.last_donation_date, env.donationIntervalDays),
      }));

      res.json({
        donors,
        note: 'Compatibility beyond ABO/Rh must be verified by authorized transfusion services.',
      });
    } catch (err) {
      next(err);
    }
  });

  // ---- Admin Command Center & Audit Logs ----
  router.get(
    '/admin/overview',
    requireAuth,
    requireRole('admin'),
    async (_req, res, next) => {
      try {
        const [donors, banks, hospitals, units, activeReqs, fulfilledReqs, campaigns] =
          await Promise.all([
            query<{ count: string }>('SELECT COUNT(*)::text AS count FROM donors'),
            query<{ count: string }>('SELECT COUNT(*)::text AS count FROM blood_banks WHERE verified = TRUE'),
            query<{ count: string }>('SELECT COUNT(*)::text AS count FROM hospitals'),
            query<{ total: string }>(
              "SELECT COALESCE(SUM(units_available), 0)::text AS total FROM blood_inventory_batches WHERE expiry_date > CURRENT_DATE AND status = 'available'",
            ),
            query<{ count: string }>("SELECT COUNT(*)::text AS count FROM emergency_requests WHERE status = 'Active'"),
            query<{ count: string }>("SELECT COUNT(*)::text AS count FROM emergency_requests WHERE status = 'Fulfilled'"),
            query<{ count: string }>("SELECT COUNT(*)::text AS count FROM campaigns WHERE status = 'active'"),
          ]);

        res.json({
          totalDonors: Number(donors.rows[0]?.count ?? 0),
          verifiedBloodBanks: Number(banks.rows[0]?.count ?? 0),
          registeredHospitals: Number(hospitals.rows[0]?.count ?? 0),
          availableUnits: Number(units.rows[0]?.total ?? 0),
          activeRequests: Number(activeReqs.rows[0]?.count ?? 0),
          completedRequests: Number(fulfilledReqs.rows[0]?.count ?? 0),
          activeCampaigns: Number(campaigns.rows[0]?.count ?? 0),
        });
      } catch (err) {
        next(err);
      }
    },
  );

  router.get(
    '/admin/audit-logs',
    requireAuth,
    requireRole('admin'),
    async (_req, res, next) => {
      try {
        const logs = await query(
          `SELECT id, user_id AS "userId", user_role AS "userRole", action,
                  entity_type AS "entityType", entity_id AS "entityId", details,
                  created_at AS "createdAt"
           FROM audit_logs
           ORDER BY created_at DESC
           LIMIT 200`,
        );
        res.json({ logs: logs.rows });
      } catch (err) {
        next(err);
      }
    },
  );

  // ---- Authorized Stock Transfers ----
  router.get('/transfers', async (_req, res, next) => {
    try {
      const result = await query(
        `SELECT t.id, t.blood_group AS "bloodGroup", t.component_type AS "componentType",
                t.units, t.status, t.notes, t.created_at AS "createdAt",
                fb.name AS "fromBloodBankName", tb.name AS "toBloodBankName"
         FROM stock_transfers t
         JOIN blood_banks fb ON fb.id = t.from_blood_bank_id
         JOIN blood_banks tb ON tb.id = t.to_blood_bank_id
         ORDER BY t.created_at DESC
         LIMIT 100`,
      );
      res.json({ transfers: result.rows });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
