import { Router } from 'express';
import { z } from 'zod';
import type { Server as SocketIOServer } from 'socket.io';
import { query } from '../db/pool.js';
import { requireAuth, requireRole, type AuthenticatedRequest } from '../middleware/auth.js';
import {
  BLOODBEE_COMPONENTS,
  BLOODBEE_REQUEST_STATUSES,
  BLOOD_GROUPS,
  generateBloodbeeCode,
  getCompatibleDonorGroupsForComponent,
  getCompatibleRecipientGroups,
  haversineDistanceKm,
} from '../services/compatibility.js';
import { coarsenDonorCoords } from '../services/privacy.js';
import { isStockFresh } from '../services/eraktkosh.js';

export function createBloodbeeRouter(io: SocketIOServer) {
  const router = Router();

  // Educational & component-specific compatibility endpoint
  router.get('/compatibility', (req, res) => {
    const bg = typeof req.query.bloodGroup === 'string' ? req.query.bloodGroup : 'O-';
    const component = typeof req.query.component === 'string' ? req.query.component : 'PRBC';
    if (!(BLOOD_GROUPS as readonly string[]).includes(bg)) {
      res.status(400).json({ error: 'Invalid blood group.' });
      return;
    }
    const group = bg as (typeof BLOOD_GROUPS)[number];
    const compatDonors = getCompatibleDonorGroupsForComponent(group, component);
    const compatRecipients = getCompatibleRecipientGroups(group, component);
    res.json({
      bloodGroup: group,
      component,
      compatibleDonorGroups: compatDonors.groups,
      compatibleRecipientGroups: compatRecipients,
      ruleNote: compatDonors.ruleNote,
    });
  });

  // Create full Bloodbee Blood Request (unique BB-REQ-* ID, 8 statuses)
  const createReqSchema = z.object({
    patientName: z.string().trim().min(2).max(160),
    patientAge: z.number().int().min(0).max(125).optional(),
    patientGender: z.string().trim().max(40).optional(),
    contactPhone: z.string().trim().min(6).max(40),
    altContactPhone: z.string().trim().max(40).optional(),
    email: z.string().trim().email().optional().or(z.literal('')),
    bloodGroup: z.enum(BLOOD_GROUPS),
    componentType: z.enum(BLOODBEE_COMPONENTS),
    unitsRequired: z.number().int().min(1).max(50),
    requiredDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    requiredTime: z.string().trim().max(20).optional(),
    emergencyLevel: z.enum(['Critical Emergency', 'Urgent', 'Normal']),
    reason: z.string().trim().max(120).optional(),
    hospitalName: z.string().trim().min(2, 'Please enter the admitted hospital and ward to continue.').max(200),
    hospitalAddress: z.string().trim().max(320).optional(),
    admissionNumber: z.string().trim().max(80).optional(),
    wardDepartment: z.string().trim().min(1, 'Please enter the admitted hospital and ward to continue.').max(120),
    doctorName: z.string().trim().max(160).optional(),
    doctorContact: z.string().trim().max(40).optional(),
    country: z.string().trim().max(100).optional(),
    state: z.string().trim().max(120).optional(),
    city: z.string().trim().max(120).optional(),
    locality: z.string().trim().max(160).optional(),
    lat: z.number().finite().min(-90).max(90).optional(),
    lng: z.number().finite().min(-180).max(180).optional(),
    notes: z.string().trim().max(1000).default(''),
    documentFilename: z.string().trim().max(200).optional(),
    authDocFilename: z.string().trim().max(200).optional(),
  });

  router.get('/requests', async (_req, res, next) => {
    try {
      const result = await query(
        `SELECT id, request_code AS "requestCode", patient_name AS "patientName",
                blood_group AS "bloodGroup", component_type AS "componentType",
                units_required AS "unitsRequired", emergency_level AS "emergencyLevel",
                hospital_name AS "hospitalName", city, state, country, status,
                created_at AS "createdAt", updated_at AS "updatedAt"
         FROM bloodbee_requests
         ORDER BY created_at DESC
         LIMIT 100`,
      );
      res.json({ requests: result.rows });
    } catch (err) {
      next(err);
    }
  });

  router.post('/requests', async (req, res, next) => {
    try {
      const parsed = createReqSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid blood request details.', details: parsed.error.flatten() });
        return;
      }
      const d = parsed.data;
      const requestCode = generateBloodbeeCode('BB-REQ');
      const inserted = await query(
        `INSERT INTO bloodbee_requests
          (request_code, patient_name, patient_age, patient_gender, contact_phone, alt_contact_phone,
           email, blood_group, component_type, units_required, required_date, required_time,
           emergency_level, reason, hospital_name, hospital_address, admission_number, ward_department,
           doctor_name, doctor_contact, country, state, city, locality, lat, lng, notes,
           document_filename, auth_doc_filename, status)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26,$27,$28,$29,'Pending')
         RETURNING id, request_code AS "requestCode", status, created_at AS "createdAt"`,
        [
          requestCode,
          d.patientName,
          d.patientAge ?? null,
          d.patientGender ?? null,
          d.contactPhone,
          d.altContactPhone ?? null,
          d.email || null,
          d.bloodGroup,
          d.componentType,
          d.unitsRequired,
          d.requiredDate ?? null,
          d.requiredTime ?? null,
          d.emergencyLevel,
          d.reason ?? null,
          d.hospitalName,
          d.hospitalAddress ?? null,
          d.admissionNumber ?? null,
          d.wardDepartment ?? null,
          d.doctorName ?? null,
          d.doctorContact ?? null,
          d.country ?? null,
          d.state ?? null,
          d.city ?? null,
          d.locality ?? null,
          d.lat ?? null,
          d.lng ?? null,
          d.notes,
          d.documentFilename ?? null,
          d.authDocFilename ?? null,
        ],
      );

      io.emit('bloodbee:request_created', {
        id: inserted.rows[0].id,
        requestCode,
        bloodGroup: d.bloodGroup,
        componentType: d.componentType,
        unitsRequired: d.unitsRequired,
        emergencyLevel: d.emergencyLevel,
        hospitalName: d.hospitalName,
        city: d.city ?? null,
        status: 'Pending',
        createdAt: inserted.rows[0].createdAt,
      });

      res.status(201).json({ request: inserted.rows[0] });
    } catch (err) {
      next(err);
    }
  });

  router.patch('/requests/:id/status', async (req, res, next) => {
    try {
      const parsed = z.object({ status: z.enum(BLOODBEE_REQUEST_STATUSES) }).safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid status transition.' });
        return;
      }
      const updated = await query(
        `UPDATE bloodbee_requests
         SET status = $2, updated_at = NOW()
         WHERE id = $1
         RETURNING id, request_code AS "requestCode", status, updated_at AS "updatedAt"`,
        [req.params.id, parsed.data.status],
      );
      if (updated.rows.length === 0) {
        res.status(404).json({ error: 'Blood request not found.' });
        return;
      }
      io.emit('bloodbee:request_updated', updated.rows[0]);
      res.json({ request: updated.rows[0] });
    } catch (err) {
      next(err);
    }
  });

  // Component-specific donor matching (privacy-masked!)
  router.get('/donors/match', async (req, res, next) => {
    try {
      const bg = typeof req.query.bloodGroup === 'string' ? req.query.bloodGroup : '';
      const component = typeof req.query.component === 'string' ? req.query.component : 'PRBC';
      const city = typeof req.query.city === 'string' ? req.query.city.trim().toLowerCase() : '';
      const lat = req.query.lat !== undefined ? Number(req.query.lat) : null;
      const lng = req.query.lng !== undefined ? Number(req.query.lng) : null;
      const radiusKm = req.query.radiusKm !== undefined ? Number(req.query.radiusKm) : 50;

      if (!(BLOOD_GROUPS as readonly string[]).includes(bg)) {
        res.status(400).json({ error: 'Valid bloodGroup is required.' });
        return;
      }
      const compat = getCompatibleDonorGroupsForComponent(bg as (typeof BLOOD_GROUPS)[number], component);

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
           AND available_for_emergency = TRUE
           AND consent_notifications = TRUE`,
        [compat.groups],
      );

      const matches = rows.rows
        .map((d) => {
          const dist =
            lat !== null && lng !== null && Number.isFinite(lat) && Number.isFinite(lng) && d.lat !== null && d.lng !== null
              ? haversineDistanceKm({ lat, lng }, { lat: d.lat, lng: d.lng })
              : null;
          return {
            id: d.id,
            bloodGroup: d.blood_group,
            city: d.city,
            country: d.country,
            distanceKm: dist !== null ? Number(dist.toFixed(1)) : null,
            approximateCoords:
              d.lat !== null && d.lng !== null ? coarsenDonorCoords({ lat: d.lat, lng: d.lng }) : null,
            availableForEmergency: d.available_for_emergency,
          };
        })
        .filter((d) => {
          if (city && (d.city || '').toLowerCase().includes(city)) return true;
          if (d.distanceKm !== null) return d.distanceKm <= radiusKm;
          return !city;
        });

      res.json({
        bloodGroup: bg,
        component,
        compatibleGroups: compat.groups,
        ruleNote: compat.ruleNote,
        donors: matches,
      });
    } catch (err) {
      next(err);
    }
  });

  // Hospital Administrator authorized manual inventory update (when government API unavailable)
  const stockUpdateSchema = z.object({
    bloodBankId: z.string().uuid(),
    bloodGroup: z.enum(BLOOD_GROUPS),
    component: z.enum(BLOODBEE_COMPONENTS),
    unitsAvailable: z.number().int().min(0).max(500),
    collectionDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    expiryDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  });

  router.post(
    '/hospital-stock',
    requireAuth,
    requireRole('blood_bank', 'admin'),
    async (req: AuthenticatedRequest, res, next) => {
      try {
        const parsed = stockUpdateSchema.safeParse(req.body);
        if (!parsed.success) {
          res.status(400).json({ error: 'Invalid inventory update.', details: parsed.error.flatten() });
          return;
        }
        const d = parsed.data;
        const normalizedComp =
          d.component === 'FFP' ? 'Plasma' : d.component === 'Cryoprecipitate' ? 'Plasma' : d.component;
        const today = new Date().toISOString().slice(0, 10);
        const defaultExp = new Date(Date.now() + 35 * 86400000).toISOString().slice(0, 10);
        const batchCode = `HOSP-${d.bloodGroup.replace('+', 'P').replace('-', 'N')}-${Date.now().toString(36).toUpperCase()}`;

        const inserted = await query(
          `INSERT INTO blood_inventory_batches
            (blood_bank_id, batch_code, blood_group, component_type, units_available, collection_date, expiry_date, verified_by)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
           RETURNING id, batch_code AS "batchCode", blood_group AS "bloodGroup",
                     component_type AS "componentType", units_available AS "unitsAvailable",
                     updated_at::text AS "updatedAt"`,
          [
            d.bloodBankId,
            batchCode,
            d.bloodGroup,
            normalizedComp,
            d.unitsAvailable,
            d.collectionDate ?? today,
            d.expiryDate ?? defaultExp,
            req.user!.sub,
          ],
        );

        await query(
          `INSERT INTO audit_logs (user_id, user_role, action, entity_type, entity_id, details)
           VALUES ($1,$2,'HOSPITAL_STOCK_UPDATED','blood_inventory_batch',$3,$4::jsonb)`,
          [req.user!.sub, req.user!.role, inserted.rows[0].id, JSON.stringify(d)],
        );

        io.emit('inventory:updated', {
          bloodBankId: d.bloodBankId,
          bloodBankName: 'Verified Hospital Blood Bank',
          bloodGroup: d.bloodGroup,
          source: 'hospital_admin',
        });

        res.status(201).json({ record: inserted.rows[0], source: 'hospital_admin' });
      } catch (err) {
        next(err);
      }
    },
  );

  // Availability Enquiries (create, list & track status)
  router.get('/hospitals/enquiries', async (req, res, next) => {
    try {
      const requestCode = typeof req.query.requestCode === 'string' ? req.query.requestCode.trim() : '';
      const phone = typeof req.query.phone === 'string' ? req.query.phone.trim() : '';
      const params: string[] = [];
      const clauses: string[] = [];
      if (requestCode) {
        params.push(requestCode);
        clauses.push(`request_code = $${params.length}`);
      }
      if (phone) {
        params.push(phone);
        clauses.push(`requester_phone = $${params.length}`);
      }
      const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(' OR ')}` : '';
      const rows = await query(
        `SELECT id, enquiry_code AS "enquiryCode", facility_id AS "facilityId",
                facility_type AS "facilityType", request_code AS "requestCode",
                hospital_name AS "hospitalName", requester_name AS "requesterName",
                requester_phone AS "requesterPhone", blood_group AS "bloodGroup",
                component_type AS "componentType", units_needed AS "unitsNeeded",
                message, status, created_at AS "createdAt", updated_at AS "updatedAt"
         FROM availability_enquiries
         ${whereSql}
         ORDER BY created_at DESC
         LIMIT 50`,
        params,
      );
      res.json({ enquiries: rows.rows });
    } catch (err) {
      next(err);
    }
  });

  router.post('/hospitals/enquiries', async (req, res, next) => {
    try {
      const schema = z.object({
        facilityId: z.string().trim().max(180).optional(),
        facilityType: z.enum(['hospital', 'blood_bank']).optional(),
        requestCode: z.string().trim().max(80).optional(),
        hospitalName: z.string().trim().min(2).max(200),
        requesterName: z.string().trim().min(2).max(120),
        requesterPhone: z.string().trim().min(6).max(40),
        bloodGroup: z.enum(BLOOD_GROUPS),
        componentType: z.string().trim().min(2).max(60),
        unitsNeeded: z.number().int().min(1).max(50),
        message: z.string().trim().max(500).default(''),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid enquiry details.' });
        return;
      }
      const d = parsed.data;
      const enquiryCode = generateBloodbeeCode('BB-ENQ');
      const inserted = await query(
        `INSERT INTO availability_enquiries
          (enquiry_code, facility_id, facility_type, request_code, hospital_name, requester_name, requester_phone, blood_group, component_type, units_needed, message)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
         RETURNING id, enquiry_code AS "enquiryCode", facility_id AS "facilityId",
                   facility_type AS "facilityType", request_code AS "requestCode",
                   hospital_name AS "hospitalName", blood_group AS "bloodGroup",
                   component_type AS "componentType", units_needed AS "unitsNeeded",
                   status, created_at AS "createdAt"`,
        [
          enquiryCode,
          d.facilityId ?? null,
          d.facilityType ?? null,
          d.requestCode ?? null,
          d.hospitalName,
          d.requesterName,
          d.requesterPhone,
          d.bloodGroup,
          d.componentType,
          d.unitsNeeded,
          d.message,
        ],
      );
      io.emit('bloodbee:enquiry_created', inserted.rows[0]);
      res.status(201).json({ enquiry: inserted.rows[0] });
    } catch (err) {
      next(err);
    }
  });

  router.patch('/hospitals/enquiries/:id/status', async (req, res, next) => {
    try {
      const parsed = z.object({ status: z.enum(['open', 'responded', 'closed']) }).safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid enquiry status.' });
        return;
      }
      const updated = await query(
        `UPDATE availability_enquiries
         SET status = $2, updated_at = NOW()
         WHERE id = $1
         RETURNING id, enquiry_code AS "enquiryCode", status, updated_at AS "updatedAt"`,
        [req.params.id, parsed.data.status],
      );
      if (updated.rows.length === 0) {
        res.status(404).json({ error: 'Enquiry not found.' });
        return;
      }
      res.json({ enquiry: updated.rows[0] });
    } catch (err) {
      next(err);
    }
  });

  // Sync status logs
  router.get('/sync-logs', async (_req, res, next) => {
    try {
      const rows = await query(
        `SELECT id, source_name AS "sourceName", region_query AS "regionQuery",
                records_synced AS "recordsSynced", status, message, synced_at AS "syncedAt"
         FROM inventory_sync_logs
         ORDER BY synced_at DESC
         LIMIT 50`,
      );
      res.json({ logs: rows.rows, freshnessChecked: isStockFresh(rows.rows[0]?.syncedAt) });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
