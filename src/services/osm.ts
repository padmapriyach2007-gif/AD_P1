import type {
  BloodFacility,
  Coordinates,
  FacilityKind,
  PlaceSuggestion,
} from '../types/bloodlink';
import { haversineDistanceKm } from './geo';

const OVERPASS_ENDPOINTS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
];

const NOMINATIM_BASE = 'https://nominatim.openstreetmap.org';

interface OverpassElement {
  type: 'node' | 'way' | 'relation';
  id: number;
  lat?: number;
  lon?: number;
  center?: { lat: number; lon: number };
  tags?: Record<string, string>;
}

interface OverpassResponse {
  elements?: OverpassElement[];
}

interface NominatimItem {
  place_id: number;
  osm_type?: 'node' | 'way' | 'relation';
  osm_id?: number;
  display_name: string;
  lat: string;
  lon: string;
  category?: string;
  type?: string;
  name?: string;
  address?: Record<string, string>;
  extratags?: Record<string, string> | null;
}

const reverseGeocodeCache = new Map<string, string | null>();
const facilityQueryCache = new Map<string, { at: number; result: FetchFacilitiesResult }>();
const CACHE_TTL_MS = 5 * 60 * 1000;

function buildViewbox(center: Coordinates, radiusKm: number): string {
  const latDelta = radiusKm / 111.32;
  const lngDelta = radiusKm / (111.32 * Math.max(0.2, Math.cos((center.lat * Math.PI) / 180)));
  const left = center.lng - lngDelta;
  const right = center.lng + lngDelta;
  const top = center.lat + latDelta;
  const bottom = center.lat - latDelta;
  return `${left.toFixed(5)},${top.toFixed(5)},${right.toFixed(5)},${bottom.toFixed(5)}`;
}

function buildAddressFromTags(tags: Record<string, string>): {
  address: string | null;
  city: string | null;
  state: string | null;
  postcode: string | null;
} {
  const full = tags['addr:full'];
  const house = tags['addr:housenumber'];
  const street = tags['addr:street'];
  const suburb = tags['addr:suburb'] || tags['addr:neighbourhood'] || tags['addr:quarter'];
  const city = tags['addr:city'] || tags['addr:town'] || tags['addr:village'] || null;
  const district = tags['addr:district'];
  const state = tags['addr:state'] || null;
  const postcode = tags['addr:postcode'] || null;

  if (full) {
    return { address: full.trim(), city, state, postcode };
  }

  const parts: string[] = [];
  const streetPart = [house, street].filter(Boolean).join(' ').trim();
  if (streetPart) parts.push(streetPart);
  if (suburb) parts.push(suburb);
  if (city) parts.push(city);
  else if (district) parts.push(district);
  if (state) parts.push(state);
  if (postcode) parts.push(postcode);

  return {
    address: parts.length > 0 ? parts.join(', ') : null,
    city,
    state,
    postcode,
  };
}

function classifyFacility(tags: Record<string, string>, fallbackName = ''): FacilityKind | null {
  const amenity = (tags.amenity || '').toLowerCase();
  const healthcare = (tags.healthcare || '').toLowerCase();
  const nameLower = (tags.name || tags['name:en'] || fallbackName).toLowerCase();
  const bloodDonation = (tags.blood_donation || '').toLowerCase();

  if (
    amenity === 'blood_bank' ||
    healthcare === 'blood_bank' ||
    nameLower.includes('blood bank') ||
    nameLower.includes('blood centre') ||
    nameLower.includes('blood center') ||
    nameLower.includes('bloodbank') ||
    nameLower.includes('red cross')
  ) {
    return 'blood_bank';
  }

  if (
    healthcare === 'blood_donation' ||
    bloodDonation === 'yes' ||
    amenity === 'blood_donation' ||
    nameLower.includes('blood donation') ||
    nameLower.includes('blood transfusion')
  ) {
    return 'donation_center';
  }

  if (amenity === 'hospital' || healthcare === 'hospital' || nameLower.includes('hospital')) {
    return 'hospital';
  }

  return null;
}

function pickPhone(tags: Record<string, string>): string | null {
  const raw =
    tags.phone ||
    tags['contact:phone'] ||
    tags['phone:emergency'] ||
    tags['contact:mobile'] ||
    tags.mobile ||
    null;
  if (!raw) return null;
  return raw.split(';')[0].trim() || null;
}

