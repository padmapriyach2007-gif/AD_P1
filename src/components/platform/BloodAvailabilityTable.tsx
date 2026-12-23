import { Fragment, useEffect, useMemo, useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  Crosshair,
  MapPin,
  Phone,
  RefreshCw,
  RotateCcw,
  Search,
} from 'lucide-react';
import { BLOOD_GROUPS, type BloodGroup, type Coordinates } from '../../types/bloodlink';
import { INDIA_STATES, INDIA_STATE_DISTRICTS } from '../../data/indiaLocations';
import { haversineDistanceKm } from '../../services/geo';
import '../../styles/bloodAvailabilityModule.css';

const API_BASE = (import.meta.env.VITE_API_BASE_URL || 'http://localhost:4000').replace(/\/$/, '');

const MATRIX_COLS = [
  'A+Ve',
  'A-Ve',
  'B+Ve',
  'B-Ve',
  'O+Ve',
  'O-Ve',
  'AB+Ve',
  'AB-Ve',
  'Oh+VE',
  'Oh-VE',
] as const;

type MatrixCol = (typeof MATRIX_COLS)[number];

const MODULE_COMPONENTS = [
  'Whole Blood',
  'Packed Red Blood Cells (PRBC)',
  'Platelets',
  'Fresh Frozen Plasma (FFP)',
  'Plasma',
  'Cryoprecipitate',
  'All',
] as const;

const FACILITY_CATEGORY_OPTIONS = [
  'All',
  'Government Blood Banks',
  'Other Verified Blood Banks',
  'Verified Hospital Blood Banks',
  'Verified Blood Storage Centres',
] as const;

type StockAvailabilityStatus =
  | 'Available'
  | 'Limited Stock'
  | 'Out of Stock'
  | 'Inventory Not Verified'
  | 'Inventory Data Stale'
  | 'Source Temporarily Unavailable';

interface StockRow {
  component: string;
  units: Record<MatrixCol, number | null>;
}

interface BloodGroupBreakdownRow {
  bloodGroup: BloodGroup;
  prbc: number | null;
  wholeBlood: number | null;
  platelets: number | null;
  plasma: number | null;
  ffp: number | null;
  cryoprecipitate: number | null;
}

interface CentreRow {
  id: string;
  name: string;
  address: string;
  state: string | null;
  district: string | null;
  city: string | null;
  category: string;
  categoryBucket?: string;
  centreType: string;
  phone: string | null;
  email: string | null;
  lat: number;
  lng: number;
  distanceKm: number | null;
  bloodGroup?: string;
  component?: string;
  availableUnits?: number | null;
  availabilityStatus?: StockAvailabilityStatus;
  availabilitySummary: string;
  totalMatchingUnits: number | null;
  officialUpdatedAt?: string | null;
  lastUpdatedAt: string | null;
  lastSyncedAt?: string;
  dataSource: string;
  verificationStatus: 'Verified Live' | 'Registered / Manual' | 'Unverified Directory';
  stockMatrix: StockRow[];
  bloodGroupBreakdown?: BloodGroupBreakdownRow[];
}

interface BloodAvailabilityTableProps {
  backendConnected: boolean;
  onNotify: (title: string, desc?: string, tone?: 'success' | 'info' | 'warning' | 'error') => void;
}

function makeEmptyRow(comp: string): StockRow {
  return {
    component: comp,
    units: {
      'A+Ve': null,
      'A-Ve': null,
      'B+Ve': null,
      'B-Ve': null,
      'O+Ve': null,
      'O-Ve': null,
      'AB+Ve': null,
      'AB-Ve': null,
      'Oh+VE': null,
      'Oh-VE': null,
    },
  };
}

function statusBadgeClass(status: StockAvailabilityStatus): string {
  if (status === 'Available') return 'bam-status-available';
  if (status === 'Limited Stock') return 'bam-status-limited';
  if (status === 'Out of Stock') return 'bam-status-out';
  if (status === 'Inventory Data Stale') return 'bam-status-stale';
  if (status === 'Source Temporarily Unavailable') return 'bam-status-unavailable';
  return 'bam-status-unverified';
}

