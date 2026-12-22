import { Router } from 'express';
import { z } from 'zod';
import { env, hasGoogleMapsServerKey } from '../config/env.js';
import { BLOODBEE_COMPONENTS, BLOOD_GROUPS, haversineDistanceKm } from '../services/compatibility.js';
import { discoverNearbyFacilities } from '../services/googlePlaces.js';
import { computeDrivingRoutes, enrichWithDrivingRoutes } from '../services/googleRoutes.js';
import {
  SUPPORTED_COMPONENTS,
  classifyAvailability,
  fetchAuthorizedBloodStock,
  getStockProviderStatus,
  isStockFresh,
} from '../services/eraktkosh.js';
import { query } from '../db/pool.js';

export const realBloodBanksRouter = Router();

// 1. POST /api/location/resolve — Geocode hospital, address, area, city or PIN code
realBloodBanksRouter.post('/location/resolve', async (req, res) => {
  const parsed = z.object({ query: z.string().trim().min(2).max(260) }).safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Enter at least 2 characters for the starting location.' });
    return;
  }

  const q = parsed.data.query;
  try {
    if (hasGoogleMapsServerKey()) {
      const geoUrl = `https://maps.googleapis.com/maps/api/geocode/json?address=${encodeURIComponent(q)}&key=${encodeURIComponent(env.googleMapsServerApiKey)}`;
      const gRes = await fetch(geoUrl, { signal: AbortSignal.timeout(8000) });
      const data = (await gRes.json()) as {
        status?: string;
        results?: Array<{
          place_id?: string;
          formatted_address?: string;
          geometry?: { location?: { lat: number; lng: number } };
          types?: string[];
        }>;
      };
      if (data.status === 'OK' && data.results?.length) {
        const candidates = data.results.slice(0, 5).map((r) => ({
          placeId: r.place_id ?? null,
          formattedAddress: r.formatted_address ?? q,
          lat: r.geometry?.location?.lat ?? null,
          lng: r.geometry?.location?.lng ?? null,
          types: r.types ?? [],
        })).filter((c) => c.lat !== null && c.lng !== null);
        if (candidates.length > 0) {
          res.json({
            resolved: candidates[0],
            candidates,
            ambiguous: candidates.length > 1,
            source: 'google_geocoding',
          });
          return;
        }
      }
      res.status(404).json({
        error: 'Location coordinates could not be verified.',
        candidates: [],
      });
      return;
    }

    // Fallback: OpenStreetMap Nominatim (real geocoding, no fake coordinates)
    const nRes = await fetch(
      `https://nominatim.openstreetmap.org/search?format=json&limit=5&addressdetails=1&q=${encodeURIComponent(q)}`,
      {
        headers: { 'User-Agent': 'LifeLink360-BloodBankFinder/1.0' },
        signal: AbortSignal.timeout(8000),
      },
    );
    if (!nRes.ok) {
      res.status(503).json({ error: 'Geocoding service temporarily unavailable.' });
      return;
    }
    const rows = (await nRes.json()) as Array<{
      place_id?: number;
      display_name?: string;
      lat?: string;
      lon?: string;
      type?: string;
    }>;
    const candidates = rows
      .map((r) => ({
        placeId: r.place_id ? String(r.place_id) : null,
        formattedAddress: r.display_name || q,
        lat: Number(r.lat),
        lng: Number(r.lon),
        types: r.type ? [r.type] : [],
      }))
      .filter((c) => Number.isFinite(c.lat) && Number.isFinite(c.lng));

    if (candidates.length === 0) {
      res.status(404).json({
        error: 'Location coordinates could not be verified.',
        candidates: [],
      });
      return;
    }

    res.json({
      resolved: candidates[0],
      candidates,
      ambiguous: candidates.length > 1,
      source: 'nominatim',
    });
  } catch (err) {
    res.status(503).json({
      error: `Geocoding failed: ${err instanceof Error ? err.message : 'Network error'}`,
    });
  }
});

// 2. POST /api/bloodbanks/nearby — Real stock + real route matrix discovery
const nearbyBodySchema = z.object({
  lat: z.number().finite().min(-90).max(90),
  lng: z.number().finite().min(-180).max(180),
  radiusKm: z.number().finite().min(1).max(100).default(25),
  bloodGroup: z.enum(BLOOD_GROUPS),
  component: z.enum(SUPPORTED_COMPONENTS).default('Whole Blood'),
  unitsRequested: z.number().int().min(1).max(50).default(1),
  verifiedOnly: z.boolean().default(false),
});

