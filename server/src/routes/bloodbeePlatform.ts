import { Router } from 'express';
import { z } from 'zod';
import type { Server as SocketIOServer } from 'socket.io';
import { query } from '../db/pool.js';
import { hasGoogleMapsServerKey } from '../config/env.js';
import {
  BLOODBEE_COMPONENTS,
  BLOOD_GROUPS,
  generateBloodbeeCode,
  getCompatibleDonorGroupsForComponent,
  haversineDistanceKm,
} from '../services/compatibility.js';
import { calculateEligibility } from '../services/lifelink.js';
import { coarsenDonorCoords } from '../services/privacy.js';
import {
  SUPPORTED_COMPONENTS,
  fetchAuthorizedBloodStock,
  getStockProviderStatus,
  isStockFresh,
} from '../services/eraktkosh.js';
import { discoverOverpassFacilities } from '../services/overpassDiscovery.js';
import { discoverNearbyFacilities } from '../services/googlePlaces.js';

export const PATIENT_REQUEST_STATUSES = [
  'Request Submitted',
  'Awaiting Donor / Blood Bank Confirmation',
  'Accepted',
  'Blood Reserved',
  'Ready for Collection',
  'Completed',
  'Rejected',
  'Cancelled',
] as const;

export type PatientRequestStatus = (typeof PATIENT_REQUEST_STATUSES)[number];

