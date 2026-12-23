import { haversineDistanceKm } from './compatibility.js';

export interface OverpassFacility {
  id: string;
  name: string;
  facilityType: 'hospital' | 'blood_bank';
  address: string;
  city: string | null;
  state: string | null;
  phone: string | null;
  website: string | null;
  lat: number;
  lng: number;
  distanceKm: number;
  dataSource: 'overpass_osm';
}

interface CacheEntry {
  expiresAt: number;
  items: OverpassFacility[];
}

const OVERPASS_CACHE = new Map<string, CacheEntry>();
const CACHE_TTL_MS = 5 * 60 * 1000; // 5 minutes

const OVERPASS_ENDPOINTS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
];

function buildAddress(tags: Record<string, string | undefined>): string {
  const parts = [
    tags['addr:housenumber'],
    tags['addr:street'],
    tags['addr:suburb'] || tags['addr:neighbourhood'],
    tags['addr:city'] || tags['addr:town'] || tags['addr:village'],
    tags['addr:district'],
    tags['addr:state'],
    tags['addr:postcode'],
  ].filter(Boolean);
  return parts.length > 0 ? parts.join(', ') : tags['addr:full'] || 'Address unavailable';
}

function classifyOverpassElement(tags: Record<string, string | undefined>): 'hospital' | 'blood_bank' {
  const name = (tags.name || '').toLowerCase();
  const healthcare = (tags.healthcare || '').toLowerCase();
  const amenity = (tags.amenity || '').toLowerCase();
  if (
    healthcare === 'blood_bank' ||
    healthcare === 'blood_donation' ||
    amenity === 'blood_bank' ||
    name.includes('blood bank') ||
    name.includes('blood centre') ||
    name.includes('blood center') ||
    name.includes('transfusion')
  ) {
    return 'blood_bank';
  }
  return 'hospital';
}

/**
 * Real hospital & blood bank discovery via OpenStreetMap Overpass API.
 * Includes TTL cache, timeout handling, mirror retry, and coordinate deduplication.
 * Never fabricates facilities, phone numbers, or stock.
 */
export async function discoverOverpassFacilities(
  lat: number,
  lng: number,
  radiusKm: number,
): Promise<{ facilities: OverpassFacility[]; cached: boolean; error?: string }> {
  const clampedRadKm = Math.max(1, Math.min(50, radiusKm));
  const cacheKey = `${lat.toFixed(2)}:${lng.toFixed(2)}:${clampedRadKm}`;
  const now = Date.now();
  const hit = OVERPASS_CACHE.get(cacheKey);
  if (hit && hit.expiresAt > now) {
    return { facilities: hit.items, cached: true };
  }

  const radiusM = Math.round(clampedRadKm * 1000);
  const ql = `
    [out:json][timeout:12];
    (
      node["amenity"="hospital"](around:${radiusM},${lat},${lng});
      way["amenity"="hospital"](around:${radiusM},${lat},${lng});
      node["healthcare"="blood_bank"](around:${radiusM},${lat},${lng});
      way["healthcare"="blood_bank"](around:${radiusM},${lat},${lng});
      node["healthcare"="blood_donation"](around:${radiusM},${lat},${lng});
      node["name"~"blood bank|blood centre|blood center",i](around:${radiusM},${lat},${lng});
    );
    out center 60;
  `.trim();

  let lastErr: string | undefined;
  for (const endpoint of OVERPASS_ENDPOINTS) {
    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
          'User-Agent': 'BloodBee-HealthcareDiscovery/1.0',
        },
        body: `data=${encodeURIComponent(ql)}`,
        signal: AbortSignal.timeout(12000),
      });
      if (!res.ok) {
        lastErr = `Overpass HTTP ${res.status}`;
        continue;
      }
      const data = (await res.json()) as {
        elements?: Array<{
          type: string;
          id: number;
          lat?: number;
          lon?: number;
          center?: { lat: number; lon: number };
          tags?: Record<string, string | undefined>;
        }>;
      };
      const seen = new Set<string>();
      const out: OverpassFacility[] = [];
      for (const el of data.elements ?? []) {
        const tags = el.tags ?? {};
        const name = (tags.name || '').trim();
        if (!name) continue;
        const eLat = el.lat ?? el.center?.lat;
        const eLng = el.lon ?? el.center?.lon;
        if (typeof eLat !== 'number' || typeof eLng !== 'number') continue;
        const normKey = `${name.toLowerCase().replace(/[^a-z0-9]+/g, '')}:${eLat.toFixed(3)}:${eLng.toFixed(3)}`;
        if (seen.has(normKey)) continue;
        seen.add(normKey);
        const dist = Number(haversineDistanceKm({ lat, lng }, { lat: eLat, lng: eLng }).toFixed(2));
        out.push({
          id: `osm-${el.type}-${el.id}`,
          name,
          facilityType: classifyOverpassElement(tags),
          address: buildAddress(tags),
          city: tags['addr:city'] || tags['addr:town'] || null,
          state: tags['addr:state'] || null,
          phone: tags.phone || tags['contact:phone'] || null,
          website: tags.website || tags['contact:website'] || null,
          lat: eLat,
          lng: eLng,
          distanceKm: dist,
          dataSource: 'overpass_osm',
        });
      }
      out.sort((a, b) => a.distanceKm - b.distanceKm);
      OVERPASS_CACHE.set(cacheKey, { expiresAt: now + CACHE_TTL_MS, items: out });
      return { facilities: out, cached: false };
    } catch (err) {
      lastErr = err instanceof Error ? err.message : 'Overpass network error';
    }
  }

  return {
    facilities: [],
    cached: false,
    error: lastErr || 'Overpass API unavailable',
  };
}
