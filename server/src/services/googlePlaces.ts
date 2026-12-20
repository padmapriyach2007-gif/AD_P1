import { env, hasGoogleMapsServerKey } from '../config/env.js';
import { haversineDistanceKm } from './compatibility.js';
import type { DiscoveredFacility, FacilityKind } from '../types.js';

const PLACES_BASE = 'https://places.googleapis.com/v1';
const GEOCODE_BASE = 'https://maps.googleapis.com/maps/api/geocode/json';

const FIELD_MASK = [
  'places.id',
  'places.displayName',
  'places.formattedAddress',
  'places.location',
  'places.types',
  'places.primaryType',
  'places.nationalPhoneNumber',
  'places.internationalPhoneNumber',
  'places.websiteUri',
  'places.googleMapsUri',
  'places.businessStatus',
  'places.currentOpeningHours.openNow',
  'places.regularOpeningHours.weekdayDescriptions',
  'places.addressComponents',
].join(',');

interface GooglePlaceAddressComponent {
  longText?: string;
  shortText?: string;
  types?: string[];
}

interface GooglePlaceRaw {
  id?: string;
  displayName?: { text?: string };
  formattedAddress?: string;
  location?: { latitude?: number; longitude?: number };
  types?: string[];
  primaryType?: string;
  nationalPhoneNumber?: string;
  internationalPhoneNumber?: string;
  websiteUri?: string;
  googleMapsUri?: string;
  businessStatus?: string;
  currentOpeningHours?: { openNow?: boolean };
  regularOpeningHours?: { weekdayDescriptions?: string[] };
  addressComponents?: GooglePlaceAddressComponent[];
}

interface CacheEntry<T> {
  expiresAt: number;
  data: T;
}

const nearbyCache = new Map<string, CacheEntry<{ facilities: DiscoveredFacility[]; effectiveRadiusKm: number }>>();
const geocodeCache = new Map<string, CacheEntry<ReverseGeocodeResult>>();
const CACHE_TTL_MS = 5 * 60 * 1000;

export interface ReverseGeocodeResult {
  formattedAddress: string | null;
  city: string | null;
  region: string | null;
  country: string | null;
  countryCode: string | null;
}

export interface PlaceAutocompleteItem {
  placeId: string;
  mainText: string;
  secondaryText: string;
  fullText: string;
  types: string[];
}

function assertServerKey(): string {
  if (!hasGoogleMapsServerKey()) {
    const err = new Error(
      'Google Maps server API key is not configured. Set GOOGLE_MAPS_SERVER_API_KEY in server/.env.',
    );
    (err as Error & { statusCode?: number; code?: string }).statusCode = 503;
    (err as Error & { statusCode?: number; code?: string }).code = 'GOOGLE_KEY_MISSING';
    throw err;
  }
  return env.googleMapsServerApiKey;
}

function extractCityCountry(components?: GooglePlaceAddressComponent[]): {
  city: string | null;
  country: string | null;
} {
  if (!components || components.length === 0) return { city: null, country: null };
  const findByType = (...targetTypes: string[]) =>
    components.find((c) => c.types?.some((t) => targetTypes.includes(t)))?.longText ?? null;

  return {
    city: findByType('locality', 'postal_town', 'administrative_area_level_2', 'sublocality_level_1'),
    country: findByType('country'),
  };
}

function classifyPlace(place: GooglePlaceRaw, queryHint?: string): FacilityKind {
  const name = (place.displayName?.text || '').toLowerCase();
  const types = (place.types || []).map((t) => t.toLowerCase());
  const hint = (queryHint || '').toLowerCase();

  if (
    name.includes('blood bank') ||
    name.includes('blood center') ||
    name.includes('blood centre') ||
    name.includes('bloodbank') ||
    name.includes('transfusion') ||
    name.includes('red cross') ||
    hint === 'blood bank'
  ) {
    if (name.includes('hospital') && !name.includes('blood')) {
      return 'hospital';
    }
    return 'blood_bank';
  }

  if (
    name.includes('blood donation') ||
    name.includes('plasma') ||
    name.includes('donor') ||
    hint.includes('donation')
  ) {
    if (name.includes('hospital') && !name.includes('blood')) {
      return 'hospital';
    }
    return 'donation_center';
  }

  if (
    types.includes('hospital') ||
    types.includes('medical_clinic') ||
    types.includes('health') ||
    types.includes('doctor') ||
    hint === 'hospital'
  ) {
    return 'hospital';
  }

  return 'blood_bank';
}

