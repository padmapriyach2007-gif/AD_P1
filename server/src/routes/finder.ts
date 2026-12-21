import { Router } from 'express';
import { z } from 'zod';
import { env, hasGoogleMapsServerKey } from '../config/env.js';
import { BLOOD_GROUPS, haversineDistanceKm } from '../services/compatibility.js';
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
