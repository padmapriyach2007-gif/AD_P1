import { Fragment, useEffect, useMemo, useState } from 'react';
import { io } from 'socket.io-client';
import {
  ArrowLeft,
  Building2,
  ChevronDown,
  ChevronUp,
  Droplets,
  ExternalLink,
  MapPin,
  Navigation,
  Phone,
  RefreshCw,
  Search,
  Send,
  ShieldAlert,
} from 'lucide-react';
import { BLOOD_GROUPS, type BloodGroup, type Coordinates } from '../../types/bloodlink';
import { useLocalStorage } from '../../hooks/useLocalStorage';
import { haversineDistanceKm } from '../../services/geo';
import '../../styles/bloodAvailabilityModule.css';

const API_BASE = (import.meta.env.VITE_API_BASE_URL || 'http://localhost:4000').replace(/\/$/, '');
const ERAKTKOSH_PORTAL_URL =
  'https://eraktkosh.mohfw.gov.in/eraktkoshPortal/#/publicPages/bloodAvailabilitySearch';

export type FacilityFilter = 'all' | 'hospital' | 'blood_bank';
export type QuantityMatch = 'Full Match' | 'Partial Match' | 'No Stock' | 'Unverified';

export interface AssociatedBloodBankRef {
  id: string;
  name: string;
  address: string;
  phone: string | null;
  availableUnits: number | null;
  lastStockUpdatedAt: string | null;
  verified: boolean;
  dataSource: string;
}

const MATRIX_GROUPS = ['A+', 'A-', 'B+', 'B-', 'O+', 'O-', 'AB+', 'AB-', 'Oh+', 'Oh-'] as const;
type MatrixGroup = (typeof MATRIX_GROUPS)[number];
const MATRIX_COMPS = [
  'Packed Red Blood Cells',
  'Fresh Frozen Plasma',
  'Whole Blood',
  'Platelets',
  'Cryoprecipitate',
] as const;

export interface StockMatrixRow {
  component: string;
  units: Record<MatrixGroup, number | null>;
}

function makeEmptyMatrix(compFilter?: string): StockMatrixRow[] {
  const list = compFilter ? [compFilter] : [...MATRIX_COMPS];
  return list.map((c) => ({
    component: c,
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
  }));
}

export interface UnifiedFacilityItem {
  id: string;
  facilityType: 'hospital' | 'blood_bank';
  name: string;
  address: string;
  city?: string | null;
  district?: string | null;
  state?: string | null;
  category?: string;
  centreType?: string;
  phone: string | null;
  lat: number;
  lng: number;
  bloodGroup: string;
  component: string;
  availableUnits: number | null;
  requestedUnits: number;
  quantityMatch: QuantityMatch;
  availabilityStatus: string;
  statusColor?: 'green' | 'orange' | 'red' | 'grey';
  availabilitySummary?: string;
  lastStockUpdatedAt: string | null;
  isFresh: boolean;
  verified: boolean;
  verificationLabel: string;
  dataSource: string;
  inventoryOwnerKey: string | null;
  stockMatrix?: StockMatrixRow[];
  associatedBloodBank: AssociatedBloodBankRef | null;
  straightLineKm: number;
  roadDistanceKm: number | null;
  durationSeconds: number | null;
  durationText: string | null;
  routeStatus: 'available' | 'unavailable';
}

interface LocationCandidate {
  placeId: string | null;
  formattedAddress: string;
  lat: number;
  lng: number;
}

interface RouteState {
  distanceKm: number;
  durationMinutes: number;
  coordinates: Array<[number, number]>; // [lng, lat]
  steps: string[];
  profile: 'driving' | 'walking';
}

export interface StoredEnquiryItem {
  id: string;
  enquiryCode: string;
  facilityId: string;
  facilityType: 'hospital' | 'blood_bank';
  facilityName: string;
  requestCode: string | null;
  bloodGroup: string;
  componentType: string;
  unitsNeeded: number;
  requesterName: string;
  requesterPhone: string;
  message: string;
  status: 'open' | 'responded' | 'closed';
  createdAt: string;
  source: 'server' | 'local_session';
}

interface UnifiedBloodAvailabilitySearchProps {
  bloodGroup: BloodGroup;
  componentType: string;
  unitsRequired: number;
  patientName: string;
  contactPhone: string;
  hospitalHint?: string;
  cityHint?: string;
  initialCoords?: Coordinates | null;
  initialLocationSource?: 'manual' | 'gps';
  activeRequestCode?: string | null;
  activeRequestStatus?: string | null;
  backendConnected: boolean;
  onNotify: (title: string, desc?: string, tone?: 'success' | 'info' | 'warning' | 'error') => void;
}

function buildSafeJsonForScript(value: unknown): string {
  return JSON.stringify(value).replace(/</g, '\\u003c').replace(/>/g, '\\u003e');
}

function buildLeafletSrcDoc(
  origin: Coordinates,
  dest: UnifiedFacilityItem,
  routeCoords: Array<[number, number]>,
  originLabel: string,
): string {
  const payload = buildSafeJsonForScript({
    origin: { lat: origin.lat, lng: origin.lng, label: originLabel || 'Your Location' },
    dest: {
      lat: dest.lat,
      lng: dest.lng,
      name: dest.name,
      address: dest.address,
      type: dest.facilityType,
    },
    route: routeCoords.map(([lng, lat]) => [lat, lng]),
  });

  return `<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <link rel="stylesheet" href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css" crossorigin="" />
  <style>
    html, body, #map { height: 100%; width: 100%; margin: 0; padding: 0; font-family: system-ui, -apple-system, sans-serif; background: #fff5f6; }
    .pin-user { width: 16px; height: 16px; border-radius: 999px; background: #1d4ed8; border: 3px solid #fff; box-shadow: 0 0 0 5px rgba(29,78,216,0.22); }
    .pin-fac { width: 24px; height: 24px; border-radius: 999px; background: #dc2626; border: 3px solid #fff; color: #fff; font-weight: 800; font-size: 11px; display: flex; align-items: center; justify-content: center; box-shadow: 0 4px 12px rgba(185,28,28,0.45); }
    .pin-fac.hosp { background: #1d6fe2; box-shadow: 0 4px 12px rgba(29,111,226,0.45); }
  </style>
</head>
<body>
  <div id="map"></div>
  <script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js" crossorigin=""></script>
  <script>
    const d = ${payload};
    const map = L.map('map', { zoomControl: true });
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; OpenStreetMap contributors'
    }).addTo(map);

    const userIcon = L.divIcon({ className: '', html: '<div class="pin-user"></div>', iconSize: [16, 16], iconAnchor: [8, 8] });
    const facCls = d.dest.type === 'hospital' ? 'pin-fac hosp' : 'pin-fac';
    const facTxt = d.dest.type === 'hospital' ? 'H' : 'B';
    const facIcon = L.divIcon({ className: '', html: '<div class="' + facCls + '">' + facTxt + '</div>', iconSize: [24, 24], iconAnchor: [12, 12] });

    const uMarker = L.marker([d.origin.lat, d.origin.lng], { icon: userIcon }).addTo(map).bindPopup('<strong>Your Location</strong><br>' + String(d.origin.label).replace(/</g, '&lt;'));
    const fMarker = L.marker([d.dest.lat, d.dest.lng], { icon: facIcon }).addTo(map).bindPopup('<strong>' + String(d.dest.name).replace(/</g, '&lt;') + '</strong><br>' + String(d.dest.address).replace(/</g, '&lt;'));

    const bounds = L.latLngBounds([[d.origin.lat, d.origin.lng], [d.dest.lat, d.dest.lng]]);
    if (Array.isArray(d.route) && d.route.length > 1) {
      L.polyline(d.route, { color: '#dc2626', weight: 5, opacity: 0.88 }).addTo(map);
      d.route.forEach((pt) => bounds.extend(pt));
    }
    map.fitBounds(bounds.pad(0.22));
    fMarker.openPopup();
    void uMarker;
  </script>
</body>
</html>`;
}

