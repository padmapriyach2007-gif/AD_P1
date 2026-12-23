import { Router } from 'express';
import { z } from 'zod';
import { env, hasGoogleMapsServerKey } from '../config/env.js';
import { query } from '../db/pool.js';
import { requireAuth, requireRole, type AuthenticatedRequest } from '../middleware/auth.js';
import { BLOOD_GROUPS, haversineDistanceKm } from '../services/compatibility.js';
import { isStockFresh } from '../services/eraktkosh.js';
import {
  classifyGlobalFacility,
  classifyGlobalInventoryStatus,
  getCountryRegistryMetadata,
  type GlobalVerificationLevel,
} from '../services/globalFacilityVerification.js';

export const globalFacilitiesRouter = Router();

interface GeocodeCandidate {
  placeId: string | null;
  formattedAddress: string;
  settlement: string | null;
  district: string | null;
  state: string | null;
  country: string | null;
  countryCode: string | null;
  lat: number;
  lng: number;
}

// 1. GET /api/global/geocode?q=... — Unlimited global geocoding (villages, towns, cities, postal codes, addresses)
globalFacilitiesRouter.get('/geocode', async (req, res) => {
  const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
  if (q.length < 2) {
    res.status(400).json({ error: 'Enter at least 2 characters to search a global location.' });
    return;
  }

  try {
    const nRes = await fetch(
      `https://nominatim.openstreetmap.org/search?format=json&limit=8&addressdetails=1&q=${encodeURIComponent(q)}`,
      {
        headers: { 'User-Agent': 'BloodBee-GlobalDiscovery/1.0' },
        signal: AbortSignal.timeout(9000),
      },
    );
    if (nRes.ok) {
      const rows = (await nRes.json()) as Array<{
        place_id?: number;
        display_name?: string;
        lat?: string;
        lon?: string;
        address?: Record<string, string | undefined>;
      }>;
      const candidates: GeocodeCandidate[] = rows
        .map((r) => {
          const addr = r.address ?? {};
          return {
            placeId: r.place_id ? String(r.place_id) : null,
            formattedAddress: r.display_name || q,
            settlement:
              addr.village ||
              addr.hamlet ||
              addr.town ||
              addr.city ||
              addr.suburb ||
              addr.municipality ||
              null,
            district: addr.state_district || addr.county || addr.district || null,
            state: addr.state || addr.province || addr.region || null,
            country: addr.country || null,
            countryCode: addr.country_code ? addr.country_code.toUpperCase() : null,
            lat: Number(r.lat),
            lng: Number(r.lon),
          };
        })
        .filter((c) => Number.isFinite(c.lat) && Number.isFinite(c.lng));

      if (candidates.length > 0) {
        const primary = candidates[0];
        res.json({
          resolved: primary,
          candidates,
          ambiguous: candidates.length > 1,
          countryRegistry: getCountryRegistryMetadata(primary.countryCode),
          source: 'nominatim_global',
        });
        return;
      }
    }

    if (hasGoogleMapsServerKey()) {
      const gRes = await fetch(
        `https://maps.googleapis.com/maps/api/geocode/json?address=${encodeURIComponent(q)}&key=${encodeURIComponent(env.googleMapsServerApiKey)}`,
        { signal: AbortSignal.timeout(8000) },
      );
      const gData = (await gRes.json()) as {
        status?: string;
        results?: Array<{
          place_id?: string;
          formatted_address?: string;
          geometry?: { location?: { lat: number; lng: number } };
          address_components?: Array<{ long_name: string; short_name: string; types: string[] }>;
        }>;
      };
      if (gData.status === 'OK' && gData.results?.length) {
        const candidates: GeocodeCandidate[] = gData.results
          .slice(0, 6)
          .map((r) => {
            const comps = r.address_components ?? [];
            const findLong = (t: string) => comps.find((c) => c.types.includes(t))?.long_name ?? null;
            const countryComp = comps.find((c) => c.types.includes('country'));
            return {
              placeId: r.place_id ?? null,
              formattedAddress: r.formatted_address ?? q,
              settlement: findLong('locality') || findLong('sublocality') || findLong('administrative_area_level_3'),
              district: findLong('administrative_area_level_2'),
              state: findLong('administrative_area_level_1'),
              country: countryComp?.long_name ?? null,
              countryCode: countryComp?.short_name?.toUpperCase() ?? null,
              lat: r.geometry?.location?.lat ?? NaN,
              lng: r.geometry?.location?.lng ?? NaN,
            };
          })
          .filter((c) => Number.isFinite(c.lat) && Number.isFinite(c.lng));

        if (candidates.length > 0) {
          res.json({
            resolved: candidates[0],
            candidates,
            ambiguous: candidates.length > 1,
            countryRegistry: getCountryRegistryMetadata(candidates[0].countryCode),
            source: 'google_geocoding',
          });
          return;
        }
      }
    }

    res.status(404).json({
      error: 'Location could not be resolved. Try adding district, state, postal code, or country.',
      candidates: [],
    });
  } catch (err) {
    res.status(503).json({
      error: `Global geocoding unavailable: ${err instanceof Error ? err.message : 'Network error'}`,
    });
  }
});

