import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  BadgeCheck,
  Building2,
  Clock,
  Crosshair,
  ExternalLink,
  List,
  Mail,
  Map as MapIcon,
  MapPin,
  Navigation,
  Phone,
  RefreshCw,
  Search,
  ShieldCheck,
} from 'lucide-react';
import { BLOOD_GROUPS, type Coordinates } from '../../types/bloodlink';
import type { AuthUser } from '../../types/platform';
import { INDIA_STATES, INDIA_STATE_DISTRICTS } from '../../data/indiaLocations';
import { haversineDistanceKm } from '../../services/geo';
import { BloodAvailabilityTable } from './BloodAvailabilityTable';
import '../../styles/availabilityDashboard.css';

const API_BASE = (import.meta.env.VITE_API_BASE_URL || 'http://localhost:4000').replace(/\/$/, '');
const ERAKTKOSH_PORTAL_URL =
  'https://eraktkosh.mohfw.gov.in/eraktkoshPortal/#/publicPages/bloodAvailabilitySearch';
const COMPONENTS = ['ALL', 'Whole Blood', 'PRBC', 'Platelets', 'Plasma', 'FFP', 'Cryoprecipitate'] as const;

type StatusColor = 'confirmed' | 'limited' | 'unavailable' | 'unknown';
type DataTier = 'verified_live' | 'manual_updated' | 'directory_only';

interface DashboardBankEntry {
  id: string;
  name: string;
  organizationName: string | null;
  facilityType: 'blood_bank' | 'hospital';
  address: string;
  state: string | null;
  district: string | null;
  city: string | null;
  phone: string | null;
  email: string | null;
  licenseNumber: string | null;
  operatingHours: string | null;
  isOpenVerified: boolean | null;
  lat: number;
  lng: number;
  distanceKm: number | null;
  dataTier: DataTier;
  dataSource: string;
  verified: boolean;
  statusColor: StatusColor;
  totalMatchingUnits: number | null;
  availableBloodGroups: Array<{
    bloodGroup: string;
    component: string;
    units: number;
    statusColor: StatusColor;
    lastUpdated: string | null;
  }>;
  lowStockGroups: string[];
  lastUpdatedAt: string | null;
}

interface ERaktKoshDashboardProps {
  backendConnected: boolean;
  currentUser: AuthUser;
  onNotify: (title: string, desc?: string, tone?: 'success' | 'info' | 'warning' | 'error') => void;
}

const STATUS_LABEL: Record<StatusColor, string> = {
  confirmed: 'Availability Confirmed',
  limited: 'Limited Stock',
  unavailable: 'Currently Unavailable',
  unknown: 'Data Not Verified',
};

const TIER_LABEL: Record<DataTier, string> = {
  verified_live: 'Verified Live Data',
  manual_updated: 'Manually Updated',
  directory_only: 'Directory Only',
};

function safeJsonScript(data: unknown): string {
  return JSON.stringify(data).replace(/</g, '\\u003c').replace(/>/g, '\\u003e');
}

function buildMultiMarkerMapDoc(
  origin: Coordinates | null,
  items: DashboardBankEntry[],
  routeCoords: Array<[number, number]>,
  selectedId: string | null,
): string {
  const payload = safeJsonScript({
    origin,
    selectedId,
    route: routeCoords.map(([lng, lat]) => [lat, lng]),
    markers: items.map((i) => ({
      id: i.id,
      lat: i.lat,
      lng: i.lng,
      name: i.name,
      address: i.address,
      type: i.facilityType,
      status: i.statusColor,
      units: i.totalMatchingUnits,
      phone: i.phone,
    })),
  });

  return `<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <link rel="stylesheet" href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css" crossorigin="" />
  <style>
    html, body, #map { height: 100%; width: 100%; margin: 0; font-family: system-ui, -apple-system, sans-serif; }
    .dot { width: 22px; height: 22px; border-radius: 999px; border: 2.5px solid #fff; color: #fff; font-weight: 800; font-size: 10px; display: flex; align-items: center; justify-content: center; box-shadow: 0 3px 10px rgba(0,0,0,0.32); }
    .dot.confirmed { background: #16a34a; }
    .dot.limited { background: #f59e0b; }
    .dot.unavailable { background: #dc2626; }
    .dot.unknown { background: #64748b; }
    .dot.hosp { background: #1d6fe2; }
    .dot.user { width: 16px; height: 16px; background: #1d4ed8; box-shadow: 0 0 0 5px rgba(29,78,216,0.22); }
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
    const bounds = L.latLngBounds([]);
    if (d.origin) {
      L.marker([d.origin.lat, d.origin.lng], {
        icon: L.divIcon({ className: '', html: '<div class="dot user"></div>', iconSize: [16,16], iconAnchor: [8,8] })
      }).addTo(map).bindPopup('<strong>Your Location</strong>');
      bounds.extend([d.origin.lat, d.origin.lng]);
    }
    d.markers.forEach((m) => {
      const cls = m.type === 'hospital' && m.status === 'unknown' ? 'dot hosp' : 'dot ' + m.status;
      const lbl = m.type === 'hospital' ? 'H' : 'B';
      const mk = L.marker([m.lat, m.lng], {
        icon: L.divIcon({ className: '', html: '<div class="' + cls + '">' + lbl + '</div>', iconSize: [22,22], iconAnchor: [11,11] })
      }).addTo(map);
      const uTxt = m.units !== null ? (m.units + ' units') : 'Stock unverified';
      mk.bindPopup(
        '<strong>' + String(m.name).replace(/</g,'&lt;') + '</strong><br>' +
        String(m.address).replace(/</g,'&lt;') + '<br><em>' + uTxt + '</em>' +
        (m.phone ? '<br>' + String(m.phone).replace(/</g,'&lt;') : '')
      );
      if (d.selectedId && m.id === d.selectedId) mk.openPopup();
      bounds.extend([m.lat, m.lng]);
    });
    if (Array.isArray(d.route) && d.route.length > 1) {
      L.polyline(d.route, { color: '#dc2626', weight: 5, opacity: 0.88 }).addTo(map);
      d.route.forEach((pt) => bounds.extend(pt));
    }
    if (bounds.isValid()) map.fitBounds(bounds.pad(0.18));
    else map.setView([20.5937, 78.9629], 5);
  </script>
</body>
</html>`;
}