export function createBloodbeePlatformRouter(io: SocketIOServer) {
  const router = Router();

  // 1. GET /api/v2/donors/available — Privacy-safe opted-in Donor Availability
  router.get('/donors/available', async (req, res) => {
    const bgParam = typeof req.query.bloodGroup === 'string' ? req.query.bloodGroup.trim() : 'ALL';
    const component = typeof req.query.component === 'string' ? req.query.component.trim() : 'Whole Blood';
    const lat = req.query.lat !== undefined ? Number(req.query.lat) : null;
    const lng = req.query.lng !== undefined ? Number(req.query.lng) : null;
    const radiusKm = req.query.radiusKm !== undefined ? Number(req.query.radiusKm) : 50;
    const onlyAvailable = req.query.onlyAvailable !== 'false';

    const hasOrigin = lat !== null && lng !== null && Number.isFinite(lat) && Number.isFinite(lng);
    let allowedGroups: string[] = [...BLOOD_GROUPS];
    let ruleNote = 'Showing all blood groups.';

    if (bgParam !== 'ALL' && (BLOOD_GROUPS as readonly string[]).includes(bgParam)) {
      const compat = getCompatibleDonorGroupsForComponent(bgParam as (typeof BLOOD_GROUPS)[number], component);
      allowedGroups = compat.groups;
      ruleNote = compat.ruleNote;
    }

    try {
      const rows = await query<{
        id: string;
        full_name: string;
        blood_group: string;
        city: string | null;
        country: string | null;
        lat: number | null;
        lng: number | null;
        last_donation_date: string | null;
        available_for_emergency: boolean;
        location_sharing_enabled: boolean;
        updated_at: string;
      }>(
        `SELECT id, full_name, blood_group, city, country, lat, lng,
                last_donation_date::text, available_for_emergency,
                location_sharing_enabled, updated_at::text
         FROM donors
         WHERE blood_group = ANY($1::text[])
           AND consent_notifications = TRUE
           ${onlyAvailable ? 'AND available_for_emergency = TRUE' : ''}
         ORDER BY updated_at DESC
         LIMIT 100`,
        [allowedGroups],
      );

      const donors = rows.rows
        .map((d) => {
          const dist =
            hasOrigin && d.lat !== null && d.lng !== null
              ? Number(haversineDistanceKm({ lat: lat!, lng: lng! }, { lat: d.lat, lng: d.lng }).toFixed(2))
              : null;
          const elig = calculateEligibility(d.last_donation_date);
          const firstInitial = d.full_name.trim().charAt(0).toUpperCase() || 'D';
          return {
            id: d.id,
            donorCode: `Donor ${firstInitial}-${d.id.slice(0, 4).toUpperCase()}`,
            bloodGroup: d.blood_group,
            exactMatch: bgParam !== 'ALL' ? d.blood_group === bgParam : false,
            availableForEmergency: d.available_for_emergency,
            approximateLocation: d.city ? `${d.city}${d.country ? `, ${d.country}` : ''}` : 'Approximate area shared',
            approximateCoords:
              d.location_sharing_enabled && d.lat !== null && d.lng !== null
                ? coarsenDonorCoords({ lat: d.lat, lng: d.lng })
                : null,
            distanceKm: dist,
            lastConfirmedAt: d.updated_at,
            eligibilityStatus: elig.eligible
              ? 'Potentially Eligible (90-day interval met — clinical screening required)'
              : `In Recovery (${elig.daysRemaining}d remaining)`,
            eligible: elig.eligible,
          };
        })
        .filter((d) => d.distanceKm === null || d.distanceKm <= radiusKm);

      donors.sort((a, b) => {
        if (a.exactMatch !== b.exactMatch) return a.exactMatch ? -1 : 1;
        if (a.eligible !== b.eligible) return a.eligible ? -1 : 1;
        return (a.distanceKm ?? 999999) - (b.distanceKm ?? 999999);
      });

      res.json({
        bloodGroup: bgParam,
        component,
        compatibleGroups: allowedGroups,
        ruleNote,
        donors,
        databaseConnected: true,
      });
    } catch {
      res.json({
        bloodGroup: bgParam,
        component,
        compatibleGroups: allowedGroups,
        ruleNote,
        donors: [],
        databaseConnected: false,
        message: 'Donor database unavailable. Connect PostgreSQL to query opted-in donors.',
      });
    }
  });

  // 2. POST /api/v2/discover — Unified 3-Source Discovery + Intelligent Matching
  const discoverSchema = z.object({
    lat: z.number().finite().min(-90).max(90),
    lng: z.number().finite().min(-180).max(180),
    radiusKm: z.number().finite().min(1).max(100).default(25),
    bloodGroup: z.enum(BLOOD_GROUPS),
    component: z.enum(BLOODBEE_COMPONENTS).default('Whole Blood'),
    unitsRequested: z.number().int().min(1).max(50).default(1),
    urgency: z.enum(['Critical Emergency', 'Urgent', 'Normal']).default('Critical Emergency'),
  });

  router.post('/discover', async (req, res) => {
    const parsed = discoverSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid discovery parameters.' });
      return;
    }
    const { lat, lng, radiusKm, bloodGroup, component, unitsRequested, urgency } = parsed.data;
    const origin = { lat, lng };
    const fetchedAt = new Date().toISOString();
    const compat = getCompatibleDonorGroupsForComponent(bloodGroup, component);

    const apiComp =
      component === 'Plasma'
        ? 'FFP'
        : (SUPPORTED_COMPONENTS as readonly string[]).includes(component)
          ? (component as (typeof SUPPORTED_COMPONENTS)[number])
          : null;

    const [overpassRes, googleRes, liveStockRes] = await Promise.all([
      discoverOverpassFacilities(lat, lng, radiusKm),
      hasGoogleMapsServerKey()
        ? discoverNearbyFacilities(lat, lng, radiusKm, false).catch(() => null)
        : Promise.resolve(null),
      apiComp
        ? fetchAuthorizedBloodStock({ lat, lng, radiusKm, bloodGroup, component: apiComp })
        : Promise.resolve({ configured: false, source: 'none' as const, records: [], fetchedAt }),
    ]);

    interface MatchItem {
      id: string;
      recipientType: 'blood_bank' | 'hospital';
      name: string;
      address: string;
      phone: string | null;
      lat: number;
      lng: number;
      distanceKm: number;
      availableUnits: number | null;
      verified: boolean;
      availabilityStatus: 'Verified Stock Available' | 'Limited Stock' | 'Availability not verified' | 'Confirmed Unavailable';
      lastUpdatedAt: string | null;
      dataSource: string;
      matchScore: number;
    }

    const byNorm = new Map<string, MatchItem>();
    const norm = (name: string, fLat: number, fLng: number) =>
      `${name.toLowerCase().replace(/[^a-z0-9]+/g, '')}:${fLat.toFixed(3)}:${fLng.toFixed(3)}`;

    // Score helper: Compatibility/Verified Availability + Freshness + Distance + Urgency
    const scoreItem = (verified: boolean, units: number | null, distKm: number, fresh: boolean) => {
      let s = 0;
      if (verified && units !== null && units >= unitsRequested) s += 1000;
      else if (verified && units !== null && units > 0) s += 500;
      if (fresh) s += 150;
      if (urgency === 'Critical Emergency') s += Math.max(0, 120 - distKm * 3);
      else s += Math.max(0, 80 - distKm * 1.5);
      return Number(s.toFixed(1));
    };

    // Source B1: Authorized e-RaktKosh / UHI live stock
    for (const r of liveStockRes.records) {
      const dist = Number(haversineDistanceKm(origin, { lat: r.lat, lng: r.lng }).toFixed(2));
      if (dist > radiusKm) continue;
      const fresh = isStockFresh(r.lastStockUpdatedAt);
      const isBank = r.name.toLowerCase().includes('blood');
      const availStatus: MatchItem['availabilityStatus'] =
        !r.verified || !fresh || r.availableUnits === null
          ? 'Availability not verified'
          : r.availableUnits <= 0
            ? 'Confirmed Unavailable'
            : r.availableUnits >= unitsRequested
              ? 'Verified Stock Available'
              : 'Limited Stock';
      byNorm.set(norm(r.name, r.lat, r.lng), {
        id: r.externalId,
        recipientType: isBank ? 'blood_bank' : 'hospital',
        name: r.name,
        address: r.address,
        phone: r.phone,
        lat: r.lat,
        lng: r.lng,
        distanceKm: dist,
        availableUnits: r.availableUnits,
        verified: r.verified && fresh,
        availabilityStatus: availStatus,
        lastUpdatedAt: r.lastStockUpdatedAt,
        dataSource: r.source,
        matchScore: scoreItem(r.verified, r.availableUnits, dist, fresh),
      });
    }

    // Source B2: PostgreSQL registered blood_banks & hospitals
    try {
      const dbBanks = await query<{
        id: string;
        name: string;
        address: string;
        phone: string | null;
        lat: number;
        lng: number;
        verified: boolean;
        units: string;
        lastUpdated: string | null;
      }>(
        `SELECT bb.id, bb.name, bb.address, bb.phone, bb.lat, bb.lng, bb.verified,
                COALESCE(SUM(CASE WHEN b.expiry_date > CURRENT_DATE AND b.status = 'available' THEN b.units_available ELSE 0 END), 0)::text AS units,
                MAX(b.updated_at)::text AS "lastUpdated"
         FROM blood_banks bb
         LEFT JOIN blood_inventory_batches b
           ON b.blood_bank_id = bb.id AND b.blood_group = $1 AND b.component_type = $2
         GROUP BY bb.id`,
        [bloodGroup, component],
      );
      for (const b of dbBanks.rows) {
        const dist = Number(haversineDistanceKm(origin, { lat: b.lat, lng: b.lng }).toFixed(2));
        if (dist > radiusKm) continue;
        const units = b.lastUpdated ? Number(b.units) : null;
        const fresh = isStockFresh(b.lastUpdated);
        const ver = Boolean(b.verified && b.lastUpdated && fresh);
        const availStatus: MatchItem['availabilityStatus'] =
          !ver || units === null
            ? 'Availability not verified'
            : units <= 0
              ? 'Confirmed Unavailable'
              : units >= unitsRequested
                ? 'Verified Stock Available'
                : 'Limited Stock';
        byNorm.set(norm(b.name, b.lat, b.lng), {
          id: b.id,
          recipientType: 'blood_bank',
          name: b.name,
          address: b.address,
          phone: b.phone,
          lat: b.lat,
          lng: b.lng,
          distanceKm: dist,
          availableUnits: units,
          verified: ver,
          availabilityStatus: availStatus,
          lastUpdatedAt: b.lastUpdated,
          dataSource: 'lifelink_db',
          matchScore: scoreItem(ver, units, dist, fresh),
        });
      }
    } catch {
      // DB offline — continue honestly
    }

    // Source C1: Google Places (when key configured)
    if (googleRes?.facilities) {
      for (const f of googleRes.facilities) {
        const dist = Number(haversineDistanceKm(origin, f.coords).toFixed(2));
        if (dist > radiusKm) continue;
        const key = norm(f.name, f.coords.lat, f.coords.lng);
        if (byNorm.has(key)) continue;
        byNorm.set(key, {
          id: f.placeId,
          recipientType: f.kind === 'hospital' ? 'hospital' : 'blood_bank',
          name: f.name,
          address: f.address || 'Address unavailable',
          phone: f.phone,
          lat: f.coords.lat,
          lng: f.coords.lng,
          distanceKm: dist,
          availableUnits: null,
          verified: false,
          availabilityStatus: 'Availability not verified',
          lastUpdatedAt: null,
          dataSource: 'google_places',
          matchScore: scoreItem(false, null, dist, false),
        });
      }
    }

    // Source C2: OpenStreetMap Overpass API real facility discovery
    for (const f of overpassRes.facilities) {
      if (f.distanceKm > radiusKm) continue;
      const key = norm(f.name, f.lat, f.lng);
      if (byNorm.has(key)) continue;
      byNorm.set(key, {
        id: f.id,
        recipientType: f.facilityType,
        name: f.name,
        address: f.address,
        phone: f.phone,
        lat: f.lat,
        lng: f.lng,
        distanceKm: f.distanceKm,
        availableUnits: null,
        verified: false,
        availabilityStatus: 'Availability not verified',
        lastUpdatedAt: null,
        dataSource: 'overpass_osm',
        matchScore: scoreItem(false, null, f.distanceKm, false),
      });
    }

    // Source A: Opted-in BloodBee donors
    let donors: Array<{
      id: string;
      donorCode: string;
      bloodGroup: string;
      exactMatch: boolean;
      distanceKm: number | null;
      approximateLocation: string;
      approximateCoords: { lat: number; lng: number } | null;
      lastConfirmedAt: string;
      eligible: boolean;
    }> = [];
    try {
      const dRows = await query<{
        id: string;
        full_name: string;
        blood_group: string;
        city: string | null;
        lat: number | null;
        lng: number | null;
        last_donation_date: string | null;
        location_sharing_enabled: boolean;
        updated_at: string;
      }>(
        `SELECT id, full_name, blood_group, city, lat, lng,
                last_donation_date::text, location_sharing_enabled, updated_at::text
         FROM donors
         WHERE blood_group = ANY($1::text[])
           AND available_for_emergency = TRUE
           AND consent_notifications = TRUE`,
        [compat.groups],
      );
      donors = dRows.rows
        .map((d) => {
          const dist =
            d.lat !== null && d.lng !== null
              ? Number(haversineDistanceKm(origin, { lat: d.lat, lng: d.lng }).toFixed(2))
              : null;
          const initial = d.full_name.trim().charAt(0).toUpperCase() || 'D';
          return {
            id: d.id,
            donorCode: `Donor ${initial}-${d.id.slice(0, 4).toUpperCase()}`,
            bloodGroup: d.blood_group,
            exactMatch: d.blood_group === bloodGroup,
            distanceKm: dist,
            approximateLocation: d.city || 'Approximate area shared',
            approximateCoords:
              d.location_sharing_enabled && d.lat !== null && d.lng !== null
                ? coarsenDonorCoords({ lat: d.lat, lng: d.lng })
                : null,
            lastConfirmedAt: d.updated_at,
            eligible: calculateEligibility(d.last_donation_date).eligible,
          };
        })
        .filter((d) => d.distanceKm === null || d.distanceKm <= radiusKm);
      donors.sort((a, b) => (a.exactMatch !== b.exactMatch ? (a.exactMatch ? -1 : 1) : (a.distanceKm ?? 9999) - (b.distanceKm ?? 9999)));
    } catch {
      donors = [];
    }

    const allFacilities = Array.from(byNorm.values()).sort((a, b) => b.matchScore - a.matchScore);
    const bloodBanks = allFacilities.filter((f) => f.recipientType === 'blood_bank');
    const hospitals = allFacilities.filter((f) => f.recipientType === 'hospital');

    res.json({
      origin,
      bloodGroup,
      component,
      compatibleGroups: compat.groups,
      compatibilityNote: compat.ruleNote,
      fetchedAt,
      stockProvider: getStockProviderStatus(),
      overpassError: overpassRes.error || null,
      donors,
      bloodBanks,
      hospitals,
    });
  });

  // 3. Patient-Controlled Blood Requests (explicit single recipient + 8 statuses)
  const createPatientReqSchema = z.object({
    patientName: z.string().trim().min(2, 'Please enter the patient name.'),
    contactPhone: z.string().trim().min(6, 'Please enter a valid contact number.'),
    admittedHospitalWard: z
      .string()
      .trim()
      .min(2, 'Please enter the admitted hospital and ward to continue.')
      .max(240),
    bloodGroup: z.enum(BLOOD_GROUPS),
    componentType: z.enum(BLOODBEE_COMPONENTS),
    unitsRequired: z.number().int().min(1).max(50),
    emergencyLevel: z.enum(['Critical Emergency', 'Urgent', 'Normal']),
    patientLat: z.number().finite().min(-90).max(90).optional(),
    patientLng: z.number().finite().min(-180).max(180).optional(),
    patientLocationLabel: z.string().trim().max(260).optional(),
    recipientType: z.enum(['donor', 'blood_bank', 'hospital']),
    recipientId: z.string().trim().min(1).max(200),
    recipientName: z.string().trim().min(2).max(220),
    recipientAddress: z.string().trim().max(320).optional(),
    recipientPhone: z.string().trim().max(60).optional(),
    notes: z.string().trim().max(1000).default(''),
  });

  router.get('/requests', async (req, res, next) => {
    try {
      const phone = typeof req.query.phone === 'string' ? req.query.phone.trim() : '';
      const rows = phone
        ? await query(
            `SELECT id, request_code AS "requestCode", patient_name AS "patientName",
                    contact_phone AS "contactPhone", admitted_hospital_ward AS "admittedHospitalWard",
                    blood_group AS "bloodGroup", component_type AS "componentType",
                    units_required AS "unitsRequired", emergency_level AS "emergencyLevel",
                    recipient_type AS "recipientType", recipient_id AS "recipientId",
                    recipient_name AS "recipientName", recipient_address AS "recipientAddress",
                    recipient_phone AS "recipientPhone", status, notes,
                    created_at AS "createdAt", updated_at AS "updatedAt"
             FROM patient_blood_requests
             WHERE contact_phone = $1
             ORDER BY created_at DESC LIMIT 50`,
            [phone],
          )
        : await query(
            `SELECT id, request_code AS "requestCode", patient_name AS "patientName",
                    contact_phone AS "contactPhone", admitted_hospital_ward AS "admittedHospitalWard",
                    blood_group AS "bloodGroup", component_type AS "componentType",
                    units_required AS "unitsRequired", emergency_level AS "emergencyLevel",
                    recipient_type AS "recipientType", recipient_id AS "recipientId",
                    recipient_name AS "recipientName", recipient_address AS "recipientAddress",
                    recipient_phone AS "recipientPhone", status, notes,
                    created_at AS "createdAt", updated_at AS "updatedAt"
             FROM patient_blood_requests
             ORDER BY created_at DESC LIMIT 50`,
          );
      res.json({ requests: rows.rows });
    } catch (err) {
      next(err);
    }
  });

  router.post('/requests', async (req, res, next) => {
    try {
      const parsed = createPatientReqSchema.safeParse(req.body);
      if (!parsed.success) {
        const msg = parsed.error.issues[0]?.message || 'Please enter the admitted hospital and ward to continue.';
        res.status(400).json({ error: msg, details: parsed.error.flatten() });
        return;
      }
      const d = parsed.data;
      const requestCode = generateBloodbeeCode('BB-REQ');
      const inserted = await query<{ id: string; requestCode: string; status: string; createdAt: string }>(
        `INSERT INTO patient_blood_requests
          (request_code, patient_name, contact_phone, admitted_hospital_ward, blood_group, component_type,
           units_required, emergency_level, patient_lat, patient_lng, patient_location_label,
           recipient_type, recipient_id, recipient_name, recipient_address, recipient_phone, status, notes)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,'Request Submitted',$17)
         RETURNING id, request_code AS "requestCode", status, created_at AS "createdAt"`,
        [
          requestCode,
          d.patientName,
          d.contactPhone,
          d.admittedHospitalWard,
          d.bloodGroup,
          d.componentType,
          d.unitsRequired,
          d.emergencyLevel,
          d.patientLat ?? null,
          d.patientLng ?? null,
          d.patientLocationLabel ?? null,
          d.recipientType,
          d.recipientId,
          d.recipientName,
          d.recipientAddress ?? null,
          d.recipientPhone ?? null,
          d.notes,
        ],
      );

      await query(
        `INSERT INTO patient_request_status_history (request_id, status, note, updated_by)
         VALUES ($1, 'Request Submitted', $2, 'patient')`,
        [inserted.rows[0].id, `Sent exclusively to ${d.recipientName} (${d.recipientType})`],
      );

      io.emit('bloodbee:patient_request_created', {
        id: inserted.rows[0].id,
        requestCode,
        bloodGroup: d.bloodGroup,
        componentType: d.componentType,
        unitsRequired: d.unitsRequired,
        admittedHospitalWard: d.admittedHospitalWard,
        recipientType: d.recipientType,
        recipientName: d.recipientName,
        status: 'Request Submitted',
        createdAt: inserted.rows[0].createdAt,
      });

      res.status(201).json({ request: inserted.rows[0] });
    } catch (err) {
      next(err);
    }
  });

  router.patch('/requests/:id/status', async (req, res, next) => {
    try {
      const parsed = z
        .object({
          status: z.enum(PATIENT_REQUEST_STATUSES),
          note: z.string().trim().max(400).default(''),
          updatedBy: z.string().trim().max(80).default('patient'),
        })
        .safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid request status.' });
        return;
      }
      const updated = await query(
        `UPDATE patient_blood_requests
         SET status = $2, updated_at = NOW()
         WHERE id = $1
         RETURNING id, request_code AS "requestCode", status, updated_at AS "updatedAt"`,
        [req.params.id, parsed.data.status],
      );
      if (updated.rows.length === 0) {
        res.status(404).json({ error: 'Blood request not found.' });
        return;
      }
      await query(
        `INSERT INTO patient_request_status_history (request_id, status, note, updated_by)
         VALUES ($1, $2, $3, $4)`,
        [req.params.id, parsed.data.status, parsed.data.note, parsed.data.updatedBy],
      );
      io.emit('bloodbee:patient_request_updated', updated.rows[0]);
      res.json({ request: updated.rows[0] });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