function pickWebsite(tags: Record<string, string>): string | null {
  const raw = tags.website || tags['contact:website'] || tags.url || null;
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  return `https://${trimmed}`;
}

function normalizeOverpassElement(
  el: OverpassElement,
  referenceCoords: Coordinates,
): BloodFacility | null {
  const lat = el.lat ?? el.center?.lat;
  const lon = el.lon ?? el.center?.lon;
  if (typeof lat !== 'number' || typeof lon !== 'number') return null;

  const tags = el.tags ?? {};
  const kind = classifyFacility(tags);
  if (!kind) return null;

  const rawName = tags.name || tags['name:en'] || tags.official_name || tags.operator;
  const name = rawName?.trim()
    ? rawName.trim()
    : kind === 'blood_bank'
      ? 'Unnamed Blood Bank (OSM)'
      : kind === 'donation_center'
        ? 'Blood Donation Center (OSM)'
        : 'Hospital (OSM)';

  const coords: Coordinates = { lat, lng: lon };
  const distanceKm = haversineDistanceKm(referenceCoords, coords);
  const { address, city, state, postcode } = buildAddressFromTags(tags);

  return {
    id: `${el.type}-${el.id}`,
    osmType: el.type,
    osmId: el.id,
    name,
    kind,
    coords,
    distanceKm,
    address,
    city,
    state,
    postcode,
    phone: pickPhone(tags),
    website: pickWebsite(tags),
    email: tags.email || tags['contact:email'] || null,
    openingHours: tags.opening_hours || null,
    operator: tags.operator || null,
    isEmergency: tags.emergency === 'yes' || kind === 'blood_bank',
    wheelchair: tags.wheelchair || null,
    inventoryStatus: 'unverified',
    verifiedInventory: null,
    rawTags: tags,
  };
}

function normalizeNominatimItem(
  item: NominatimItem,
  referenceCoords: Coordinates,
  forcedKind?: FacilityKind,
): BloodFacility | null {
  const lat = Number.parseFloat(item.lat);
  const lon = Number.parseFloat(item.lon);
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;

  const extratags: Record<string, string> = { ...(item.extratags ?? {}) };
  if (item.category === 'amenity' && item.type) {
    extratags.amenity = extratags.amenity || item.type;
  }
  if (item.category === 'healthcare' && item.type) {
    extratags.healthcare = extratags.healthcare || item.type;
  }

  const name =
    item.name?.trim() ||
    item.display_name.split(',')[0]?.trim() ||
    (forcedKind === 'hospital' ? 'Hospital (OSM)' : 'Blood Bank (OSM)');

  const kind = classifyFacility(extratags, name) ?? forcedKind ?? null;
  if (!kind) return null;

  const addrObj = item.address ?? {};
  const osmType = item.osm_type ?? 'node';
  const osmId = item.osm_id ?? item.place_id;
  const coords: Coordinates = { lat, lng: lon };
  const distanceKm = haversineDistanceKm(referenceCoords, coords);

  return {
    id: `${osmType}-${osmId}`,
    osmType,
    osmId,
    name,
    kind,
    coords,
    distanceKm,
    address: item.display_name?.trim() || null,
    city: addrObj.city || addrObj.town || addrObj.village || addrObj.county || null,
    state: addrObj.state || null,
    postcode: addrObj.postcode || null,
    phone: pickPhone(extratags),
    website: pickWebsite(extratags),
    email: extratags.email || extratags['contact:email'] || null,
    openingHours: extratags.opening_hours || null,
    operator: extratags.operator || null,
    isEmergency: extratags.emergency === 'yes' || kind === 'blood_bank',
    wheelchair: extratags.wheelchair || null,
    inventoryStatus: 'unverified',
    verifiedInventory: null,
    rawTags: extratags,
  };
}

function buildOverpassQuery(center: Coordinates, radiusMeters: number): string {
  const r = Math.min(Math.max(Math.round(radiusMeters), 2000), 25000);
  const { lat, lng } = center;
  return `
[out:json][timeout:10];
(
  node["amenity"="blood_bank"](around:${r},${lat},${lng});
  way["amenity"="blood_bank"](around:${r},${lat},${lng});
  node["healthcare"="blood_bank"](around:${r},${lat},${lng});
  way["healthcare"="blood_bank"](around:${r},${lat},${lng});
  node["healthcare"="blood_donation"](around:${r},${lat},${lng});
  node["amenity"="hospital"](around:${Math.min(r, 12000)},${lat},${lng});
  way["amenity"="hospital"](around:${Math.min(r, 12000)},${lat},${lng});
);
out center tags 120;
`.trim();
}

