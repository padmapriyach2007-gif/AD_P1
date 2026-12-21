import { Router } from 'express';
import { z } from 'zod';
import { query } from '../db/pool.js';
import {
  BLOOD_GROUPS,
  getCompatibleDonorGroups,
  haversineDistanceKm,
} from '../services/compatibility.js';
import { computeDrivingRoutes } from '../services/googleRoutes.js';

export const routesRouter = Router();

const computeSchema = z.object({
  origin: z.object({
    lat: z.number().finite().min(-90).max(90),
    lng: z.number().finite().min(-180).max(180),
  }),
  destination: z.object({
    lat: z.number().finite().min(-90).max(90),
    lng: z.number().finite().min(-180).max(180),
  }),
  alternatives: z.boolean().default(true),
});

routesRouter.post('/compute', async (req, res, next) => {
  try {
    const parsed = computeSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid origin or destination.', details: parsed.error.flatten() });
      return;
    }

    const result = await computeDrivingRoutes(
      parsed.data.origin,
      parsed.data.destination,
      parsed.data.alternatives,
    );
    res.json({
      origin: parsed.data.origin,
      destination: parsed.data.destination,
      ...result,
    });
  } catch (err) {
    next(err);
  }
});

const recommendSchema = z.object({
  hospitalCoords: z.object({
    lat: z.number().finite().min(-90).max(90),
    lng: z.number().finite().min(-180).max(180),
  }),
  bloodGroup: z.enum(BLOOD_GROUPS),
  unitsNeeded: z.number().int().min(1).max(50).default(1),
  maxRadiusKm: z.number().min(5).max(150).default(50),
});

/**
 * Recommends the fastest feasible blood bank considering:
 * 1. Blood compatibility (ABO/Rh)
 * 2. Verified stock sufficient for unitsNeeded
 * 3. Real traffic-aware Google Routes API travel time
 */
routesRouter.post('/recommend', async (req, res, next) => {
  try {
    const parsed = recommendSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid recommendation payload.', details: parsed.error.flatten() });
      return;
    }

    const { hospitalCoords, bloodGroup, unitsNeeded, maxRadiusKm } = parsed.data;
    const compatibleGroups = getCompatibleDonorGroups(bloodGroup);

    const bankRows = await query<{
      id: string;
      google_place_id: string | null;
      name: string;
      address: string;
      phone: string | null;
      lat: number;
      lng: number;
      compatible_units: string;
      last_verified_at: string;
    }>(
      `SELECT b.id, b.google_place_id, b.name, b.address, b.phone, b.lat, b.lng,
              COALESCE(SUM(i.units_available), 0)::text AS compatible_units,
              MAX(i.verified_at) AS last_verified_at
       FROM blood_banks b
       INNER JOIN blood_inventory i ON i.blood_bank_id = b.id
       WHERE i.status = 'verified'
         AND i.blood_group = ANY($1::text[])
         AND i.units_available > 0
       GROUP BY b.id
       HAVING COALESCE(SUM(i.units_available), 0) >= $2`,
      [compatibleGroups, unitsNeeded],
    );

    const candidates = bankRows.rows
      .map((row) => ({
        id: row.id,
        placeId: row.google_place_id,
        name: row.name,
        address: row.address,
        phone: row.phone,
        coords: { lat: row.lat, lng: row.lng },
        compatibleUnits: Number.parseInt(row.compatible_units, 10),
        lastVerifiedAt: row.last_verified_at,
        straightLineKm: haversineDistanceKm(hospitalCoords, { lat: row.lat, lng: row.lng }),
      }))
      .filter((b) => b.straightLineKm <= maxRadiusKm)
      .sort((a, b) => a.straightLineKm - b.straightLineKm)
      .slice(0, 6);

    if (candidates.length === 0) {
      res.json({
        recommended: null,
        candidates: [],
        message: `No registered blood banks within ${maxRadiusKm} km have at least ${unitsNeeded} verified ${bloodGroup}-compatible unit(s).`,
      });
      return;
    }

    // Compute traffic-aware driving routes from each feasible bank to the hospital
    const evaluated = await Promise.all(
      candidates.map(async (bank) => {
        try {
          const routed = await computeDrivingRoutes(bank.coords, hospitalCoords, true);
          const best = routed.routes[routed.fastestIndex];
          return {
            ...bank,
            distanceKm: best.distanceKm,
            durationSeconds: best.durationSeconds,
            durationText: best.durationText,
            trafficCondition: best.trafficCondition,
            routes: routed.routes,
            fastestIndex: routed.fastestIndex,
            shortestIndex: routed.shortestIndex,
            routingSource: 'google_routes_api' as const,
          };
        } catch {
          return {
            ...bank,
            distanceKm: bank.straightLineKm,
            durationSeconds: null,
            durationText: null,
            trafficCondition: 'UNKNOWN' as const,
            routes: [],
            fastestIndex: 0,
            shortestIndex: 0,
            routingSource: 'straight_line_fallback' as const,
          };
        }
      }),
    );

    evaluated.sort((a, b) => {
      const aDur = a.durationSeconds ?? Number.POSITIVE_INFINITY;
      const bDur = b.durationSeconds ?? Number.POSITIVE_INFINITY;
      if (aDur !== bDur) return aDur - bDur;
      return a.distanceKm - b.distanceKm;
    });

    res.json({
      bloodGroup,
      unitsNeeded,
      compatibleGroups,
      recommended: evaluated[0],
      candidates: evaluated,
    });
  } catch (err) {
    next(err);
  }
});