// 2. POST /api/global/search — Strict Verified-Only Global Blood Facility Search
const globalSearchSchema = z.object({
  lat: z.number().finite().min(-90).max(90),
  lng: z.number().finite().min(-180).max(180),
  countryCode: z.string().trim().max(8).optional(),
  radiusKm: z.number().finite().min(1).max(1000).default(25),
  distanceUnit: z.enum(['km', 'miles']).default('km'),
  bloodGroup: z.enum(BLOOD_GROUPS).optional(),
  component: z.string().trim().max(60).optional(),
});

globalFacilitiesRouter.post('/search', async (req, res, next) => {
  try {
    const parsed = globalSearchSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid global search parameters.' });
      return;
    }
    const { lat, lng, countryCode, radiusKm, distanceUnit, bloodGroup, component } = parsed.data;
    const origin = { lat, lng };
    const countryRegistry = getCountryRegistryMetadata(countryCode);

    interface VerifiedFacilityOut {
      id: string;
      externalRegistryId: string | null;
      facilityName: string;
      facilityAddress: string;
      country: string | null;
      stateProvince: string | null;
      cityTownVillage: string | null;
      phone: string | null;
      lat: number;
      lng: number;
      distanceKm: number;
      distanceDisplay: string;
      verificationLevel: GlobalVerificationLevel;
      facilityCategory: string;
      registrationAuthority: string | null;
      licenseNumber: string | null;
      verificationStatus: 'verified';
      inventoryStatus: string;
      availableUnits: number | null;
      sourceUpdatedAt: string | null;
      lastSyncedAt: string | null;
      dataSource: string;
    }

    const byKey = new Map<string, VerifiedFacilityOut>();
    let nearestOutsideKm: number | null = null;
    const formatDist = (km: number) =>
      distanceUnit === 'miles' ? `${(km * 0.621371).toFixed(2)} mi` : `${km.toFixed(2)} km`;

    try {
      // A. Global verified facility registry table
      const gvfRows = await query<{
        id: string;
        external_registry_id: string | null;
        country: string;
        state_province: string | null;
        city_town_village: string | null;
        facility_name: string;
        facility_address: string;
        lat: number;
        lng: number;
        phone: string | null;
        facility_category: string;
        verification_level: GlobalVerificationLevel;
        registration_authority: string | null;
        license_number: string | null;
        verification_status: string;
        expires_at: string | null;
        last_inventory_sync_at: string | null;
      }>(
        `SELECT id, external_registry_id, country, state_province, city_town_village,
                facility_name, facility_address, lat, lng, phone, facility_category,
                verification_level, registration_authority, license_number,
                verification_status, expires_at::text, last_inventory_sync_at::text
         FROM global_verified_facilities
         WHERE verification_status = 'verified'`,
      );

      for (const r of gvfRows.rows) {
        const cls = classifyGlobalFacility({
          facilityName: r.facility_name,
          hasOfficialRegistryId: Boolean(r.external_registry_id),
          hasLicenseNumber: Boolean(r.license_number),
          hasAdminVerification: true,
          isHospitalBloodBankConfirmed: r.verification_level === 'LEVEL_2_HOSPITAL_BLOOD_BANK',
          isStorageCentreConfirmed: r.verification_level === 'LEVEL_3_BLOOD_STORAGE_CENTRE',
          verificationStatus: r.verification_status,
          expiresAt: r.expires_at,
        });
        if (!cls.eligibleForPatientSearch) continue;
        const dist = Number(haversineDistanceKm(origin, { lat: r.lat, lng: r.lng }).toFixed(2));
        if (dist > radiusKm) {
          if (nearestOutsideKm === null || dist < nearestOutsideKm) nearestOutsideKm = dist;
          continue;
        }
        const key = `${r.facility_name.toLowerCase()}:${r.lat.toFixed(3)}:${r.lng.toFixed(3)}`;
        byKey.set(key, {
          id: r.id,
          externalRegistryId: r.external_registry_id,
          facilityName: r.facility_name,
          facilityAddress: r.facility_address,
          country: r.country,
          stateProvince: r.state_province,
          cityTownVillage: r.city_town_village,
          phone: r.phone,
          lat: r.lat,
          lng: r.lng,
          distanceKm: dist,
          distanceDisplay: formatDist(dist),
          verificationLevel: cls.verificationLevel,
          facilityCategory: cls.facilityCategory,
          registrationAuthority: r.registration_authority,
          licenseNumber: r.license_number,
          verificationStatus: 'verified',
          inventoryStatus: classifyGlobalInventoryStatus({
            connected: false,
            availableUnits: null,
            isFresh: false,
          }),
          availableUnits: null,
          sourceUpdatedAt: null,
          lastSyncedAt: r.last_inventory_sync_at,
          dataSource: 'global_verified_registry',
        });
      }

      // B. Verified PostgreSQL blood_banks (strictly verified = TRUE)
      const bbRows = await query<{
        id: string;
        google_place_id: string | null;
        name: string;
        address: string;
        city: string | null;
        state: string | null;
        country: string | null;
        lat: number;
        lng: number;
        phone: string | null;
        license_number: string | null;
        verified: boolean;
        units: string;
        lastUpdated: string | null;
      }>(
        `SELECT bb.id, bb.google_place_id, bb.name, bb.address, bb.city, bb.state, bb.country,
                bb.lat, bb.lng, bb.phone, bb.license_number, bb.verified,
                COALESCE(SUM(CASE WHEN b.expiry_date > CURRENT_DATE AND b.status = 'available' THEN b.units_available ELSE 0 END), 0)::text AS units,
                MAX(b.updated_at)::text AS "lastUpdated"
         FROM blood_banks bb
         LEFT JOIN blood_inventory_batches b
           ON b.blood_bank_id = bb.id
           AND ($1::text IS NULL OR b.blood_group = $1)
           AND ($2::text IS NULL OR LOWER(b.component_type) = LOWER($2))
         WHERE bb.verified = TRUE
         GROUP BY bb.id`,
        [bloodGroup ?? null, component ?? null],
      );

      for (const b of bbRows.rows) {
        const cls = classifyGlobalFacility({
          facilityName: b.name,
          hasOfficialRegistryId: Boolean(b.google_place_id),
          hasLicenseNumber: Boolean(b.license_number),
          hasAdminVerification: b.verified,
          isHospitalBloodBankConfirmed: b.name.toLowerCase().includes('hospital'),
          isStorageCentreConfirmed: false,
          verificationStatus: b.verified ? 'verified' : 'unverified',
        });
        if (!cls.eligibleForPatientSearch) continue;
        const dist = Number(haversineDistanceKm(origin, { lat: b.lat, lng: b.lng }).toFixed(2));
        if (dist > radiusKm) {
          if (nearestOutsideKm === null || dist < nearestOutsideKm) nearestOutsideKm = dist;
          continue;
        }
        const key = `${b.name.toLowerCase()}:${b.lat.toFixed(3)}:${b.lng.toFixed(3)}`;
        const hasUnits = Boolean(b.lastUpdated);
        const uNum = hasUnits ? Number(b.units) : null;
        const fresh = isStockFresh(b.lastUpdated);
        byKey.set(key, {
          id: b.id,
          externalRegistryId: b.google_place_id,
          facilityName: b.name,
          facilityAddress: b.address,
          country: b.country,
          stateProvince: b.state,
          cityTownVillage: b.city,
          phone: b.phone,
          lat: b.lat,
          lng: b.lng,
          distanceKm: dist,
          distanceDisplay: formatDist(dist),
          verificationLevel: cls.verificationLevel,
          facilityCategory: cls.facilityCategory,
          registrationAuthority: 'BloodBee Verified Registry',
          licenseNumber: b.license_number,
          verificationStatus: 'verified',
          inventoryStatus: classifyGlobalInventoryStatus({
            connected: hasUnits,
            availableUnits: uNum,
            isFresh: fresh,
          }),
          availableUnits: hasUnits ? uNum : null,
          sourceUpdatedAt: b.lastUpdated,
          lastSyncedAt: b.lastUpdated,
          dataSource: 'lifelink_db',
        });
      }

      // C. Synchronized authorized government inventory (e-RaktKosh / UHI / State Portal)
      const syncRows = await query<{
        id: string;
        source_name: string;
        external_bank_id: string;
        bank_name: string;
        address: string;
        city: string | null;
        state: string | null;
        lat: number | null;
        lng: number | null;
        phone: string | null;
        available_units: number | null;
        source_updated_at: string | null;
        last_synced_at: string;
        verification_status: string;
      }>(
        `SELECT id, source_name, external_bank_id, bank_name, address, city, state, lat, lng, phone,
                available_units, source_updated_at::text, last_synced_at::text, verification_status
         FROM synchronized_blood_inventory
         WHERE lat IS NOT NULL AND lng IS NOT NULL
           AND ($1::text IS NULL OR blood_group = $1)
           AND ($2::text IS NULL OR LOWER(component_type) = LOWER($2))`,
        [bloodGroup ?? null, component ?? null],
      );

      for (const s of syncRows.rows) {
        if (s.lat === null || s.lng === null) continue;
        const cls = classifyGlobalFacility({
          facilityName: s.bank_name,
          hasOfficialRegistryId: true,
          hasLicenseNumber: false,
          hasAdminVerification: false,
          isHospitalBloodBankConfirmed: s.bank_name.toLowerCase().includes('hospital'),
          isStorageCentreConfirmed: s.bank_name.toLowerCase().includes('storage'),
          verificationStatus: 'verified',
        });
        if (!cls.eligibleForPatientSearch) continue;
        const dist = Number(haversineDistanceKm(origin, { lat: s.lat, lng: s.lng }).toFixed(2));
        if (dist > radiusKm) {
          if (nearestOutsideKm === null || dist < nearestOutsideKm) nearestOutsideKm = dist;
          continue;
        }
        const fresh = s.verification_status === 'Verified' && isStockFresh(s.source_updated_at);
        const key = `${s.bank_name.toLowerCase()}:${s.lat.toFixed(3)}:${s.lng.toFixed(3)}`;
        byKey.set(key, {
          id: s.id,
          externalRegistryId: s.external_bank_id,
          facilityName: s.bank_name,
          facilityAddress: s.address,
          country: countryRegistry.countryName,
          stateProvince: s.state,
          cityTownVillage: s.city,
          phone: s.phone,
          lat: s.lat,
          lng: s.lng,
          distanceKm: dist,
          distanceDisplay: formatDist(dist),
          verificationLevel: cls.verificationLevel,
          facilityCategory: cls.facilityCategory,
          registrationAuthority: s.source_name.toUpperCase(),
          licenseNumber: null,
          verificationStatus: 'verified',
          inventoryStatus: classifyGlobalInventoryStatus({
            connected: true,
            temporarilyUnavailable: s.verification_status === 'Unavailable',
            availableUnits: s.available_units,
            isFresh: fresh,
          }),
          availableUnits: s.available_units,
          sourceUpdatedAt: s.source_updated_at,
          lastSyncedAt: s.last_synced_at,
          dataSource: s.source_name,
        });
      }
    } catch {
      // DB offline — never fabricate facilities or fill with unverified hospitals!
    }

    const facilities = Array.from(byKey.values()).sort((a, b) => a.distanceKm - b.distanceKm);

    res.json({
      origin,
      radiusKm,
      distanceUnit,
      countryRegistry,
      totalVerified: facilities.length,
      emptyMessage:
        facilities.length === 0
          ? 'No verified blood banks or blood-supply hospitals were found within this search radius.'
          : null,
      nearestOutsideRadiusKm: nearestOutsideKm,
      facilities,
    });
  } catch (err) {
    next(err);
  }
});

