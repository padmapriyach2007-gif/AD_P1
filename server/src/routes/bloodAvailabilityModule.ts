import { Router } from 'express';
import { z } from 'zod';
import { query } from '../db/pool.js';
import { env, hasGoogleMapsServerKey } from '../config/env.js';
import { verifyAuthToken } from '../services/auth.js';
import { BLOOD_GROUPS, haversineDistanceKm } from '../services/compatibility.js';
import {
  SUPPORTED_COMPONENTS,
  fetchAuthorizedBloodStock,
  getStockProviderStatus,
} from '../services/eraktkosh.js';
import { discoverNearbyFacilities } from '../services/googlePlaces.js';
import {
  ALL_INDIA_STATES_UTS,
  FACILITY_CATEGORY_BUCKETS,
  INDIA_STATE_DISTRICTS,
  MATRIX_BLOOD_COLUMNS,
  MATRIX_COMPONENTS,
  type SearchDiagnostics,
  type StockCentreRecord,
  type StockMatrixRow,
  buildBloodGroupBreakdown,
  classifyFacilityVerificationStatus,
  classifyStockAvailabilityStatus,
  emptyMatrixRow,
  isEligibleVerifiedBloodFacility,
  mapFacilityCategoryBucket,
  mapGroupToCol,
  normalizeComponentLabel,
  partitionAndRankStockCentres,
} from '../services/bloodStockSearch.js';

export const bloodAvailabilityModuleRouter = Router();

/**
 * Dynamic States & Districts endpoint for Blood Availability Search.
 * Merges the structured India States/UTs dataset with any live states/districts in PostgreSQL.
 */
bloodAvailabilityModuleRouter.get('/locations', async (req, res) => {
  const requestedState = typeof req.query.state === 'string' ? req.query.state.trim() : '';
  const stateSet = new Set<string>(ALL_INDIA_STATES_UTS);
  const districtSet = new Set<string>(
    requestedState ? INDIA_STATE_DISTRICTS[requestedState] ?? [] : [],
  );

  try {
    const stRows = await query<{ state: string | null }>(
      `SELECT DISTINCT state FROM blood_banks WHERE state IS NOT NULL AND TRIM(state) <> ''`,
    );
    for (const r of stRows.rows) {
      if (r.state) stateSet.add(r.state.trim());
    }
    if (requestedState) {
      const distRows = await query<{ district: string | null }>(
        `SELECT DISTINCT district FROM blood_banks
         WHERE LOWER(TRIM(state)) = LOWER(TRIM($1)) AND district IS NOT NULL AND TRIM(district) <> ''`,
        [requestedState],
      );
      for (const r of distRows.rows) {
        if (r.district) districtSet.add(r.district.trim());
      }
    }
  } catch {
    // DB offline — continue with static geographical registry cleanly
  }

  res.json({
    states: Array.from(stateSet).sort((a, b) => a.localeCompare(b)),
    state: requestedState || null,
    districts: Array.from(districtSet).sort((a, b) => a.localeCompare(b)),
  });
});

const searchSchema = z.object({
  service: z.string().trim().default('Blood Availability'),
  searchMode: z.enum(['state_district', 'nearby']).default('state_district'),
  state: z.string().trim().max(120).optional(),
  district: z.string().trim().max(120).optional(),
  locationQuery: z.string().trim().max(180).optional(),
  bloodCentre: z.string().trim().max(180).optional(),
  bloodGroup: z.string().trim().max(12).default('All'),
  component: z.string().trim().max(80).default('Whole Blood'),
  categoryBucket: z
    .enum(['All', ...FACILITY_CATEGORY_BUCKETS])
    .default('All'),
  facilityTab: z.enum(['all', 'hospital', 'blood_bank']).default('all'),
  includeUnverified: z.boolean().default(false),
  lat: z.number().finite().min(-90).max(90).optional(),
  lng: z.number().finite().min(-180).max(180).optional(),
  radiusKm: z.number().finite().min(1).max(200).default(50),
  sortBy: z.enum(['nearest', 'availability', 'latest', 'name']).default('availability'),
  page: z.number().int().min(1).default(1),
  pageSize: z.number().int().min(1).max(100).default(10),
});