function normalizePlace(
  raw: GooglePlaceRaw,
  origin: { lat: number; lng: number },
  queryHint?: string,
): DiscoveredFacility | null {
  const placeId = raw.id;
  const lat = raw.location?.latitude;
  const lng = raw.location?.longitude;
  if (!placeId || typeof lat !== 'number' || typeof lng !== 'number') return null;

  const coords = { lat, lng };
  const { city, country } = extractCityCountry(raw.addressComponents);
  const kind = classifyPlace(raw, queryHint);

  return {
    id: placeId,
    placeId,
    name: raw.displayName?.text?.trim() || (kind === 'hospital' ? 'Medical Facility' : 'Blood Bank'),
    kind,
    coords,
    address: raw.formattedAddress?.trim() || 'Address not provided by Google Places',
    city,
    country,
    phone: raw.internationalPhoneNumber || raw.nationalPhoneNumber || null,
    website: raw.websiteUri || null,
    googleMapsUri:
      raw.googleMapsUri || `https://www.google.com/maps/search/?api=1&query_place_id=${encodeURIComponent(placeId)}`,
    openingHours: raw.regularOpeningHours?.weekdayDescriptions || [],
    openNow: typeof raw.currentOpeningHours?.openNow === 'boolean' ? raw.currentOpeningHours.openNow : null,
    businessStatus: raw.businessStatus || null,
    types: raw.types || [],
    distanceKm: haversineDistanceKm(origin, coords),
    distanceSource: 'haversine',
    durationSeconds: null,
    durationText: null,
    isRegistered: false,
    registeredBankId: null,
    inventoryState: 'not_registered',
    inventory: [],
    lastInventoryUpdatedAt: null,
    hasCompatibleVerifiedStock: false,
    compatibleUnitsAvailable: 0,
  };
}

async function callPlacesSearchNearby(
  lat: number,
  lng: number,
  radiusMeters: number,
  includedTypes: string[],
  apiKey: string,
): Promise<GooglePlaceRaw[]> {
  const response = await fetch(`${PLACES_BASE}/places:searchNearby`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Goog-Api-Key': apiKey,
      'X-Goog-FieldMask': FIELD_MASK,
    },
    body: JSON.stringify({
      includedTypes,
      maxResultCount: 20,
      rankPreference: 'DISTANCE',
      locationRestriction: {
        circle: {
          center: { latitude: lat, longitude: lng },
          radius: Math.min(Math.max(radiusMeters, 1000), 50000),
        },
      },
    }),
  });

  if (!response.ok) {
    const errText = await response.text().catch(() => '');
    throw new Error(`Google Places searchNearby failed (${response.status}): ${errText.slice(0, 200)}`);
  }

  const data = (await response.json()) as { places?: GooglePlaceRaw[] };
  return data.places ?? [];
}

async function callPlacesSearchText(
  textQuery: string,
  lat: number,
  lng: number,
  radiusMeters: number,
  apiKey: string,
): Promise<GooglePlaceRaw[]> {
  const response = await fetch(`${PLACES_BASE}/places:searchText`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Goog-Api-Key': apiKey,
      'X-Goog-FieldMask': FIELD_MASK,
    },
    body: JSON.stringify({
      textQuery,
      pageSize: 20,
      locationBias: {
        circle: {
          center: { latitude: lat, longitude: lng },
          radius: Math.min(Math.max(radiusMeters, 1000), 50000),
        },
      },
    }),
  });

  if (!response.ok) {
    const errText = await response.text().catch(() => '');
    throw new Error(`Google Places searchText failed (${response.status}): ${errText.slice(0, 200)}`);
  }

  const data = (await response.json()) as { places?: GooglePlaceRaw[] };
  return data.places ?? [];
}