function withTimeout(parentSignal: AbortSignal | undefined, timeoutMs: number): {
  signal: AbortSignal;
  cleanup: () => void;
} {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  const onParentAbort = () => controller.abort();
  parentSignal?.addEventListener('abort', onParentAbort, { once: true });

  return {
    signal: controller.signal,
    cleanup: () => {
      window.clearTimeout(timer);
      parentSignal?.removeEventListener('abort', onParentAbort);
    },
  };
}

async function fetchNominatimCategory(
  searchTerm: string,
  viewbox: string,
  limit: number,
  parentSignal?: AbortSignal,
): Promise<NominatimItem[]> {
  const params = new URLSearchParams({
    q: searchTerm,
    format: 'jsonv2',
    bounded: '1',
    viewbox,
    limit: String(limit),
    extratags: '1',
    addressdetails: '1',
  });

  const { signal, cleanup } = withTimeout(parentSignal, 10000);
  try {
    const response = await fetch(`${NOMINATIM_BASE}/search?${params.toString()}`, {
      signal,
      headers: { Accept: 'application/json' },
    });
    if (!response.ok) return [];
    const data = (await response.json()) as unknown;
    return Array.isArray(data) ? (data as NominatimItem[]) : [];
  } catch {
    return [];
  } finally {
    cleanup();
  }
}

async function tryFetchOverpass(
  center: Coordinates,
  radiusKm: number,
  parentSignal?: AbortSignal,
): Promise<BloodFacility[]> {
  const query = buildOverpassQuery(center, radiusKm * 1000);
  for (const endpoint of OVERPASS_ENDPOINTS) {
    if (parentSignal?.aborted) return [];
    const { signal, cleanup } = withTimeout(parentSignal, 10000);
    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8' },
        body: new URLSearchParams({ data: query }).toString(),
        signal,
      });
      if (!response.ok) continue;
      const data = (await response.json()) as OverpassResponse;
      const items: BloodFacility[] = [];
      for (const el of data.elements ?? []) {
        const norm = normalizeOverpassElement(el, center);
        if (norm) items.push(norm);
      }
      if (items.length > 0) return items;
    } catch {
      // Fall through to next endpoint or Nominatim results
    } finally {
      cleanup();
    }
  }
  return [];
}

function mergeAndDedupe(items: BloodFacility[], maxRadiusKm: number): BloodFacility[] {
  const byOsmId = new Map<string, BloodFacility>();
  for (const item of items) {
    if (item.distanceKm > maxRadiusKm * 1.15) continue;
    const existing = byOsmId.get(item.id);
    if (!existing) {
      byOsmId.set(item.id, item);
      continue;
    }
    // Prefer richer record with address/phone/openingHours
    const score = (f: BloodFacility) =>
      (f.address ? 2 : 0) + (f.phone ? 2 : 0) + (f.openingHours ? 1 : 0) + (f.website ? 1 : 0);
    if (score(item) > score(existing)) {
      byOsmId.set(item.id, item);
    }
  }

  const seenCoords = new Set<string>();
  return Array.from(byOsmId.values())
    .sort((a, b) => {
      const aBlood = a.kind === 'hospital' ? 0 : 2;
      const bBlood = b.kind === 'hospital' ? 0 : 2;
      const aRich = (a.phone ? 1 : 0) + (a.address ? 1 : 0);
      const bRich = (b.phone ? 1 : 0) + (b.address ? 1 : 0);
      if (bBlood + bRich !== aBlood + aRich) {
        return bBlood + bRich - (aBlood + aRich);
      }
      return a.distanceKm - b.distanceKm;
    })
    .filter((item) => {
      const key = `${item.name.toLowerCase().slice(0, 24)}|${item.coords.lat.toFixed(4)}|${item.coords.lng.toFixed(4)}`;
      if (seenCoords.has(key)) return false;
      seenCoords.add(key);
      return true;
    })
    .sort((a, b) => a.distanceKm - b.distanceKm);
}

export interface FetchFacilitiesResult {
  facilities: BloodFacility[];
  endpointUsed: string;
  fetchedAt: string;
}

