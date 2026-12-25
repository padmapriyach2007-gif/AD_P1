import { hasGoogleMapsServerKey } from '../config/env.js';
import { getPool } from '../db/pool.js';
import { haversineDistanceKm, type BloodGroup } from './compatibility.js';
import { discoverNearbyFacilities, textSearchWorldwide } from './googlePlaces.js';
import { discoverOverpassFacilities } from './overpassDiscovery.js';

export type BloodComponentType =
  | 'Whole Blood'
  | 'PRBC'
  | 'Platelets'
  | 'FFP'
  | 'Cryoprecipitate';

export interface ExtractedBloodQuery {
  rawQuery: string;
  bloodGroup: BloodGroup | null;
  component: BloodComponentType | null;
  unitsNeeded: number | null;
  radiusKm: number;
  useCurrentLocation: boolean;
  hospitalOrLocation: string | null;
}

export interface NlSearchFacilityMatch {
  id: string;
  name: string;
  kind: 'blood_bank' | 'hospital';
  address: string;
  phone: string | null;
  lat: number;
  lng: number;
  distanceKm: number;
  verificationStatus:
    | 'live_verified'
    | 'recently_synchronized'
    | 'manually_reported'
    | 'unverified_or_unavailable';
  verificationLabel: string;
  matchedBloodGroup: BloodGroup | null;
  matchedComponent: string | null;
  availableUnits: number | null;
  meetsRequiredUnits: boolean | null;
  lastUpdated: string | null;
  sourceAttribution: string;
}

export interface NlBloodSearchResponse {
  extracted: ExtractedBloodQuery;
  needsClarification: boolean;
  clarificationMessage: string | null;
  resolvedLocation: {
    label: string;
    lat: number;
    lng: number;
    source: 'geocoded' | 'device_gps';
  } | null;
  facilities: NlSearchFacilityMatch[];
  timestamp: string;
}