async function fetchRound(
  lat: number,
  lng: number,
  radiusKm: number,
  apiKey: string,
): Promise<DiscoveredFacility[]> {
  const radiusMeters = radiusKm * 1000;
  const origin = { lat, lng };

  const [bloodBanks, donationCenters, transfusionCenters, emergencyCenters, hospitals] =
    await Promise.all([
      callPlacesSearchText('blood bank', lat, lng, radiusMeters, apiKey),
      callPlacesSearchText('blood donation center', lat, lng, radiusMeters, apiKey),
      callPlacesSearchText('blood transfusion center', lat, lng, radiusMeters, apiKey),
      callPlacesSearchText('emergency medical facility', lat, lng, radiusMeters, apiKey),
      callPlacesSearchNearby(lat, lng, radiusMeters, ['hospital', 'medical_clinic'], apiKey),
    ]);

  const byPlaceId = new Map<string, DiscoveredFacility>();
  const ingest = (list: GooglePlaceRaw[], hint?: string) => {
    for (const raw of list) {
      const normalized = normalizePlace(raw, origin, hint);
      if (!normalized) continue;
      if (normalized.distanceKm > radiusKm * 1.35) continue;
      const existing = byPlaceId.get(normalized.placeId);
      if (!existing) {
        byPlaceId.set(normalized.placeId, normalized);
      } else if (existing.kind === 'hospital' && normalized.kind !== 'hospital') {
        byPlaceId.set(normalized.placeId, normalized);
      }
    }
  };

  ingest(bloodBanks, 'blood bank');
  ingest(donationCenters, 'blood donation center');
  ingest(transfusionCenters, 'blood transfusion center');
  ingest(emergencyCenters, 'hospital');
  ingest(hospitals);

  return Array.from(byPlaceId.values()).sort((a, b) => a.distanceKm - b.distanceKm);
}

/**
 * Discovers real blood banks, donation centers, and hospitals worldwide using Google Places API (New).
 * Auto-expands radius: 5 km -> 10 km -> 25 km when autoExpand is enabled and fewer than 3 blood banks are found.
 */
export async function discoverNearbyFacilities(
  lat: number,
  lng: number,
  initialRadiusKm: number,
  autoExpand: boolean,
): Promise<{ facilities: DiscoveredFacility[]; effectiveRadiusKm: number; cached: boolean }> {
  const apiKey = assertServerKey();
  const normalizedRadius = Math.min(Math.max(initialRadiusKm, 1), 100);
  const cacheKey = `${lat.toFixed(2)},${lng.toFixed(2)}:${normalizedRadius}:${autoExpand ? 1 : 0}`;
  const cached = nearbyCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return { ...cached.data, cached: true };
  }

  const radiiSequence = autoExpand
    ? Array.from(new Set([normalizedRadius, ...(normalizedRadius < 10 ? [10] : []), ...(normalizedRadius < 25 ? [25] : [])]))
    : [normalizedRadius];

  let effectiveRadiusKm = normalizedRadius;
  let facilities: DiscoveredFacility[] = [];

  for (const r of radiiSequence) {
    effectiveRadiusKm = r;
    facilities = await fetchRound(lat, lng, r, apiKey);
    const bloodBankCount = facilities.filter((f) => f.kind !== 'hospital').length;
    if (bloodBankCount >= 3 || !autoExpand) {
      break;
    }
  }

  const payload = { facilities, effectiveRadiusKm };
  nearbyCache.set(cacheKey, {
    expiresAt: Date.now() + CACHE_TTL_MS,
    data: payload,
  });

  return { ...payload, cached: false };
}

