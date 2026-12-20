import { Router } from 'express';
import { z } from 'zod';
import { BLOOD_GROUPS, isBloodGroup } from '../services/compatibility.js';
import { discoverNearbyFacilities } from '../services/googlePlaces.js';
import { enrichWithDrivingRoutes } from '../services/googleRoutes.js';
import { mergeVerifiedInventory, sortFacilitiesSmart } from '../services/matching.js';

export const facilitiesRouter = Router();

const nearbySchema = z.object({
  lat: z.coerce.number().finite().min(-90).max(90),
  lng: z.coerce.number().finite().min(-180).max(180),
  radiusKm: z.coerce.number().finite().min(1).max(100).default(5),
  autoExpand: z
    .string()
    .optional()
    .transform((v) => v !== 'false'),
  bloodGroup: z.string().optional(),
});

facilitiesRouter.get('/nearby', async (req, res, next) => {
  try {
    const parsed = nearbySchema.safeParse(req.query);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid coordinates or radius.', details: parsed.error.flatten() });
      return;
    }

    const { lat, lng, radiusKm, autoExpand, bloodGroup } = parsed.data;
    const validBloodGroup = bloodGroup && isBloodGroup(bloodGroup) ? bloodGroup : undefined;

    if (bloodGroup && !validBloodGroup) {
      res.status(400).json({ error: `bloodGroup must be one of: ${BLOOD_GROUPS.join(', ')}` });
      return;
    }

    const origin = { lat, lng };
    const discovered = await discoverNearbyFacilities(lat, lng, radiusKm, autoExpand);
    const merged = await mergeVerifiedInventory(
      discovered.facilities,
      origin,
      discovered.effectiveRadiusKm,
      validBloodGroup,
    );
    const routed = await enrichWithDrivingRoutes(origin, merged);
    const sorted = sortFacilitiesSmart(routed.facilities);

    res.json({
      origin,
      requestedRadiusKm: radiusKm,
      effectiveRadiusKm: discovered.effectiveRadiusKm,
      expanded: discovered.effectiveRadiusKm > radiusKm,
      usedRoutesApi: routed.usedRoutesApi,
      cached: discovered.cached,
      bloodGroupFilter: validBloodGroup ?? null,
      facilities: sorted,
      fetchedAt: new Date().toISOString(),
    });
  } catch (err) {
    next(err);
  }
});