export async function fetchNearbyFacilities(
  center: Coordinates,
  radiusKm: number,
  parentSignal?: AbortSignal,
): Promise<FetchFacilitiesResult> {
  const cacheKey = `${center.lat.toFixed(2)},${center.lng.toFixed(2)}:${radiusKm}`;
  const cached = facilityQueryCache.get(cacheKey);
  if (cached && Date.now() - cached.at < CACHE_TTL_MS) {
    return cached.result;
  }

  const viewbox = buildViewbox(center, radiusKm);

  // Query reliable Nominatim bounded search (fast, includes full address & extratags)
  // AND attempt Overpass in parallel for extra coverage.
  const [bloodBankRaw, donationRaw, hospitalRaw, overpassItems] = await Promise.all([
    fetchNominatimCategory('blood bank', viewbox, 35, parentSignal),
    fetchNominatimCategory('blood donation', viewbox, 15, parentSignal),
    fetchNominatimCategory('hospital', viewbox, 30, parentSignal),
    tryFetchOverpass(center, radiusKm, parentSignal),
  ]);

  if (parentSignal?.aborted) {
    throw new DOMException('Aborted', 'AbortError');
  }

  const combined: BloodFacility[] = [...overpassItems];

  for (const item of bloodBankRaw) {
    const norm = normalizeNominatimItem(item, center, 'blood_bank');
    if (norm) combined.push(norm);
  }
  for (const item of donationRaw) {
    const norm = normalizeNominatimItem(item, center, 'donation_center');
    if (norm) combined.push(norm);
  }
  for (const item of hospitalRaw) {
    const norm = normalizeNominatimItem(item, center, 'hospital');
    if (norm) combined.push(norm);
  }

  if (combined.length === 0) {
    throw new Error('No real blood banks or hospitals returned for this area. Try increasing the radius or searching a nearby city.');
  }

  const merged = mergeAndDedupe(combined, radiusKm);
  const result: FetchFacilitiesResult = {
    facilities: merged,
    endpointUsed: overpassItems.length > 0 ? 'nominatim+overpass' : 'nominatim.openstreetmap.org',
    fetchedAt: new Date().toISOString(),
  };

  facilityQueryCache.set(cacheKey, { at: Date.now(), result });
  return result;
}

export async function searchPlaces(
  query: string,
  parentSignal?: AbortSignal,
): Promise<PlaceSuggestion[]> {
  const trimmed = query.trim();
  if (trimmed.length < 2) return [];

  const params = new URLSearchParams({
    q: trimmed,
    format: 'jsonv2',
    addressdetails: '1',
    limit: '6',
  });

  const { signal, cleanup } = withTimeout(parentSignal, 10000);
  try {
    const response = await fetch(`${NOMINATIM_BASE}/search?${params.toString()}`, {
      signal,
      headers: {
        Accept: 'application/json',
      },
    });
    if (!response.ok) return [];
    const items = (await response.json()) as NominatimItem[];
    return items.map((item) => {
      const parts = item.display_name.split(',').map((p) => p.trim());
      return {
        id: `nom-${item.place_id}`,
        displayName: item.display_name,
        shortTitle: item.name || parts[0] || trimmed,
        subtitle: parts.slice(1, 4).join(', '),
        coords: {
          lat: Number.parseFloat(item.lat),
          lng: Number.parseFloat(item.lon),
        },
        type: item.type || 'place',
      };
    });
  } catch {
    return [];
  } finally {
    cleanup();
  }
}

export async function reverseGeocode(
  coords: Coordinates,
  parentSignal?: AbortSignal,
): Promise<string | null> {
  const key = `${coords.lat.toFixed(5)},${coords.lng.toFixed(5)}`;
  if (reverseGeocodeCache.has(key)) {
    return reverseGeocodeCache.get(key) ?? null;
  }

  const params = new URLSearchParams({
    lat: coords.lat.toString(),
    lon: coords.lng.toString(),
    format: 'jsonv2',
    zoom: '18',
  });

  const { signal, cleanup } = withTimeout(parentSignal, 8000);
  try {
    const response = await fetch(`${NOMINATIM_BASE}/reverse?${params.toString()}`, {
      signal,
      headers: {
        Accept: 'application/json',
      },
    });
    if (!response.ok) {
      reverseGeocodeCache.set(key, null);
      return null;
    }
    const data = (await response.json()) as { display_name?: string };
    const result = data.display_name?.trim() || null;
    reverseGeocodeCache.set(key, result);
    return result;
  } catch {
    return null;
  } finally {
    cleanup();
  }
}