export async function autocompletePlaces(
  input: string,
  lat?: number,
  lng?: number,
): Promise<PlaceAutocompleteItem[]> {
  const apiKey = assertServerKey();
  const body: Record<string, unknown> = { input };
  if (typeof lat === 'number' && typeof lng === 'number') {
    body.locationBias = {
      circle: {
        center: { latitude: lat, longitude: lng },
        radius: 50000,
      },
    };
  }

  const response = await fetch(`${PLACES_BASE}/places:autocomplete`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Goog-Api-Key': apiKey,
    },
    body: JSON.stringify(body),
  });

  if (!response.ok) {
    throw new Error(`Google Places autocomplete failed (${response.status})`);
  }

  const data = (await response.json()) as {
    suggestions?: Array<{
      placePrediction?: {
        placeId?: string;
        text?: { text?: string };
        structuredFormat?: {
          mainText?: { text?: string };
          secondaryText?: { text?: string };
        };
        types?: string[];
      };
    }>;
  };

  const results: PlaceAutocompleteItem[] = [];
  for (const suggestion of data.suggestions ?? []) {
    const p = suggestion.placePrediction;
    if (!p?.placeId) continue;
    const fullText = p.text?.text || '';
    results.push({
      placeId: p.placeId,
      mainText: p.structuredFormat?.mainText?.text || fullText,
      secondaryText: p.structuredFormat?.secondaryText?.text || '',
      fullText,
      types: p.types || [],
    });
  }
  return results;
}

export async function getPlaceDetailsById(
  placeId: string,
  origin?: { lat: number; lng: number },
): Promise<DiscoveredFacility | null> {
  const apiKey = assertServerKey();
  const response = await fetch(`${PLACES_BASE}/places/${encodeURIComponent(placeId)}`, {
    method: 'GET',
    headers: {
      'X-Goog-Api-Key': apiKey,
      'X-Goog-FieldMask': FIELD_MASK.replaceAll('places.', ''),
    },
  });
  if (!response.ok) return null;
  const raw = (await response.json()) as GooglePlaceRaw;
  const ref = origin ?? {
    lat: raw.location?.latitude ?? 0,
    lng: raw.location?.longitude ?? 0,
  };
  return normalizePlace(raw, ref);
}

export async function textSearchWorldwide(
  query: string,
  lat?: number,
  lng?: number,
): Promise<DiscoveredFacility[]> {
  const apiKey = assertServerKey();
  const body: Record<string, unknown> = {
    textQuery: query,
    pageSize: 12,
  };
  if (typeof lat === 'number' && typeof lng === 'number') {
    body.locationBias = {
      circle: {
        center: { latitude: lat, longitude: lng },
        radius: 50000,
      },
    };
  }

  const response = await fetch(`${PLACES_BASE}/places:searchText`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Goog-Api-Key': apiKey,
      'X-Goog-FieldMask': FIELD_MASK,
    },
    body: JSON.stringify(body),
  });

  if (!response.ok) {
    throw new Error(`Google Places searchText failed (${response.status})`);
  }

  const data = (await response.json()) as { places?: GooglePlaceRaw[] };
  const origin = { lat: lat ?? 0, lng: lng ?? 0 };
  return (data.places ?? [])
    .map((p) => normalizePlace(p, origin))
    .filter((p): p is DiscoveredFacility => p !== null);
}

export async function reverseGeocode(lat: number, lng: number): Promise<ReverseGeocodeResult> {
  const apiKey = assertServerKey();
  const key = `${lat.toFixed(3)},${lng.toFixed(3)}`;
  const cached = geocodeCache.get(key);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.data;
  }

  const params = new URLSearchParams({
    latlng: `${lat},${lng}`,
    key: apiKey,
  });

  const response = await fetch(`${GEOCODE_BASE}?${params.toString()}`);
  if (!response.ok) {
    throw new Error(`Google Geocoding API failed (${response.status})`);
  }

  const data = (await response.json()) as {
    status?: string;
    results?: Array<{
      formatted_address?: string;
      address_components?: Array<{
        long_name: string;
        short_name: string;
        types: string[];
      }>;
    }>;
  };

  const first = data.results?.[0];
  const find = (...types: string[]) =>
    first?.address_components?.find((c) => c.types.some((t) => types.includes(t)));

  const result: ReverseGeocodeResult = {
    formattedAddress: first?.formatted_address ?? null,
    city: find('locality', 'postal_town', 'administrative_area_level_2')?.long_name ?? null,
    region: find('administrative_area_level_1')?.long_name ?? null,
    country: find('country')?.long_name ?? null,
    countryCode: find('country')?.short_name ?? null,
  };

  geocodeCache.set(key, { expiresAt: Date.now() + 15 * 60 * 1000, data: result });
  return result;
}