export function extractBloodQueryEntities(rawQuery: string): ExtractedBloodQuery {
  const q = rawQuery.trim();
  const ql = q.toLowerCase();

  // 1. Blood Group (handle "AB+", "AB positive", "O negative", "O-ve", etc.)
  let bloodGroup: BloodGroup | null = null;
  const wordMatch = ql.match(/\b(ab|a|b|o)\s*(positive|pos|\+ve|\+|negative|neg|-ve|-)\b/i);
  if (wordMatch) {
    const abo = wordMatch[1].toUpperCase();
    const rhRaw = wordMatch[2].toLowerCase();
    const rh = rhRaw.startsWith('p') || rhRaw.startsWith('+') ? '+' : '-';
    bloodGroup = `${abo}${rh}` as BloodGroup;
  } else {
    const symMatch = q.match(/\b(AB|A|B|O)\s*([+-])(?=\s|$|[.,;?!])/i);
    if (symMatch) {
      bloodGroup = `${symMatch[1].toUpperCase()}${symMatch[2]}` as BloodGroup;
    }
  }

  // 2. Blood Component (never confuse plasma and whole blood)
  let component: BloodComponentType | null = null;
  if (/\b(ffp|fresh\s+frozen\s+plasma|plasma)\b/i.test(ql)) {
    component = 'FFP';
  } else if (/\b(platelets?|rdp|sdp)\b/i.test(ql)) {
    component = 'Platelets';
  } else if (/\b(prbc|packed\s+red\s+blood\s+cells?|packed\s+cells?|rbc|red\s+blood\s+cells?)\b/i.test(ql)) {
    component = 'PRBC';
  } else if (/\b(cryo|cryoprecipitate)\b/i.test(ql)) {
    component = 'Cryoprecipitate';
  } else if (/\b(whole\s+blood)\b/i.test(ql)) {
    component = 'Whole Blood';
  }

  // 3. Required units (e.g. "5 units", "2 bags")
  let unitsNeeded: number | null = null;
  const unitsMatch = ql.match(/\b(\d{1,2})\s*(?:units?|bags?|pints?)\b/i);
  if (unitsMatch) {
    const parsed = Number.parseInt(unitsMatch[1], 10);
    if (parsed >= 1 && parsed <= 50) unitsNeeded = parsed;
  }

  // 4. Radius (e.g. "within 10 km")
  let radiusKm = 25;
  const radMatch = ql.match(/\b(?:within|under|radius\s+of)\s+(\d{1,2})\s*km\b/i);
  if (radMatch) {
    const r = Number.parseInt(radMatch[1], 10);
    if (r >= 1 && r <= 50) radiusKm = r;
  }

  // 5. Location / Hospital Name
  const useCurrentLocation = /\b(near\s+me|around\s+me|my\s+location|nearby|closest\s+to\s+me)\b/i.test(ql);
  let hospitalOrLocation: string | null = null;
  if (!useCurrentLocation) {
    const locMatch = q.match(/\b(?:near|at|around|in)\s+([a-zA-Z0-9][a-zA-Z0-9\s,.'-]{2,80})/i);
    if (locMatch) {
      const candidate = locMatch[1]
        .replace(/\bwithin\s+\d+\s*km\b.*$/i, '')
        .replace(/\bfor\s+\d+\s*(?:units?|bags?).*$/i, '')
        .replace(/[?!.]+$/g, '')
        .trim();
      if (candidate && !/^(me|my\s+location|here|now)$/i.test(candidate)) {
        hospitalOrLocation = candidate;
      }
    }
    if (!hospitalOrLocation) {
      const stripped = q
        .replace(/\b(ab|a|b|o)\s*(positive|pos|\+ve|\+|negative|neg|-ve|-)\b/gi, ' ')
        .replace(/\b(AB|A|B|O)\s*[+-](?=\s|$|[.,;?!])/gi, ' ')
        .replace(/\b(ffp|fresh\s+frozen\s+plasma|plasma|platelets?|rdp|sdp|prbc|packed\s+red(?:\s+blood\s+cells?)?|rbc|cryoprecipitate|cryo|whole\s+blood)\b/gi, ' ')
        .replace(/\b\d{1,2}\s*(?:units?|bags?|pints?)\b/gi, ' ')
        .replace(/\b(?:within|under|radius\s+of)\s+\d{1,3}\s*km\b/gi, ' ')
        .replace(/\b(find|show|search|get|need|want|where|can|i|me|which|nearby|facility|facilities|blood\s+banks?|hospitals?|blood|available|with|for|of|the|a|an)\b/gi, ' ')
        .replace(/\s+/g, ' ')
        .replace(/^[\s,.?!-]+|[\s,.?!-]+$/g, '');
      if (stripped.length >= 2) {
        hospitalOrLocation = stripped;
      }
    }
  }

  return {
    rawQuery: q,
    bloodGroup,
    component,
    unitsNeeded,
    radiusKm,
    useCurrentLocation,
    hospitalOrLocation,
  };
}

async function geocodePlaceName(
  placeName: string,
): Promise<{ label: string; lat: number; lng: number } | null> {
  if (hasGoogleMapsServerKey()) {
    try {
      const hits = await textSearchWorldwide(placeName);
      if (hits.length > 0) {
        return {
          label: `${hits[0].name}${hits[0].address ? ` — ${hits[0].address}` : ''}`,
          lat: hits[0].coords.lat,
          lng: hits[0].coords.lng,
        };
      }
    } catch {
      // Fall through to Nominatim
    }
  }

  try {
    const url = `https://nominatim.openstreetmap.org/search?format=json&limit=1&q=${encodeURIComponent(placeName)}`;
    const resp = await fetch(url, {
      headers: { 'User-Agent': 'BloodBeeAI/1.0' },
      signal: AbortSignal.timeout(5000),
    });
    if (!resp.ok) return null;
    const rows = (await resp.json()) as Array<{ lat?: string; lon?: string; display_name?: string }>;
    if (rows.length > 0 && rows[0].lat && rows[0].lon) {
      const lat = Number.parseFloat(rows[0].lat);
      const lng = Number.parseFloat(rows[0].lon);
      if (Number.isFinite(lat) && Number.isFinite(lng)) {
        return {
          label: rows[0].display_name || placeName,
          lat,
          lng,
        };
      }
    }
  } catch {
    return null;
  }
  return null;
}

export async function runNaturalLanguageBloodSearch(params: {
  query: string;
  lat?: number;
  lng?: number;
}): Promise<NlBloodSearchResponse> {
  const extracted = extractBloodQueryEntities(params.query);
  const nowIso = new Date().toISOString();

  let resolvedLocation: NlBloodSearchResponse['resolvedLocation'] = null;
  if (extracted.hospitalOrLocation) {
    const geo = await geocodePlaceName(extracted.hospitalOrLocation);
    if (geo) {
      resolvedLocation = { ...geo, source: 'geocoded' };
    }
  }

  if (!resolvedLocation && typeof params.lat === 'number' && typeof params.lng === 'number') {
    resolvedLocation = {
      label: extracted.hospitalOrLocation || 'Current GPS Location',
      lat: params.lat,
      lng: params.lng,
      source: 'device_gps',
    };
  }

  if (!resolvedLocation) {
    return {
      extracted,
      needsClarification: true,
      clarificationMessage: extracted.hospitalOrLocation
        ? `Could not locate "${extracted.hospitalOrLocation}". Please enter a more specific hospital + city (e.g., "Apollo Hospital, Hyderabad") or enable GPS.`
        : 'Please specify a hospital or city (e.g., "Apollo Hospital, Hyderabad") or enable your GPS location to search nearby.',
      resolvedLocation: null,
      facilities: [],
      timestamp: nowIso,
    };
  }

  const results: NlSearchFacilityMatch[] = [];
  const seenNames = new Set<string>();
  const targetComp = extracted.component;
  const targetBg = extracted.bloodGroup;
  const reqUnits = extracted.unitsNeeded ?? 1;

  // 1. Query PostgreSQL verified blood banks & component-specific inventory when configured
  const pool = getPool();
  if (pool) {
    try {
      const dbRes = await pool.query<{
        id: string;
        name: string;
        address: string;
        phone: string | null;
        lat: number;
        lng: number;
        blood_group: string | null;
        component_type: string | null;
        units_available: number | null;
        updated_at: string | null;
      }>(
        `SELECT b.id, b.name, b.address, b.phone, b.lat, b.lng,
                i.blood_group, i.component_type, i.units_available, i.updated_at::text AS updated_at
         FROM blood_banks b
         LEFT JOIN blood_inventory i
           ON i.blood_bank_id = b.id
          AND ($1::text IS NULL OR i.blood_group = $1)
          AND ($2::text IS NULL OR LOWER(COALESCE(i.component_type, 'Whole Blood')) = LOWER($2))`,
        [targetBg, targetComp],
      );

      for (const row of dbRes.rows) {
        const dist = haversineDistanceKm(resolvedLocation, { lat: row.lat, lng: row.lng });
        if (dist > extracted.radiusKm) continue;
        const units = typeof row.units_available === 'number' ? row.units_available : null;
        const updatedMs = row.updated_at ? new Date(row.updated_at).getTime() : 0;
        const ageMinutes = updatedMs ? Math.max(0, (Date.now() - updatedMs) / 60000) : Infinity;

        let verificationStatus: NlSearchFacilityMatch['verificationStatus'] = 'unverified_or_unavailable';
        let verificationLabel = 'Unverified / Unavailable Stock';
        if (units !== null && units > 0) {
          if (ageMinutes <= 120) {
            verificationStatus = 'live_verified';
            verificationLabel = 'Live Verified Stock';
          } else {
            verificationStatus = 'recently_synchronized';
            verificationLabel = 'Recently Synchronized Stock';
          }
        }

        seenNames.add(row.name.toLowerCase());
        results.push({
          id: row.id,
          name: row.name,
          kind: 'blood_bank',
          address: row.address,
          phone: row.phone,
          lat: row.lat,
          lng: row.lng,
          distanceKm: Number(dist.toFixed(2)),
          verificationStatus,
          verificationLabel,
          matchedBloodGroup: (row.blood_group as BloodGroup | null) ?? targetBg,
          matchedComponent: row.component_type ?? targetComp,
          availableUnits: units,
          meetsRequiredUnits: units !== null ? units >= reqUnits : null,
          lastUpdated: row.updated_at,
          sourceAttribution: 'BloodBee Verified Registry',
        });
      }
    } catch {
      // Continue with external discovery
    }
  }

  // 2. Discover real nearby facilities via Google Places or Overpass
  try {
    if (hasGoogleMapsServerKey()) {
      const { facilities } = await discoverNearbyFacilities(
        resolvedLocation.lat,
        resolvedLocation.lng,
        extracted.radiusKm,
        false,
      );
      for (const f of facilities) {
        if (seenNames.has(f.name.toLowerCase())) continue;
        seenNames.add(f.name.toLowerCase());
        results.push({
          id: f.id,
          name: f.name,
          kind: f.kind === 'hospital' ? 'hospital' : 'blood_bank',
          address: f.address,
          phone: f.phone,
          lat: f.coords.lat,
          lng: f.coords.lng,
          distanceKm: Number((f.distanceKm ?? 0).toFixed(2)),
          verificationStatus: 'unverified_or_unavailable',
          verificationLabel: 'Unverified or Unavailable Stock',
          matchedBloodGroup: targetBg,
          matchedComponent: targetComp,
          availableUnits: null,
          meetsRequiredUnits: null,
          lastUpdated: null,
          sourceAttribution: 'Google Places API',
        });
      }
    } else {
      const { facilities } = await discoverOverpassFacilities(
        resolvedLocation.lat,
        resolvedLocation.lng,
        extracted.radiusKm,
      );
      for (const f of facilities) {
        if (seenNames.has(f.name.toLowerCase())) continue;
        seenNames.add(f.name.toLowerCase());
        const dist = haversineDistanceKm(resolvedLocation, { lat: f.lat, lng: f.lng });
        results.push({
          id: f.id,
          name: f.name,
          kind: f.facilityType === 'hospital' ? 'hospital' : 'blood_bank',
          address: f.address,
          phone: f.phone ?? null,
          lat: f.lat,
          lng: f.lng,
          distanceKm: Number(dist.toFixed(2)),
          verificationStatus: 'unverified_or_unavailable',
          verificationLabel: 'Unverified or Unavailable Stock',
          matchedBloodGroup: targetBg,
          matchedComponent: targetComp,
          availableUnits: null,
          meetsRequiredUnits: null,
          lastUpdated: null,
          sourceAttribution: 'OpenStreetMap Overpass',
        });
      }
    }
  } catch {
    // Return any DB results gathered so far
  }

  // Rank: 1) Live Verified with sufficient units, 2) Partial verified, 3) Blood banks over general hospitals, 4) Distance
  results.sort((a, b) => {
    const scoreOf = (x: NlSearchFacilityMatch) => {
      if (x.verificationStatus === 'live_verified' && x.meetsRequiredUnits) return 0;
      if (x.verificationStatus === 'live_verified') return 1;
      if (x.verificationStatus === 'recently_synchronized') return 2;
      if (x.kind === 'blood_bank') return 3;
      return 4;
    };
    const diff = scoreOf(a) - scoreOf(b);
    if (diff !== 0) return diff;
    return a.distanceKm - b.distanceKm;
  });

  return {
    extracted,
    needsClarification: false,
    clarificationMessage: null,
    resolvedLocation,
    facilities: results.slice(0, 20),
    timestamp: nowIso,
  };
}