realBloodBanksRouter.post('/bloodbanks/nearby', async (req, res, next) => {
  try {
    const parsed = nearbyBodySchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid search parameters.', details: parsed.error.flatten() });
      return;
    }
    const { lat, lng, radiusKm, bloodGroup, component, unitsRequested, verifiedOnly } = parsed.data;
    const origin = { lat, lng };
    const fetchedAt = new Date().toISOString();

    const [stockRes, placesRes] = await Promise.all([
      fetchAuthorizedBloodStock({ lat, lng, radiusKm, bloodGroup, component }),
      hasGoogleMapsServerKey()
        ? discoverNearbyFacilities(lat, lng, radiusKm, false).catch(() => null)
        : Promise.resolve(null),
    ]);

    const mergedMap = new Map<
      string,
      {
        id: string;
        name: string;
        address: string;
        phone: string | null;
        lat: number;
        lng: number;
        bloodGroup: string;
        component: string;
        availableUnits: number | null;
        requestedUnits: number;
        availabilityStatus: string;
        lastStockUpdatedAt: string | null;
        isFresh: boolean;
        verified: boolean;
        dataSource: string;
        straightLineKm: number;
        roadDistanceKm: number | null;
        durationSeconds: number | null;
        durationText: string | null;
        routeStatus: 'available' | 'unavailable';
      }
    >();

    // Authorized national stock records (e-RaktKosh / UHI)
    for (const r of stockRes.records) {
      const sDist = haversineDistanceKm(origin, { lat: r.lat, lng: r.lng });
      if (sDist > radiusKm) continue;
      const fresh = isStockFresh(r.lastStockUpdatedAt);
      const status = classifyAvailability(
        r.availableUnits,
        unitsRequested,
        r.verified,
        r.lastStockUpdatedAt,
      );
      mergedMap.set(r.externalId, {
        id: r.externalId,
        name: r.name,
        address: r.address,
        phone: r.phone,
        lat: r.lat,
        lng: r.lng,
        bloodGroup,
        component,
        availableUnits: r.availableUnits,
        requestedUnits: unitsRequested,
        availabilityStatus: status,
        lastStockUpdatedAt: r.lastStockUpdatedAt,
        isFresh: fresh,
        verified: r.verified && fresh,
        dataSource: r.source,
        straightLineKm: Number(sDist.toFixed(2)),
        roadDistanceKm: null,
        durationSeconds: null,
        durationText: null,
        routeStatus: 'unavailable',
      });
    }

    // Registered Google Places real blood banks (honestly marked Unverified if no live stock feed)
    if (placesRes?.facilities) {
      for (const f of placesRes.facilities) {
        if (f.kind === 'hospital') continue;
        if (mergedMap.has(f.placeId)) continue;
        const sDist = haversineDistanceKm(origin, f.coords);
        if (sDist > radiusKm) continue;
        mergedMap.set(f.placeId, {
          id: f.placeId,
          name: f.name,
          address: f.address || 'Address unavailable',
          phone: f.phone || null,
          lat: f.coords.lat,
          lng: f.coords.lng,
          bloodGroup,
          component,
          availableUnits: null,
          requestedUnits: unitsRequested,
          availabilityStatus: 'Unverified',
          lastStockUpdatedAt: null,
          isFresh: false,
          verified: false,
          dataSource: 'google_places',
          straightLineKm: Number(sDist.toFixed(2)),
          roadDistanceKm: null,
          durationSeconds: null,
          durationText: null,
          routeStatus: 'unavailable',
        });
      }
    }

    // Registered PostgreSQL blood_inventory_batches (when DB configured)
    try {
      const dbRows = await query<{
        id: string;
        name: string;
        address: string;
        phone: string | null;
        lat: number;
        lng: number;
        units: string;
        lastUpdated: string;
      }>(
        `SELECT bb.id, bb.name, bb.address, bb.phone, bb.lat, bb.lng,
                COALESCE(SUM(CASE WHEN b.expiry_date > CURRENT_DATE AND b.status = 'available' THEN b.units_available ELSE 0 END), 0)::text AS units,
                MAX(b.updated_at)::text AS "lastUpdated"
         FROM blood_banks bb
         LEFT JOIN blood_inventory_batches b
           ON b.blood_bank_id = bb.id AND b.blood_group = $1 AND b.component_type = $2
         GROUP BY bb.id`,
        [bloodGroup, component],
      );
      for (const row of dbRows.rows) {
        const sDist = haversineDistanceKm(origin, { lat: row.lat, lng: row.lng });
        if (sDist > radiusKm) continue;
        const units = row.lastUpdated ? Number(row.units) : null;
        const fresh = isStockFresh(row.lastUpdated);
        mergedMap.set(row.id, {
          id: row.id,
          name: row.name,
          address: row.address,
          phone: row.phone,
          lat: row.lat,
          lng: row.lng,
          bloodGroup,
          component,
          availableUnits: units,
          requestedUnits: unitsRequested,
          availabilityStatus: classifyAvailability(units, unitsRequested, Boolean(row.lastUpdated), row.lastUpdated),
          lastStockUpdatedAt: row.lastUpdated || null,
          isFresh: fresh,
          verified: Boolean(row.lastUpdated) && fresh,
          dataSource: 'lifelink_db',
          straightLineKm: Number(sDist.toFixed(2)),
          roadDistanceKm: null,
          durationSeconds: null,
          durationText: null,
          routeStatus: 'unavailable',
        });
      }
    } catch {
      // DB offline — report honestly without inventing records
    }

    let items = Array.from(mergedMap.values());
    if (verifiedOnly) {
      items = items.filter((i) => i.verified);
    }

    // Enrich with real Google Routes Matrix (NEVER fake driving distance!)
    if (hasGoogleMapsServerKey() && items.length > 0) {
      const dummyFacilities = items.map((i) => ({
        id: i.id,
        placeId: i.id,
        name: i.name,
        kind: 'blood_bank' as const,
        coords: { lat: i.lat, lng: i.lng },
        address: i.address,
        city: null,
        country: null,
        phone: i.phone,
        website: null,
        googleMapsUri: null,
        openingHours: [],
        openNow: null,
        businessStatus: null,
        types: [],
        distanceKm: i.straightLineKm,
        distanceSource: 'haversine' as const,
        durationSeconds: null,
        durationText: null,
        isRegistered: i.verified,
        registeredBankId: null,
        inventoryState: i.verified ? ('verified' as const) : ('unavailable' as const),
        inventory: [],
        lastInventoryUpdatedAt: i.lastStockUpdatedAt,
        hasCompatibleVerifiedStock: false,
        compatibleUnitsAvailable: 0,
      }));
      const routed = await enrichWithDrivingRoutes(origin, dummyFacilities);
      routed.facilities.forEach((rf, idx) => {
        if (rf.distanceSource === 'routes_api') {
          items[idx].roadDistanceKm = Number(rf.distanceKm.toFixed(2));
          items[idx].durationSeconds = rf.durationSeconds;
          items[idx].durationText = rf.durationText;
          items[idx].routeStatus = 'available';
        }
      });
    }

    res.json({
      origin,
      radiusKm,
      bloodGroup,
      component,
      unitsRequested,
      lastSyncedAt: fetchedAt,
      stockProvider: getStockProviderStatus(),
      stockSourceMessage: stockRes.error || stockRes.message || null,
      routingConfigured: hasGoogleMapsServerKey(),
      bloodBanks: items,
    });
  } catch (err) {
    next(err);
  }
});