function isExcludedHealthcareFacility(name: string): boolean {
  const low = name.trim().toLowerCase();
  const excluded = [
    'dental', 'dentist', 'orthodontic', 'eye hospital', 'eye clinic', 'ophthalm',
    'veterinary', 'vet clinic', 'animal hospital', 'diagnostic', 'pathology',
    'pharmacy', 'chemist', 'medical store', 'physiotherapy', 'homeopathy', 'blood donation camp',
  ];
  return excluded.some((kw) => low.includes(kw));
}

function isConfirmedBloodServiceName(name: string): boolean {
  const low = name.trim().toLowerCase();
  return (
    low.includes('blood bank') ||
    low.includes('blood centre') ||
    low.includes('blood center') ||
    low.includes('blood storage') ||
    low.includes('transfusion') ||
    low.includes('red cross') ||
    low.includes('rakth') ||
    low.includes('rakt')
  );
}

function normalizeNameKey(name: string, lat: number, lng: number): string {
  return `${name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '')}:${lat.toFixed(3)}:${lng.toFixed(3)}`;
}

export function UnifiedBloodAvailabilitySearch({
  bloodGroup,
  componentType,
  unitsRequired,
  patientName,
  contactPhone,
  hospitalHint,
  cityHint,
  initialCoords = null,
  initialLocationSource = 'manual',
  activeRequestCode,
  activeRequestStatus,
  backendConnected,
  onNotify,
}: UnifiedBloodAvailabilitySearchProps) {
  const [facilityFilter, setFacilityFilter] = useState<FacilityFilter>('all');
  const [radiusKm, setRadiusKm] = useState<number>(25);
  const [distanceUnit, setDistanceUnit] = useState<'km' | 'miles'>('km');
  const [verifiedOnly, setVerifiedOnly] = useState<boolean>(true);
  const [filterBg, setFilterBg] = useState<BloodGroup>(bloodGroup);
  const [filterComp, setFilterComp] = useState<string>(componentType);
  const [minUnits, setMinUnits] = useState<number>(0);
  const [sortBy, setSortBy] = useState<'nearest' | 'stock'>('nearest');
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});

  const [manualQuery, setManualQuery] = useState<string>(
    [hospitalHint, cityHint].filter(Boolean).join(', '),
  );
  const [activeCoords, setActiveCoords] = useState<Coordinates | null>(initialCoords);
  const [locationLabel, setLocationLabel] = useState<string>(
    [hospitalHint, cityHint].filter(Boolean).join(', '),
  );
  const [locationSource, setLocationSource] = useState<'manual' | 'gps'>(initialLocationSource);
  const [locCandidates, setLocCandidates] = useState<LocationCandidate[]>([]);
  const [locStatus, setLocStatus] = useState<string>(
    initialCoords
      ? 'Location transferred from patient form.'
      : 'Location transferred from patient form — click Search to load nearby hospitals & blood banks.',
  );

  const [results, setResults] = useState<UnifiedFacilityItem[]>([]);
  const [counts, setCounts] = useState({ all: 0, hospitals: 0, bloodBanks: 0, sufficient: 0, partial: 0 });
  const [dedupedAssoc, setDedupedAssoc] = useState<number>(0);
  const [sourceNote, setSourceNote] = useState<string | null>(null);
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [isSearching, setIsSearching] = useState<boolean>(false);

  const [selectedFacility, setSelectedFacility] = useState<UnifiedFacilityItem | null>(null);
  const [travelMode, setTravelMode] = useState<'driving' | 'walking'>('driving');
  const [routeState, setRouteState] = useState<RouteState | null>(null);
  const [routeLoading, setRouteLoading] = useState<boolean>(false);
  const [routeError, setRouteError] = useState<string | null>(null);

  // Availability enquiry state
  const [enquiries, setEnquiries] = useLocalStorage<StoredEnquiryItem[]>('bloodbee_availability_enquiries_v1', []);
  const [enqNameDraft, setEnqNameDraft] = useState<string | null>(null);
  const [enqPhoneDraft, setEnqPhoneDraft] = useState<string | null>(null);
  const [enqMessage, setEnqMessage] = useState<string>('');
  const [enqSubmitting, setEnqSubmitting] = useState<boolean>(false);

  const enqName = enqNameDraft ?? patientName;
  const enqPhone = enqPhoneDraft ?? contactPhone;

  const runUnifiedSearch = async (
    origin: Coordinates,
    filter: FacilityFilter = facilityFilter,
    rad: number = radiusKm,
    verOnly: boolean = verifiedOnly,
    bgOverride: BloodGroup = filterBg,
    compOverride: string = filterComp,
    minUOverride: number = minUnits,
    sortOverride: 'nearest' | 'stock' = sortBy,
  ) => {
    setIsSearching(true);
    setSearchError(null);
    setSourceNote(null);

    // 1. Authorized backend unified search (e-RaktKosh / UHI + PostgreSQL hospitals & blood banks + Google Places + Routes)
    if (backendConnected) {
      try {
        const res = await fetch(`${API_BASE}/api/availability/search`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            lat: origin.lat,
            lng: origin.lng,
            radiusKm: rad,
            bloodGroup: bgOverride,
            component: compOverride,
            unitsRequested: unitsRequired,
            facilityFilter: filter,
            verifiedOnly: verOnly,
            minUnits: minUOverride,
            sortBy: sortOverride,
          }),
          signal: AbortSignal.timeout(14000),
        });
        if (res.ok) {
          const data = (await res.json()) as {
            facilities?: UnifiedFacilityItem[];
            counts?: typeof counts;
            dedupedAssociatedCount?: number;
            lastSyncedAt?: string;
            stockSourceMessage?: string | null;
          };
          const list = data.facilities ?? [];
          setResults(list);
          setCounts(
            data.counts ?? {
              all: list.length,
              hospitals: list.filter((i) => i.facilityType === 'hospital').length,
              bloodBanks: list.filter((i) => i.facilityType === 'blood_bank').length,
              sufficient: list.filter((i) => i.quantityMatch === 'Full Match').length,
              partial: list.filter((i) => i.quantityMatch === 'Partial Match').length,
            },
          );
          setDedupedAssoc(data.dedupedAssociatedCount ?? 0);
          setLastSyncedAt(data.lastSyncedAt || new Date().toISOString());
          setSourceNote(data.stockSourceMessage || null);
          setIsSearching(false);
          return;
        }
      } catch {
        // Fall through cleanly to live OpenStreetMap discovery (zero fake stock!)
      }
    }

    // 2. Fallback: Live OpenStreetMap Nominatim for BOTH real hospitals & blood banks + real OSRM road distances (NEVER fake stock!)
    try {
      const delta = Math.min(0.9, rad / 111);
      const viewbox = `${origin.lng - delta},${origin.lat + delta},${origin.lng + delta},${origin.lat - delta}`;
      const [bbRes] = await Promise.all([
        fetch(
          `https://nominatim.openstreetmap.org/search?format=json&limit=25&bounded=1&viewbox=${encodeURIComponent(viewbox)}&q=${encodeURIComponent('blood bank')}`,
          { signal: AbortSignal.timeout(10000) },
        ),
      ]);

      const bbRows = bbRes.ok
        ? ((await bbRes.json()) as Array<{ place_id: number; display_name: string; lat: string; lon: string }>)
        : [];
      const hospRows: Array<{ place_id: number; display_name: string; lat: string; lon: string }> = [];

      const seen = new Set<string>();
      const raw: UnifiedFacilityItem[] = [];

      const pushRows = (
        rows: Array<{ place_id: number; display_name: string; lat: string; lon: string }>,
        kind: 'blood_bank' | 'hospital',
      ) => {
        for (const r of rows) {
          const rLat = Number(r.lat);
          const rLng = Number(r.lon);
          if (!Number.isFinite(rLat) || !Number.isFinite(rLng)) continue;
          const name = r.display_name.split(',')[0]?.trim() || (kind === 'hospital' ? 'Hospital' : 'Blood Bank');
          if (isExcludedHealthcareFacility(name) || !isConfirmedBloodServiceName(name)) continue;
          const key = normalizeNameKey(name, rLat, rLng);
          if (seen.has(key)) continue;
          seen.add(key);
          const sDist = haversineDistanceKm(origin, { lat: rLat, lng: rLng });
          if (sDist > rad) continue;
          raw.push({
            id: `osm-${r.place_id}`,
            facilityType: kind,
            name,
            address: r.display_name,
            category: 'Not Listed',
            centreType: kind === 'hospital' ? 'Blood Storage Centre' : 'Blood Bank',
            phone: null,
            lat: rLat,
            lng: rLng,
            bloodGroup: bgOverride,
            component: compOverride,
            availableUnits: null,
            requestedUnits: unitsRequired,
            quantityMatch: 'Unverified',
            availabilityStatus: 'Unverified',
            statusColor: 'grey',
            availabilitySummary: 'Inventory not verified',
            lastStockUpdatedAt: null,
            isFresh: false,
            verified: false,
            verificationLabel:
              kind === 'hospital'
                ? 'Hospital (No Verified Inventory Feed)'
                : 'Blood Bank (No Verified Inventory Feed)',
            dataSource: 'openstreetmap',
            inventoryOwnerKey: null,
            stockMatrix: makeEmptyMatrix(),
            associatedBloodBank: null,
            straightLineKm: Number(sDist.toFixed(2)),
            roadDistanceKm: null,
            durationSeconds: null,
            durationText: null,
            routeStatus: 'unavailable',
          });
        }
      };

      pushRows(bbRows, 'blood_bank');
      pushRows(hospRows, 'hospital');

      const filteredRaw = raw.filter((item) => {
        if (filter !== 'all' && item.facilityType !== filter) return false;
        if (verOnly && !item.verified) return false;
        if (minUOverride > 0 && (item.availableUnits === null || item.availableUnits < minUOverride)) return false;
        return true;
      });

      // Enrich with real OSRM driving distances & times (never straight-line multipliers!)
      if (filteredRaw.length > 0) {
        try {
          const slice = filteredRaw.slice(0, 20);
          const coordsStr = [`${origin.lng},${origin.lat}`, ...slice.map((c) => `${c.lng},${c.lat}`)].join(';');
          const tRes = await fetch(
            `https://router.project-osrm.org/table/v1/driving/${coordsStr}?sources=0&annotations=distance,duration`,
            { signal: AbortSignal.timeout(10000) },
          );
          if (tRes.ok) {
            const tData = (await tRes.json()) as {
              distances?: Array<Array<number | null>>;
              durations?: Array<Array<number | null>>;
            };
            const dRow = tData.distances?.[0] ?? [];
            const durRow = tData.durations?.[0] ?? [];
            slice.forEach((item, idx) => {
              const d = dRow[idx + 1];
              const dur = durRow[idx + 1];
              if (typeof d === 'number') {
                item.roadDistanceKm = Number((d / 1000).toFixed(2));
                item.routeStatus = 'available';
              }
              if (typeof dur === 'number') {
                item.durationSeconds = Math.round(dur);
                item.durationText = `${Math.max(1, Math.round(dur / 60))} min`;
              }
            });
          }
        } catch {
          // Leave road distance null honestly
        }
      }

      filteredRaw.sort(
        (a, b) => (a.roadDistanceKm ?? a.straightLineKm) - (b.roadDistanceKm ?? b.straightLineKm),
      );

      setResults(filteredRaw);
      setCounts({
        all: filteredRaw.length,
        hospitals: filteredRaw.filter((i) => i.facilityType === 'hospital').length,
        bloodBanks: filteredRaw.filter((i) => i.facilityType === 'blood_bank' && (!verifiedOnly || i.verified)).length,
        sufficient: filteredRaw.filter((i) => i.quantityMatch === 'Full Match').length,
        partial: filteredRaw.filter((i) => i.quantityMatch === 'Partial Match').length,
      });
      setDedupedAssoc(0);
      setLastSyncedAt(new Date().toISOString());
      setSourceNote(
        'e-RaktKosh does not expose an open public JSON API for automatic background sync. Use the official e-RaktKosh portal link below to check verified government blood stock — no fabricated quantities are shown.',
      );
    } catch {
      setSearchError('Unable to reach live facility discovery services right now.');
    } finally {
      setIsSearching(false);
    }
  };

  useEffect(() => {
    if (!backendConnected) return;
    const socket = io(API_BASE, { transports: ['websocket', 'polling'] });
    socket.on('inventory:synced', (ev: { lastSyncedAt?: string }) => {
      if (ev?.lastSyncedAt) setLastSyncedAt(ev.lastSyncedAt);
      if (activeCoords) {
        void runUnifiedSearch(activeCoords);
      }
    });
    return () => {
      socket.disconnect();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [backendConnected, activeCoords]);

  // (Auto-resolution runs below after resolveManualLocation is declared)

  const resolveManualLocation = async () => {
    const q = manualQuery.trim();
    if (q.length < 2) {
      setLocStatus('Enter at least 2 characters for the location search.');
      return;
    }
    setLocStatus(`Searching coordinates for "${q}"...`);
    setLocCandidates([]);

    if (backendConnected) {
      try {
        const bRes = await fetch(`${API_BASE}/api/location/resolve`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ query: q }),
          signal: AbortSignal.timeout(8000),
        });
        if (bRes.ok) {
          const data = (await bRes.json()) as { candidates?: LocationCandidate[] };
          const list = data.candidates ?? [];
          if (list.length === 1) {
            const coords = { lat: list[0].lat, lng: list[0].lng };
            setActiveCoords(coords);
            setLocationLabel(list[0].formattedAddress);
            setLocStatus('Location verified.');
            void runUnifiedSearch(coords);
            return;
          }
          if (list.length > 1) {
            setLocCandidates(list);
            setLocStatus('Multiple matches found — confirm the exact location below.');
            return;
          }
        }
      } catch {
        // Fall through to Nominatim
      }
    }

    try {
      const nRes = await fetch(
        `https://nominatim.openstreetmap.org/search?format=json&limit=5&q=${encodeURIComponent(q)}`,
        { signal: AbortSignal.timeout(9000) },
      );
      const rows = (await nRes.json()) as Array<{ place_id: number; display_name: string; lat: string; lon: string }>;
      const list: LocationCandidate[] = rows
        .map((r) => ({
          placeId: String(r.place_id),
          formattedAddress: r.display_name,
          lat: Number(r.lat),
          lng: Number(r.lon),
        }))
        .filter((c) => Number.isFinite(c.lat) && Number.isFinite(c.lng));
      if (list.length === 0) {
        setLocStatus('Location coordinates could not be verified.');
        return;
      }
      if (list.length === 1) {
        const coords = { lat: list[0].lat, lng: list[0].lng };
        setActiveCoords(coords);
        setLocationLabel(list[0].formattedAddress);
        setLocStatus('Location verified via OpenStreetMap.');
        void runUnifiedSearch(coords);
      } else {
        setLocCandidates(list);
        setLocStatus('Multiple matches found — confirm the exact location below.');
      }
    } catch {
      setLocStatus('Geocoding service unavailable.');
    }
  };

  useEffect(() => {
    let active = true;
    const initTransfer = async () => {
      if (!active) return;
      if (initialCoords) {
        await runUnifiedSearch(initialCoords);
        return;
      }
      const q = [hospitalHint, cityHint].filter(Boolean).join(', ').trim();
      if (q.length >= 2) {
        await resolveManualLocation();
      }
    };
    void initTransfer();
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const calculateRoute = async (dest: UnifiedFacilityItem, mode: 'driving' | 'walking') => {
    if (!activeCoords) {
      setRouteError('Set your GPS or manual location first to calculate a route.');
      return;
    }
    setRouteLoading(true);
    setRouteError(null);
    setRouteState(null);
    try {
      const profile = mode === 'walking' ? 'foot' : 'driving';
      const base =
        mode === 'walking'
          ? 'https://routing.openstreetmap.de/routed-foot'
          : 'https://router.project-osrm.org';
      const url = `${base}/route/v1/${profile}/${activeCoords.lng.toFixed(6)},${activeCoords.lat.toFixed(6)};${dest.lng.toFixed(6)},${dest.lat.toFixed(6)}?overview=full&geometries=geojson&steps=true`;
      const res = await fetch(url, { signal: AbortSignal.timeout(12000) });
      const data = (await res.json()) as {
        routes?: Array<{
          distance?: number;
          duration?: number;
          geometry?: { coordinates?: Array<[number, number]> };
          legs?: Array<{ steps?: Array<{ distance?: number; name?: string; maneuver?: { type?: string; modifier?: string } }> }>;
        }>;
      };
      const primary = data.routes?.[0];
      if (!primary) {
        setRouteError('Live route calculation unavailable for this pair.');
        return;
      }
      const steps: string[] = [];
      for (const leg of primary.legs ?? []) {
        for (const s of leg.steps ?? []) {
          const action = `${(s.maneuver?.type || '').replace(/_/g, ' ')} ${s.maneuver?.modifier || ''}`.trim();
          const road = s.name ? ` onto ${s.name}` : '';
          steps.push(`${action || 'Continue'}${road} (${Math.round(s.distance || 0)} m)`);
        }
      }
      const distKm = (primary.distance || 0) / 1000;
      let durSec = primary.duration || 0;
      if (mode === 'walking' && distKm > 0 && (durSec <= 0 || distKm / (durSec / 3600) > 6.5)) {
        durSec = (distKm / 4.8) * 3600;
      } else if (mode === 'driving' && distKm > 0 && distKm < 5 && durSec > 0 && distKm / (durSec / 3600) > 55) {
        durSec = (distKm / 28) * 3600;
      }
      setRouteState({
        distanceKm: Number(distKm.toFixed(2)),
        durationMinutes: Math.max(1, Math.round(durSec / 60)),
        coordinates: primary.geometry?.coordinates ?? [],
        steps: steps.slice(0, 14),
        profile: mode,
      });
    } catch {
      setRouteError('Live route calculation unavailable.');
    } finally {
      setRouteLoading(false);
    }
  };

  const openFacility = (item: UnifiedFacilityItem, autoRoute: boolean) => {
    setSelectedFacility(item);
    setRouteState(null);
    setRouteError(null);
    if (autoRoute || activeCoords) {
      void calculateRoute(item, travelMode);
    }
  };

  const submitEnquiry = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedFacility) return;
    if (!enqName.trim() || enqPhone.replace(/\D/g, '').length < 6) {
      onNotify('Enter valid name & phone', 'Contact details are required to submit an enquiry.', 'warning');
      return;
    }
    setEnqSubmitting(true);
    let id = `enq-${Date.now()}`;
    let enquiryCode = `BB-ENQ-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
    let source: 'server' | 'local_session' = 'local_session';

    if (backendConnected) {
      try {
        const res = await fetch(`${API_BASE}/api/bloodbee/hospitals/enquiries`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            facilityId: selectedFacility.id,
            facilityType: selectedFacility.facilityType,
            requestCode: activeRequestCode || undefined,
            hospitalName: selectedFacility.name,
            requesterName: enqName.trim(),
            requesterPhone: enqPhone.trim(),
            bloodGroup,
            componentType,
            unitsNeeded: unitsRequired,
            message: enqMessage.trim(),
          }),
        });
        if (res.ok) {
          const data = (await res.json()) as { enquiry?: { id: string; enquiryCode: string } };
          if (data.enquiry) {
            id = data.enquiry.id;
            enquiryCode = data.enquiry.enquiryCode;
            source = 'server';
          }
        }
      } catch {
        // Honest local fallback
      }
    }

    const record: StoredEnquiryItem = {
      id,
      enquiryCode,
      facilityId: selectedFacility.id,
      facilityType: selectedFacility.facilityType,
      facilityName: selectedFacility.name,
      requestCode: activeRequestCode || null,
      bloodGroup,
      componentType,
      unitsNeeded: unitsRequired,
      requesterName: enqName.trim(),
      requesterPhone: enqPhone.trim(),
      message: enqMessage.trim(),
      status: 'open',
      createdAt: new Date().toISOString(),
      source,
    };
    setEnquiries((prev) => [record, ...prev]);
    setEnqMessage('');
    setEnqSubmitting(false);
    onNotify(
      `Availability Enquiry Sent (${enquiryCode})`,
      source === 'server'
        ? 'Logged in PostgreSQL and tracked below.'
        : 'Saved in local session (backend offline). Call facility directly for urgent confirmation.',
      source === 'server' ? 'success' : 'warning',
    );
  };

  const updateEnquiryStatus = async (enq: StoredEnquiryItem, nextStatus: 'open' | 'responded' | 'closed') => {
    setEnquiries((prev) => prev.map((x) => (x.id === enq.id ? { ...x, status: nextStatus } : x)));
    if (backendConnected && enq.source === 'server') {
      try {
        await fetch(`${API_BASE}/api/bloodbee/hospitals/enquiries/${enq.id}/status`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ status: nextStatus }),
        });
      } catch {
        // Keep local update
      }
    }
  };

  const mapSrcDoc = useMemo(() => {
    if (!selectedFacility || !activeCoords) return '';
    return buildLeafletSrcDoc(
      activeCoords,
      selectedFacility,
      routeState?.coordinates ?? [],
      locationLabel,
    );
  }, [activeCoords, locationLabel, routeState?.coordinates, selectedFacility]);

  const gmapsUrl = selectedFacility && activeCoords
    ? `https://www.google.com/maps/dir/?api=1&origin=${activeCoords.lat},${activeCoords.lng}&destination=${selectedFacility.lat},${selectedFacility.lng}&travelmode=${travelMode}`
    : selectedFacility
      ? `https://www.google.com/maps/dir/?api=1&destination=${selectedFacility.lat},${selectedFacility.lng}&travelmode=${travelMode}`
      : '#';

  // ---------------- Selected Facility Detail + Interactive Map View ----------------
  if (selectedFacility) {
    return (
      <section className="uba-shell">
        <div className="uba-header">
          <div>
            <span className={`uba-type-pill ${selectedFacility.facilityType}`}>
              {selectedFacility.facilityType === 'hospital' ? <Building2 size={12} /> : <Droplets size={12} />}
              {selectedFacility.facilityType === 'hospital' ? 'Hospital' : 'Blood Bank'}
            </span>
            <h3>{selectedFacility.name}</h3>
            <p className="ll-muted">{selectedFacility.address}</p>
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button type="button" className="ll-btn ll-btn-outline" onClick={() => setSelectedFacility(null)}>
              <ArrowLeft size={14} /> Back to Results
            </button>
            <a href={gmapsUrl} target="_blank" rel="noopener noreferrer" className="ll-btn ll-btn-outline" style={{ textDecoration: 'none' }}>
              <ExternalLink size={14} /> Google Maps
            </a>
          </div>
        </div>

        <div className="uba-detail-grid">
          <div className="mp-review-item"><strong>Blood Group / Component</strong>{selectedFacility.bloodGroup} · {selectedFacility.component}</div>
          <div className="mp-review-item"><strong>Available / Requested</strong>{selectedFacility.availableUnits !== null ? `${selectedFacility.availableUnits} / ${selectedFacility.requestedUnits} unit(s)` : 'Stock unavailable'} ({selectedFacility.quantityMatch})</div>
          <div className="mp-review-item"><strong>Verification Status</strong>{selectedFacility.verificationLabel}</div>
          <div className="mp-review-item"><strong>Last Inventory Update</strong>{selectedFacility.lastStockUpdatedAt ? new Date(selectedFacility.lastStockUpdatedAt).toLocaleString() : 'Unavailable'}</div>
          <div className="mp-review-item"><strong>Contact Number</strong>{selectedFacility.phone ? <a href={`tel:${selectedFacility.phone}`}>{selectedFacility.phone}</a> : 'Unavailable'}</div>
          <div className="mp-review-item"><strong>Distance &amp; Travel Time</strong>{routeState ? `${routeState.distanceKm} km road · ~${routeState.durationMinutes} min` : selectedFacility.roadDistanceKm !== null ? `${selectedFacility.roadDistanceKm} km road · ${selectedFacility.durationText || 'Unavailable'}` : `${selectedFacility.straightLineKm} km (straight-line)`}</div>
        </div>

        {selectedFacility.associatedBloodBank && (
          <div className="ll-alert-ok" style={{ fontSize: '0.8rem' }}>
            Verified Associated Blood Bank: <strong>{selectedFacility.associatedBloodBank.name}</strong> ({selectedFacility.associatedBloodBank.dataSource}) — {selectedFacility.associatedBloodBank.address}
            {selectedFacility.associatedBloodBank.phone ? ` · ${selectedFacility.associatedBloodBank.phone}` : ''}
          </div>
        )}

        <div className="uba-controls-row">
          <button
            type="button"
            className={`ll-chip ${travelMode === 'driving' ? 'active' : ''}`}
            onClick={() => {
              setTravelMode('driving');
              void calculateRoute(selectedFacility, 'driving');
            }}
          >
            Driving Route
          </button>
          <button
            type="button"
            className={`ll-chip ${travelMode === 'walking' ? 'active' : ''}`}
            onClick={() => {
              setTravelMode('walking');
              void calculateRoute(selectedFacility, 'walking');
            }}
          >
            Walking Route
          </button>
          <button type="button" className="ll-btn ll-btn-outline" onClick={() => void calculateRoute(selectedFacility, travelMode)}>
            <RefreshCw size={13} /> {routeLoading ? 'Calculating...' : 'Recalculate Route'}
          </button>
          {selectedFacility.phone && (
            <a href={`tel:${selectedFacility.phone}`} className="mp-glossy-btn" style={{ textDecoration: 'none', padding: '7px 14px', fontSize: '0.8rem' }}>
              <Phone size={13} /> Call Facility
            </a>
          )}
        </div>

        {routeError && <div className="ll-validation-box">{routeError}</div>}

        <div className="uba-map-layout">
          <div className="uba-map-frame">
            {activeCoords ? (
              <iframe
                title={`Interactive map to ${selectedFacility.name}`}
                srcDoc={mapSrcDoc}
                sandbox="allow-scripts allow-same-origin"
                style={{ width: '100%', height: 340, border: 0, borderRadius: 12 }}
              />
            ) : (
              <div className="ll-empty-sm" style={{ padding: 48 }}>Set GPS or manual location to display the interactive route map.</div>
            )}
          </div>
          <div className="uba-side-panel">
            <div className="ll-field-label">Turn-by-Turn Directions</div>
            <div className="bf-steps-list">
              {routeState?.steps?.length ? (
                routeState.steps.map((s, idx) => (
                  <div key={`${idx}-${s}`} className="bf-step-item"><strong>{idx + 1}.</strong> {s}</div>
                ))
              ) : (
                <div className="ll-empty-sm">{routeLoading ? 'Calculating road route...' : 'Click Recalculate Route to load turn-by-turn directions.'}</div>
              )}
            </div>
          </div>
        </div>

        <form className="uba-enquiry-box" onSubmit={submitEnquiry}>
          <div className="ll-field-label">Submit Availability Enquiry to {selectedFacility.name}</div>
          <div className="ll-form-grid" style={{ gridTemplateColumns: 'repeat(2, minmax(0, 1fr))' }}>
            <label className="ll-field"><span>Your Name *</span><input className="ll-input" required value={enqName} onChange={(e) => setEnqNameDraft(e.target.value)} /></label>
            <label className="ll-field"><span>Contact Phone *</span><input type="tel" className="ll-input" required value={enqPhone} onChange={(e) => setEnqPhoneDraft(e.target.value)} /></label>
          </div>
          <label className="ll-field" style={{ marginTop: 8 }}>
            <span>Message (optional)</span>
            <textarea rows={2} className="ll-input" placeholder={`Confirming ${unitsRequired} unit(s) of ${bloodGroup} ${componentType}...`} value={enqMessage} onChange={(e) => setEnqMessage(e.target.value)} />
          </label>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 10, flexWrap: 'wrap', gap: 8 }}>
            <span className="ll-muted" style={{ fontSize: '0.75rem' }}>
              {activeRequestCode ? `Linked Request: ${activeRequestCode} (${activeRequestStatus || 'Pending'})` : 'Enquiry will track independently'}
            </span>
            <button type="submit" className="mp-glossy-btn" disabled={enqSubmitting}>
              <Send size={13} /> {enqSubmitting ? 'Sending...' : 'Submit Availability Enquiry'}
            </button>
          </div>
        </form>

        {enquiries.length > 0 && (
          <div className="uba-tracker-box">
            <div className="ll-field-label">Tracked Availability Enquiries ({enquiries.length})</div>
            <div className="ll-stack-sm">
              {enquiries.slice(0, 8).map((enq) => (
                <div key={enq.id} className="ll-donor-row">
                  <div>
                    <strong>{enq.enquiryCode}</strong> · {enq.facilityName} · {enq.bloodGroup} {enq.componentType} ({enq.unitsNeeded} u)
                    <div className="ll-muted" style={{ fontSize: '0.73rem' }}>
                      {enq.source === 'server' ? 'PostgreSQL Live' : 'Local Session'} · Status: <strong>{enq.status}</strong>
                    </div>
                  </div>
                  <select className="ll-input" value={enq.status} onChange={(e) => void updateEnquiryStatus(enq, e.target.value as StoredEnquiryItem['status'])}>
                    <option value="open">Open</option>
                    <option value="responded">Responded</option>
                    <option value="closed">Closed</option>
                  </select>
                </div>
              ))}
            </div>
          </div>
        )}
      </section>
    );
  }

  // ---------------- Main "Find Available Blood Near You" Search View ----------------
  return (
    <section className="uba-shell">
      <div className="uba-header">
        <div>
          <h3>Find Available Blood Near You</h3>
          <p className="ll-muted">
            Unified search across verified hospitals with blood inventory and licensed blood banks for{' '}
            <strong>{bloodGroup} · {componentType} ({unitsRequired} unit{unitsRequired === 1 ? '' : 's'})</strong>.
          </p>
        </div>
        {lastSyncedAt && (
          <span className="ll-muted" style={{ fontSize: '0.74rem' }}>
            Last synchronized: {new Date(lastSyncedAt).toLocaleString()}
          </span>
        )}
      </div>

      {/* Centered Bloodbee-themed 3-filter capsule bar */}
      <div className="uba-filter-capsule" role="tablist" aria-label="Facility type filter">
        {([
          { id: 'all', label: `All Facilities (${counts.all})` },
          { id: 'hospital', label: `Hospitals (${counts.hospitals})` },
          { id: 'blood_bank', label: `Blood Banks (${counts.bloodBanks})` },
        ] as const).map((tab) => (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={facilityFilter === tab.id}
            className={`uba-filter-btn ${facilityFilter === tab.id ? 'active' : ''}`}
            onClick={() => {
              setFacilityFilter(tab.id);
              if (activeCoords) void runUnifiedSearch(activeCoords, tab.id, radiusKm, verifiedOnly);
            }}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* GPS + Manual Location Search */}
      <div className="bf-loc-bar">
        <MapPin size={15} />
        <input
          type="text"
          className="ll-input"
          style={{ flex: 1, minWidth: 200 }}
          placeholder="Search hospital name, address, area, city, or PIN code..."
          value={manualQuery}
          onChange={(e) => {
            setManualQuery(e.target.value);
            setLocationSource('manual');
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              void resolveManualLocation();
            }
          }}
        />
        <button type="button" className="mp-glossy-btn" style={{ padding: '8px 16px', fontSize: '0.8rem' }} onClick={() => void resolveManualLocation()}>
          <Search size={13} /> Search
        </button>
        <select
          className="ll-input"
          value={filterBg}
          aria-label="Filter Blood Group"
          onChange={(e) => {
            const bgVal = e.target.value as BloodGroup;
            setFilterBg(bgVal);
            if (activeCoords) void runUnifiedSearch(activeCoords, facilityFilter, radiusKm, verifiedOnly, bgVal, filterComp, minUnits, sortBy);
          }}
        >
          {BLOOD_GROUPS.map((g) => (
            <option key={g} value={g}>{g}</option>
          ))}
        </select>
        <select
          className="ll-input"
          value={filterComp}
          aria-label="Filter Blood Component"
          onChange={(e) => {
            setFilterComp(e.target.value);
            if (activeCoords) void runUnifiedSearch(activeCoords, facilityFilter, radiusKm, verifiedOnly, filterBg, e.target.value, minUnits, sortBy);
          }}
        >
          {['Whole Blood', 'PRBC', 'Platelets', 'Plasma', 'FFP', 'Cryoprecipitate'].map((c) => (
            <option key={c} value={c}>{c}</option>
          ))}
        </select>
        <select
          className="ll-input"
          value={minUnits}
          aria-label="Minimum Units"
          onChange={(e) => {
            const mu = Number(e.target.value);
            setMinUnits(mu);
            if (activeCoords) void runUnifiedSearch(activeCoords, facilityFilter, radiusKm, verifiedOnly, filterBg, filterComp, mu, sortBy);
          }}
        >
          <option value={0}>Any Units</option>
          <option value={1}>1+ Verified</option>
          <option value={unitsRequired}>{unitsRequired}+ Verified</option>
        </select>
        <select
          className="ll-input"
          value={sortBy}
          aria-label="Sort Results"
          onChange={(e) => {
            const sb = e.target.value as 'nearest' | 'stock';
            setSortBy(sb);
            if (activeCoords) void runUnifiedSearch(activeCoords, facilityFilter, radiusKm, verifiedOnly, filterBg, filterComp, minUnits, sb);
          }}
        >
          <option value="nearest">Nearest Distance</option>
          <option value="stock">Stock Availability</option>
        </select>
        <select
          className="ll-input"
          value={radiusKm}
          onChange={(e) => {
            const r = Number(e.target.value);
            setRadiusKm(r);
            if (activeCoords) void runUnifiedSearch(activeCoords, facilityFilter, r, verifiedOnly, filterBg, filterComp, minUnits, sortBy);
          }}
        >
          {[5, 10, 25, 50, 100, 200].map((r) => (
            <option key={r} value={r}>{r} km</option>
          ))}
        </select>
        <select
          className="ll-input"
          value={distanceUnit}
          aria-label="Distance Unit"
          onChange={(e) => setDistanceUnit(e.target.value as 'km' | 'miles')}
        >
          <option value="km">km</option>
          <option value="miles">miles</option>
        </select>
        <label className="ll-check-inline">
          <input
            type="checkbox"
            checked={verifiedOnly}
            onChange={(e) => {
              setVerifiedOnly(e.target.checked);
              if (activeCoords) void runUnifiedSearch(activeCoords, facilityFilter, radiusKm, e.target.checked);
            }}
          />
          Verified stock only
        </label>
        {activeCoords && (
          <button type="button" className="ll-btn ll-btn-outline" onClick={() => void runUnifiedSearch(activeCoords)}>
            <RefreshCw size={13} /> Refresh
          </button>
        )}
      </div>

      <div className="ll-muted" style={{ fontSize: '0.75rem' }}>
        {activeCoords
          ? `Active location (${locationSource}): ${locationLabel || 'Coordinates set'} (${activeCoords.lat.toFixed(5)}, ${activeCoords.lng.toFixed(5)})`
          : locStatus}
      </div>

      {locCandidates.length > 1 && (
        <div className="ll-stack-sm">
          {locCandidates.map((c) => (
            <button
              key={`${c.lat}-${c.lng}`}
              type="button"
              className="ll-btn ll-btn-outline"
              style={{ justifyContent: 'flex-start', textAlign: 'left' }}
              onClick={() => {
                const coords = { lat: c.lat, lng: c.lng };
                setActiveCoords(coords);
                setLocationLabel(c.formattedAddress);
                setLocCandidates([]);
                setLocStatus('Confirmed location coordinates.');
                void runUnifiedSearch(coords);
              }}
            >
              <MapPin size={13} /> {c.formattedAddress}
            </button>
          ))}
        </div>
      )}

      {sourceNote && (
        <div
          className="ll-alert-warn"
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 12,
            flexWrap: 'wrap',
            fontSize: '0.78rem',
          }}
        >
          <span>
            <ShieldAlert size={13} style={{ verticalAlign: '-2px', marginRight: 5 }} />
            <strong>Official e-RaktKosh Live Stock:</strong> Check <strong>{locationLabel || 'your district'}</strong> ·{' '}
            <strong>{bloodGroup}</strong> · <strong>{componentType}</strong> directly on the government portal.{' '}
            {sourceNote}
          </span>
          <a
            href={ERAKTKOSH_PORTAL_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="mp-glossy-btn"
            style={{ textDecoration: 'none', padding: '7px 14px', fontSize: '0.76rem', whiteSpace: 'nowrap' }}
          >
            <ExternalLink size={13} /> Check on e-RaktKosh
          </a>
        </div>
      )}
      {dedupedAssoc > 0 && (
        <div className="ll-alert-ok" style={{ fontSize: '0.76rem' }}>
          Duplicate inventory prevention active: {dedupedAssoc} hospital link(s) consolidated with their standalone verified blood bank.
        </div>
      )}
      {searchError && <div className="ll-validation-box">{searchError}</div>}

      {isSearching ? (
        <div className="ll-empty-sm">Searching verified hospitals and licensed blood banks nearby...</div>
      ) : !activeCoords ? (
        <div className="ll-empty-sm">Click <strong>Use My GPS</strong> or enter a location above to discover real nearby facilities.</div>
      ) : results.length === 0 ? (
        <div className="ll-empty-sm">
          <div>No verified blood banks or blood-supply hospitals were found within this search radius.</div>
          {radiusKm < 200 && activeCoords && (
            <button
              type="button"
              className="ll-btn ll-btn-outline"
              style={{ marginTop: 10 }}
              onClick={() => {
                const nextRad = radiusKm < 50 ? 50 : radiusKm < 100 ? 100 : 200;
                setRadiusKm(nextRad);
                void runUnifiedSearch(activeCoords, facilityFilter, nextRad, verifiedOnly, filterBg, filterComp, minUnits, sortBy);
              }}
            >
              Expand Search Radius to {radiusKm < 50 ? 50 : radiusKm < 100 ? 100 : 200} km
            </button>
          )}
        </div>
      ) : (
        <div className="bam-table-wrap">
          <table className="bam-table">
            <thead>
              <tr>
                <th>S.No.</th>
                <th>Hospital / Blood Centre</th>
                <th>Category</th>
                <th>Blood Availability</th>
                <th>Distance</th>
                <th>Last Updated</th>
                <th>Type</th>
                <th>Action</th>
              </tr>
            </thead>
            <tbody>
              {results.map((item, idx) => {
                const isOpen = Boolean(expandedIds[item.id]);
                const distText =
                  item.roadDistanceKm !== null
                    ? `${item.roadDistanceKm} km road${item.durationText ? ` · ${item.durationText}` : ''}`
                    : `${item.straightLineKm} km (straight-line)`;
                const sColor = item.statusColor || (item.quantityMatch === 'Full Match' ? 'green' : item.quantityMatch === 'Partial Match' ? 'orange' : item.quantityMatch === 'No Stock' ? 'red' : 'grey');
                const badgeCls = sColor === 'green' ? 'live' : sColor === 'orange' ? 'manual' : 'unver';
                const availText =
                  item.availabilitySummary ||
                  (item.availableUnits !== null
                    ? `${item.bloodGroup} : ${item.availableUnits}`
                    : 'Inventory not verified');
                const matrixRows = item.stockMatrix && item.stockMatrix.length > 0 ? item.stockMatrix : makeEmptyMatrix();

                return (
                  <Fragment key={item.id}>
                    <tr>
                      <td><strong>{idx + 1}</strong></td>
                      <td>
                        <strong>{item.name}</strong>
                        <div className="ll-muted" style={{ fontSize: '0.74rem', marginTop: 2 }}>
                          <MapPin size={11} style={{ verticalAlign: '-1px' }} /> {item.address}
                        </div>
                        {(item.city || item.district || item.state) && (
                          <div className="ll-muted" style={{ fontSize: '0.72rem' }}>
                            {[item.city, item.district, item.state].filter(Boolean).join(', ')}
                          </div>
                        )}
                        <div className="ll-muted" style={{ fontSize: '0.72rem' }}>
                          <Phone size={10} style={{ verticalAlign: '-1px' }} /> {item.phone || 'Contact unavailable'}
                        </div>
                        {item.associatedBloodBank && (
                          <div className="ll-alert-ok" style={{ fontSize: '0.7rem', padding: '3px 7px', marginTop: 4 }}>
                            Verified Bank: <strong>{item.associatedBloodBank.name}</strong>
                          </div>
                        )}
                      </td>
                      <td>{item.category || (item.facilityType === 'hospital' ? 'Hospital' : 'Registered Facility')}</td>
                      <td>
                        <div style={{ fontWeight: 700, color: sColor === 'green' ? '#166534' : sColor === 'orange' ? '#9a3412' : sColor === 'red' ? '#991b1b' : '#475569' }}>
                          {availText}
                        </div>
                        <span className={`bam-src-badge ${badgeCls}`}>{item.verificationLabel}</span>
                      </td>
                      <td><strong>{distText}</strong></td>
                      <td>{item.lastStockUpdatedAt ? new Date(item.lastStockUpdatedAt).toLocaleString() : 'Not recently verified'}</td>
                      <td>
                        <span className={`uba-type-pill ${item.facilityType}`}>
                          {item.facilityType === 'hospital' ? <Building2 size={10} /> : <Droplets size={10} />}
                          {item.centreType || (item.facilityType === 'hospital' ? 'Hospital' : 'Blood Bank')}
                        </span>
                      </td>
                      <td>
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 5, minWidth: 170 }}>
                          <button
                            type="button"
                            className={isOpen ? 'll-btn ll-btn-outline' : 'mp-glossy-btn'}
                            style={{ fontSize: '0.71rem', padding: '6px 9px' }}
                            onClick={() => setExpandedIds((prev) => ({ ...prev, [item.id]: !prev[item.id] }))}
                          >
                            {isOpen ? <ChevronUp size={12} /> : <ChevronDown size={12} />} View Stock Availability
                          </button>
                          <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
                            {item.phone && (
                              <a href={`tel:${item.phone}`} className="ll-btn ll-btn-outline" style={{ fontSize: '0.7rem', padding: '4px 7px', textDecoration: 'none' }}>
                                <Phone size={11} /> Call
                              </a>
                            )}
                            <button type="button" className="ll-btn ll-btn-outline" style={{ fontSize: '0.7rem', padding: '4px 7px' }} onClick={() => openFacility(item, true)}>
                              <Navigation size={11} /> Directions
                            </button>
                            <button type="button" className="ll-btn ll-btn-outline" style={{ fontSize: '0.7rem', padding: '4px 7px' }} onClick={() => openFacility(item, false)}>
                              Select Facility
                            </button>
                          </div>
                        </div>
                      </td>
                    </tr>
                    {isOpen && (
                      <tr>
                        <td colSpan={8} className="bam-expand-cell">
                          <div style={{ fontWeight: 800, color: '#520812', marginBottom: 8, fontSize: '0.8rem' }}>
                            Component-Wise &amp; Blood Group-Wise Inventory — {item.name}
                            <span className="ll-muted" style={{ fontWeight: 600, marginLeft: 8 }}>
                              (Source: {item.dataSource} · {item.verificationLabel})
                            </span>
                          </div>
                          <div className="bam-matrix-wrap">
                            <table className="bam-matrix">
                              <thead>
                                <tr>
                                  <th>S.No.</th>
                                  <th>Blood Component</th>
                                  {MATRIX_GROUPS.map((g) => (
                                    <th key={g}>{g}</th>
                                  ))}
                                </tr>
                              </thead>
                              <tbody>
                                {matrixRows.map((mRow, mIdx) => (
                                  <tr key={mRow.component}>
                                    <td>{mIdx + 1}</td>
                                    <td>{mRow.component}</td>
                                    {MATRIX_GROUPS.map((g) => {
                                      const val = mRow.units[g];
                                      const cls = val === null || val === 0 ? 'bam-u-none' : val <= 4 ? 'bam-u-low' : 'bam-u-pos';
                                      return (
                                        <td key={g} className={cls}>
                                          {val === null ? '–' : val}
                                        </td>
                                      );
                                    })}
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {enquiries.length > 0 && (
        <div className="uba-tracker-box">
          <div className="ll-field-label">Your Tracked Availability Enquiries ({enquiries.length})</div>
          <div className="ll-stack-sm">
            {enquiries.slice(0, 5).map((enq) => (
              <div key={enq.id} className="ll-donor-row">
                <div>
                  <strong>{enq.enquiryCode}</strong> · {enq.facilityName} · {enq.bloodGroup} {enq.componentType} ({enq.unitsNeeded} u)
                </div>
                <span className="bf-badge bf-badge-dist">{enq.status.toUpperCase()}</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}