export function ERaktKoshDashboard({
  backendConnected,
  currentUser,
  onNotify,
}: ERaktKoshDashboardProps) {
  const [moduleTab, setModuleTab] = useState<'matrix' | 'cards'>('matrix');
  const [patientName, setPatientName] = useState<string>('');
  const [selectedState, setSelectedState] = useState<string>('');
  const [selectedDistrict, setSelectedDistrict] = useState<string>('');
  const [cityQuery, setCityQuery] = useState<string>('');
  const [bloodGroup, setBloodGroup] = useState<string>('O+');
  const [component, setComponent] = useState<string>('PRBC');
  const [unitsRequired, setUnitsRequired] = useState<number>(2);
  const [radiusKm, setRadiusKm] = useState<number>(25);
  const [minUnitsFilter, setMinUnitsFilter] = useState<number>(0);
  const [sortBy, setSortBy] = useState<'nearest' | 'highest_stock'>('nearest');
  const [nameQuery, setNameQuery] = useState<string>('');
  const [viewMode, setViewMode] = useState<'list' | 'map'>('list');

  const [userCoords, setUserCoords] = useState<Coordinates | null>(null);
  const [locStatus, setLocStatus] = useState<string>('');
  const [loading, setLoading] = useState<boolean>(false);
  const [results, setResults] = useState<DashboardBankEntry[]>([]);
  const [hasSearched, setHasSearched] = useState<boolean>(false);
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);
  const [selectedEntry, setSelectedEntry] = useState<DashboardBankEntry | null>(null);
  const [routeCoords, setRouteCoords] = useState<Array<[number, number]>>([]);
  const [routeSummary, setRouteSummary] = useState<{ distKm: number; durMin: number } | null>(null);

  // Authorized blood bank manual inventory update state
  const [updBankId, setUpdBankId] = useState<string>('');
  const [updBg, setUpdBg] = useState<string>('O+');
  const [updComp, setUpdComp] = useState<string>('Whole Blood');
  const [updUnits, setUpdUnits] = useState<number>(0);

  const districts = useMemo(
    () => (selectedState ? INDIA_STATE_DISTRICTS[selectedState] ?? [] : []),
    [selectedState],
  );

  const summary = useMemo(
    () => ({
      total: results.length,
      confirmed: results.filter((r) => r.statusColor === 'confirmed').length,
      limited: results.filter((r) => r.statusColor === 'limited').length,
      unavailable: results.filter((r) => r.statusColor === 'unavailable').length,
      unknown: results.filter((r) => r.statusColor === 'unknown').length,
      lowStockAlerts: Array.from(new Set(results.flatMap((r) => r.lowStockGroups))),
    }),
    [results],
  );

  const runSearch = async (coordsOverride?: Coordinates | null) => {
    setLoading(true);
    setHasSearched(true);
    setSelectedEntry(null);
    setRouteCoords([]);
    setRouteSummary(null);

    const activeOrigin = coordsOverride !== undefined ? coordsOverride : userCoords;

    // 1. Primary: Backend API (authorized e-RaktKosh adapter + PostgreSQL + Google Places)
    if (backendConnected) {
      try {
        const res = await fetch(`${API_BASE}/api/availability-dashboard/search`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            patientName: patientName.trim() || undefined,
            state: selectedState || undefined,
            district: selectedDistrict || undefined,
            city: cityQuery.trim() || undefined,
            bloodGroup,
            component,
            unitsRequired,
            minUnits: minUnitsFilter,
            sortBy,
            query: nameQuery.trim() || undefined,
            lat: activeOrigin?.lat,
            lng: activeOrigin?.lng,
            radiusKm,
          }),
          signal: AbortSignal.timeout(12000),
        });
        if (res.ok) {
          const data = (await res.json()) as {
            bloodBanks?: DashboardBankEntry[];
            resolvedOrigin?: Coordinates | null;
            fetchedAt?: string;
          };
          setResults(data.bloodBanks ?? []);
          if (data.resolvedOrigin && !activeOrigin) {
            setUserCoords(data.resolvedOrigin);
          }
          setLastSyncedAt(data.fetchedAt || new Date().toISOString());
          setLoading(false);
          return;
        }
      } catch {
        // Fall through cleanly to real OSM directory fallback (never fake stock!)
      }
    }

    // 2. Fallback: Live OpenStreetMap Nominatim real directory discovery (honestly marked Directory Only)
    try {
      let origin = activeOrigin;
      if (!origin && (cityQuery.trim() || selectedDistrict || selectedState)) {
        const qPlace = [cityQuery.trim(), selectedDistrict, selectedState, 'India'].filter(Boolean).join(', ');
        const gRes = await fetch(
          `https://nominatim.openstreetmap.org/search?format=json&limit=1&q=${encodeURIComponent(qPlace)}`,
          { signal: AbortSignal.timeout(8000) },
        );
        if (gRes.ok) {
          const rows = (await gRes.json()) as Array<{ lat: string; lon: string }>;
          if (rows[0]) {
            origin = { lat: Number(rows[0].lat), lng: Number(rows[0].lon) };
            setUserCoords(origin);
          }
        }
      }

      if (!origin) {
        onNotify('Select a State / District / City or Use GPS', 'Location is required to find nearby blood banks.', 'warning');
        setResults([]);
        setLoading(false);
        return;
      }

      const delta = 0.4;
      const viewbox = `${origin.lng - delta},${origin.lat + delta},${origin.lng + delta},${origin.lat - delta}`;
      const [bbRes, hRes] = await Promise.all([
        fetch(
          `https://nominatim.openstreetmap.org/search?format=json&limit=15&bounded=1&viewbox=${encodeURIComponent(viewbox)}&q=${encodeURIComponent(nameQuery.trim() || 'blood bank')}`,
          { signal: AbortSignal.timeout(10000) },
        ),
        fetch(
          `https://nominatim.openstreetmap.org/search?format=json&limit=12&bounded=1&viewbox=${encodeURIComponent(viewbox)}&q=${encodeURIComponent('hospital')}`,
          { signal: AbortSignal.timeout(10000) },
        ),
      ]);

      const bbRows = bbRes.ok
        ? ((await bbRes.json()) as Array<{ place_id: number; display_name: string; lat: string; lon: string }>)
        : [];
      const hRows = hRes.ok
        ? ((await hRes.json()) as Array<{ place_id: number; display_name: string; lat: string; lon: string }>)
        : [];

      const seen = new Set<string>();
      const entries: DashboardBankEntry[] = [];
      const pushRows = (
        rows: Array<{ place_id: number; display_name: string; lat: string; lon: string }>,
        kind: 'blood_bank' | 'hospital',
      ) => {
        for (const r of rows) {
          const lat = Number(r.lat);
          const lng = Number(r.lon);
          if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
          const name = r.display_name.split(',')[0]?.trim() || (kind === 'hospital' ? 'Hospital' : 'Blood Bank');
          const key = `${name.toLowerCase()}:${lat.toFixed(3)}:${lng.toFixed(3)}`;
          if (seen.has(key)) continue;
          seen.add(key);
          if (nameQuery.trim() && !r.display_name.toLowerCase().includes(nameQuery.trim().toLowerCase())) continue;
          entries.push({
            id: `osm-${r.place_id}`,
            name,
            organizationName: null,
            facilityType: kind,
            address: r.display_name,
            state: selectedState || null,
            district: selectedDistrict || null,
            city: cityQuery.trim() || null,
            phone: null,
            email: null,
            licenseNumber: null,
            operatingHours: null,
            isOpenVerified: null,
            lat,
            lng,
            distanceKm: Number(haversineDistanceKm(origin!, { lat, lng }).toFixed(2)),
            dataTier: 'directory_only',
            dataSource: 'openstreetmap',
            verified: false,
            statusColor: 'unknown',
            totalMatchingUnits: null,
            availableBloodGroups: [],
            lowStockGroups: [],
            lastUpdatedAt: null,
          });
        }
      };
      pushRows(bbRows, 'blood_bank');
      pushRows(hRows, 'hospital');
      const filtered = entries.filter((e) => e.distanceKm === null || e.distanceKm <= radiusKm);
      filtered.sort((a, b) => (a.distanceKm ?? 9999) - (b.distanceKm ?? 9999));
      setResults(filtered);
      setLastSyncedAt(new Date().toISOString());
    } catch {
      onNotify('Directory lookup failed', 'Check internet connectivity and try again.', 'error');
    } finally {
      setLoading(false);
    }
  };

  const detectGps = () => {
    if (!navigator.geolocation) {
      setLocStatus('Geolocation is unavailable in this browser.');
      return;
    }
    setLocStatus('Requesting GPS permission...');
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const coords = { lat: pos.coords.latitude, lng: pos.coords.longitude };
        setUserCoords(coords);
        setLocStatus(`GPS active: ${coords.lat.toFixed(4)}, ${coords.lng.toFixed(4)}`);
        void runSearch(coords);
      },
      () => setLocStatus('GPS permission denied — choose a State, District, or City manually.'),
      { enableHighAccuracy: true, timeout: 9000 },
    );
  };

  const loadShortestRoute = async (dest: DashboardBankEntry) => {
    if (!userCoords) {
      onNotify('Enable GPS or search a city first', 'A starting point is needed to calculate driving routes.', 'warning');
      return;
    }
    try {
      const res = await fetch(
        `https://router.project-osrm.org/route/v1/driving/${userCoords.lng},${userCoords.lat};${dest.lng},${dest.lat}?overview=full&geometries=geojson`,
        { signal: AbortSignal.timeout(10000) },
      );
      const data = (await res.json()) as {
        routes?: Array<{ distance?: number; duration?: number; geometry?: { coordinates?: Array<[number, number]> } }>;
      };
      const rt = data.routes?.[0];
      if (rt?.geometry?.coordinates) {
        setRouteCoords(rt.geometry.coordinates);
        setRouteSummary({
          distKm: Number(((rt.distance || 0) / 1000).toFixed(2)),
          durMin: Math.max(1, Math.round((rt.duration || 0) / 60)),
        });
      }
    } catch {
      onNotify('Live route calculation unavailable', undefined, 'warning');
    }
  };

  const handleManualStockUpdate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!updBankId) return;
    if (!backendConnected || !currentUser.token) {
      onNotify('Sign in with Blood Bank or Admin role', 'Live database updates require backend auth.', 'warning');
      return;
    }
    try {
      const res = await fetch(`${API_BASE}/api/availability-dashboard/blood-banks/${updBankId}/inventory`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${currentUser.token}`,
        },
        body: JSON.stringify({ bloodGroup: updBg, componentType: updComp, unitsAvailable: updUnits }),
      });
      if (res.ok) {
        onNotify('Inventory Updated', `${updBg} · ${updComp}: ${updUnits} units`, 'success');
        void runSearch();
      } else {
        onNotify('Update Rejected', 'Check role permissions and blood bank ID.', 'error');
      }
    } catch {
      onNotify('Update Failed', 'Backend server unreachable.', 'error');
    }
  };

  const mapDoc = useMemo(
    () => buildMultiMarkerMapDoc(userCoords, selectedEntry ? [selectedEntry] : results, routeCoords, selectedEntry?.id ?? null),
    [results, routeCoords, selectedEntry, userCoords],
  );

  const handleSearchAvailabilityClick = (e: React.FormEvent) => {
    e.preventDefault();
    if (!userCoords && !cityQuery.trim() && !selectedDistrict && !selectedState && navigator.geolocation) {
      setLocStatus('Detecting your GPS location...');
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          const coords = { lat: pos.coords.latitude, lng: pos.coords.longitude };
          setUserCoords(coords);
          setLocStatus(`GPS active: ${coords.lat.toFixed(4)}, ${coords.lng.toFixed(4)}`);
          void runSearch(coords);
        },
        () => {
          setLocStatus('Location permission denied — choose a State, District, or City manually.');
          onNotify('GPS unavailable', 'Select a State, District, or City manually to search.', 'warning');
        },
        { enableHighAccuracy: true, timeout: 8000 },
      );
      return;
    }
    void runSearch();
  };

  const handleRequestBloodForFacility = (bank: DashboardBankEntry) => {
    onNotify(
      `Blood Request Started — ${bank.name}`,
      `${bloodGroup} · ${component} (${unitsRequired} unit${unitsRequired === 1 ? '' : 's'})` +
        (patientName.trim() ? ` for ${patientName.trim()}` : '') +
        '. Confirm exact availability with the facility.',
      'info',
    );
    setSelectedEntry(bank);
    void loadShortestRoute(bank);
  };

  return (
    <div className="erk-page">
      <div className="erk-hero">
        <div>
          <h2>Blood Bank &amp; Hospital Availability Dashboard</h2>
          <p>
            e-RaktKosh-inspired directory &amp; availability monitor supporting State, District, City, Blood Group,
            Component, Units Required, Distance Radius, and Name filtering — with strict separation between verified
            live feeds, manually updated registered banks, and unverified directory listings.
          </p>
        </div>
        <a
          href={ERAKTKOSH_PORTAL_URL}
          target="_blank"
          rel="noopener noreferrer"
          className="mp-glossy-btn"
          style={{ textDecoration: 'none', whiteSpace: 'nowrap' }}
        >
          <ExternalLink size={14} /> Official e-RaktKosh Portal
        </a>
      </div>

      {/* Mode Switcher: Blood Availability Table & Expandable Matrix vs Cards & Map */}
      <div className="erk-view-toggle" role="tablist" style={{ maxWidth: 440 }}>
        <button type="button" className={`erk-view-btn ${moduleTab === 'matrix' ? 'active' : ''}`} onClick={() => setModuleTab('matrix')}>
          <List size={14} /> Table &amp; Stock Matrix
        </button>
        <button type="button" className={`erk-view-btn ${moduleTab === 'cards' ? 'active' : ''}`} onClick={() => setModuleTab('cards')}>
          <MapIcon size={14} /> Cards &amp; Map
        </button>
      </div>

      {moduleTab === 'matrix' ? (
        <BloodAvailabilityTable backendConnected={backendConnected} onNotify={onNotify} />
      ) : (
        <>

      {/* Filters */}
      <form className="erk-filter-card" onSubmit={handleSearchAvailabilityClick}>
        <div className="erk-filter-grid">
          <label className="ll-field">
            <span>Patient Name (optional)</span>
            <input
              className="ll-input"
              placeholder="e.g., Priya Sharma"
              value={patientName}
              onChange={(e) => setPatientName(e.target.value)}
            />
          </label>

          <label className="ll-field">
            <span>Required Blood Group</span>
            <select className="ll-input" value={bloodGroup} onChange={(e) => setBloodGroup(e.target.value)}>
              <option value="ALL">All Blood Groups</option>
              {BLOOD_GROUPS.map((bg) => (
                <option key={bg} value={bg}>{bg}</option>
              ))}
            </select>
          </label>

          <label className="ll-field">
            <span>Required Blood Component</span>
            <select className="ll-input" value={component} onChange={(e) => setComponent(e.target.value)}>
              {COMPONENTS.map((c) => (
                <option key={c} value={c}>{c === 'ALL' ? 'All Components' : c}</option>
              ))}
            </select>
          </label>

          <label className="ll-field">
            <span>Units Required</span>
            <input
              type="number"
              min={1}
              max={50}
              className="ll-input"
              value={unitsRequired}
              onChange={(e) => setUnitsRequired(Math.max(1, Math.min(50, Number(e.target.value) || 1)))}
            />
          </label>

          <label className="ll-field">
            <span>Select State</span>
            <select
              className="ll-input"
              value={selectedState}
              onChange={(e) => {
                setSelectedState(e.target.value);
                setSelectedDistrict('');
              }}
            >
              <option value="">All States</option>
              {INDIA_STATES.map((s) => (
                <option key={s} value={s}>{s}</option>
              ))}
            </select>
          </label>

          <label className="ll-field">
            <span>Select District</span>
            <select
              className="ll-input"
              value={selectedDistrict}
              onChange={(e) => setSelectedDistrict(e.target.value)}
              disabled={!selectedState}
            >
              <option value="">All Districts</option>
              {districts.map((d) => (
                <option key={d} value={d}>{d}</option>
              ))}
            </select>
          </label>

          <label className="ll-field">
            <span>City / Town</span>
            <input
              className="ll-input"
              placeholder="e.g., Guntur, Hyderabad, Pune"
              value={cityQuery}
              onChange={(e) => setCityQuery(e.target.value)}
            />
          </label>

          <label className="ll-field">
            <span>Distance Radius</span>
            <select className="ll-input" value={radiusKm} onChange={(e) => setRadiusKm(Number(e.target.value))}>
              {[5, 10, 25, 50].map((r) => (
                <option key={r} value={r}>Within {r} km</option>
              ))}
            </select>
          </label>

          <label className="ll-field">
            <span>Sort &amp; Stock Filter</span>
            <div style={{ display: 'flex', gap: 6 }}>
              <select className="ll-input" style={{ flex: 1 }} value={sortBy} onChange={(e) => setSortBy(e.target.value as 'nearest' | 'highest_stock')}>
                <option value="nearest">Nearest First</option>
                <option value="highest_stock">Highest Stock First</option>
              </select>
              <select className="ll-input" style={{ width: 112 }} value={minUnitsFilter} onChange={(e) => setMinUnitsFilter(Number(e.target.value))}>
                <option value={0}>Any Stock</option>
                <option value={1}>Min 1 u</option>
                <option value={unitsRequired}>{unitsRequired}+ u</option>
              </select>
            </div>
          </label>

          <label className="ll-field" style={{ gridColumn: '1 / -1' }}>
            <span>Blood Bank or Hospital Name (optional)</span>
            <input
              className="ll-input"
              placeholder="Search facility name..."
              value={nameQuery}
              onChange={(e) => setNameQuery(e.target.value)}
            />
          </label>
        </div>

        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            <button type="button" className="ll-btn ll-btn-outline" onClick={detectGps}>
              <Crosshair size={13} /> Use Current GPS
            </button>
            <button
              type="button"
              className="ll-btn ll-btn-outline"
              onClick={() => {
                setPatientName('');
                setSelectedState('');
                setSelectedDistrict('');
                setCityQuery('');
                setBloodGroup('O+');
                setComponent('PRBC');
                setUnitsRequired(2);
                setRadiusKm(25);
                setMinUnitsFilter(0);
                setSortBy('nearest');
                setNameQuery('');
                setResults([]);
                setHasSearched(false);
                setSelectedEntry(null);
              }}
            >
              Reset Filters
            </button>
            {locStatus && <span className="ll-muted" style={{ fontSize: '0.75rem' }}>{locStatus}</span>}
          </div>
          <button type="submit" className="mp-glossy-btn" disabled={loading}>
            <Search size={14} /> {loading ? 'Searching...' : 'SEARCH AVAILABILITY'}
          </button>
        </div>
      </form>

      {/* Dynamic KPIs */}
      <div className="erk-kpi-grid">
        <div className="erk-kpi total"><span>Matching Facilities</span><strong>{summary.total}</strong></div>
        <div className="erk-kpi confirmed"><span>Confirmed Stock</span><strong>{summary.confirmed}</strong></div>
        <div className="erk-kpi limited"><span>Limited Stock (1–4 u)</span><strong>{summary.limited}</strong></div>
        <div className="erk-kpi unavailable"><span>Unavailable (0 u)</span><strong>{summary.unavailable}</strong></div>
        <div className="erk-kpi unknown"><span>Not Recently Verified</span><strong>{summary.unknown}</strong></div>
      </div>

      {/* Low Stock Alert */}
      {summary.lowStockAlerts.length > 0 && (
        <div className="ll-alert-warn" style={{ fontSize: '0.8rem' }}>
          <AlertTriangle size={14} style={{ verticalAlign: '-2px', marginRight: 6 }} />
          <strong>Low-Stock Alert:</strong> {summary.lowStockAlerts.join(', ')} reported with limited units (1–4) in verified/manual records.
        </div>
      )}

      {/* Data Tier Honesty Bar */}
      <div className="erk-tier-bar">
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          <span className="erk-tier-pill verified_live"><ShieldCheck size={11} /> Verified Live Data</span>
          <span className="erk-tier-pill manual_updated"><BadgeCheck size={11} /> Manually Updated</span>
          <span className="erk-tier-pill directory_only">Directory Only / Unverified</span>
        </div>
        <span>
          e-RaktKosh does not provide an open public JSON API; BloodBee never scrapes restricted endpoints or fabricates stock.
          {lastSyncedAt ? ` · Last check: ${new Date(lastSyncedAt).toLocaleTimeString()}` : ''}
        </span>
      </div>

      {/* View Toggle */}
      <div className="erk-view-toggle" role="tablist">
        <button type="button" className={`erk-view-btn ${viewMode === 'list' ? 'active' : ''}`} onClick={() => setViewMode('list')}>
          <List size={14} /> List View
        </button>
        <button type="button" className={`erk-view-btn ${viewMode === 'map' ? 'active' : ''}`} onClick={() => setViewMode('map')}>
          <MapIcon size={14} /> Map View
        </button>
      </div>

      {/* Full Details Modal/Panel */}
      {selectedEntry && (
        <div className="erk-detail-modal">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10, flexWrap: 'wrap', marginBottom: 12 }}>
            <div>
              <span className={`erk-status-dot ${selectedEntry.statusColor}`}>{STATUS_LABEL[selectedEntry.statusColor]}</span>{' '}
              <span className={`erk-tier-pill ${selectedEntry.dataTier}`}>{TIER_LABEL[selectedEntry.dataTier]}</span>
              <h3 style={{ margin: '6px 0 2px', color: '#520812' }}>{selectedEntry.name}</h3>
              <p className="ll-muted" style={{ margin: 0, fontSize: '0.82rem' }}>
                {selectedEntry.organizationName ? `${selectedEntry.organizationName} · ` : ''}
                {selectedEntry.address}
              </p>
            </div>
            <button type="button" className="ll-btn ll-btn-outline" onClick={() => { setSelectedEntry(null); setRouteCoords([]); setRouteSummary(null); }}>
              <ArrowLeft size={14} /> Back to Results
            </button>
          </div>

          <div className="uba-detail-grid" style={{ marginBottom: 12 }}>
            <div className="mp-review-item"><strong>State / District / City</strong>{[selectedEntry.state, selectedEntry.district, selectedEntry.city].filter(Boolean).join(' · ') || 'Unavailable'}</div>
            <div className="mp-review-item"><strong>Contact Number</strong>{selectedEntry.phone ? <a href={`tel:${selectedEntry.phone}`}>{selectedEntry.phone}</a> : 'Unavailable'}</div>
            <div className="mp-review-item"><strong>Email</strong>{selectedEntry.email || 'Unavailable'}</div>
            <div className="mp-review-item"><strong>Registration / License #</strong>{selectedEntry.licenseNumber || 'Not publicly listed'}</div>
            <div className="mp-review-item"><strong>Operating Status</strong>{selectedEntry.isOpenVerified === null ? 'Unverified' : selectedEntry.isOpenVerified ? 'Open (Verified)' : 'Closed (Verified)'}</div>
            <div className="mp-review-item"><strong>Last Updated</strong>{selectedEntry.lastUpdatedAt ? new Date(selectedEntry.lastUpdatedAt).toLocaleString() : 'Not recently verified'}</div>
          </div>

          {selectedEntry.availableBloodGroups.length > 0 && (
            <div style={{ marginBottom: 12 }}>
              <div className="ll-field-label">Available Blood Groups &amp; Components</div>
              <div className="erk-chip-row">
                {selectedEntry.availableBloodGroups.map((g, i) => (
                  <span key={`${g.bloodGroup}-${g.component}-${i}`} className={`erk-bg-chip ${g.statusColor}`}>
                    {g.bloodGroup} · {g.component}: {g.units} u
                  </span>
                ))}
              </div>
            </div>
          )}

          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 12 }}>
            {selectedEntry.phone && (
              <a href={`tel:${selectedEntry.phone}`} className="mp-glossy-btn" style={{ textDecoration: 'none' }}>
                <Phone size={14} /> Call Blood Bank
              </a>
            )}
            <button type="button" className="ll-btn ll-btn-outline" onClick={() => void loadShortestRoute(selectedEntry)}>
              <Navigation size={14} /> Calculate Shortest Route
            </button>
            <a
              href={`https://www.google.com/maps/dir/?api=1&destination=${selectedEntry.lat},${selectedEntry.lng}`}
              target="_blank"
              rel="noopener noreferrer"
              className="ll-btn ll-btn-outline"
              style={{ textDecoration: 'none' }}
            >
              <ExternalLink size={14} /> Navigate in Google Maps
            </a>
            {routeSummary && (
              <span className="erk-status-dot confirmed">
                Route: {routeSummary.distKm} km · ~{routeSummary.durMin} min
              </span>
            )}
          </div>

          <div className="erk-map-frame">
            <iframe
              title={`Route map to ${selectedEntry.name}`}
              srcDoc={mapDoc}
              sandbox="allow-scripts allow-same-origin"
              style={{ width: '100%', height: 340, border: 0 }}
            />
          </div>
        </div>
      )}

      {/* Results View */}
      {!selectedEntry && (
        viewMode === 'map' ? (
          <div className="erk-map-frame">
            <iframe
              title="Blood banks and hospitals availability map"
              srcDoc={mapDoc}
              sandbox="allow-scripts allow-same-origin"
              style={{ width: '100%', height: 480, border: 0 }}
            />
          </div>
        ) : !hasSearched ? (
          <div className="ll-card ll-empty-sm">
            Select a <strong>State, District, City, Blood Group, or Component</strong> (or click <strong>Use Current GPS</strong>) and press <strong>Search Blood Availability</strong>.
          </div>
        ) : results.length === 0 ? (
          <div className="ll-card ll-empty-sm">
            No matching blood banks or hospitals found for the selected filters.
          </div>
        ) : (
          <div className="erk-grid">
            {results.map((bank) => (
              <div key={bank.id} className={`erk-card ${bank.statusColor}`}>
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
                  <span className={`erk-status-dot ${bank.statusColor}`}>{STATUS_LABEL[bank.statusColor]}</span>
                  <span className={`erk-tier-pill ${bank.dataTier}`}>{TIER_LABEL[bank.dataTier]}</span>
                  {bank.facilityType === 'hospital' && (
                    <span className="uba-type-pill hospital"><Building2 size={10} /> Hospital</span>
                  )}
                  {bank.isOpenVerified !== null && (
                    <span className={`erk-status-dot ${bank.isOpenVerified ? 'confirmed' : 'unavailable'}`}>
                      {bank.isOpenVerified ? 'Open' : 'Closed'}
                    </span>
                  )}
                </div>

                <h4 style={{ margin: 0, color: '#172554', fontSize: '1.02rem' }}>{bank.name}</h4>
                {bank.organizationName && (
                  <div className="ll-muted" style={{ fontSize: '0.77rem', marginTop: -4 }}>
                    Affiliation: <strong>{bank.organizationName}</strong>
                  </div>
                )}

                <div className="ll-muted" style={{ fontSize: '0.78rem' }}>
                  <MapPin size={12} style={{ verticalAlign: '-2px' }} /> {bank.address}
                  {bank.distanceKm !== null && <strong> · {bank.distanceKm} km</strong>}
                </div>

                {bank.availableBloodGroups.length > 0 ? (
                  <div className="erk-chip-row">
                    {bank.availableBloodGroups.slice(0, 6).map((g, i) => (
                      <span key={`${g.bloodGroup}-${g.component}-${i}`} className={`erk-bg-chip ${g.statusColor}`}>
                        {g.bloodGroup} {g.component}: {g.units}u
                      </span>
                    ))}
                  </div>
                ) : (
                  <div className="ll-muted" style={{ fontSize: '0.75rem' }}>
                    Blood units unavailable / not recently verified.
                  </div>
                )}

                <div className="ll-muted" style={{ fontSize: '0.73rem' }}>
                  <Phone size={11} style={{ verticalAlign: '-1px' }} /> {bank.phone || 'Contact unavailable'}
                  {bank.email ? <> · <Mail size={11} style={{ verticalAlign: '-1px' }} /> {bank.email}</> : null}
                  {bank.licenseNumber ? <> · License: <strong>{bank.licenseNumber}</strong></> : null}
                  <div>
                    <Clock size={11} style={{ verticalAlign: '-1px' }} />{' '}
                    {bank.lastUpdatedAt ? `Updated: ${new Date(bank.lastUpdatedAt).toLocaleString()}` : 'Last update unavailable'}
                  </div>
                </div>

                <div className="erk-card-actions" style={{ gridTemplateColumns: 'repeat(4, minmax(0, 1fr))' }}>
                  {bank.phone ? (
                    <a href={`tel:${bank.phone}`} className="ll-btn ll-btn-outline" style={{ textDecoration: 'none', justifyContent: 'center', fontSize: '0.72rem' }}>
                      <Phone size={12} /> CALL NOW
                    </a>
                  ) : (
                    <button type="button" className="ll-btn ll-btn-outline" disabled style={{ fontSize: '0.72rem' }}>NO PHONE</button>
                  )}
                  <a
                    href={`https://www.google.com/maps/dir/?api=1&destination=${bank.lat},${bank.lng}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="ll-btn ll-btn-outline"
                    style={{ textDecoration: 'none', justifyContent: 'center', fontSize: '0.72rem' }}
                  >
                    <Navigation size={12} /> GET DIRECTIONS
                  </a>
                  <button
                    type="button"
                    className="ll-btn ll-btn-outline"
                    style={{ fontSize: '0.72rem' }}
                    onClick={() => {
                      setSelectedEntry(bank);
                      setRouteCoords([]);
                      setRouteSummary(null);
                      void loadShortestRoute(bank);
                    }}
                  >
                    VIEW DETAILS
                  </button>
                  <button
                    type="button"
                    className="mp-glossy-btn"
                    style={{ padding: '7px 8px', fontSize: '0.72rem' }}
                    onClick={() => handleRequestBloodForFacility(bank)}
                  >
                    REQUEST BLOOD
                  </button>
                </div>
              </div>
            ))}
          </div>
        )
      )}

      {/* Authorized Blood Bank / Admin Manual Stock Update Panel */}
      {(currentUser.role === 'blood_bank' || currentUser.role === 'admin') && (
        <form className="erk-filter-card" onSubmit={handleManualStockUpdate}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
            <div className="ll-field-label" style={{ margin: 0 }}>Authorized Blood Bank Inventory Update</div>
            <span className="erk-tier-pill manual_updated"><RefreshCw size={11} /> Tagged: Manually Updated</span>
          </div>
          <div className="erk-filter-grid" style={{ gridTemplateColumns: 'repeat(4, minmax(0, 1fr))' }}>
            <input className="ll-input" required placeholder="Blood Bank UUID" value={updBankId} onChange={(e) => setUpdBankId(e.target.value)} />
            <select className="ll-input" value={updBg} onChange={(e) => setUpdBg(e.target.value)}>
              {BLOOD_GROUPS.map((g) => <option key={g} value={g}>{g}</option>)}
            </select>
            <select className="ll-input" value={updComp} onChange={(e) => setUpdComp(e.target.value)}>
              {['Whole Blood', 'PRBC', 'Platelets', 'Plasma'].map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
            <input type="number" min={0} max={500} className="ll-input" value={updUnits} onChange={(e) => setUpdUnits(Math.max(0, Number(e.target.value) || 0))} />
          </div>
          <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
            <button type="submit" className="mp-glossy-btn">Update Live DB Stock</button>
          </div>
        </form>
      )}
        </>
      )}
    </div>
  );
}