// 3. GET /api/bloodbanks/:id/availability
realBloodBanksRouter.get('/bloodbanks/:id/availability', async (req, res) => {
  try {
    const rows = await query(
      `SELECT blood_group AS "bloodGroup", component_type AS "component",
              units_available AS "availableUnits", expiry_date::text AS "expiryDate",
              updated_at::text AS "lastStockUpdatedAt"
       FROM blood_inventory_batches
       WHERE blood_bank_id = $1 AND expiry_date > CURRENT_DATE AND status = 'available'
       ORDER BY expiry_date ASC`,
      [req.params.id],
    );
    res.json({
      bloodBankId: req.params.id,
      inventory: rows.rows,
      fetchedAt: new Date().toISOString(),
    });
  } catch {
    res.status(503).json({
      bloodBankId: req.params.id,
      inventory: null,
      error: 'Blood stock information unavailable.',
      fetchedAt: new Date().toISOString(),
    });
  }
});

// 4. POST /api/bloodbanks/routes — Real driving route calculation
realBloodBanksRouter.post('/bloodbanks/routes', async (req, res) => {
  const schema = z.object({
    origin: z.object({ lat: z.number().finite(), lng: z.number().finite() }),
    destination: z.object({ lat: z.number().finite(), lng: z.number().finite() }),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid origin or destination coordinates.' });
    return;
  }
  try {
    const result = await computeDrivingRoutes(parsed.data.origin, parsed.data.destination, true);
    res.json({ ...result, fetchedAt: new Date().toISOString() });
  } catch (err) {
    res.status(503).json({
      error: 'Live route calculation unavailable.',
      details: err instanceof Error ? err.message : undefined,
    });
  }
});

// 5. POST /api/bloodbanks/refresh — Force fresh authorized stock status check
realBloodBanksRouter.post('/bloodbanks/refresh', async (req, res) => {
  const parsed = nearbyBodySchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid refresh parameters.' });
    return;
  }
  const stockRes = await fetchAuthorizedBloodStock(parsed.data);
  res.json({
    refreshedAt: stockRes.fetchedAt,
    configured: stockRes.configured,
    source: stockRes.source,
    records: stockRes.records,
    error: stockRes.error || stockRes.message || null,
  });
});

// 6. POST /api/availability/search — Unified Hospital + Blood Bank discovery
// Strictly zero fake stock, exact component matching, deduplicated associated blood banks.
const unifiedSearchSchema = z.object({
  lat: z.number().finite().min(-90).max(90),
  lng: z.number().finite().min(-180).max(180),
  radiusKm: z.number().finite().min(1).max(100).default(25),
  bloodGroup: z.enum(BLOOD_GROUPS),
  component: z.enum(BLOODBEE_COMPONENTS).default('Whole Blood'),
  unitsRequested: z.number().int().min(1).max(50).default(1),
  facilityFilter: z.enum(['all', 'hospital', 'blood_bank']).default('all'),
  verifiedOnly: z.boolean().default(false),
  minUnits: z.number().int().min(0).max(50).default(0),
  sortBy: z.enum(['nearest', 'stock']).default('nearest'),
});