async function geocodePlace(place: string): Promise<{ lat: number; lng: number } | null> {
  try {
    if (hasGoogleMapsServerKey()) {
      const gr = await fetch(
        `https://maps.googleapis.com/maps/api/geocode/json?address=${encodeURIComponent(place)}&key=${encodeURIComponent(env.googleMapsServerApiKey)}`,
        { signal: AbortSignal.timeout(7000) },
      );
      const gd = (await gr.json()) as { results?: Array<{ geometry?: { location?: { lat: number; lng: number } } }> };
      const loc = gd.results?.[0]?.geometry?.location;
      if (loc) return { lat: loc.lat, lng: loc.lng };
    } else {
      const nr = await fetch(
        `https://nominatim.openstreetmap.org/search?format=json&limit=1&q=${encodeURIComponent(place)}`,
        {
          headers: { 'User-Agent': 'BloodBee-AvailabilityModule/1.0' },
          signal: AbortSignal.timeout(7000),
        },
      );
      if (nr.ok) {
        const rows = (await nr.json()) as Array<{ lat?: string; lon?: string }>;
        if (rows[0]?.lat && rows[0]?.lon) {
          return { lat: Number(rows[0].lat), lng: Number(rows[0].lon) };
        }
      }
    }
  } catch {
    // Geocoding failed cleanly
  }
  return null;
}

