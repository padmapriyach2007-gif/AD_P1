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

const COMPUTE_ROUTES_URL = 'https://routes.googleapis.com/directions/v2:computeRoutes';

export type TrafficCondition = 'NORMAL' | 'MODERATE' | 'HEAVY' | 'UNKNOWN';

export interface DecodedRouteOption {
  index: number;
  label: string;
  distanceKm: number;
  durationSeconds: number;
  durationText: string;
  staticDurationSeconds: number | null;
  trafficCondition: TrafficCondition;
  encodedPolyline: string;
  coordinates: Array<{ lat: number; lng: number }>;
  steps: string[];
}

export function decodePolyline(encoded: string): Array<{ lat: number; lng: number }> {
  const points: Array<{ lat: number; lng: number }> = [];
  let index = 0;
  let lat = 0;
  let lng = 0;

  while (index < encoded.length) {
    let shift = 0;
    let result = 0;
    let byte: number;
    do {
      byte = encoded.charCodeAt(index++) - 63;
      result |= (byte & 0x1f) << shift;
      shift += 5;
    } while (byte >= 0x20 && index < encoded.length);
    const dLat = result & 1 ? ~(result >> 1) : result >> 1;
    lat += dLat;

    shift = 0;
    result = 0;
    do {
      byte = encoded.charCodeAt(index++) - 63;
      result |= (byte & 0x1f) << shift;
      shift += 5;
    } while (byte >= 0x20 && index < encoded.length);
    const dLng = result & 1 ? ~(result >> 1) : result >> 1;
    lng += dLng;

    points.push({ lat: lat / 1e5, lng: lng / 1e5 });
  }
  return points;
}

export function classifyTrafficLevel(
  durationSeconds: number,
  staticDurationSeconds: number | null,
): TrafficCondition {
  if (!staticDurationSeconds || staticDurationSeconds <= 0) return 'UNKNOWN';
  const ratio = durationSeconds / staticDurationSeconds;
  if (ratio >= 1.35) return 'HEAVY';
  if (ratio >= 1.15) return 'MODERATE';
  return 'NORMAL';
}

function parseDurationSeconds(raw?: string): number {
  if (!raw) return 0;
  const val = Number.parseFloat(raw.replace('s', ''));
  return Number.isFinite(val) && val >= 0 ? val : 0;
}

interface ComputeRoutesResponse {
  routes?: Array<{
    distanceMeters?: number;
    duration?: string;
    staticDuration?: string;
    description?: string;
    polyline?: { encodedPolyline?: string };
    legs?: Array<{
      steps?: Array<{
        distanceMeters?: number;
        navigationInstruction?: { instructions?: string };
      }>;
    }>;
  }>;
}

export async function computeDrivingRoutes(
  origin: { lat: number; lng: number },
  destination: { lat: number; lng: number },
  alternatives = true,
): Promise<{
  routes: DecodedRouteOption[];
  fastestIndex: number;
  shortestIndex: number;
}> {
  if (!hasGoogleMapsServerKey()) {
    const err = new Error(
      'Google Routes API requires GOOGLE_MAPS_SERVER_API_KEY in server/.env.',
    );
    (err as Error & { statusCode?: number; code?: string }).statusCode = 503;
    (err as Error & { statusCode?: number; code?: string }).code = 'GOOGLE_KEY_MISSING';
    throw err;
  }

  const response = await fetch(COMPUTE_ROUTES_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Goog-Api-Key': env.googleMapsServerApiKey,
      'X-Goog-FieldMask': [
        'routes.distanceMeters',
        'routes.duration',
        'routes.staticDuration',
        'routes.description',
        'routes.polyline.encodedPolyline',
        'routes.legs.steps.distanceMeters',
        'routes.legs.steps.navigationInstruction',
      ].join(','),
    },
    body: JSON.stringify({
      origin: {
        location: { latLng: { latitude: origin.lat, longitude: origin.lng } },
      },
      destination: {
        location: { latLng: { latitude: destination.lat, longitude: destination.lng } },
      },
      travelMode: 'DRIVE',
      routingPreference: 'TRAFFIC_AWARE',
      computeAlternativeRoutes: alternatives,
      languageCode: 'en-US',
      units: 'METRIC',
    }),
  });

  if (!response.ok) {
    const text = await response.text().catch(() => '');
    throw new Error(`Google Routes computeRoutes failed (${response.status}): ${text.slice(0, 200)}`);
  }

  const data = (await response.json()) as ComputeRoutesResponse;
  const rawRoutes = data.routes ?? [];
  if (rawRoutes.length === 0) {
    throw new Error('No driving route found between the selected locations.');
  }

  const routes: DecodedRouteOption[] = rawRoutes.map((rt, idx) => {
    const durationSeconds = parseDurationSeconds(rt.duration);
    const staticDurationSeconds = rt.staticDuration ? parseDurationSeconds(rt.staticDuration) : null;
    const encoded = rt.polyline?.encodedPolyline ?? '';
    const steps: string[] = [];
    for (const leg of rt.legs ?? []) {
      for (const step of leg.steps ?? []) {
        const inst = step.navigationInstruction?.instructions?.trim();
        if (inst) {
          const distLabel =
            typeof step.distanceMeters === 'number' ? ` (${Math.round(step.distanceMeters)} m)` : '';
          steps.push(`${inst}${distLabel}`);
        }
      }
    }

    return {
      index: idx,
      label: rt.description?.trim() || (idx === 0 ? 'Recommended Route' : `Alternative ${idx}`),
      distanceKm: (rt.distanceMeters ?? 0) / 1000,
      durationSeconds,
      durationText: formatDuration(durationSeconds),
      staticDurationSeconds,
      trafficCondition: classifyTrafficLevel(durationSeconds, staticDurationSeconds),
      encodedPolyline: encoded,
      coordinates: encoded ? decodePolyline(encoded) : [],
      steps: steps.slice(0, 25),
    };
  });

  let fastestIndex = 0;
  let shortestIndex = 0;
  for (let i = 1; i < routes.length; i++) {
    if (routes[i].durationSeconds < routes[fastestIndex].durationSeconds) fastestIndex = i;
    if (routes[i].distanceKm < routes[shortestIndex].distanceKm) shortestIndex = i;
  }

  return { routes, fastestIndex, shortestIndex };
}