const MATRIX_GROUPS = ['A+', 'A-', 'B+', 'B-', 'O+', 'O-', 'AB+', 'AB-', 'Oh+', 'Oh-'] as const;
type MatrixGroup = (typeof MATRIX_GROUPS)[number];
const MATRIX_COMPONENT_NAMES = [
  'Packed Red Blood Cells',
  'Fresh Frozen Plasma',
  'Whole Blood',
  'Platelets',
  'Cryoprecipitate',
] as const;

interface StockMatrixRow {
  component: string;
  units: Record<MatrixGroup, number | null>;
}

function emptyStockMatrixRow(compName: string): StockMatrixRow {
  return {
    component: compName,
    units: {
      'A+': null,
      'A-': null,
      'B+': null,
      'B-': null,
      'O+': null,
      'O-': null,
      'AB+': null,
      'AB-': null,
      'Oh+': null,
      'Oh-': null,
    },
  };
}

function normalizeMatrixComp(raw: string): string {
  const low = raw.trim().toLowerCase();
  if (low === 'prbc' || low.includes('packed red')) return 'Packed Red Blood Cells';
  if (low === 'ffp' || low === 'plasma' || low.includes('fresh frozen')) return 'Fresh Frozen Plasma';
  if (low === 'whole blood') return 'Whole Blood';
  if (low === 'platelets') return 'Platelets';
  if (low === 'cryoprecipitate') return 'Cryoprecipitate';
  return raw;
}

function statusToColor(status: string): 'green' | 'orange' | 'red' | 'grey' {
  if (status === 'Available') return 'green';
  if (status === 'Partially Available') return 'orange';
  if (status === 'Unavailable') return 'red';
  return 'grey';
}

interface UnifiedFacilityRecord {
  id: string;
  facilityType: 'hospital' | 'blood_bank';
  name: string;
  address: string;
  city: string | null;
  district: string | null;
  state: string | null;
  category: string;
  centreType: string;
  phone: string | null;
  lat: number;
  lng: number;
  bloodGroup: string;
  component: string;
  availableUnits: number | null;
  requestedUnits: number;
  quantityMatch: 'Full Match' | 'Partial Match' | 'No Stock' | 'Unverified';
  availabilityStatus: string;
  statusColor: 'green' | 'orange' | 'red' | 'grey';
  availabilitySummary: string;
  lastStockUpdatedAt: string | null;
  isFresh: boolean;
  verified: boolean;
  verificationLabel: string;
  dataSource: string;
  inventoryOwnerKey: string | null;
  stockMatrix: StockMatrixRow[];
  associatedBloodBank: {
    id: string;
    name: string;
    address: string;
    phone: string | null;
    availableUnits: number | null;
    lastStockUpdatedAt: string | null;
    verified: boolean;
    dataSource: string;
  } | null;
  straightLineKm: number;
  roadDistanceKm: number | null;
  durationSeconds: number | null;
  durationText: string | null;
  routeStatus: 'available' | 'unavailable';
}

function normalizeFacilityKey(name: string, lat: number, lng: number): string {
  return `${name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '')}:${lat.toFixed(3)}:${lng.toFixed(3)}`;
}

function toQuantityMatch(
  status: string,
): 'Full Match' | 'Partial Match' | 'No Stock' | 'Unverified' {
  if (status === 'Available') return 'Full Match';
  if (status === 'Partially Available') return 'Partial Match';
  if (status === 'Unavailable') return 'No Stock';
  return 'Unverified';
}

function mapComponentForEraktkosh(
  comp: (typeof BLOODBEE_COMPONENTS)[number],
): (typeof SUPPORTED_COMPONENTS)[number] | null {
  if (comp === 'Plasma') return 'FFP';
  if ((SUPPORTED_COMPONENTS as readonly string[]).includes(comp)) {
    return comp as (typeof SUPPORTED_COMPONENTS)[number];
  }
  return null;
}

function classifyFacilityKind(name: string, types: string[] = []): 'hospital' | 'blood_bank' {
  const n = name.toLowerCase();
  if (
    n.includes('blood bank') ||
    n.includes('blood center') ||
    n.includes('blood centre') ||
    n.includes('blood donation') ||
    n.includes('transfusion') ||
    types.includes('blood_bank')
  ) {
    return 'blood_bank';
  }
  return 'hospital';
}