bloodAvailabilityModuleRouter.post('/search', async (req, res, next) => {
  try {
    const parsed = searchSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid blood availability search filters.' });
      return;
    }
    const d = parsed.data;
    const fetchedAt = new Date().toISOString();
    const bgTarget =
      d.bloodGroup !== 'All' && (BLOOD_GROUPS as readonly string[]).includes(d.bloodGroup)
        ? d.bloodGroup
        : null;
    const compTarget = d.component !== 'All' ? normalizeComponentLabel(d.component) : null;

    let origin: { lat: number; lng: number } | null =
      d.lat !== undefined && d.lng !== undefined ? { lat: d.lat, lng: d.lng } : null;

    if (!origin && d.locationQuery) {
      origin = await geocodePlace(d.locationQuery);
    } else if (!origin && (d.district || d.state)) {
      const place = [d.district, d.state, 'India'].filter(Boolean).join(', ');
      origin = await geocodePlace(place);
    }

    const byId = new Map<string, StockCentreRecord>();
    const providerStatus = getStockProviderStatus();
    let sourceTemporarilyUnavailable = false;
    let sourceLimitationNote: string | null = !providerStatus.anyConfigured
      ? 'Official e-RaktKosh (https://eraktkosh.mohfw.gov.in/BLDAHIMS/bloodbank/stockAvailability.cnt) does not expose a public unauthenticated JSON API and requires authorized MoHFW / C-DAC credentials or a data-sharing agreement. Showing verified BloodBee database and synced records only; unverified facilities are excluded by default.'
      : null;

    const diagnostics: SearchDiagnostics = {
      sourceRecordsReceived: 0,
      recordsProcessed: 0,
      verifiedRecords: 0,
      excludedRecords: 0,
      exclusionReasons: {},
      pagesFetched: 0,
    };
    const bumpExclusion = (reason: string) => {
      diagnostics.excludedRecords += 1;
      diagnostics.exclusionReasons[reason] = (diagnostics.exclusionReasons[reason] || 0) + 1;
    };

    // 1. Authorized e-RaktKosh / UHI live stock (paginated across all pages when credentials are configured)
    if (origin || d.state || d.district) {
      const apiComp =
        !compTarget
          ? 'All'
          : compTarget === 'Packed Red Blood Cells (PRBC)'
            ? 'PRBC'
            : compTarget === 'Fresh Frozen Plasma (FFP)'
              ? 'FFP'
              : (SUPPORTED_COMPONENTS as readonly string[]).includes(compTarget)
                ? (compTarget as (typeof SUPPORTED_COMPONENTS)[number])
                : 'Whole Blood';
      const live = await fetchAuthorizedBloodStock({
        lat: origin?.lat ?? null,
        lng: origin?.lng ?? null,
        radiusKm: d.radiusKm,
        state: d.state,
        district: d.district,
        bloodGroup: (bgTarget as (typeof BLOOD_GROUPS)[number]) || 'All',
        component: apiComp,
      });
      diagnostics.pagesFetched += live.pagesFetched ?? 0;
      diagnostics.sourceRecordsReceived += live.records.length;
      if (live.error) {
        sourceTemporarilyUnavailable = true;
        sourceLimitationNote = live.error;
      }
      for (const r of live.records) {
        diagnostics.recordsProcessed += 1;
        const rComp = normalizeComponentLabel(r.component || compTarget || 'Whole Blood');
        const row = emptyMatrixRow(rComp);
        const col = mapGroupToCol(r.bloodGroup);
        if (col) row.units[col] = r.availableUnits;
        const matrix = [row];
        const status = classifyStockAvailabilityStatus({
          verified: r.verified,
          availableUnits: r.availableUnits,
          officialUpdatedAt: r.lastStockUpdatedAt,
          sourceTemporarilyUnavailable: Boolean(live.error),
        });
        const distKm = origin ? Number(haversineDistanceKm(origin, { lat: r.lat, lng: r.lng }).toFixed(2)) : null;
        byId.set(`ext:${r.externalId}`, {
          id: `ext:${r.externalId}`,
          name: r.name,
          address: r.address,
          state: d.state || null,
          district: d.district || null,
          city: r.city,
          category: 'Authorized Registry',
          categoryBucket: mapFacilityCategoryBucket({ category: 'Authorized Registry', name: r.name }),
          centreType: r.name.toLowerCase().includes('storage') ? 'Blood Storage Centre' : 'Blood Bank',
          phone: r.phone,
          email: null,
          lat: r.lat,
          lng: r.lng,
          distanceKm: distKm,
          bloodGroup: bgTarget || r.bloodGroup || 'All Blood Groups',
          component: compTarget || rComp,
          availableUnits: r.availableUnits,
          availabilityStatus: status,
          availabilitySummary:
            r.availableUnits !== null ? `${r.bloodGroup}: ${r.availableUnits} u (${rComp})` : status,
          totalMatchingUnits: r.availableUnits,
          officialUpdatedAt: r.lastStockUpdatedAt,
          lastUpdatedAt: r.lastStockUpdatedAt,
          lastSyncedAt: live.fetchedAt,
          dataSource: r.source,
          facilityVerificationStatus: classifyFacilityVerificationStatus({
            verified: r.verified,
            hasOfficialRegistryId: true,
          }),
          verificationStatus: status === 'Available' || status === 'Limited Stock' || status === 'Out of Stock' ? 'Verified Live' : 'Unverified Directory',
          stockMatrix: matrix,
          bloodGroupBreakdown: buildBloodGroupBreakdown(matrix),
        });
      }
    }

    // 1b. Synchronized official blood inventory from InventorySyncEngine
    try {
      const syncedRows = await query<{
        source_name: string;
        external_bank_id: string;
        bank_name: string;
        address: string;
        city: string | null;
        state: string | null;
        lat: number | null;
        lng: number | null;
        phone: string | null;
        blood_group: string;
        component_type: string;
        available_units: number | null;
        source_updated_at: string | null;
        last_synced_at: string;
        verification_status: string;
      }>(
        `SELECT source_name, external_bank_id, bank_name, address, city, state, lat, lng, phone,
                blood_group, component_type, available_units, source_updated_at::text, last_synced_at::text, verification_status
         FROM synchronized_blood_inventory`,
      );
      diagnostics.sourceRecordsReceived += syncedRows.rows.length;
      const syncGrouped = new Map<string, typeof syncedRows.rows>();
      for (const sr of syncedRows.rows) {
        const key = `sync:${sr.source_name}:${sr.external_bank_id}`;
        const list = syncGrouped.get(key) ?? [];
        list.push(sr);
        syncGrouped.set(key, list);
      }
      for (const [key, grp] of syncGrouped.entries()) {
        const head = grp[0];
        diagnostics.recordsProcessed += 1;
        const matrixByComp = new Map<string, StockMatrixRow>();
        for (const cName of MATRIX_COMPONENTS) matrixByComp.set(cName, emptyMatrixRow(cName));
        let matchedUnits: number | null = null;
        let latestTs: string | null = null;
        for (const item of grp) {
          const normComp = normalizeComponentLabel(item.component_type);
          const col = mapGroupToCol(item.blood_group);
          if (col && item.available_units !== null) {
            const mRow = matrixByComp.get(normComp) ?? emptyMatrixRow(normComp);
            mRow.units[col] = item.available_units;
            matrixByComp.set(normComp, mRow);
          }
          if (item.source_updated_at && (!latestTs || item.source_updated_at > latestTs)) {
            latestTs = item.source_updated_at;
          }
          const bgOk = !bgTarget || item.blood_group === bgTarget;
          const compOk = !compTarget || normComp === compTarget;
          if (bgOk && compOk && item.available_units !== null) {
            matchedUnits = (matchedUnits ?? 0) + item.available_units;
          }
        }
        const status = classifyStockAvailabilityStatus({
          verified: head.verification_status === 'Verified',
          availableUnits: matchedUnits,
          officialUpdatedAt: latestTs,
          sourceTemporarilyUnavailable: head.verification_status === 'Unavailable',
        });
        const sLat = head.lat ?? 0;
        const sLng = head.lng ?? 0;
        const distKm = origin && head.lat !== null && head.lng !== null
          ? Number(haversineDistanceKm(origin, { lat: sLat, lng: sLng }).toFixed(2))
          : null;
        const fullMatrix = Array.from(matrixByComp.values());
        byId.set(key, {
          id: key,
          name: head.bank_name,
          address: head.address,
          state: head.state,
          district: head.city,
          city: head.city,
          category: 'Synced Official Registry',
          categoryBucket: mapFacilityCategoryBucket({ category: head.source_name, name: head.bank_name }),
          centreType: head.bank_name.toLowerCase().includes('storage') ? 'Blood Storage Centre' : 'Blood Bank',
          phone: head.phone,
          email: null,
          lat: sLat,
          lng: sLng,
          distanceKm: distKm,
          bloodGroup: bgTarget || 'All Blood Groups',
          component: compTarget || 'All Components',
          availableUnits: matchedUnits,
          availabilityStatus: status,
          availabilitySummary: matchedUnits !== null ? `${matchedUnits} u` : status,
          totalMatchingUnits: matchedUnits,
          officialUpdatedAt: latestTs,
          lastUpdatedAt: latestTs,
          lastSyncedAt: head.last_synced_at,
          dataSource: head.source_name,
          facilityVerificationStatus: 'Verified',
          verificationStatus: head.verification_status === 'Verified' ? 'Verified Live' : 'Unverified Directory',
          stockMatrix: fullMatrix.filter((m) => (compTarget ? m.component === compTarget : true)),
          bloodGroupBreakdown: buildBloodGroupBreakdown(fullMatrix),
        });
      }
    } catch {
      // DB offline — never invent records
    }

    // 2. Synced inventory from InventorySyncEngine + Registered PostgreSQL blood_banks
    try {
      const dbBanks = await query<{
        id: string;
        name: string;
        address: string;
        state: string | null;
        district: string | null;
        city: string | null;
        category: string | null;
        centre_type: string | null;
        license_number: string | null;
        phone: string | null;
        email: string | null;
        lat: number;
        lng: number;
        verified: boolean;
        updated_at: string;
      }>(
        `SELECT id, name, address, state, district, city, category, centre_type,
                license_number, phone, email, lat, lng, verified, updated_at::text
         FROM blood_banks`,
      );
      const dbBatches = await query<{
        blood_bank_id: string;
        blood_group: string;
        component_type: string;
        units: string;
        last_updated: string;
      }>(
        `SELECT blood_bank_id, blood_group, component_type,
                SUM(units_available)::text AS units,
                MAX(updated_at)::text AS last_updated
         FROM blood_inventory_batches
         WHERE expiry_date > CURRENT_DATE AND status = 'available'
         GROUP BY blood_bank_id, blood_group, component_type`,
      );

      const batchMap = new Map<string, typeof dbBatches.rows>();
      for (const b of dbBatches.rows) {
        const list = batchMap.get(b.blood_bank_id) ?? [];
        list.push(b);
        batchMap.set(b.blood_bank_id, list);
      }

      for (const bb of dbBanks.rows) {
        diagnostics.sourceRecordsReceived += 1;
        diagnostics.recordsProcessed += 1;
        const isStorage = (bb.centre_type || '').toLowerCase().includes('storage');
        const isHospitalBank = (bb.centre_type || '').toLowerCase().includes('hospital');
        if (
          !isEligibleVerifiedBloodFacility({
            name: bb.name,
            hasOfficialRegistryId: false,
            hasLicenseNumber: Boolean(bb.license_number),
            hasAdminVerification: Boolean(bb.verified),
            isHospitalBloodBankConfirmed: isHospitalBank,
            isStorageCentreConfirmed: isStorage,
            verificationStatus: bb.verified ? 'verified' : 'unverified',
          })
        ) {
          bumpExclusion('db_unverified_facility');
          continue;
        }

        const bRows = batchMap.get(bb.id) ?? [];
        const matrixByComp = new Map<string, StockMatrixRow>();
        for (const cName of MATRIX_COMPONENTS) {
          matrixByComp.set(cName, emptyMatrixRow(cName));
        }

        let totalMatch = 0;
        let hasAnyMatch = false;
        let latestTs: string | null = null;
        const summaryParts: string[] = [];

        for (const br of bRows) {
          const normComp = normalizeComponentLabel(br.component_type);
          const col = mapGroupToCol(br.blood_group);
          const u = Number(br.units);
          if (col) {
            const mRow = matrixByComp.get(normComp) ?? emptyMatrixRow(normComp);
            mRow.units[col] = u;
            matrixByComp.set(normComp, mRow);
          }
          if (br.last_updated && (!latestTs || br.last_updated > latestTs)) latestTs = br.last_updated;

          const bgOk = !bgTarget || br.blood_group === bgTarget;
          const compOk = !compTarget || normComp === compTarget;
          if (bgOk && compOk) {
            hasAnyMatch = true;
            totalMatch += u;
            if (u > 0) summaryParts.push(`${br.blood_group}: ${u}`);
          }
        }

        const fullMatrix = Array.from(matrixByComp.values());
        const filteredMatrix = fullMatrix.filter((m) => (compTarget ? m.component === compTarget : true));
        const officialTs = latestTs || bb.updated_at;
        const unitsForStatus = hasAnyMatch ? totalMatch : null;
        const status = classifyStockAvailabilityStatus({
          verified: Boolean(bb.verified && latestTs),
          availableUnits: unitsForStatus,
          officialUpdatedAt: officialTs,
        });

        const distKm = origin ? Number(haversineDistanceKm(origin, { lat: bb.lat, lng: bb.lng }).toFixed(2)) : null;
        if (d.searchMode === 'nearby' && distKm !== null && distKm > d.radiusKm) {
          continue;
        }

        byId.set(`db:${bb.id}`, {
          id: bb.id,
          name: bb.name,
          address: bb.address,
          state: bb.state,
          district: bb.district,
          city: bb.city,
          category: bb.category || 'Registered Facility',
          categoryBucket: mapFacilityCategoryBucket({
            category: bb.category,
            centreType: bb.centre_type,
            name: bb.name,
          }),
          centreType: bb.centre_type || 'Blood Bank',
          phone: bb.phone,
          email: bb.email,
          lat: bb.lat,
          lng: bb.lng,
          distanceKm: distKm,
          bloodGroup: bgTarget || 'All Blood Groups',
          component: compTarget || 'All Components',
          availableUnits: unitsForStatus,
          availabilityStatus: status,
          availabilitySummary:
            summaryParts.length > 0 ? summaryParts.slice(0, 6).join(', ') : status,
          totalMatchingUnits: unitsForStatus,
          officialUpdatedAt: officialTs,
          lastUpdatedAt: officialTs,
          lastSyncedAt: fetchedAt,
          dataSource: 'lifelink_db',
          facilityVerificationStatus: classifyFacilityVerificationStatus({
            verified: bb.verified,
            hasLicenseNumber: Boolean(bb.license_number),
          }),
          verificationStatus: bb.verified && latestTs ? 'Registered / Manual' : 'Unverified Directory',
          stockMatrix: filteredMatrix,
          bloodGroupBreakdown: buildBloodGroupBreakdown(fullMatrix),
        });
      }
    } catch {
      // DB offline — never invent records
    }

    // 3. Google Places verified blood-bank directory ONLY (never ordinary hospitals!)
    if (origin && hasGoogleMapsServerKey()) {
      try {
        const gp = await discoverNearbyFacilities(origin.lat, origin.lng, Math.min(50, d.radiusKm), false);
        for (const f of gp.facilities) {
          diagnostics.sourceRecordsReceived += 1;
          diagnostics.recordsProcessed += 1;
          // Strict rule: Do NOT display ordinary hospitals!
          const nameLow = f.name.toLowerCase();
          const isBloodFacility =
            f.kind === 'blood_bank' ||
            nameLow.includes('blood bank') ||
            nameLow.includes('blood centre') ||
            nameLow.includes('blood center') ||
            nameLow.includes('blood storage') ||
            nameLow.includes('transfusion');
          if (!isBloodFacility) {
            bumpExclusion('ordinary_hospital_excluded');
            continue;
          }

          const key = `gp:${f.placeId}`;
          if (byId.has(key)) continue;
          const fullMatrix = [...MATRIX_COMPONENTS].map((c) => emptyMatrixRow(c));
          const filteredMatrix = (compTarget ? [compTarget] : [...MATRIX_COMPONENTS]).map((c) => emptyMatrixRow(c));
          const status = classifyStockAvailabilityStatus({
            verified: false,
            availableUnits: null,
            officialUpdatedAt: null,
            sourceTemporarilyUnavailable,
          });
          byId.set(key, {
            id: f.placeId,
            name: f.name,
            address: f.address || 'Address unavailable',
            state: d.state || null,
            district: d.district || null,
            city: f.city,
            category: 'Directory Blood Centre',
            categoryBucket: mapFacilityCategoryBucket({ category: 'Directory Blood Centre', name: f.name }),
            centreType: nameLow.includes('storage') ? 'Blood Storage Centre' : 'Blood Bank',
            phone: f.phone,
            email: null,
            lat: f.coords.lat,
            lng: f.coords.lng,
            distanceKm: Number(haversineDistanceKm(origin, f.coords).toFixed(2)),
            bloodGroup: bgTarget || 'All Blood Groups',
            component: compTarget || 'All Components',
            availableUnits: null,
            availabilityStatus: status,
            availabilitySummary: status,
            totalMatchingUnits: null,
            officialUpdatedAt: null,
            lastUpdatedAt: null,
            lastSyncedAt: fetchedAt,
            dataSource: 'google_places',
            facilityVerificationStatus: 'Pending Verification',
            verificationStatus: 'Unverified Directory',
            stockMatrix: filteredMatrix,
            bloodGroupBreakdown: buildBloodGroupBreakdown(fullMatrix),
          });
        }
      } catch {
        // Non-fatal
      }
    }

    const {
      allFiltered,
      rankedVerifiedCentres,
      unverifiedStockCentres,
      counts,
    } = partitionAndRankStockCentres(Array.from(byId.values()), {
      state: d.searchMode === 'state_district' ? d.state : undefined,
      district: d.searchMode === 'state_district' ? d.district : undefined,
      bloodCentre: d.bloodCentre,
      categoryBucket: d.categoryBucket,
      facilityTab: d.facilityTab,
      includeUnverified: d.includeUnverified,
      sortBy: d.sortBy,
    });

    diagnostics.verifiedRecords = rankedVerifiedCentres.length;
    if (unverifiedStockCentres.length > 0 && !d.includeUnverified) {
      diagnostics.exclusionReasons['unverified_or_stale_stock_separated'] = unverifiedStockCentres.length;
    }

    const total = allFiltered.length;
    const totalPages = Math.max(1, Math.ceil(total / d.pageSize));
    const safePage = Math.min(d.page, totalPages);
    const paged = allFiltered.slice((safePage - 1) * d.pageSize, safePage * d.pageSize);

    // Admin-only diagnostics check via Bearer JWT
    let isAdmin = false;
    const authHeader = req.headers.authorization;
    if (authHeader?.startsWith('Bearer ')) {
      try {
        const claims = verifyAuthToken(authHeader.slice(7));
        if (claims?.role === 'admin') isAdmin = true;
      } catch {
        // Non-admin or expired token
      }
    }

    res.json({
      service: d.service,
      searchMode: d.searchMode,
      resolvedOrigin: origin,
      fetchedAt,
      lastSyncedAt: fetchedAt,
      stockProvider: providerStatus,
      limitationNote: sourceLimitationNote,
      columns: MATRIX_BLOOD_COLUMNS,
      counts,
      total,
      page: safePage,
      pageSize: d.pageSize,
      totalPages,
      centres: allFiltered,
      rankedVerifiedCentres,
      unverifiedStockCentres,
      pagedCentres: paged,
      ...(isAdmin ? { diagnostics } : {}),
    });
  } catch (err) {
    next(err);
  }
});