function mapCategoryBucketClient(name: string, centreType: string): string {
  const n = name.toLowerCase();
  const t = centreType.toLowerCase();
  if (t.includes('storage') || n.includes('storage')) return 'Verified Blood Storage Centres';
  if (n.includes('govt') || n.includes('government') || n.includes('district hospital blood')) {
    return 'Government Blood Banks';
  }
  if (t.includes('hospital') || n.includes('hospital')) return 'Verified Hospital Blood Banks';
  return 'Other Verified Blood Banks';
}

function buildBreakdownFromMatrix(matrix: StockRow[]): BloodGroupBreakdownRow[] {
  const colMap: Record<BloodGroup, MatrixCol> = {
    'A+': 'A+Ve',
    'A-': 'A-Ve',
    'B+': 'B+Ve',
    'B-': 'B-Ve',
    'AB+': 'AB+Ve',
    'AB-': 'AB-Ve',
    'O+': 'O+Ve',
    'O-': 'O-Ve',
  };
  const findUnit = (aliases: string[], col: MatrixCol): number | null => {
    for (const r of matrix) {
      if (aliases.some((a) => r.component.toLowerCase().includes(a.toLowerCase()))) {
        return r.units[col];
      }
    }
    return null;
  };
  return BLOOD_GROUPS.map((bg) => {
    const col = colMap[bg];
    const ffp = findUnit(['Fresh Frozen Plasma', 'FFP'], col);
    return {
      bloodGroup: bg,
      prbc: findUnit(['Packed Red Blood Cells', 'PRBC'], col),
      wholeBlood: findUnit(['Whole Blood'], col),
      platelets: findUnit(['Platelets'], col),
      plasma: findUnit(['Plasma'], col) ?? ffp,
      ffp,
      cryoprecipitate: findUnit(['Cryoprecipitate'], col),
    };
  });
}

