import { env, hasGoogleMapsServerKey } from '../config/env.js';
import type { DiscoveredFacility } from '../types.js';

const ROUTES_MATRIX_URL = 'https://routes.googleapis.com/distanceMatrix/v2:computeRouteMatrix';

interface RouteMatrixElement {
  originIndex?: number;
  destinationIndex?: number;
  distanceMeters?: number;
  duration?: string; // e.g. "482s"
  condition?: string;
}

const routeCache = new Map<string, { expiresAt: number; distanceMeters: number; durationSeconds: number }>();
const ROUTE_CACHE_TTL_MS = 10 * 60 * 1000;

function formatDuration(seconds: number): string {
  const mins = Math.max(1, Math.round(seconds / 60));
  if (mins < 60) return `${mins} min`;
  const hrs = Math.floor(mins / 60);
  const rem = mins % 60;
  return rem > 0 ? `${hrs}h ${rem}m` : `${hrs}h`;
}

/**
 * Enriches up to 25 closest candidate facilities with real driving distance & travel time
 * using Google Routes API computeRouteMatrix.
 */
export async function enrichWithDrivingRoutes(
  origin: { lat: number; lng: number },
  facilities: DiscoveredFacility[],
): Promise<{ facilities: DiscoveredFacility[]; usedRoutesApi: boolean }> {
  if (!hasGoogleMapsServerKey() || facilities.length === 0) {
    return { facilities, usedRoutesApi: false };
  }

  // Google Routes Matrix limits destinations per request; enrich top 25 closest candidates.
  const targets = facilities.slice(0, 25);
  const uncachedIndexes: number[] = [];
  const next = facilities.map((f) => ({ ...f }));

  targets.forEach((f, idx) => {
    const cacheKey = `${origin.lat.toFixed(3)},${origin.lng.toFixed(3)}->${f.coords.lat.toFixed(4)},${f.coords.lng.toFixed(4)}`;
    const cached = routeCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      next[idx] = {
        ...next[idx],
        distanceKm: cached.distanceMeters / 1000,
        distanceSource: 'routes_api',
        durationSeconds: cached.durationSeconds,
        durationText: formatDuration(cached.durationSeconds),
      };
    } else {
      uncachedIndexes.push(idx);
    }
  });

  if (uncachedIndexes.length === 0) {
    return { facilities: next, usedRoutesApi: true };
  }

  try {
    const response = await fetch(ROUTES_MATRIX_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Goog-Api-Key': env.googleMapsServerApiKey,
        'X-Goog-FieldMask': 'originIndex,destinationIndex,duration,distanceMeters,condition',
      },
      body: JSON.stringify({
        origins: [
          {
            waypoint: {
              location: { latLng: { latitude: origin.lat, longitude: origin.lng } },
            },
          },
        ],
        destinations: uncachedIndexes.map((idx) => ({
          waypoint: {
            location: {
              latLng: {
                latitude: targets[idx].coords.lat,
                longitude: targets[idx].coords.lng,
              },
            },
          },
        })),
        travelMode: 'DRIVE',
        routingPreference: 'TRAFFIC_AWARE',
      }),
    });

    if (!response.ok) {
      console.warn(`[routes-api] returned HTTP ${response.status}; keeping straight-line distances.`);
      return { facilities: next, usedRoutesApi: false };
    }

    const elements = (await response.json()) as RouteMatrixElement[];
    for (const el of elements) {
      if (el.condition !== 'ROUTE_EXISTS') continue;
      if (typeof el.destinationIndex !== 'number') continue;
      const facilityIdx = uncachedIndexes[el.destinationIndex];
      if (facilityIdx === undefined) continue;
      const distanceMeters = el.distanceMeters;
      const durationSec = el.duration ? Number.parseFloat(el.duration.replace('s', '')) : NaN;
      if (typeof distanceMeters !== 'number' || !Number.isFinite(durationSec)) continue;

      const cacheKey = `${origin.lat.toFixed(3)},${origin.lng.toFixed(3)}->${targets[facilityIdx].coords.lat.toFixed(4)},${targets[facilityIdx].coords.lng.toFixed(4)}`;
      routeCache.set(cacheKey, {
        expiresAt: Date.now() + ROUTE_CACHE_TTL_MS,
        distanceMeters,
        durationSeconds: durationSec,
      });

      next[facilityIdx] = {
        ...next[facilityIdx],
        distanceKm: distanceMeters / 1000,
        distanceSource: 'routes_api',
        durationSeconds: durationSec,
        durationText: formatDuration(durationSec),
      };
    }

    return { facilities: next, usedRoutesApi: true };
  } catch (err) {
    console.warn('[routes-api] error:', err instanceof Error ? err.message : err);
    return { facilities: next, usedRoutesApi: false };
  }
}