realBloodBanksRouter.post('/availability/search', async (req, res, next) => {
  try {
    const parsed = unifiedSearchSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid unified search parameters.', details: parsed.error.flatten() });
      return;
    }
    const {
      lat,
      lng,
      radiusKm,
      bloodGroup,
      component,
      unitsRequested,
      facilityFilter,
      verifiedOnly,
      minUnits,
      sortBy,
    } = parsed.data;
    const origin = { lat, lng };
    const fetchedAt = new Date().toISOString();
    const mappedExtComp = mapComponentForEraktkosh(component);

    const [stockRes, placesRes] = await Promise.all([
      mappedExtComp
        ? fetchAuthorizedBloodStock({ lat, lng, radiusKm, bloodGroup, component: mappedExtComp })
        : Promise.resolve({
            configured: getStockProviderStatus().anyConfigured,
            source: 'none' as const,
            records: [],
            error: undefined,
            message: `Component "${component}" requires exact hospital/blood-bank feed verification.`,
            fetchedAt,
          }),
      hasGoogleMapsServerKey()
        ? discoverNearbyFacilities(lat, lng, radiusKm, false).catch(() => null)
        : Promise.resolve(null),
    ]);

    const byKey = new Map<string, UnifiedFacilityRecord>();
    const bankIndexById = new Map<
      string,
      {
        id: string;
        name: string;
        address: string;
        phone: string | null;
        lat: number;
        lng: number;
        availableUnits: number | null;
        lastStockUpdatedAt: string | null;
        verified: boolean;
        dataSource: string;
      }
    >();

    // 1. Authorized e-RaktKosh / UHI live stock (never fabricated)
    for (const r of stockRes.records) {
      const sDist = haversineDistanceKm(origin, { lat: r.lat, lng: r.lng });
      if (sDist > radiusKm) continue;
      const fresh = isStockFresh(r.lastStockUpdatedAt);
      const status = classifyAvailability(
        r.availableUnits,
        unitsRequested,
        r.verified,
        r.lastStockUpdatedAt,
      );
      const fType = classifyFacilityKind(r.name);
      const verified = r.verified && fresh;
      const key = `ext:${r.source}:${r.externalId}`;
      const extRow = emptyStockMatrixRow(normalizeMatrixComp(component));
      if ((MATRIX_GROUPS as readonly string[]).includes(bloodGroup)) {
        extRow.units[bloodGroup as MatrixGroup] = r.availableUnits;
      }
      const rec: UnifiedFacilityRecord = {
        id: key,
        facilityType: fType,
        name: r.name,
        address: r.address,
        city: r.city,
        district: null,
        state: null,
        category: 'Authorized Registry',
        centreType: fType === 'hospital' ? 'Blood Storage Centre' : 'Blood Bank',
        phone: r.phone,
        lat: r.lat,
        lng: r.lng,
        bloodGroup,
        component,
        availableUnits: r.availableUnits,
        requestedUnits: unitsRequested,
        quantityMatch: toQuantityMatch(status),
        availabilityStatus: status,
        statusColor: statusToColor(status),
        availabilitySummary:
          r.availableUnits !== null && verified
            ? `${bloodGroup} : ${r.availableUnits}`
            : status === 'Unavailable'
              ? 'Confirmed unavailable (0)'
              : 'Inventory not verified',
        lastStockUpdatedAt: r.lastStockUpdatedAt,
        isFresh: fresh,
        verified,
        verificationLabel: verified ? `Verified (${r.source.toUpperCase()})` : `Stale / Unverified (${r.source.toUpperCase()})`,
        dataSource: r.source,
        inventoryOwnerKey: key,
        stockMatrix: [extRow],
        associatedBloodBank: null,
        straightLineKm: Number(sDist.toFixed(2)),
        roadDistanceKm: null,
        durationSeconds: null,
        durationText: null,
        routeStatus: 'unavailable',
      };
      byKey.set(key, rec);
    }

    // 2. Registered PostgreSQL blood_banks + full component × blood-group inventory matrix
    const bankMatrixById = new Map<string, { matrix: StockMatrixRow[]; summary: string }>();
    try {
      const allBatches = await query<{
        blood_bank_id: string;
        blood_group: string;
        component_type: string;
        units: string;
      }>(
        `SELECT blood_bank_id, blood_group, component_type, SUM(units_available)::text AS units
         FROM blood_inventory_batches
         WHERE expiry_date > CURRENT_DATE AND status = 'available'
         GROUP BY blood_bank_id, blood_group, component_type`,
      );
      const groupedBatches = new Map<string, typeof allBatches.rows>();
      for (const br of allBatches.rows) {
        const arr = groupedBatches.get(br.blood_bank_id) ?? [];
        arr.push(br);
        groupedBatches.set(br.blood_bank_id, arr);
      }
      for (const [bId, bList] of groupedBatches.entries()) {
        const mMap = new Map<string, StockMatrixRow>();
        for (const cn of MATRIX_COMPONENT_NAMES) mMap.set(cn, emptyStockMatrixRow(cn));
        const parts: string[] = [];
        for (const br of bList) {
          const nc = normalizeMatrixComp(br.component_type);
          const row = mMap.get(nc) ?? emptyStockMatrixRow(nc);
          if ((MATRIX_GROUPS as readonly string[]).includes(br.blood_group)) {
            row.units[br.blood_group as MatrixGroup] = Number(br.units);
          }
          mMap.set(nc, row);
          if (nc === normalizeMatrixComp(component) && Number(br.units) > 0) {
            parts.push(`${br.blood_group} : ${Number(br.units)}`);
          }
        }
        bankMatrixById.set(bId, {
          matrix: Array.from(mMap.values()),
          summary: parts.length > 0 ? parts.slice(0, 4).join(' | ') : 'Inventory unavailable',
        });
      }

      const bankRows = await query<{
        id: string;
        google_place_id: string | null;
        name: string;
        address: string;
        city: string | null;
        district: string | null;
        state: string | null;
        category: string | null;
        centre_type: string | null;
        phone: string | null;
        lat: number;
        lng: number;
        verified: boolean;
        units: string;
        lastUpdated: string | null;
      }>(
        `SELECT bb.id, bb.google_place_id, bb.name, bb.address, bb.city, bb.district, bb.state,
                bb.category, bb.centre_type, bb.phone, bb.lat, bb.lng, bb.verified,
                COALESCE(SUM(CASE WHEN b.expiry_date > CURRENT_DATE AND b.status = 'available' THEN b.units_available ELSE 0 END), 0)::text AS units,
                MAX(b.updated_at)::text AS "lastUpdated"
         FROM blood_banks bb
         LEFT JOIN blood_inventory_batches b
           ON b.blood_bank_id = bb.id AND b.blood_group = $1 AND b.component_type = $2
         GROUP BY bb.id`,
        [bloodGroup, component],
      );
      for (const row of bankRows.rows) {
        const units = row.lastUpdated ? Number(row.units) : null;
        const fresh = isStockFresh(row.lastUpdated);
        const verified = Boolean(row.verified && row.lastUpdated && fresh);
        bankIndexById.set(row.id, {
          id: row.id,
          name: row.name,
          address: row.address,
          phone: row.phone,
          lat: row.lat,
          lng: row.lng,
          availableUnits: units,
          lastStockUpdatedAt: row.lastUpdated,
          verified,
          dataSource: 'lifelink_db',
        });

        const sDist = haversineDistanceKm(origin, { lat: row.lat, lng: row.lng });
        if (sDist > radiusKm) continue;
        const status = classifyAvailability(
          units,
          unitsRequested,
          Boolean(row.verified && row.lastUpdated),
          row.lastUpdated,
        );
        const bm = bankMatrixById.get(row.id);
        const key = row.google_place_id ? `place:${row.google_place_id}` : `bank:${row.id}`;
        byKey.set(key, {
          id: row.id,
          facilityType: 'blood_bank',
          name: row.name,
          address: row.address,
          city: row.city,
          district: row.district,
          state: row.state,
          category: row.category || 'Registered Facility',
          centreType: row.centre_type || 'Blood Bank',
          phone: row.phone,
          lat: row.lat,
          lng: row.lng,
          bloodGroup,
          component,
          availableUnits: units,
          requestedUnits: unitsRequested,
          quantityMatch: toQuantityMatch(status),
          availabilityStatus: status,
          statusColor: statusToColor(status),
          availabilitySummary:
            verified && bm?.summary
              ? bm.summary
              : status === 'Unavailable'
                ? 'Confirmed unavailable (0)'
                : 'Inventory not verified',
          lastStockUpdatedAt: row.lastUpdated,
          isFresh: fresh,
          verified,
          verificationLabel: verified
            ? 'Licensed & Verified (DB)'
            : row.lastUpdated
              ? 'Inventory Outdated / Unverified'
              : 'Registered Bank (No Live Stock)',
          dataSource: 'lifelink_db',
          inventoryOwnerKey: `bank:${row.id}`,
          stockMatrix: bm?.matrix ?? MATRIX_COMPONENT_NAMES.map((cn) => emptyStockMatrixRow(cn)),
          associatedBloodBank: null,
          straightLineKm: Number(sDist.toFixed(2)),
          roadDistanceKm: null,
          durationSeconds: null,
          durationText: null,
          routeStatus: 'unavailable',
        });
      }

      // 3. Registered PostgreSQL hospitals + verified associated blood bank relationship
      const hospRows = await query<{
        id: string;
        name: string;
        address: string;
        city: string | null;
        phone: string | null;
        lat: number | null;
        lng: number | null;
        verified: boolean;
        associated_blood_bank_id: string | null;
        inventory_verified: boolean;
        source_system: string | null;
      }>(
        `SELECT id, name, address, city, phone, lat, lng, verified,
                associated_blood_bank_id, inventory_verified, source_system
         FROM hospitals
         WHERE lat IS NOT NULL AND lng IS NOT NULL`,
      );
      for (const h of hospRows.rows) {
        if (h.lat === null || h.lng === null) continue;
        const sDist = haversineDistanceKm(origin, { lat: h.lat, lng: h.lng });
        if (sDist > radiusKm) continue;
        const assocBank =
          h.associated_blood_bank_id && bankIndexById.has(h.associated_blood_bank_id)
            ? bankIndexById.get(h.associated_blood_bank_id)!
            : null;
        const hasVerifiedAssoc = Boolean(h.verified && assocBank && assocBank.verified);
        const effUnits = hasVerifiedAssoc ? assocBank!.availableUnits : null;
        const effUpdated = hasVerifiedAssoc ? assocBank!.lastStockUpdatedAt : null;
        const effStatus = hasVerifiedAssoc
          ? classifyAvailability(effUnits, unitsRequested, true, effUpdated)
          : 'Unverified';
        const assocBm = hasVerifiedAssoc ? bankMatrixById.get(assocBank!.id) : undefined;
        const key = `hosp:${h.id}`;
        byKey.set(key, {
          id: h.id,
          facilityType: 'hospital',
          name: h.name,
          address: h.address,
          city: h.city,
          district: null,
          state: null,
          category: 'Hospital',
          centreType: hasVerifiedAssoc ? 'Blood Bank (Hospital Linked)' : 'Blood Storage Centre',
          phone: h.phone,
          lat: h.lat,
          lng: h.lng,
          bloodGroup,
          component,
          availableUnits: hasVerifiedAssoc ? effUnits : null,
          requestedUnits: unitsRequested,
          quantityMatch: toQuantityMatch(effStatus),
          availabilityStatus: effStatus,
          statusColor: statusToColor(effStatus),
          availabilitySummary:
            hasVerifiedAssoc && assocBm?.summary
              ? assocBm.summary
              : 'Inventory not verified',
          lastStockUpdatedAt: effUpdated,
          isFresh: hasVerifiedAssoc,
          verified: hasVerifiedAssoc,
          verificationLabel: hasVerifiedAssoc
            ? `Verified Hospital (via ${assocBank!.name})`
            : h.verified
              ? 'Verified Hospital (Inventory Unavailable)'
              : 'Unverified Hospital',
          dataSource: hasVerifiedAssoc ? `${h.source_system || 'lifelink_db'}→${assocBank!.dataSource}` : (h.source_system || 'lifelink_db'),
          // Share the canonical owner key so All Facilities can avoid duplicating inventory listings!
          inventoryOwnerKey: hasVerifiedAssoc ? `bank:${assocBank!.id}` : null,
          stockMatrix: assocBm?.matrix ?? MATRIX_COMPONENT_NAMES.map((cn) => emptyStockMatrixRow(cn)),
          associatedBloodBank: hasVerifiedAssoc
            ? {
                id: assocBank!.id,
                name: assocBank!.name,
                address: assocBank!.address,
                phone: assocBank!.phone,
                availableUnits: assocBank!.availableUnits,
                lastStockUpdatedAt: assocBank!.lastStockUpdatedAt,
                verified: assocBank!.verified,
                dataSource: assocBank!.dataSource,
              }
            : null,
          straightLineKm: Number(sDist.toFixed(2)),
          roadDistanceKm: null,
          durationSeconds: null,
          durationText: null,
          routeStatus: 'unavailable',
        });
      }
    } catch {
      // DB offline — never fabricate records
    }

    // 4. Google Places real discovery (BOTH hospitals & blood banks — unverified if no stock feed)
    const seenNormKeys = new Set<string>();
    for (const item of byKey.values()) {
      seenNormKeys.add(normalizeFacilityKey(item.name, item.lat, item.lng));
    }

    if (placesRes?.facilities) {
      for (const f of placesRes.facilities) {
        const sDist = haversineDistanceKm(origin, f.coords);
        if (sDist > radiusKm) continue;
        const placeKey = `place:${f.placeId}`;
        const normKey = normalizeFacilityKey(f.name, f.coords.lat, f.coords.lng);
        if (byKey.has(placeKey) || seenNormKeys.has(normKey)) continue;
        seenNormKeys.add(normKey);
        const fType: 'hospital' | 'blood_bank' =
          f.kind === 'hospital' ? 'hospital' : 'blood_bank';
        byKey.set(placeKey, {
          id: f.placeId,
          facilityType: fType,
          name: f.name,
          address: f.address || 'Address unavailable',
          city: f.city,
          district: null,
          state: null,
          category: 'Not Listed',
          centreType: fType === 'hospital' ? 'Blood Storage Centre' : 'Blood Bank',
          phone: f.phone || null,
          lat: f.coords.lat,
          lng: f.coords.lng,
          bloodGroup,
          component,
          availableUnits: null,
          requestedUnits: unitsRequested,
          quantityMatch: 'Unverified',
          availabilityStatus: 'Unverified',
          statusColor: 'grey',
          availabilitySummary: 'Inventory not verified',
          lastStockUpdatedAt: null,
          isFresh: false,
          verified: false,
          verificationLabel:
            fType === 'hospital'
              ? 'Hospital (No Verified Inventory Feed)'
              : 'Blood Bank (No Verified Inventory Feed)',
          dataSource: 'google_places',
          inventoryOwnerKey: null,
          stockMatrix: MATRIX_COMPONENT_NAMES.map((cn) => emptyStockMatrixRow(cn)),
          associatedBloodBank: null,
          straightLineKm: Number(sDist.toFixed(2)),
          roadDistanceKm: null,
          durationSeconds: null,
          durationText: null,
          routeStatus: 'unavailable',
        });
      }
    }

    const allRaw = Array.from(byKey.values());

    // Prevent duplicate inventory listings in "All Facilities":
    // if a standalone blood bank is already present, hide its duplicate inventory units inside hospital rows
    const standaloneBankKeys = new Set(
      allRaw
        .filter((item) => item.facilityType === 'blood_bank' && item.inventoryOwnerKey)
        .map((item) => item.inventoryOwnerKey as string),
    );
    let dedupedAssociatedCount = 0;

    let items = allRaw.filter((item) => {
      if (facilityFilter !== 'all' && item.facilityType !== facilityFilter) return false;
      if (verifiedOnly && !item.verified) return false;
      if (minUnits > 0 && (item.availableUnits === null || item.availableUnits < minUnits)) return false;
      if (
        facilityFilter === 'all' &&
        item.facilityType === 'hospital' &&
        item.associatedBloodBank &&
        item.inventoryOwnerKey &&
        standaloneBankKeys.has(item.inventoryOwnerKey)
      ) {
        // Keep the hospital ONLY if it has its own directly managed inventory; otherwise suppress duplicate stock listing
        dedupedAssociatedCount += 1;
        return false;
      }
      return true;
    });

    // Enrich with real Google Routes Matrix when server key is configured
    if (hasGoogleMapsServerKey() && items.length > 0) {
      const dummyFacilities = items.slice(0, 25).map((i) => ({
        id: i.id,
        placeId: i.id,
        name: i.name,
        kind: i.facilityType === 'hospital' ? ('hospital' as const) : ('blood_bank' as const),
        coords: { lat: i.lat, lng: i.lng },
        address: i.address,
        city: null,
        country: null,
        phone: i.phone,
        website: null,
        googleMapsUri: null,
        openingHours: [],
        openNow: null,
        businessStatus: null,
        types: [],
        distanceKm: i.straightLineKm,
        distanceSource: 'haversine' as const,
        durationSeconds: null,
        durationText: null,
        isRegistered: i.verified,
        registeredBankId: null,
        inventoryState: i.verified ? ('verified' as const) : ('unavailable' as const),
        inventory: [],
        lastInventoryUpdatedAt: i.lastStockUpdatedAt,
        hasCompatibleVerifiedStock: false,
        compatibleUnitsAvailable: 0,
      }));
      const routed = await enrichWithDrivingRoutes(origin, dummyFacilities);
      routed.facilities.forEach((rf, idx) => {
        if (rf.distanceSource === 'routes_api') {
          items[idx].roadDistanceKm = Number(rf.distanceKm.toFixed(2));
          items[idx].durationSeconds = rf.durationSeconds;
          items[idx].durationText = rf.durationText;
          items[idx].routeStatus = 'available';
        }
      });
    }

    // Smart prioritization: Sufficient verified stock -> Partial verified stock -> No Stock / Unverified
    const matchRank = (q: UnifiedFacilityRecord['quantityMatch']): number => {
      if (q === 'Full Match') return 0;
      if (q === 'Partial Match') return 1;
      if (q === 'No Stock') return 2;
      return 3;
    };
    items.sort((a, b) => {
      if (sortBy === 'stock') {
        const ua = a.availableUnits ?? -1;
        const ub = b.availableUnits ?? -1;
        if (ua !== ub) return ub - ua;
      }
      const ra = matchRank(a.quantityMatch);
      const rb = matchRank(b.quantityMatch);
      if (ra !== rb) return ra - rb;
      const da = a.roadDistanceKm ?? a.straightLineKm;
      const db = b.roadDistanceKm ?? b.straightLineKm;
      if (da !== db) return da - db;
      return (a.durationSeconds ?? Number.MAX_SAFE_INTEGER) - (b.durationSeconds ?? Number.MAX_SAFE_INTEGER);
    });

    res.json({
      origin,
      radiusKm,
      bloodGroup,
      component,
      unitsRequested,
      facilityFilter,
      lastSyncedAt: fetchedAt,
      stockProvider: getStockProviderStatus(),
      stockSourceMessage: stockRes.error || stockRes.message || null,
      routingConfigured: hasGoogleMapsServerKey(),
      dedupedAssociatedCount,
      counts: {
        all: allRaw.length - dedupedAssociatedCount,
        hospitals: allRaw.filter((i) => i.facilityType === 'hospital').length,
        bloodBanks: allRaw.filter((i) => i.facilityType === 'blood_bank').length,
        sufficient: items.filter((i) => i.quantityMatch === 'Full Match').length,
        partial: items.filter((i) => i.quantityMatch === 'Partial Match').length,
      },
      facilities: items,
    });
  } catch (err) {
    next(err);
  }
});