// 3. Admin Facility Verification Endpoints
globalFacilitiesRouter.get(
  '/admin/facilities',
  requireAuth,
  requireRole('admin'),
  async (_req, res, next) => {
    try {
      const rows = await query(
        `SELECT id, external_registry_id AS "externalRegistryId", country_code AS "countryCode",
                country, state_province AS "stateProvince", city_town_village AS "cityTownVillage",
                facility_name AS "facilityName", facility_address AS "facilityAddress",
                facility_category AS "facilityCategory", verification_level AS "verificationLevel",
                registration_authority AS "registrationAuthority", license_number AS "licenseNumber",
                verification_status AS "verificationStatus", verification_evidence AS "verificationEvidence",
                verified_at AS "verifiedAt", expires_at AS "expiresAt",
                inventory_integration_status AS "inventoryIntegrationStatus"
         FROM global_verified_facilities
         ORDER BY CASE WHEN verification_status = 'unverified' THEN 0 ELSE 1 END, created_at DESC
         LIMIT 200`,
      );
      res.json({ facilities: rows.rows });
    } catch (err) {
      next(err);
    }
  },
);

globalFacilitiesRouter.post(
  '/admin/verify',
  requireAuth,
  requireRole('admin'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const schema = z.object({
        facilityId: z.string().uuid(),
        action: z.enum(['approved', 'rejected', 'suspended', 'flagged_duplicate']),
        verificationLevel: z.enum([
          'LEVEL_1_BLOOD_BANK',
          'LEVEL_2_HOSPITAL_BLOOD_BANK',
          'LEVEL_3_BLOOD_STORAGE_CENTRE',
          'UNVERIFIED',
        ]),
        registrationAuthority: z.string().trim().max(160).optional(),
        licenseNumber: z.string().trim().max(120).optional(),
        evidenceNote: z.string().trim().min(2).max(500),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid verification decision payload.' });
        return;
      }
      const d = parsed.data;
      const newStatus =
        d.action === 'approved'
          ? 'verified'
          : d.action === 'suspended'
            ? 'suspended'
            : d.action === 'flagged_duplicate'
              ? 'duplicate'
              : 'rejected';

      const prevRes = await query<{ verification_status: string }>(
        `SELECT verification_status FROM global_verified_facilities WHERE id = $1`,
        [d.facilityId],
      );
      if (prevRes.rows.length === 0) {
        res.status(404).json({ error: 'Facility not found.' });
        return;
      }
      const prevStatus = prevRes.rows[0].verification_status;

      const updated = await query(
        `UPDATE global_verified_facilities
         SET verification_status = $2,
             verification_level = $3,
             registration_authority = COALESCE($4, registration_authority),
             license_number = COALESCE($5, license_number),
             verification_evidence = $6,
             verified_at = CASE WHEN $2 = 'verified' THEN NOW() ELSE verified_at END,
             updated_at = NOW()
         WHERE id = $1
         RETURNING id, facility_name AS "facilityName", verification_status AS "verificationStatus",
                   verification_level AS "verificationLevel"`,
        [
          d.facilityId,
          newStatus,
          d.action === 'approved' ? d.verificationLevel : 'UNVERIFIED',
          d.registrationAuthority ?? null,
          d.licenseNumber ?? null,
          d.evidenceNote,
        ],
      );

      await query(
        `INSERT INTO facility_verification_audit
          (facility_id, action, previous_status, new_status, verification_level, evidence_note, reviewed_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [d.facilityId, d.action, prevStatus, newStatus, d.verificationLevel, d.evidenceNote, req.user!.sub],
      );

      res.json({ facility: updated.rows[0] });
    } catch (err) {
      next(err);
    }
  },
);