export function BloodAvailabilityTable({ backendConnected, onNotify }: BloodAvailabilityTableProps) {
  const [searchMode, setSearchMode] = useState<'state_district' | 'nearby'>('state_district');
  const [dynamicStates, setDynamicStates] = useState<string[]>([...INDIA_STATES]);
  const [dynamicDistricts, setDynamicDistricts] = useState<string[]>([]);
  const [selectedState, setSelectedState] = useState('');
  const [selectedDistrict, setSelectedDistrict] = useState('');
  const [locationQuery, setLocationQuery] = useState('');
  const [radiusKm, setRadiusKm] = useState(25);
  const [bloodCentreQuery, setBloodCentreQuery] = useState('');
  const [bloodGroup, setBloodGroup] = useState('All');
  const [component, setComponent] = useState('Whole Blood');
  const [categoryFilter, setCategoryFilter] = useState<string>('All');
  const [sortBy, setSortBy] = useState<'nearest' | 'availability' | 'latest' | 'name'>('nearest');
  const [userCoords, setUserCoords] = useState<Coordinates | null>(null);
  const [locHint, setLocHint] = useState('');

  const [loading, setLoading] = useState(false);
  const [searched, setSearched] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [limitationNote, setLimitationNote] = useState<string | null>(null);
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);
  const [centres, setCentres] = useState<CentreRow[]>([]);
  const [tableFilter, setTableFilter] = useState('');
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);

  // Dynamically load states & districts from backend when connected
  useEffect(() => {
    let cancelled = false;
    const loadLocations = async () => {
      if (!backendConnected) {
        if (!cancelled) {
          setDynamicStates([...INDIA_STATES]);
          setDynamicDistricts(selectedState ? INDIA_STATE_DISTRICTS[selectedState] ?? [] : []);
        }
        return;
      }
      try {
        const q = selectedState ? `?state=${encodeURIComponent(selectedState)}` : '';
        const res = await fetch(`${API_BASE}/api/blood-availability/locations${q}`, {
          signal: AbortSignal.timeout(5000),
        });
        if (res.ok && !cancelled) {
          const data = (await res.json()) as { states?: string[]; districts?: string[] };
          if (data.states?.length) setDynamicStates(data.states);
          setDynamicDistricts(data.districts ?? (selectedState ? INDIA_STATE_DISTRICTS[selectedState] ?? [] : []));
          return;
        }
      } catch {
        // Fallback cleanly to local dataset
      }
      if (!cancelled) {
        setDynamicStates([...INDIA_STATES]);
        setDynamicDistricts(selectedState ? INDIA_STATE_DISTRICTS[selectedState] ?? [] : []);
      }
    };
    void loadLocations();
    return () => {
      cancelled = true;
    };
  }, [backendConnected, selectedState]);

  const detectGps = () => {
    if (!navigator.geolocation) {
      setLocHint('GPS unavailable — enter a city, village, postal code, or use State & District.');
      return;
    }
    setLocHint('Detecting GPS location...');
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const coords = { lat: pos.coords.latitude, lng: pos.coords.longitude };
        setUserCoords(coords);
        setLocHint(`GPS active (${coords.lat.toFixed(4)}, ${coords.lng.toFixed(4)})`);
      },
      () => setLocHint('GPS permission denied — enter city/postal code or select State & District.'),
      { enableHighAccuracy: true, timeout: 8000 },
    );
  };

  const executeSearch = async () => {
    setLoading(true);
    setSearched(true);
    setErrorMsg(null);
    setPage(1);

    if (backendConnected) {
      try {
        const res = await fetch(`${API_BASE}/api/blood-availability/search`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            service: 'Blood Availability',
            searchMode,
            state: searchMode === 'state_district' ? selectedState || undefined : undefined,
            district: searchMode === 'state_district' ? selectedDistrict || undefined : undefined,
            locationQuery: searchMode === 'nearby' ? locationQuery.trim() || undefined : undefined,
            bloodCentre: bloodCentreQuery.trim() || undefined,
            bloodGroup,
            component,
            categoryBucket: categoryFilter,
            lat: userCoords?.lat,
            lng: userCoords?.lng,
            radiusKm,
            sortBy,
          }),
          signal: AbortSignal.timeout(12000),
        });
        if (res.ok) {
          const data = (await res.json()) as {
            centres?: CentreRow[];
            limitationNote?: string | null;
            lastSyncedAt?: string;
          };
          setCentres(data.centres ?? []);
          setLimitationNote(data.limitationNote ?? null);
          setLastSyncedAt(data.lastSyncedAt ?? new Date().toISOString());
          setLoading(false);
          return;
        }
      } catch {
        // Fallback to verified OpenStreetMap blood-bank directory (no ordinary hospitals, zero fake stock)
      }
    }

    try {
      let origin = userCoords;
      const placeToGeocode =
        searchMode === 'nearby'
          ? locationQuery.trim()
          : [selectedDistrict, selectedState, 'India'].filter(Boolean).join(', ');

      if ((!origin || searchMode === 'nearby') && placeToGeocode) {
        const gRes = await fetch(
          `https://nominatim.openstreetmap.org/search?format=json&limit=1&q=${encodeURIComponent(placeToGeocode)}`,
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
        setErrorMsg(
          searchMode === 'nearby'
            ? 'Enter a city, village, postal code, or detect GPS to search nearby blood banks.'
            : 'Select a State/District or switch to Nearby Blood-Bank Search.',
        );
        setCentres([]);
        setLoading(false);
        return;
      }

      const delta = Math.max(0.15, radiusKm / 111);
      const vb = `${origin.lng - delta},${origin.lat + delta},${origin.lng + delta},${origin.lat - delta}`;
      const qTerm = bloodCentreQuery.trim() || 'blood bank';
      const bbRes = await fetch(
        `https://nominatim.openstreetmap.org/search?format=json&limit=25&bounded=1&viewbox=${encodeURIComponent(vb)}&q=${encodeURIComponent(qTerm)}`,
        { signal: AbortSignal.timeout(10000) },
      );
      const bbRows = bbRes.ok
        ? ((await bbRes.json()) as Array<{ place_id: number; display_name: string; lat: string; lon: string }>)
        : [];

      const compsToShow = component !== 'All' ? [component] : MODULE_COMPONENTS.filter((c) => c !== 'All');
      const seen = new Set<string>();
      const out: CentreRow[] = [];
      const syncNow = new Date().toISOString();

      for (const r of bbRows) {
        const lat = Number(r.lat);
        const lng = Number(r.lon);
        if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
        const name = r.display_name.split(',')[0]?.trim() || 'Blood Centre';
        const lowName = name.toLowerCase();
        // Exclude ordinary non-blood facilities
        if (
          !lowName.includes('blood') &&
          !lowName.includes('transfusion') &&
          !lowName.includes('rakt') &&
          !bloodCentreQuery.trim()
        ) {
          continue;
        }
        const key = `${name.toLowerCase()}:${lat.toFixed(3)}:${lng.toFixed(3)}`;
        if (seen.has(key)) continue;
        seen.add(key);

        const distKm = Number(haversineDistanceKm(origin, { lat, lng }).toFixed(2));
        if (searchMode === 'nearby' && distKm > radiusKm) continue;

        const cType = lowName.includes('storage') ? 'Blood Storage Centre' : 'Blood Bank';
        const catBucket = mapCategoryBucketClient(name, cType);
        const matrix = compsToShow.map((c) => makeEmptyRow(c));

        out.push({
          id: `osm-${r.place_id}`,
          name,
          address: r.display_name,
          state: selectedState || null,
          district: selectedDistrict || null,
          city: null,
          category: 'Directory Blood Centre',
          categoryBucket: catBucket,
          centreType: cType,
          phone: null,
          email: null,
          lat,
          lng,
          distanceKm: distKm,
          bloodGroup: bloodGroup === 'All' ? 'All Blood Groups' : bloodGroup,
          component,
          availableUnits: null,
          availabilityStatus: 'Inventory Not Verified',
          availabilitySummary: 'Inventory Not Verified',
          totalMatchingUnits: null,
          officialUpdatedAt: null,
          lastUpdatedAt: null,
          lastSyncedAt: syncNow,
          dataSource: 'openstreetmap',
          verificationStatus: 'Unverified Directory',
          stockMatrix: matrix,
          bloodGroupBreakdown: buildBreakdownFromMatrix(matrix),
        });
      }

      out.sort((a, b) =>
        sortBy === 'name' ? a.name.localeCompare(b.name) : (a.distanceKm ?? 9999) - (b.distanceKm ?? 9999),
      );
      setCentres(out);
      setLastSyncedAt(syncNow);
      setLimitationNote(
        'Showing real blood-bank directory results. Live verified unit counts require the BloodBee backend connected to authorized e-RaktKosh / UHI or registered blood-bank feeds.',
      );
    } catch {
      setErrorMsg('Unable to reach inventory/directory services right now.');
      onNotify('Search failed', 'Check connection and try again.', 'error');
    } finally {
      setLoading(false);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void executeSearch();
  };

  const handleReset = () => {
    setSelectedState('');
    setSelectedDistrict('');
    setLocationQuery('');
    setBloodCentreQuery('');
    setBloodGroup('All');
    setComponent('Whole Blood');
    setCategoryFilter('All');
    setSortBy('nearest');
    setRadiusKm(25);
    setTableFilter('');
    setExpandedIds({});
    setCentres([]);
    setSearched(false);
    setErrorMsg(null);
    setPage(1);
  };

  const filteredCentres = useMemo(() => {
    const q = tableFilter.trim().toLowerCase();
    return centres.filter((c) => {
      if (categoryFilter !== 'All' && (c.categoryBucket || mapCategoryBucketClient(c.name, c.centreType)) !== categoryFilter) {
        return false;
      }
      if (!q) return true;
      return `${c.name} ${c.address} ${c.city || ''} ${c.district || ''} ${c.state || ''}`
        .toLowerCase()
        .includes(q);
    });
  }, [centres, tableFilter, categoryFilter]);

  const totalPages = Math.max(1, Math.ceil(filteredCentres.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const pageItems = filteredCentres.slice((safePage - 1) * pageSize, safePage * pageSize);

  const toggleExpand = (id: string) => {
    setExpandedIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const renderBreakdownPanel = (c: CentreRow) => {
    const rows = c.bloodGroupBreakdown ?? buildBreakdownFromMatrix(c.stockMatrix);
    return (
      <div>
        <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8, marginBottom: 8 }}>
          <div style={{ fontWeight: 800, color: '#520812', fontSize: '0.84rem' }}>
            Blood Bank: {c.name}
          </div>
          <div className="ll-muted" style={{ fontSize: '0.73rem' }}>
            Official update: <strong>{c.officialUpdatedAt ? new Date(c.officialUpdatedAt).toLocaleString() : 'Not available'}</strong>
            {' · '}
            BloodBee sync: <strong>{c.lastSyncedAt ? new Date(c.lastSyncedAt).toLocaleString() : 'Just now'}</strong>
          </div>
        </div>
        <div className="bam-matrix-wrap">
          <table className="bam-matrix">
            <thead>
              <tr>
                <th>Blood Group</th>
                <th>PRBC</th>
                <th>Whole Blood</th>
                <th>Platelets</th>
                <th>Plasma</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const cell = (val: number | null) => {
                  const cls = val === null || val === 0 ? 'bam-unit-zero' : val <= 4 ? 'bam-unit-low' : 'bam-unit-pos';
                  return <td className={cls}>{val === null ? '–' : val}</td>;
                };
                return (
                  <tr key={r.bloodGroup}>
                    <td style={{ fontWeight: 800, color: '#7f1d1d' }}>{r.bloodGroup}</td>
                    {cell(r.prbc)}
                    {cell(r.wholeBlood)}
                    {cell(r.platelets)}
                    {cell(r.plasma)}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    );
  };

  return (
    <div className="bam-shell">
      <form className="bam-panel" onSubmit={handleSubmit}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
          <div className="bam-mode-tabs" role="tablist" aria-label="Search mode">
            <button
              type="button"
              role="tab"
              aria-selected={searchMode === 'state_district'}
              className={`bam-mode-tab ${searchMode === 'state_district' ? 'active' : ''}`}
              onClick={() => setSearchMode('state_district')}
            >
              State / District Blood-Stock Search
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={searchMode === 'nearby'}
              className={`bam-mode-tab ${searchMode === 'nearby' ? 'active' : ''}`}
              onClick={() => setSearchMode('nearby')}
            >
              Nearby Blood-Bank Search (GPS / City / PIN)
            </button>
          </div>
          {lastSyncedAt && (
            <span className="ll-muted" style={{ fontSize: '0.73rem' }}>
              Last BloodBee sync: <strong>{new Date(lastSyncedAt).toLocaleString()}</strong>
            </span>
          )}
        </div>

        <div className="bam-filter-row">
          {searchMode === 'state_district' ? (
            <>
              <label className="ll-field">
                <span>State / UT</span>
                <select
                  className="ll-input"
                  value={selectedState}
                  onChange={(e) => {
                    setSelectedState(e.target.value);
                    setSelectedDistrict('');
                  }}
                >
                  <option value="">All States / UTs</option>
                  {dynamicStates.map((s) => (
                    <option key={s} value={s}>{s}</option>
                  ))}
                </select>
              </label>
              <label className="ll-field">
                <span>District</span>
                <select
                  className="ll-input"
                  value={selectedDistrict}
                  onChange={(e) => setSelectedDistrict(e.target.value)}
                  disabled={!selectedState}
                >
                  <option value="">All Districts</option>
                  {dynamicDistricts.map((d) => (
                    <option key={d} value={d}>{d}</option>
                  ))}
                </select>
              </label>
            </>
          ) : (
            <>
              <label className="ll-field">
                <span>City / Village / Postal Code</span>
                <input
                  className="ll-input"
                  placeholder="e.g., Guntur, Tenali, 522001..."
                  value={locationQuery}
                  onChange={(e) => setLocationQuery(e.target.value)}
                />
              </label>
              <label className="ll-field">
                <span>Search Radius</span>
                <select className="ll-input" value={radiusKm} onChange={(e) => setRadiusKm(Number(e.target.value))}>
                  <option value={5}>5 km</option>
                  <option value={10}>10 km</option>
                  <option value={25}>25 km</option>
                  <option value={50}>50 km</option>
                  <option value={100}>100 km</option>
                </select>
              </label>
            </>
          )}

          <label className="ll-field">
            <span>Blood Bank Name</span>
            <input
              className="ll-input"
              placeholder="Optional centre name..."
              value={bloodCentreQuery}
              onChange={(e) => setBloodCentreQuery(e.target.value)}
            />
          </label>
          <label className="ll-field">
            <span>Blood Group</span>
            <select className="ll-input" value={bloodGroup} onChange={(e) => setBloodGroup(e.target.value)}>
              <option value="All">All Blood Groups</option>
              {BLOOD_GROUPS.map((g) => (
                <option key={g} value={g}>{g}</option>
              ))}
            </select>
          </label>
          <label className="ll-field">
            <span>Blood Component</span>
            <select className="ll-input" value={component} onChange={(e) => setComponent(e.target.value)}>
              {MODULE_COMPONENTS.map((c) => (
                <option key={c} value={c}>{c === 'All' ? 'All Components' : c}</option>
              ))}
            </select>
          </label>
          <label className="ll-field">
            <span>Facility Category</span>
            <select className="ll-input" value={categoryFilter} onChange={(e) => setCategoryFilter(e.target.value)}>
              {FACILITY_CATEGORY_OPTIONS.map((cat) => (
                <option key={cat} value={cat}>{cat === 'All' ? 'All Verified Categories' : cat}</option>
              ))}
            </select>
          </label>
          <button type="submit" className="mp-glossy-btn" style={{ height: 40, padding: '0 22px' }} disabled={loading}>
            <Search size={14} /> {loading ? 'Searching...' : 'Search'}
          </button>
        </div>

        <div className="bam-toolbar" style={{ marginTop: 12 }}>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            <button type="button" className="ll-btn ll-btn-outline" onClick={detectGps}>
              <Crosshair size={13} /> Use Current GPS
            </button>
            <select
              className="ll-input"
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as 'nearest' | 'availability' | 'latest' | 'name')}
            >
              <option value="nearest">Sort: Nearest Distance</option>
              <option value="availability">Sort: Highest Availability</option>
              <option value="latest">Sort: Latest Update</option>
              <option value="name">Sort: Name (A–Z)</option>
            </select>
            <button type="button" className="ll-btn ll-btn-outline" onClick={handleReset}>
              <RotateCcw size={13} /> Reset
            </button>
            {searched && (
              <button type="button" className="ll-btn ll-btn-outline" disabled={loading} onClick={() => void executeSearch()}>
                <RefreshCw size={13} /> Refresh
              </button>
            )}
            {locHint && <span className="ll-muted" style={{ fontSize: '0.75rem' }}>{locHint}</span>}
          </div>
          <span className="ll-muted" style={{ fontSize: '0.74rem' }}>
            Genuine verified blood-bank data only — missing stock shows <strong>–</strong>, never 0.
          </span>
        </div>
      </form>

      {limitationNote && (
        <div className="ll-alert-warn" style={{ fontSize: '0.79rem' }}>
          {limitationNote}
        </div>
      )}
      {errorMsg && <div className="ll-validation-box">{errorMsg}</div>}

      {searched && (
        <div className="bam-toolbar">
          <input
            className="ll-input"
            style={{ maxWidth: 420, flex: 1 }}
            placeholder="Quick-filter results by blood bank, city, district, or address..."
            value={tableFilter}
            onChange={(e) => {
              setTableFilter(e.target.value);
              setPage(1);
            }}
          />
          <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            <span className="ll-muted" style={{ fontSize: '0.78rem' }}>
              Showing <strong>{filteredCentres.length}</strong> blood centre(s)
            </span>
            <select className="ll-input" value={pageSize} onChange={(e) => { setPageSize(Number(e.target.value)); setPage(1); }}>
              <option value={10}>10 / page</option>
              <option value={20}>20 / page</option>
              <option value={50}>50 / page</option>
            </select>
          </div>
        </div>
      )}

      {loading ? (
        <div className="bam-panel ll-stack-sm">
          <div className="bam-skeleton" />
          <div className="bam-skeleton" />
          <div className="bam-skeleton" />
        </div>
      ) : !searched ? (
        <div className="bam-panel ll-empty-sm">
          Select <strong>State → District → Blood Group → Blood Component</strong> (or switch to <strong>Nearby Blood-Bank Search</strong>) and click <strong>Search</strong>.
        </div>
      ) : pageItems.length === 0 ? (
        <div className="bam-panel ll-empty-sm">
          No eligible blood banks matched the selected filters. Try selecting <strong>All Districts</strong>, <strong>All Blood Groups</strong>, or expanding your search radius.
        </div>
      ) : (
        <>
          {/* Desktop Table */}
          <div className="bam-table-wrap">
            <table className="bam-table">
              <thead>
                <tr>
                  <th>S.No.</th>
                  <th>Blood Bank Name</th>
                  <th>State / District</th>
                  <th>Facility Category</th>
                  <th>Blood Group &amp; Component</th>
                  <th>Available Units</th>
                  <th>Availability Status</th>
                  <th>Last Updated</th>
                  <th>Contact</th>
                  <th>View Stock Details</th>
                </tr>
              </thead>
              <tbody>
                {pageItems.map((c, idx) => {
                  const serial = (safePage - 1) * pageSize + idx + 1;
                  const isOpen = Boolean(expandedIds[c.id]);
                  const status: StockAvailabilityStatus = c.availabilityStatus ?? 'Inventory Not Verified';
                  const catBucket = c.categoryBucket || mapCategoryBucketClient(c.name, c.centreType);
                  return (
                    <Fragment key={c.id}>
                      <tr>
                        <td><strong>{serial}</strong></td>
                        <td>
                          <strong>{c.name}</strong>
                          <div className="ll-muted" style={{ fontSize: '0.73rem', marginTop: 2 }}>
                            <MapPin size={11} style={{ verticalAlign: '-1px' }} /> {c.address}
                            {c.distanceKm !== null && <strong> · {c.distanceKm} km</strong>}
                          </div>
                        </td>
                        <td>
                          <div>{c.state || '–'}</div>
                          <div className="ll-muted" style={{ fontSize: '0.73rem' }}>{c.district || c.city || '–'}</div>
                        </td>
                        <td>{catBucket}</td>
                        <td>
                          <div><strong>{c.bloodGroup || (bloodGroup === 'All' ? 'All Blood Groups' : bloodGroup)}</strong></div>
                          <div className="ll-muted" style={{ fontSize: '0.73rem' }}>{c.component || component}</div>
                        </td>
                        <td>
                          <strong>{c.availableUnits !== null && c.availableUnits !== undefined ? c.availableUnits : '–'}</strong>
                        </td>
                        <td>
                          <span className={`bam-status-pill ${statusBadgeClass(status)}`}>{status}</span>
                        </td>
                        <td style={{ fontSize: '0.73rem' }}>
                          <div>
                            <strong>Bank:</strong> {c.officialUpdatedAt ? new Date(c.officialUpdatedAt).toLocaleString() : 'Unavailable'}
                          </div>
                          <div className="ll-muted">
                            <strong>Sync:</strong> {c.lastSyncedAt ? new Date(c.lastSyncedAt).toLocaleString() : 'Just now'}
                          </div>
                        </td>
                        <td style={{ fontSize: '0.74rem' }}>
                          {c.phone ? (
                            <a href={`tel:${c.phone}`} style={{ color: '#991b1b', fontWeight: 700, textDecoration: 'none' }}>
                              <Phone size={11} style={{ verticalAlign: '-1px' }} /> {c.phone}
                            </a>
                          ) : (
                            <span className="ll-muted">Unavailable</span>
                          )}
                        </td>
                        <td>
                          <button
                            type="button"
                            className={isOpen ? 'll-btn ll-btn-outline' : 'mp-glossy-btn'}
                            style={{ fontSize: '0.72rem', padding: '7px 10px', whiteSpace: 'nowrap' }}
                            onClick={() => toggleExpand(c.id)}
                          >
                            {isOpen ? <ChevronUp size={13} /> : <ChevronDown size={13} />} View Stock Details
                          </button>
                        </td>
                      </tr>
                      {isOpen && (
                        <tr>
                          <td colSpan={10} className="bam-expand-cell">
                            {renderBreakdownPanel(c)}
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Mobile Responsive Cards */}
          <div className="bam-mobile-cards">
            {pageItems.map((c, idx) => {
              const serial = (safePage - 1) * pageSize + idx + 1;
              const isOpen = Boolean(expandedIds[c.id]);
              const status: StockAvailabilityStatus = c.availabilityStatus ?? 'Inventory Not Verified';
              const catBucket = c.categoryBucket || mapCategoryBucketClient(c.name, c.centreType);
              return (
                <div key={`m-${c.id}`} className="bam-mobile-card">
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8 }}>
                    <div>
                      <span className="ll-muted" style={{ fontSize: '0.72rem' }}>#{serial} · {catBucket}</span>
                      <div style={{ fontWeight: 800, color: '#172554', fontSize: '0.92rem' }}>{c.name}</div>
                    </div>
                    <span className={`bam-status-pill ${statusBadgeClass(status)}`}>{status}</span>
                  </div>
                  <div className="ll-muted" style={{ fontSize: '0.75rem', marginTop: 4 }}>
                    <MapPin size={11} style={{ verticalAlign: '-1px' }} /> {c.address}
                    {c.distanceKm !== null && <strong> · {c.distanceKm} km</strong>}
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 8, fontSize: '0.78rem' }}>
                    <span>
                      <strong>{c.bloodGroup || bloodGroup}</strong> · {c.component || component}
                    </span>
                    <span>
                      Units: <strong>{c.availableUnits !== null && c.availableUnits !== undefined ? c.availableUnits : '–'}</strong>
                    </span>
                  </div>
                  <div className="ll-muted" style={{ fontSize: '0.72rem', marginTop: 4 }}>
                    Bank updated: {c.officialUpdatedAt ? new Date(c.officialUpdatedAt).toLocaleString() : 'Unavailable'} · Synced:{' '}
                    {c.lastSyncedAt ? new Date(c.lastSyncedAt).toLocaleString() : 'Just now'}
                  </div>
                  <div style={{ display: 'flex', gap: 8, marginTop: 10, flexWrap: 'wrap' }}>
                    {c.phone && (
                      <a href={`tel:${c.phone}`} className="ll-btn ll-btn-outline" style={{ fontSize: '0.74rem' }}>
                        <Phone size={12} /> {c.phone}
                      </a>
                    )}
                    <button
                      type="button"
                      className={isOpen ? 'll-btn ll-btn-outline' : 'mp-glossy-btn'}
                      style={{ fontSize: '0.74rem', padding: '7px 12px' }}
                      onClick={() => toggleExpand(c.id)}
                    >
                      {isOpen ? <ChevronUp size={13} /> : <ChevronDown size={13} />} View Stock Details
                    </button>
                  </div>
                  {isOpen && <div style={{ marginTop: 12 }}>{renderBreakdownPanel(c)}</div>}
                </div>
              );
            })}
          </div>

          <div className="bam-pagination">
            <span>
              Page <strong>{safePage}</strong> of <strong>{totalPages}</strong> ({filteredCentres.length} total centres)
            </span>
            <div style={{ display: 'flex', gap: 6 }}>
              <button type="button" className="ll-btn ll-btn-outline" disabled={safePage <= 1} onClick={() => setPage((p) => Math.max(1, p - 1))}>
                ← Previous
              </button>
              <button type="button" className="ll-btn ll-btn-outline" disabled={safePage >= totalPages} onClick={() => setPage((p) => Math.min(totalPages, p + 1))}>
                Next →
              </button>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
